'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { useKey } = require('./fixtures/meetings');

const testAi = (app, cookie) => app.request('POST', '/proxy', { max_tokens: 20, meeteor: { setupTest: true }, messages: [{ role: 'user', content: 'Reply with just the word OK' }] }, cookie);
const status = async (app, cookie) => (await app.request('GET', '/setup/status', undefined, cookie)).body;

test('the status call needs sign-in and starts with nothing done', async t => {
  const app = await server(t);
  assert.equal((await app.request('GET', '/setup/status')).status, 401);
  const cookie = await app.register();
  const first = await app.request('GET', '/setup/status', undefined, cookie);
  assert.equal(first.status, 200);
  assert.equal(first.body.keySaved, false);
  assert.equal(first.body.aiTested, false);
});

test('a saved key shows as saved, and Test AI shows as passed only after the provider answered', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  let s = await status(app, cookie);
  assert.equal(s.keySaved, true);
  assert.equal(s.aiTested, false, 'saving a key is not the same as testing it');
  assert.equal((await testAi(app, cookie)).status, 200);
  s = await status(app, cookie);
  assert.equal(s.aiTested, true);
  assert.ok(s.aiTestedAt);
});

test('a rejected key never counts as tested, and changing the key clears an earlier pass', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  await testAi(app, cookie);
  assert.equal((await status(app, cookie)).aiTested, true);
  await useKey(app, cookie, 'openai', 'sk-flow-wrong');
  assert.equal((await status(app, cookie)).aiTested, false, 'a new key must be tested again');
  assert.notEqual((await testAi(app, cookie)).status, 200);
  assert.equal((await status(app, cookie)).aiTested, false);
});

test('an ordinary AI call does not mark Test AI as passed', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  await app.request('POST', '/proxy', { max_tokens: 20, messages: [{ role: 'user', content: 'hello' }] }, cookie);
  assert.equal((await status(app, cookie)).aiTested, false);
});

test('the response never contains the key, and one customer\'s status is not another\'s', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const other = await app.register('other@example.invalid');
  await useKey(app, mine, 'anthropic', 'sk-ant-flow-valid');
  await testAi(app, mine);
  const response = await app.request('GET', '/setup/status', undefined, mine);
  const raw = JSON.stringify(response.body) + JSON.stringify([...response.headers.entries()]);
  assert.doesNotMatch(raw, /sk-ant|flow-valid/);
  assert.equal(response.body.keySaved, true);
  assert.equal(response.body.provider, 'anthropic');
  const theirs = await status(app, other);
  assert.equal(theirs.keySaved, false);
  assert.equal(theirs.aiTested, false);
});

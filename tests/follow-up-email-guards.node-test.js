'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

const SECRET_TRANSCRIPT = 'Zebra-marker discussion about the budget. ' + 'We went through every line of the budget in detail today. '.repeat(3);

test('the draft never holds the raw transcript or an API key', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Budget', transcript: SECRET_TRANSCRIPT, todos: [{ id: 1, text: 'Share the budget', done: false }] });
  await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  const before = app.sentToProvider().length;
  const res = await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, cookie);
  assert.equal(res.status, 200);
  const all = JSON.stringify(res.body) + app.sentToProvider().slice(before).join('\n');
  assert.doesNotMatch(all, /Zebra-marker|every line of the budget/);
  assert.doesNotMatch(res.body.body + res.body.subject, /sk-flow/);
});

test('a meeting of another account is not found, and a deleted meeting is gone', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const other = await app.register('other@example.invalid');
  await useKey(app, mine, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, mine, { todos: [{ id: 1, text: 'Private task', done: false }] });
  const stranger = await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, other);
  assert.equal(stranger.status, 404);
  assert.doesNotMatch(JSON.stringify(stranger.body), /Private task/);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/follow-up-email`)).status, 401);
  assert.equal((await app.request('DELETE', `/meeting/${meetingId}`, undefined, mine)).status, 200);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, mine)).status, 404);
});

test('drafting does not change the saved meeting', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { todos: [{ id: 1, text: 'Send notes', done: false, owner: 'Alex' }] });
  await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  const read = async () => JSON.stringify((await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body);
  const before = await read();
  assert.equal((await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, cookie)).status, 200);
  await useKey(app, cookie, 'openai', 'sk-flow-down');
  assert.equal((await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, cookie)).status, 502);
  assert.equal(await read(), before);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { recurring, startIn, ask } = require('./fixtures/continuity');
const { useKey } = require('./fixtures/meetings');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const memory = (app, cookie, project) => app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie).then(r => r.body.project.memory);

test('turning memory on without the customer\'s confirmation is refused, names the provider, and the server then sends nothing', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  const refused = await app.request('POST', `/project/${project.id}/memory`, { enabled: true }, cookie);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'consent_required');
  assert.match(refused.body.message, /to OpenAI/);
  assert.equal((await memory(app, cookie, project)).enabled, false);
  const live = await startIn(app, cookie, project);
  const before = app.sentToProvider().length;
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true });
  assert.equal(r.body.minutesboss.memory.used, false);
  assert.equal(r.body.minutesboss.memory.reason, 'not_enabled');
  assert.doesNotMatch(app.sentToProvider().slice(before).join('\n'), /Sync week 1|release notes/);
});

test('confirming once per project turns it on; off and on again does not ask twice; it is per project and per account', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  const other = (await app.request('POST', '/projects', { name: 'Second project' }, cookie)).body;
  const on = await app.request('POST', `/project/${project.id}/memory`, { enabled: true, confirm: true }, cookie);
  assert.equal(on.status, 200);
  assert.equal(on.body.project.memory.enabled, true);
  assert.equal((await app.request('POST', `/project/${project.id}/memory`, { enabled: false }, cookie)).status, 200);
  assert.equal((await memory(app, cookie, project)).enabled, false);
  assert.equal((await app.request('POST', `/project/${project.id}/memory`, { enabled: true }, cookie)).status, 200, 'already confirmed for this project');
  assert.equal((await app.request('POST', `/project/${other.id}/memory`, { enabled: true }, cookie)).status, 409, 'another project asks again');
  const stranger = await app.register('stranger@example.invalid');
  assert.equal((await app.request('POST', `/project/${project.id}/memory`, { enabled: true, confirm: true }, stranger)).status, 404);
});

test('changing the AI provider cancels the earlier confirmation', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  await app.request('POST', `/project/${project.id}/memory`, { enabled: true, confirm: true }, cookie);
  assert.equal((await memory(app, cookie, project)).enabled, true);
  await useKey(app, cookie, 'anthropic', 'sk-ant-flow-valid');
  assert.equal((await memory(app, cookie, project)).enabled, false);
  const again = await app.request('POST', `/project/${project.id}/memory`, { enabled: true }, cookie);
  assert.equal(again.status, 409);
  assert.match(again.body.message, /Anthropic/);
});

test('with no AI key there is nothing to confirm', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'P' }, cookie)).body;
  const r = await app.request('POST', `/project/${project.id}/memory`, { enabled: true, confirm: true }, cookie);
  assert.equal(r.status, 400);
  assert.match(r.body.message, /Settings/);
});

test('the live screen asks for the confirmation in plain words before it turns memory on', () => {
  assert.match(html, /id="memoryConfirm"/);
  assert.match(html, /will be sent to <strong id="memoryProvider">/);
  assert.match(html, /onclick="confirmProjectMemory\(\)"/);
});

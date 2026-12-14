'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

async function projectWithTodos(app, cookie) {
  const project = (await app.request('POST', '/projects', { name: 'Launch' }, cookie)).body;
  const one = await seedMeeting(app, cookie, { title: 'Kickoff', todos: [
    { id: 1, text: 'Draft the plan', done: false, owner: 'Alex', due: '2026-12-18' },
    { id: 2, text: 'Order banners', done: false },
    { id: 3, text: 'Old finished thing', done: true, owner: 'Alex' }] });
  const two = await seedMeeting(app, cookie, { title: 'Review', todos: [
    { id: 1, text: 'Book the hall', done: false, owner: 'Jamie' },
    { id: 2, text: 'Send invites', done: false, owner: 'Alex' }] });
  for (const m of [one, two]) assert.equal((await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie)).status, 200);
  return { project, one, two };
}

test('a project draft lists the open to-dos grouped by owner, people first and no owner last', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { project } = await projectWithTodos(app, cookie);
  const res = await app.request('POST', `/project/${project.id}/follow-up-email`, undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const body = res.body.body;
  assert.match(res.body.subject, /Launch/);
  assert.match(body, /Alex:\n- Draft the plan \(due: 2026-12-18\)\n- Send invites\n\nJamie:\n- Book the hall\n\nNo owner yet:\n- Order banners\n/);
  assert.doesNotMatch(body, /Old finished thing/);
  assert.doesNotMatch(body, /undefined|null/);
});

test('the project draft is not available to another account, and a project with no open to-dos says so', async t => {
  const app = await server(t);
  const cookie = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { project } = await projectWithTodos(app, cookie);
  assert.equal((await app.request('POST', `/project/${project.id}/follow-up-email`, undefined, other)).status, 404);
  const empty = (await app.request('POST', '/projects', { name: 'Empty' }, cookie)).body;
  const none = await app.request('POST', `/project/${empty.id}/follow-up-email`, undefined, cookie);
  assert.equal(none.status, 409);
  assert.equal(none.body.error, 'nothing_to_email');
});

test('without a key the project draft still comes back, built locally', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { project } = await projectWithTodos(app, cookie);
  const res = await app.request('POST', `/project/${project.id}/follow-up-email`, undefined, cookie);
  assert.equal(res.status, 400);
  assert.match(res.body.fallback.body, /Alex:\n- Draft the plan/);
});

test('the project actions row has a Draft project follow-up email button that uses the same editor', () => {
  assert.match(html, /id="histProjFollowUpBtn"[^>]*draftFollowUp\('project'\)|draftFollowUp\('project'\)[^>]*id="histProjFollowUpBtn"/);
  assert.match(html, /id="projFuBody"/);
  assert.match(html, /copyFollowUp\('proj'\)/);
});

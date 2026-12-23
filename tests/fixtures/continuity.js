'use strict';
const assert = require('node:assert/strict');
const { seedMeeting, useKey } = require('./meetings');

// An account with an AI key, a project, and two finished meetings in it. The first has a recap and open to-dos.
async function recurring(app, { email = 'recur@example.invalid', projectName = 'Weekly sync' } = {}) {
  const cookie = await app.register(email);
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const project = (await app.request('POST', '/projects', { name: projectName }, cookie)).body;
  const first = await seedMeeting(app, cookie, { title: 'Sync week 1', todos: [
    { id: 11, text: 'Send the release notes', done: false }, { id: 12, text: 'Book the venue', done: false }, { id: 13, text: 'Old finished thing', done: true }] });
  await new Promise(resolve => setTimeout(resolve, 15));
  const second = await seedMeeting(app, cookie, { title: 'Sync week 2', todos: [{ id: 21, text: 'Review the budget', done: false }] });
  for (const m of [first, second]) assert.equal((await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie)).status, 200);
  assert.equal((await app.request('POST', `/meeting/${first.meetingId}/summarize`, undefined, cookie)).status, 200);
  return { cookie, project, first, second };
}

// Starts a new meeting already filed in the project.
async function startIn(app, cookie, project, title = 'Sync week 3') {
  await new Promise(resolve => setTimeout(resolve, 15));
  const started = await app.request('POST', '/meeting/start', { title, projectId: project.id }, cookie);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  return started.body.id;
}

async function turnMemoryOn(app, cookie, project) {
  const on = await app.request('POST', `/project/${project.id}/memory`, { enabled: true, confirm: true }, cookie);
  assert.equal(on.status, 200, JSON.stringify(on.body));
  return on;
}

// What the live page sends for a card or answer; the provider log shows what actually left the server.
const ask = (app, cookie, minutesboss, system = 'You are X, a virtual board member. You were just addressed by name and asked a direct question — answer it now.') =>
  app.request('POST', '/proxy', { max_tokens: 100, system, messages: [{ role: 'user', content: 'What did we decide last time?' }], minutesboss }, cookie);

module.exports = { recurring, startIn, turnMemoryOn, ask };

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { recurring, startIn } = require('./fixtures/continuity');

const download = async (app, cookie, project) => (await app.fetch(cookie)(`/project/${project.id}/todos.txt`)).text();
const carry = (first, done = false) => JSON.stringify([{ id: 101, text: 'Send the release notes', done, carried: { meetingId: first.meetingId, todoId: 11 } }]);

test('the project download lists a carried to-do once, under the meeting that first raised it', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: carry(first) }, cookie);
  const text = await download(app, cookie, project);
  assert.equal(text.split('Send the release notes').length - 1, 1, 'once');
  assert.match(text, /Sync week 1[^\r\n]*\r\n  \[ \] Send the release notes \(carried into Sync week 3\)/);
  assert.match(text, /Book the venue/);
});

test('a ticked carried to-do disappears from the download; one carried from a deleted meeting is listed under the new meeting', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: carry(first, true) }, cookie);
  assert.doesNotMatch(await download(app, cookie, project), /Send the release notes/);
  await app.request('POST', '/meeting/todos', { id: live, todos: carry(first, false) }, cookie);
  await app.request('DELETE', `/meeting/${first.meetingId}`, undefined, cookie);
  const text = await download(app, cookie, project);
  assert.match(text, /Sync week 3[^\r\n]*\r\n  \[ \] Send the release notes \(carried from a deleted meeting\)/);
  assert.equal(text.split('Send the release notes').length - 1, 1);
});

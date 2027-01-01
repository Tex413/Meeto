'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { recurring, startIn, turnMemoryOn, ask } = require('./fixtures/continuity');

const todosOf = async (app, cookie, id) => JSON.parse((await app.request('GET', `/meeting/${id}`, undefined, cookie)).body.meeting.todos);

test('deleting a meeting removes it from Last time, from project memory and from the next answer straight away', async t => {
  const app = await server(t);
  const { cookie, project, first, second } = await recurring(app);
  await turnMemoryOn(app, cookie, project);
  const live = await startIn(app, cookie, project);
  const before = (await app.request('GET', `/project/${project.id}/lasttime?live=${live}`, undefined, cookie)).body;
  assert.equal(before.previous.id, second.meetingId);
  assert.equal((await app.request('DELETE', `/meeting/${first.meetingId}`, undefined, cookie)).status, 200);
  const after = (await app.request('GET', `/project/${project.id}/lasttime?live=${live}`, undefined, cookie)).body;
  assert.equal(after.meeting_count, 1);
  assert.ok(!after.open_todos.some(i => i.meetingId === first.meetingId), 'its to-dos are gone from the panel');
  const mark = app.sentToProvider().length;
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true });
  assert.ok(!r.body.minutesboss.memory.meetings.some(m => m.id === first.meetingId));
  assert.doesNotMatch(app.sentToProvider().slice(mark).join('\n'), /Sync week 1|release plan|Send the release notes/);
});

test('open to-dos carried from a deleted meeting stay, labelled as carried from a deleted meeting, and are not offered again', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify([
    { id: 101, text: 'Send the release notes', done: false, carried: { meetingId: first.meetingId, todoId: 11 } }]) }, cookie);
  assert.equal((await todosOf(app, cookie, live))[0].carried.title, 'Sync week 1');
  await app.request('DELETE', `/meeting/${first.meetingId}`, undefined, cookie);
  const mine = await todosOf(app, cookie, live);
  assert.equal(mine.length, 1, 'the item stays in the new meeting');
  assert.deepEqual(mine[0].carried, { deleted: true }, 'and the old title is gone with the meeting');
  const items = (await app.request('GET', `/todos/open?project=${project.id}`, undefined, cookie)).body.items;
  const kept = items.find(i => i.text === 'Send the release notes');
  assert.equal(kept.meetingId, live);
  assert.deepEqual(kept.carriedFrom, { deleted: true });
  assert.equal(items.filter(i => i.text === 'Send the release notes').length, 1);
  // Saving the list again keeps the label.
  await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify(mine) }, cookie);
  assert.deepEqual((await todosOf(app, cookie, live))[0].carried, { deleted: true });
});

test('deleting the new meeting gives its carried to-dos back to the old one', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify([
    { id: 101, text: 'Send the release notes', done: false, carried: { meetingId: first.meetingId, todoId: 11 } }]) }, cookie);
  await app.request('DELETE', `/meeting/${live}`, undefined, cookie);
  const items = (await app.request('GET', `/todos/open?project=${project.id}`, undefined, cookie)).body.items;
  const release = items.filter(i => i.text === 'Send the release notes');
  assert.equal(release.length, 1);
  assert.equal(release[0].meetingId, first.meetingId);
});

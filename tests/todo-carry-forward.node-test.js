'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { recurring, startIn } = require('./fixtures/continuity');
const { seedMeeting } = require('./fixtures/meetings');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const open = async (app, cookie, project) => (await app.request('GET', `/todos/open?project=${project.id}`, undefined, cookie)).body.items;
const todosOf = async (app, cookie, id) => JSON.parse((await app.request('GET', `/meeting/${id}`, undefined, cookie)).body.meeting.todos);

// What the live page saves after "Carry forward": the carried items plus a to-do typed in the new meeting.
function carried(first, extra = []) {
  return JSON.stringify([
    { id: 101, text: 'Send the release notes', done: false, carried: { meetingId: first.meetingId, todoId: 11 } },
    { id: 102, text: 'Book the venue', done: false, carried: { meetingId: first.meetingId, todoId: 12 } },
    ...extra,
  ]);
}

test('carried to-dos are labelled with the meeting they came from, and are open once, in the newest meeting', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  assert.equal((await app.request('POST', '/meeting/todos', { id: live, todos: carried(first, [{ id: 103, text: 'A new item', done: false }]) }, cookie)).status, 200);
  const mine = await todosOf(app, cookie, live);
  assert.equal(mine[0].carried.title, 'Sync week 1');
  assert.equal(mine[0].carried.meetingId, first.meetingId);
  assert.equal(mine[2].carried, undefined);
  const items = await open(app, cookie, project);
  assert.equal(items.filter(i => i.text === 'Send the release notes').length, 1, 'listed once');
  assert.equal(items.find(i => i.text === 'Send the release notes').meetingId, live);
  assert.equal(items.find(i => i.text === 'Send the release notes').carriedFrom.title, 'Sync week 1');
  const lastTime = (await app.request('GET', `/project/${project.id}/lasttime?live=${live}`, undefined, cookie)).body;
  assert.equal(lastTime.open_todos.filter(i => i.text === 'Send the release notes').length, 0, 'the carried item is no longer offered again');
});

test('ticking a carried item in the new meeting closes it in the old one; unticking opens both', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: carried(first) }, cookie);
  const ticked = JSON.parse(carried(first)); ticked[0].done = true;
  await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify(ticked) }, cookie);
  assert.equal((await todosOf(app, cookie, first.meetingId)).find(i => i.id === 11).done, true, 'closed in the old meeting');
  assert.equal((await open(app, cookie, project)).filter(i => i.text === 'Send the release notes').length, 0, 'open nowhere');
  // The same through the History to-do list.
  const back = await app.request('POST', '/todos/update', { meetingId: live, id: 101, done: false }, cookie);
  assert.equal(back.status, 200);
  assert.equal((await todosOf(app, cookie, first.meetingId)).find(i => i.id === 11).done, false);
  assert.equal((await open(app, cookie, project)).filter(i => i.text === 'Send the release notes').length, 1);
});

test('dropping a carried item from the new meeting makes the old one open again', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: carried(first) }, cookie);
  await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify(JSON.parse(carried(first)).slice(1)) }, cookie);
  const items = await open(app, cookie, project);
  const release = items.filter(i => i.text === 'Send the release notes');
  assert.equal(release.length, 1);
  assert.equal(release[0].meetingId, first.meetingId);
});

test('a client cannot carry to-dos from another project, another account, or make up a source', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  const stranger = await recurring(app, { email: 'x@example.invalid', projectName: 'Weekly sync' });
  const elsewhere = (await app.request('POST', '/projects', { name: 'Elsewhere' }, cookie)).body;
  const other = await seedMeeting(app, cookie, { title: 'Elsewhere meeting', todos: [{ id: 5, text: 'Not for this project', done: false }] });
  await app.request('POST', `/meeting/${other.meetingId}/project`, { projectId: elsewhere.id }, cookie);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify([
    { id: 1, text: 'Not for this project', done: false, carried: { meetingId: other.meetingId, todoId: 5, title: 'Fake title' } },
    { id: 2, text: 'Their secret', done: false, carried: { meetingId: stranger.first.meetingId, todoId: 11 } },
    { id: 3, text: 'Send the release notes', done: false, carried: { meetingId: first.meetingId, todoId: 11, title: 'Lies' } },
  ]) }, cookie);
  const mine = await todosOf(app, cookie, live);
  assert.equal(mine[0].carried, undefined, 'a meeting of another project is not a source');
  assert.equal(mine[1].carried.deleted, true, 'another account\'s meeting is not visible, so it counts as gone');
  assert.equal(mine[2].carried.title, 'Sync week 1', 'the label comes from the server, not the client');
  assert.equal((await todosOf(app, cookie, other.meetingId))[0].carried_to, undefined);
  const theirs = JSON.parse((await app.request('GET', `/meeting/${stranger.first.meetingId}`, undefined, stranger.cookie)).body.meeting.todos);
  assert.equal(theirs.find(i => i.id === 11).carried_to, undefined);
});

test('the Last time panel offers chosen open to-dos with one Carry action, and the live list shows the label', () => {
  assert.match(html, /id="ltCarryBtn"[^>]*onclick="carryChosenTodos\(\)"/);
  assert.match(html, /carried from /i);
});

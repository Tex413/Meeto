'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const todos = () => [{ id: 11, text: 'Send the invoice', done: false, time: '10:00' }, { id: 12, text: 'Book the room, soon', done: false, time: '10:01' }];

test('ticking an item is saved and shows done in the meeting, the text export and the .ics export', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Planning', todos: todos() });

  const tick = await app.request('POST', '/todos/update', { meetingId, id: 11, index: 0, text: 'Send the invoice', done: true }, cookie);
  assert.equal(tick.status, 200, JSON.stringify(tick.body));

  const open = (await app.request('GET', '/todos/open', undefined, cookie)).body.items;
  assert.deepEqual(open.map(i => i.text), ['Book the room, soon'], 'a done item leaves the open list');

  const saved = JSON.parse((await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.todos);
  assert.equal(saved[0].done, true);
  assert.equal(saved[0].time, '10:00', 'the rest of the item is kept');
  assert.equal(saved[1].done, false);

  const text = await app.fetch(cookie)(`/meeting/${meetingId}/todos.txt`).then(r => r.text());
  assert.match(text, /COMPLETED:\r\n {2}\[x\] Send the invoice/);
  assert.match(text, /OPEN:\r\n {2}\[ \] Book the room, soon/);

  const ics = await app.fetch(cookie)(`/meeting/${meetingId}/todos.ics`).then(r => r.text());
  assert.match(ics, /SUMMARY:Send the invoice\r\nSTATUS:COMPLETED/);
  assert.match(ics, /SUMMARY:Book the room\\, soon\r\nSTATUS:NEEDS-ACTION/);
});

test('reopening an item puts it back, and it stays after reload', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: [{ id: 5, text: 'Done already', done: true }] });
  assert.equal((await app.request('GET', '/todos/open', undefined, cookie)).body.items.length, 0);
  const shown = (await app.request('GET', '/todos/open?done=1', undefined, cookie)).body.items;
  assert.equal(shown.length, 1);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 5, text: 'Done already', done: false }, cookie)).status, 200);
  assert.deepEqual((await app.request('GET', '/todos/open', undefined, cookie)).body.items.map(i => i.text), ['Done already']);
});

test('items without an id are found by position, and a stale text is refused', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: ['First thing', 'Second thing'] });
  const stale = await app.request('POST', '/todos/update', { meetingId, index: 1, text: 'Something else', done: true }, cookie);
  assert.equal(stale.status, 404);
  assert.match(stale.body.message, /Reload/);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, index: 1, text: 'Second thing', done: true }, cookie)).status, 200);
  const saved = JSON.parse((await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.todos);
  assert.deepEqual(saved, ['First thing', { text: 'Second thing', done: true }]);
});

test("nobody can change another account's items, and bad requests are refused", async t => {
  const app = await server(t);
  const mine = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  const { meetingId } = await seedMeeting(app, mine, { todos: todos() });
  const attempt = await app.request('POST', '/todos/update', { meetingId, id: 11, done: true }, other);
  assert.equal(attempt.status, 404);
  const saved = JSON.parse((await app.request('GET', `/meeting/${meetingId}`, undefined, mine)).body.meeting.todos);
  assert.equal(saved[0].done, false);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 11 }, mine)).status, 400);
  assert.equal((await app.request('POST', '/todos/update', '{not json', mine)).status, 400);
  assert.equal((await app.request('GET', `/meeting/${meetingId}/todos.ics`, undefined, other)).status, 404);
});

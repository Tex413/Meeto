'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const todo = (id, text, done = false) => ({ id, text, done, time: '10:00' });

test('Open to-dos lists unfinished items from all meetings, newest meeting first, each naming its meeting', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const older = await seedMeeting(app, cookie, { title: 'Older sync', todos: [todo(1, 'Book the room'), todo(2, 'Already done', true)] });
  const newer = await seedMeeting(app, cookie, { title: 'Newer sync', todos: [todo(3, 'Send the invoice')] });
  // started_at decides the order: make the first meeting clearly older.
  assert.equal(older.meetingId < newer.meetingId, true);

  const list = await app.request('GET', '/todos/open', undefined, cookie);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items.map(i => [i.meetingTitle, i.text]), [['Newer sync', 'Send the invoice'], ['Older sync', 'Book the room']]);
  assert.equal(list.body.items[0].meetingId, newer.meetingId);
  assert.ok(list.body.items.every(i => i.done === false && i.meetingStartedAt));

  const all = await app.request('GET', '/todos/open?done=1', undefined, cookie);
  assert.equal(all.body.items.length, 3);
});

test('another account never sees these items, and deleted meetings drop out', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const theirs = await app.register('theirs@example.invalid');
  const kept = await seedMeeting(app, mine, { title: 'Kept', todos: [todo(1, 'Mine to keep')] });
  const gone = await seedMeeting(app, mine, { title: 'Doomed', todos: [todo(2, 'Mine to lose')] });
  await seedMeeting(app, theirs, { title: 'Theirs', todos: [todo(3, 'Their secret task')] });

  const before = (await app.request('GET', '/todos/open', undefined, mine)).body.items.map(i => i.text).sort();
  assert.deepEqual(before, ['Mine to keep', 'Mine to lose']);
  assert.equal((await app.request('DELETE', `/meeting/${gone.meetingId}`, undefined, mine)).status, 200);
  const after = (await app.request('GET', '/todos/open?done=1', undefined, mine)).body.items;
  assert.deepEqual(after.map(i => i.text), ['Mine to keep']);
  assert.equal(after[0].meetingId, kept.meetingId);
  const theirList = (await app.request('GET', '/todos/open', undefined, theirs)).body.items;
  assert.deepEqual(theirList.map(i => i.text), ['Their secret task']);
});

test('signed out, the list is refused', async t => {
  const app = await server(t);
  assert.equal((await app.request('GET', '/todos/open')).status, 401);
  assert.equal((await app.request('POST', '/todos/update', { meetingId: 1, index: 0, done: true })).status, 401);
});

test('items saved as plain strings or without ids still list', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Legacy', todos: ['Call the vendor', { text: 'No id here', done: false }] });
  const items = (await app.request('GET', '/todos/open', undefined, cookie)).body.items;
  assert.deepEqual(items.map(i => i.text), ['Call the vendor', 'No id here']);
});

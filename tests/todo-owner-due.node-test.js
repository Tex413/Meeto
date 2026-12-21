'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const relogin = async app => (await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' })).headers.get('set-cookie').split(';')[0];
const todos = () => [{ id: 11, text: 'Send the quote', done: false }, { id: 12, text: 'Book the room', done: false }];
const saved = async (app, cookie, meetingId) => JSON.parse((await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.todos);

test('an owner and a due date set on a to-do survive reload and a server restart; clearing them removes them', async t => {
  const app = await server(t);
  let cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Planning', todos: todos() });

  const set = await app.request('POST', '/todos/update', { meetingId, id: 11, text: 'Send the quote', owner: '  Sam  Rivera ', due: '2026-12-18' }, cookie);
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.owner, 'Sam Rivera');
  assert.equal(set.body.due, '2026-12-18');

  let list = await saved(app, cookie, meetingId);
  assert.equal(list[0].owner, 'Sam Rivera');
  assert.equal(list[0].due, '2026-12-18');
  assert.equal(list[0].done, false, 'setting owner and date does not tick the item');
  assert.equal(list[1].owner, undefined, 'the other item is untouched');

  await app.restart();
  cookie = await relogin(app);
  list = await saved(app, cookie, meetingId);
  assert.equal(list[0].owner, 'Sam Rivera', 'still there after the server restarted on the same data folder');
  assert.equal(list[0].due, '2026-12-18');

  // Ticking keeps them, and the open list reports them.
  await app.request('POST', '/todos/update', { meetingId, id: 11, done: true }, cookie);
  list = await saved(app, cookie, meetingId);
  assert.equal(list[0].owner, 'Sam Rivera');
  const open = (await app.request('GET', '/todos/open?done=1&today=2026-12-01', undefined, cookie)).body.items;
  assert.deepEqual(open.map(i => [i.text, i.owner, i.due]), [['Book the room', '', ''], ['Send the quote', 'Sam Rivera', '2026-12-18']]);

  const cleared = await app.request('POST', '/todos/update', { meetingId, id: 11, owner: '', due: '' }, cookie);
  assert.equal(cleared.status, 200);
  await app.restart();
  cookie = await relogin(app);
  list = await saved(app, cookie, meetingId);
  assert.equal(list[0].owner, undefined);
  assert.equal(list[0].due, undefined);
  assert.equal(list[0].done, true);
});

test('only the owner can be changed, only the due date can be changed, and a to-do without an id is found by position', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: ['First thing', 'Second thing'] });
  assert.equal((await app.request('POST', '/todos/update', { meetingId, index: 1, text: 'Second thing', owner: 'Priya' }, cookie)).status, 200);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, index: 1, text: 'Second thing', due: '2027-01-05' }, cookie)).status, 200);
  assert.deepEqual(await saved(app, cookie, meetingId), ['First thing', { text: 'Second thing', done: false, owner: 'Priya', due: '2027-01-05' }]);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, index: 1, text: 'Stale text', owner: 'X' }, cookie)).status, 404);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, index: 1 }, cookie)).status, 400, 'nothing to change is refused');
});

test('a to-do added with only its text still works and carries no owner or date', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: [{ id: 1, text: 'Just text', done: false, time: '10:00' }] });
  const item = (await saved(app, cookie, meetingId))[0];
  assert.deepEqual(Object.keys(item).sort(), ['done', 'id', 'text', 'time']);
});

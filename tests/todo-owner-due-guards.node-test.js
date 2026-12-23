'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const start = () => [{ id: 11, text: 'Send the quote', done: false, owner: 'Sam', due: '2026-12-18' }];
const raw = async (app, cookie, meetingId) => (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.todos;

test('a due date that is not a real calendar date is refused with a clear message and nothing changes', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: start() });
  const before = await raw(app, cookie, meetingId);
  for (const bad of ['2026-02-30', 'next week', '2026-13-01', '18/12/2026', '2026-1-5', '2026-12-18T10:00', 5, {}]) {
    const r = await app.request('POST', '/todos/update', { meetingId, id: 11, due: bad }, cookie);
    assert.equal(r.status, 400, 'refused: ' + JSON.stringify(bad));
    assert.equal(r.body.error, 'bad_due');
    assert.match(r.body.message, /not a date MinutesBoss can use/);
    assert.match(r.body.message, /year-month-day/, 'says how to fix it');
  }
  assert.equal(await raw(app, cookie, meetingId), before, 'the saved to-do is unchanged');
  // Leap day is real in 2028 and not in 2027.
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 11, due: '2027-02-29' }, cookie)).status, 400);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 11, due: '2028-02-29' }, cookie)).status, 200);
});

test('an owner longer than 80 characters is refused the same way; exactly 80 is accepted', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: start() });
  const before = await raw(app, cookie, meetingId);
  const long = await app.request('POST', '/todos/update', { meetingId, id: 11, owner: 'x'.repeat(81) }, cookie);
  assert.equal(long.status, 400);
  assert.equal(long.body.error, 'owner_too_long');
  assert.match(long.body.message, /81 characters/);
  assert.match(long.body.message, /80 or fewer/);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 11, owner: 42 }, cookie)).status, 400);
  assert.equal(await raw(app, cookie, meetingId), before);
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 11, owner: 'y'.repeat(80) }, cookie)).status, 200);
});

test('a bad owner and a bad date together change nothing, even when the other field was fine', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: start() });
  const before = await raw(app, cookie, meetingId);
  const r = await app.request('POST', '/todos/update', { meetingId, id: 11, owner: 'Priya', due: '2026-02-30', done: true }, cookie);
  assert.equal(r.status, 400);
  assert.equal(await raw(app, cookie, meetingId), before);
});

test("the live page's save drops a bad owner or date instead of storing it", async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: [] });
  const sent = [{ id: 1, text: 'A', done: false, owner: 'z'.repeat(200), due: '2026-02-30' }, { id: 2, text: 'B', done: false, owner: 'Ok', due: 'tomorrow' }, { id: 3, text: 'C', done: false, owner: 'Fine', due: '2026-05-01' }];
  assert.equal((await app.request('POST', '/meeting/todos', { id: meetingId, todos: JSON.stringify(sent) }, cookie)).status, 200);
  const list = JSON.parse(await raw(app, cookie, meetingId));
  assert.deepEqual(list, [{ id: 1, text: 'A', done: false }, { id: 2, text: 'B', done: false, owner: 'Ok' }, { id: 3, text: 'C', done: false, owner: 'Fine', due: '2026-05-01' }]);
});

test("nobody can set an owner or date on another account's to-do", async t => {
  const app = await server(t);
  const mine = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  const { meetingId } = await seedMeeting(app, mine, { todos: start() });
  assert.equal((await app.request('POST', '/todos/update', { meetingId, id: 11, owner: 'Mallory' }, other)).status, 404);
});

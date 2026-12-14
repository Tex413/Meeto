'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { buildAccount, download, restore } = require('./fixtures/backup');

test('restoring the same file twice adds nothing the second time and says so', async t => {
  const first = await server(t);
  const file = await download(first, (await buildAccount(first)).cookie);
  const second = await server(t);
  const cookie = await second.register('new@example.invalid');
  assert.equal((await restore(second, cookie, file)).body.added, 3);
  const again = await restore(second, cookie, file);
  assert.equal(again.status, 200);
  assert.equal(again.body.added, 0);
  assert.equal(again.body.skipped, 3);
  assert.match(again.body.message, /Nothing new to add: all 3 meetings in this file are already in History/);
  const list = (await second.request('GET', '/meetings', undefined, cookie)).body;
  assert.equal(list.length, 3);
  assert.equal((await second.request('GET', '/projects', undefined, cookie)).body.projects.length, 2);
  const review = list.find(m => m.title === 'Release review');
  assert.equal(JSON.parse((await second.request('GET', `/meeting/${review.id}`, undefined, cookie)).body.meeting.todos).length, 2);
});

test('a file that overlaps History adds only the meetings that are missing', async t => {
  const app = await server(t);
  const mine = await buildAccount(app);
  const file = await download(app, mine.cookie);
  assert.equal((await app.request('DELETE', `/meeting/${mine.c.meetingId}`, undefined, mine.cookie)).status, 200);
  const r = await restore(app, mine.cookie, file);
  assert.equal(r.body.added, 1);
  assert.equal(r.body.skipped, 2);
  assert.match(r.body.message, /Added 1 meeting; 2 were already in History/);
  const titles = (await app.request('GET', '/meetings', undefined, mine.cookie)).body.map(m => m.title).sort();
  assert.deepEqual(titles, ['Release review', 'Second meeting', 'Third meeting']);
});

test('a renamed meeting is still recognised, and a repeated meeting inside one file is added once', async t => {
  const app = await server(t);
  const mine = await buildAccount(app);
  const file = JSON.parse(await download(app, mine.cookie));
  await app.request('POST', `/meeting/${mine.b.meetingId}/rename`, { title: 'Renamed locally' }, mine.cookie);
  assert.equal((await restore(app, mine.cookie, file)).body.added, 0);
  const other = await server(t);
  const cookie = await other.register('x@example.invalid');
  file.meetings.push(file.meetings[0]);
  file.meeting_count = file.meetings.length;
  const r = await restore(other, cookie, file);
  assert.equal(r.body.added, 3);
  assert.equal(r.body.skipped, 1);
});

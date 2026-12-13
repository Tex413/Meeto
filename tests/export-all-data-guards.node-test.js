'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');


test('the download needs sign-in', async t => {
  const app = await server(t);
  assert.equal((await app.request('GET', '/export/all.json')).status, 401);
  assert.equal((await app.request('GET', '/export/all.json', undefined, 'meeteor_session=forged')).status, 401);
});

test('a customer gets only their own meetings, never another customer\'s', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const other = await app.register('other@example.invalid');
  await seedMeeting(app, mine, { title: 'My meeting', cards: [{ tag: 'general', title: 'My card', body: 'mine' }] });
  await seedMeeting(app, other, { title: 'Their meeting', cards: [{ tag: 'general', title: 'Their card', body: 'theirs' }] });
  await app.request('POST', '/projects', { name: 'Their project' }, other);
  const text = await (await app.fetch(mine)('/export/all.json')).text();
  const data = JSON.parse(text);
  assert.deepEqual(data.meetings.map(m => m.title), ['My meeting']);
  assert.doesNotMatch(text, /Their|other@example|theirs/);
  assert.deepEqual(data.projects, []);
});

test('a customer with no meetings gets a valid, empty file', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const response = await app.fetch(cookie)('/export/all.json');
  assert.equal(response.status, 200);
  const data = JSON.parse(await response.text());
  assert.equal(data.meeting_count, 0);
  assert.deepEqual(data.meetings, []);
  assert.deepEqual(data.projects, []);
});

test('titles with quotes, line breaks, emoji, markup and separators come back exactly and the file name stays safe', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const titles = ['He said "hi"\nsecond line', '日本語 🚀 \u2028 sep', '<script>alert(1)</script>', 'C:\\temp\\x,y;z', "O'Brien; DROP TABLE meetings;--", 'tab\there'];
  for (const title of titles) await seedMeeting(app, cookie, { title, cards: [{ tag: 'general', title, body: title }] });
  const response = await app.fetch(cookie)('/export/all.json');
  assert.doesNotMatch(response.headers.get('content-disposition'), /[\r\n]/);
  const data = JSON.parse(await response.text());
  const got = data.meetings.map(m => m.title);
  for (const title of titles) assert.ok(got.includes(title), 'missing ' + JSON.stringify(title));
  assert.ok(data.meetings.every(m => m.cards.length === 1 && m.cards[0].body === m.title));
});

test('a very large number of meetings is exported complete and in a sensible time', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const count = 400;
  for (let start = 0; start < count; start += 20) {
    await Promise.all(Array.from({ length: Math.min(20, count - start) }, (_, i) => app.request('POST', '/meeting/start', { title: 'Bulk ' + (start + i) }, cookie)));
  }
  const began = Date.now();
  const response = await app.fetch(cookie)('/export/all.json');
  const data = JSON.parse(await response.text());
  assert.equal(response.status, 200);
  assert.equal(data.meeting_count, count);
  assert.equal(new Set(data.meetings.map(m => m.title)).size, count);
  assert.ok(Date.now() - began < 10000, 'took ' + (Date.now() - began) + 'ms');
});

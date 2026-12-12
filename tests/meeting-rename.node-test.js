'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

test('renaming shows the new title in the list, search, recap file name and ask sources', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Untitled call', transcript: 'We talked about the pricing plan today and agreed to keep the starter plan at nine dollars for the whole year.' });
  const renamed = await app.request('POST', `/meeting/${meetingId}/rename`, { title: '  Pricing   kickoff  ' }, cookie);
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.title, 'Pricing kickoff', 'trimmed and spaces collapsed');

  const list = await app.request('GET', '/meetings', undefined, cookie);
  assert.equal(list.body[0].title, 'Pricing kickoff');
  const search = await app.request('GET', '/meetings/search?q=kickoff', undefined, cookie);
  assert.equal(search.body.results[0].title, 'Pricing kickoff');
  assert.equal(search.body.results[0].snippet.field, 'Title');
  assert.equal((await app.request('GET', '/meetings/search?q=Untitled', undefined, cookie)).body.results.length, 0, 'the old title is gone');

  const recap = await app.fetch(cookie)(`/meeting/${meetingId}/recap.md`);
  assert.match(recap.headers.get('content-disposition'), /Pricing kickoff - recap\.md/);
  assert.match(await recap.text(), /^# Pricing kickoff/);
  const transcript = await app.fetch(cookie)(`/meeting/${meetingId}/transcript.txt`);
  assert.match(transcript.headers.get('content-disposition'), /Pricing kickoff\.txt/);

  const asked = await app.request('POST', '/meetings/ask', { question: 'what did we decide about the pricing plan?' }, cookie);
  assert.equal(asked.status, 200);
  assert.deepEqual(asked.body.sources.map(s => s.title), ['Pricing kickoff']);
});

test('the new title survives a restart of the server', async t => {
  const first = await server(t);
  const cookie = await first.register();
  const { meetingId } = await seedMeeting(first, cookie, { title: 'Before' });
  assert.equal((await first.request('POST', `/meeting/${meetingId}/rename`, { title: 'After the restart' }, cookie)).status, 200);
  await first.restart();
  const login = await first.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' });
  assert.equal(login.status, 200);
  const list = await first.request('GET', '/meetings', undefined, login.headers.get('set-cookie').split(';')[0]);
  assert.equal(list.body[0].title, 'After the restart');
});

test('empty and over-long titles are refused with a clear message and change nothing', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Keep me' });
  const empty = await app.request('POST', `/meeting/${meetingId}/rename`, { title: '   ' }, cookie);
  assert.equal(empty.status, 400);
  assert.match(empty.body.message, /cannot be empty/);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/rename`, {}, cookie)).status, 400);
  const long = await app.request('POST', `/meeting/${meetingId}/rename`, { title: 'x'.repeat(121) }, cookie);
  assert.equal(long.status, 400);
  assert.match(long.body.message, /too long.*120 characters/);
  assert.equal((await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.title, 'Keep me');
  assert.equal((await app.request('POST', `/meeting/${meetingId}/rename`, { title: 'y'.repeat(120) }, cookie)).status, 200);
});

test('another account cannot rename the meeting, and signed out is refused', async t => {
  const app = await server(t);
  const owner = await app.register('owner@example.invalid');
  const other = await app.register('other@example.invalid');
  const { meetingId } = await seedMeeting(app, owner, { title: 'Private title' });
  assert.equal((await app.request('POST', `/meeting/${meetingId}/rename`, { title: 'Hijacked' }, other)).status, 404);
  assert.equal((await app.request('GET', `/meeting/${meetingId}`, undefined, owner)).body.meeting.title, 'Private title');
  assert.equal((await app.request('POST', `/meeting/${meetingId}/rename`, { title: 'x' })).status, 401);
});

test('the History screen has a labelled Rename control wired to the rename route', async () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="histRenameBtn"[^>]*>[^<]*<i[^>]*><\/i> Rename/);
  assert.match(html, /function startRenameMeeting\(/);
  assert.match(html, /'\/rename'/);
});

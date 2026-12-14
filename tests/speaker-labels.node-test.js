'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, LONG_TRANSCRIPT } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const TURNS = [
  { who: 'me', text: 'We reviewed the release plan today.', time: '10:00:01' },
  { who: 'others', text: 'Alex will send the release notes by Friday.', time: '10:00:20' },
  { who: 'others', text: 'Jamie will schedule the customer review next week.', time: '10:00:40' },
  { who: 'me', text: 'Nothing else was settled.', time: '10:01:00' },
];
async function named(t) {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { turns: TURNS });
  return { app, cookie, meetingId };
}

test('a saved meeting keeps its speaker lines and starts with no names', async t => {
  const { app, cookie, meetingId } = await named(t);
  const d = (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting;
  assert.equal(d.turn_list.length, 4);
  assert.deepEqual(d.turn_list.map(x => x.who), ['me', 'others', 'others', 'me']);
  assert.deepEqual(d.speakers, { me: '', others: '', lines: {} });
});

test('Me and Others can be renamed, one line can have its own name, and the names are kept after a restart', async t => {
  const { app, cookie, meetingId } = await named(t);
  const saved = await app.request('POST', `/meeting/${meetingId}/speakers`, { me: 'Dana', others: 'Client', lines: { 2: 'Jamie' } }, cookie);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.speakers, { me: 'Dana', others: 'Client', lines: { 2: 'Jamie' } });
  await app.restart();
  const login = await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' });
  const again = login.headers.get('set-cookie').split(';')[0];
  const d = (await app.request('GET', `/meeting/${meetingId}`, undefined, again)).body.meeting;
  assert.deepEqual(d.speakers, { me: 'Dana', others: 'Client', lines: { 2: 'Jamie' } });
});

test('empty names put the defaults back, and bad names are refused with a sentence that says what to do', async t => {
  const { app, cookie, meetingId } = await named(t);
  await app.request('POST', `/meeting/${meetingId}/speakers`, { me: 'Dana', others: '', lines: {} }, cookie);
  const cleared = await app.request('POST', `/meeting/${meetingId}/speakers`, { me: '', others: '', lines: {} }, cookie);
  assert.deepEqual(cleared.body.speakers, { me: '', others: '', lines: {} });
  const long = await app.request('POST', `/meeting/${meetingId}/speakers`, { me: 'x'.repeat(41), others: '', lines: {} }, cookie);
  assert.equal(long.status, 400);
  assert.equal(long.body.error, 'name_too_long');
  assert.match(long.body.message, /40 characters/);
  const missing = await app.request('POST', `/meeting/${meetingId}/speakers`, { me: '', others: '', lines: { 9: 'Ghost' } }, cookie);
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'line_not_found');
});

test("another account cannot name a meeting's speakers, and a meeting without speaker lines says so", async t => {
  const { app, cookie, meetingId } = await named(t);
  const other = await app.register('other@example.invalid');
  assert.equal((await app.request('POST', `/meeting/${meetingId}/speakers`, { me: 'Eve' }, other)).status, 404);
  const plain = await seedMeeting(app, cookie, { title: 'Old style', transcript: LONG_TRANSCRIPT });
  const res = await app.request('POST', `/meeting/${plain.meetingId}/speakers`, { me: 'Dana' }, cookie);
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'no_speaker_lines');
});

test('History has the speaker editor: Me and Others boxes, Save names, and a pencil on each line, with a plain statement that voices are not recognised', () => {
  assert.match(html, /id="spkMe"/);
  assert.match(html, /id="spkOthers"/);
  assert.match(html, /id="spkSaveBtn"/);
  assert.match(html, /function editSpeakerLine\(/);
  assert.match(html, /fetch\('\/meeting\/' \+ id \+ '\/speakers'/);
  assert.match(html, /cannot tell people apart by voice, so you type the names/);
});

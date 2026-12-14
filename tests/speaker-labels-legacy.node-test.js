'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey, LONG_TRANSCRIPT } = require('./fixtures/meetings');

test('a meeting saved before speaker lines and card state opens, exports and gets a recap without error', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  // Saved the way the earlier version did: transcript only, no turns, no names.
  const { meetingId } = await seedMeeting(app, cookie, { cards: [{ tag: 'general', title: 'Old card', body: 'From before.' }] });
  const open = await app.request('GET', `/meeting/${meetingId}`, undefined, cookie);
  assert.equal(open.status, 200);
  assert.deepEqual(open.body.meeting.turn_list, []);
  assert.deepEqual(open.body.meeting.speakers, { me: '', others: '', lines: {} });
  assert.equal(open.body.cards.length, 1);
  const text = await app.fetch(cookie)(`/meeting/${meetingId}/transcript.txt`).then(r => r.text());
  assert.ok(text.includes(LONG_TRANSCRIPT));
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  const all = await app.request('GET', '/export/all.json', undefined, cookie);
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.meetings[0].speaker_lines, []);
  assert.deepEqual(all.body.meetings[0].speaker_names, { me: '', others: '', lines: {} });
  assert.equal((await app.request('GET', '/meetings', undefined, cookie)).status, 200);
});

test('corrupt stored speaker data is ignored instead of breaking the meeting', async t => {
  const tools = require('../meeting-tools');
  assert.deepEqual(tools.parseTurns('not json'), []);
  assert.deepEqual(tools.parseSpeakerNames('{{'), { me: '', others: '', lines: {} });
  assert.equal(tools.namedTranscript({ transcript: 'plain', turns: '[', speaker_names: '{"me":"Dana"}' }), 'plain');
  assert.equal(tools.namedTranscript({ transcript: 'plain' }), 'plain');
});

test('the History screen tells the customer plainly when an older meeting has no speaker lines', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /saved without separate speaker lines, so its speakers cannot be named/);
});

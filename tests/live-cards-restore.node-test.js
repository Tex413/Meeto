'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

async function liveMeeting(app, cookie, title, cards) {
  const started = await app.request('POST', '/meeting/start', { title }, cookie);
  assert.equal(started.status, 200);
  const saved = await app.request('POST', '/card/save', { meetingId: started.body.id, cards }, cookie);
  assert.equal(saved.status, 200);
  return { id: started.body.id, ids: saved.body.ids };
}

test('an unfinished meeting comes back with its cards, with pins kept and deleted cards left out', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const live = await liveMeeting(app, cookie, 'Pricing call', [
    { tag: 'technical', title: 'Tier limits', body: 'Three tiers.' },
    { tag: 'general', title: 'Discount rule', body: 'Ten percent.' },
    { tag: 'general', title: 'Wrong card', body: 'Remove me.' }]);
  assert.equal((await app.request('POST', '/card/update', { id: live.ids[1], pinned: true }, cookie)).status, 200);
  assert.equal((await app.request('POST', '/card/update', { id: live.ids[2], deleted: true }, cookie)).status, 200);
  await app.request('POST', '/meeting/update', { id: live.id, transcript: 'We talked about tiers.', wordCount: 4, totalCards: 3,
    turns: [{ who: 'me', text: 'We talked about tiers.', time: '10:00:00' }] }, cookie);

  const back = await app.request('GET', '/meetings/live', undefined, cookie);
  assert.equal(back.status, 200);
  assert.equal(back.body.meeting.id, live.id);
  assert.equal(back.body.meeting.title, 'Pricing call');
  assert.equal(back.body.meeting.transcript, 'We talked about tiers.');
  assert.deepEqual(back.body.cards.map(c => c.title), ['Tier limits', 'Discount rule']);
  assert.deepEqual(back.body.cards.map(c => c.pinned), [false, true]);
  assert.equal(back.body.cards[0].id, live.ids[0], 'a card keeps its id so pin and delete still save after the reload');
});

test('the cards survive a server restart too (the app was closed)', async t => {
  const app = await server(t);
  let cookie = await app.register();
  const live = await liveMeeting(app, cookie, 'Crash test', [{ tag: 'general', title: 'Kept', body: 'Still here.' }]);
  await app.restart();
  const login = await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' });
  cookie = login.headers.get('set-cookie').split(';')[0];
  const back = await app.request('GET', '/meetings/live', undefined, cookie);
  assert.equal(back.body.meeting.id, live.id);
  assert.deepEqual(back.body.cards.map(c => c.title), ['Kept']);
});

test('a finished meeting is never brought back, and nothing is returned when no meeting is open', async t => {
  const app = await server(t);
  const cookie = await app.register();
  assert.deepEqual((await app.request('GET', '/meetings/live', undefined, cookie)).body, { meeting: null });
  await seedMeeting(app, cookie, { title: 'Done', cards: [{ tag: 'general', title: 'Old card', body: 'x' }] });
  assert.deepEqual((await app.request('GET', '/meetings/live', undefined, cookie)).body, { meeting: null });
  const live = await liveMeeting(app, cookie, 'Open one', [{ tag: 'general', title: 'Open card', body: 'y' }]);
  const back = (await app.request('GET', '/meetings/live', undefined, cookie)).body;
  assert.equal(back.meeting.id, live.id);
  assert.deepEqual(back.cards.map(c => c.title), ['Open card'], 'cards of the finished meeting are not mixed in');
  assert.equal((await app.request('POST', '/meeting/end', { id: live.id, transcript: '', wordCount: 0, totalCards: 1 }, cookie)).status, 200);
  assert.deepEqual((await app.request('GET', '/meetings/live', undefined, cookie)).body, { meeting: null });
});

test("only the newest unfinished meeting of the account is restored, and never another account's", async t => {
  const app = await server(t);
  const cookie = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  await liveMeeting(app, cookie, 'Older abandoned', [{ tag: 'general', title: 'Older card', body: 'a' }]);
  const newer = await liveMeeting(app, cookie, 'Newer', [{ tag: 'general', title: 'Newer card', body: 'b' }]);
  await liveMeeting(app, other, 'Theirs', [{ tag: 'general', title: 'Their card', body: 'c' }]);
  const mine = (await app.request('GET', '/meetings/live', undefined, cookie)).body;
  assert.equal(mine.meeting.id, newer.id);
  assert.deepEqual(mine.cards.map(c => c.title), ['Newer card']);
  const theirs = (await app.request('GET', '/meetings/live', undefined, other)).body;
  assert.deepEqual(theirs.cards.map(c => c.title), ['Their card']);
  assert.notEqual((await app.request('GET', '/meetings/live')).status, 200, 'signed-out callers get no cards');
});

test('the live page restores the meeting on load, before it looks for interrupted meetings, and keeps saving to it', () => {
  assert.match(html, /async function restoreLiveMeeting\(\)/);
  const init = html.slice(html.indexOf('async function init()'));
  assert.ok(init.indexOf('await restoreLiveMeeting()') > 0 && init.indexOf('await restoreLiveMeeting()') < init.indexOf('checkInterruptedMeetings()'));
  const body = html.slice(html.indexOf('async function restoreLiveMeeting()'), html.indexOf('async function autoSave()'));
  assert.match(body, /currentMeetingId = m\.id/);
  assert.match(body, /dataset\.cardId = c\.id/);
  assert.match(body, /autoSaveTimer = setInterval\(autoSave/);
  assert.match(body, /fetch\('\/meetings\/live'\)/);
  assert.match(html, /id="restoredNote"/);
});

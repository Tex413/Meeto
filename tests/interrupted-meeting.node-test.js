'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey, LONG_TRANSCRIPT } = require('./fixtures/meetings');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));   // the harness treats 6 seconds without a save as interrupted

async function startAndAutosave(app, cookie, title, transcript) {
  const started = await app.request('POST', '/meeting/start', { title }, cookie);
  assert.equal(started.status, 200);
  const id = started.body.id;
  assert.equal((await app.request('POST', '/meeting/update', { id, transcript, wordCount: transcript.split(/\s+/).length, totalCards: 0 }, cookie)).status, 200);
  return id;
}

test('a meeting that was never ended is shown as Interrupted with the text saved at the last autosave', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await startAndAutosave(app, cookie, 'Crashed call', 'We were halfway through the budget when the laptop died');
  await pause(6500);
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  assert.equal(list[0].interrupted, true);
  assert.equal(list[0].ended_at, null);
  const detail = (await app.request('GET', `/meeting/${id}`, undefined, cookie)).body;
  assert.equal(detail.meeting.interrupted, true);
  assert.match(detail.meeting.transcript, /halfway through the budget/);
  const search = (await app.request('GET', '/meetings/search?q=budget', undefined, cookie)).body.results[0];
  assert.equal(search.interrupted, true);
  const recap = await app.fetch(cookie)(`/meeting/${id}/recap.md`);
  assert.match(await recap.text(), /interrupted/i);
});

test('a normally ended meeting and a meeting still saving are not called interrupted', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Properly ended' });
  const live = await startAndAutosave(app, cookie, 'Still running', 'We are still talking in another tab right now');
  for (let i = 0; i < 6; i++) {   // the live page saves every 15 seconds; here every half second for 3 seconds
    await pause(500);
    await app.request('POST', '/meeting/update', { id: live, transcript: 'We are still talking in another tab right now ' + i, wordCount: 9, totalCards: 0 }, cookie);
  }
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  assert.deepEqual(list.map(m => [m.title, m.interrupted]).sort(), [['Properly ended', false], ['Still running', false]]);
  const refused = await app.request('POST', `/meeting/${live}/finish`, {}, cookie);
  assert.equal(refused.status, 409, 'a running meeting cannot be finished from History');
  assert.match(refused.body.message, /still looks like it is running/);
});

test('finishing stamps an end time at the last autosave and the meeting then behaves like any ended meeting', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const id = await startAndAutosave(app, cookie, 'Cut short', LONG_TRANSCRIPT);
  await pause(6500);
  const finished = await app.request('POST', `/meeting/${id}/finish`, {}, cookie);
  assert.equal(finished.status, 200);
  assert.ok(finished.body.ended_at);
  const meeting = (await app.request('GET', `/meeting/${id}`, undefined, cookie)).body.meeting;
  assert.equal(meeting.ended_at, finished.body.ended_at);
  assert.equal(meeting.interrupted, false);
  assert.ok(Date.parse(meeting.ended_at) >= Date.parse(meeting.started_at));
  assert.equal((await app.request('GET', '/meetings', undefined, cookie)).body[0].interrupted, false);
  // recap, export and ask all work now
  const summarized = await app.request('POST', `/meeting/${id}/summarize`, {}, cookie);
  assert.equal(summarized.status, 200, JSON.stringify(summarized.body));
  assert.equal((await app.fetch(cookie)(`/meeting/${id}/transcript.txt`)).status, 200);
  const recap = await (await app.fetch(cookie)(`/meeting/${id}/recap.md`)).text();
  assert.doesNotMatch(recap, /interrupted/i);
  const asked = await app.request('POST', '/meetings/ask', { question: 'who will send the release notes?' }, cookie);
  assert.equal(asked.status, 200);
  assert.equal(asked.body.sources[0].id, id);
  // finishing twice changes nothing, and a late autosave from a stale tab cannot reopen it
  assert.equal((await app.request('POST', `/meeting/${id}/finish`, {}, cookie)).body.already_ended, true);
  await app.request('POST', '/meeting/update', { id, transcript: 'late', wordCount: 1, totalCards: 0 }, cookie);
  assert.match((await app.request('GET', `/meeting/${id}`, undefined, cookie)).body.meeting.transcript, /release plan/);
});

test('another account cannot finish a meeting, and an interrupted meeting survives a server restart as interrupted', async t => {
  const app = await server(t);
  const owner = await app.register('owner@example.invalid');
  const other = await app.register('other@example.invalid');
  const id = await startAndAutosave(app, owner, 'Mine', 'Saved before the crash happened to us');
  await pause(6500);
  assert.equal((await app.request('POST', `/meeting/${id}/finish`, {}, other)).status, 404);
  await app.restart();
  const login = await app.request('POST', '/auth/login', { email: 'owner@example.invalid', password: 'flow-password' });
  const again = login.headers.get('set-cookie').split(';')[0];
  const item = (await app.request('GET', '/meetings', undefined, again)).body[0];
  assert.equal(item.interrupted, true);
  assert.equal(item.title, 'Mine');
});

test('History shows an Interrupted badge, the explanation and a one-click Finish button', async () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /badge-interrupted[^`]*Interrupted/);
  assert.match(html, /id="histFinishBtn"[^>]*>\s*<i[^>]*><\/i> Finish this meeting/);
  assert.match(html, /This meeting was never ended: the app was closed or crashed/);
  assert.match(html, /function finishInterruptedMeeting\(/);
});

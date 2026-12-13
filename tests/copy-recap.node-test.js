'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

async function finished(app, cookie) {
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Release review', todos: [
    { id: 1, text: 'Send the release notes', done: false, owner: 'Alex', due: '2026-12-18' },
    { id: 2, text: 'Book the venue', done: true }] });
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  return meetingId;
}

function page(app, cookie, meetingId, clipboard, hasRecap = true) {
  const copied = [];
  const navigator = { clipboard: clipboard || { writeText: async text => { copied.push(text); } } };
  const ui = browserFunctions(['copyRecap'], { fetch: app.fetch(cookie), navigator, currentHistMeetingId: meetingId, histHasRecap: hasRecap });
  return { ui, copied, note: ui.document.getElementById('histCopyNote') };
}

test('the recap text has title, date, summary and to-dos with owner and due date, with no Markdown marks', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await finished(app, cookie);
  const response = await app.request('GET', `/meeting/${id}/recap.txt`, undefined, cookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/plain/);
  assert.match(response.body, /^Release review\nDate: \d{4}-\d{2}-\d{2}\n\nSummary\nThe team reviewed the release plan/);
  assert.match(response.body, /Decisions\n- Alex will send the release notes by Friday\./);
  assert.match(response.body, /\[ \] Send the release notes \(owner: Alex, due: 2026-12-18\)/);
  assert.match(response.body, /\[x\] Book the venue/);
  assert.doesNotMatch(response.body, /[#*_]{2}/);
});

test('Copy recap puts that text on the clipboard and says it copied', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await finished(app, cookie);
  const { ui, copied, note } = page(app, cookie, id);
  await ui.context.copyRecap();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /^Release review\n/);
  assert.match(note.textContent, /Recap copied\. Paste it into your email\./);
  assert.match(note.className, /ok/);
});

test('a meeting with no recap says so instead of copying nothing', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'No recap yet' });
  const response = await app.request('GET', `/meeting/${meetingId}/recap.txt`, undefined, cookie);
  assert.equal(response.status, 409);
  const { ui, copied, note } = page(app, cookie, meetingId, undefined, false);
  await ui.context.copyRecap();
  assert.deepEqual(copied, []);
  assert.match(note.textContent, /no recap to copy yet\. Press Summarize first/);
  assert.match(note.className, /error/);
});

test('a blank saved recap counts as empty', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const meetingTools = require('../meeting-tools');
  assert.equal(meetingTools.recapEmailText({ title: 'x', summary: JSON.stringify({ summary: '   ', decisions: [] }) }), null);
  assert.equal(meetingTools.recapEmailText({ title: 'x', summary: 'not json' }), null);
  assert.equal((await app.request('GET', '/meeting/999/recap.txt', undefined, cookie)).status, 404);
});

test('when the browser refuses to copy, the customer is told and pointed to the download', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await finished(app, cookie);
  const { ui, note } = page(app, cookie, id, { writeText: async () => { throw new Error('denied'); } });
  await ui.context.copyRecap();
  assert.match(note.textContent, /blocked copying\. Use Download recap/);
  assert.match(note.className, /error/);
});

test('the recap text needs sign-in and the owner\'s meeting', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const other = await app.register('other@example.invalid');
  const id = await finished(app, mine);
  assert.equal((await app.request('GET', `/meeting/${id}/recap.txt`)).status, 401);
  assert.equal((await app.request('GET', `/meeting/${id}/recap.txt`, undefined, other)).status, 404);
});

test('History has a labelled Copy recap button beside Summarize', () => {
  assert.match(html, /id="histCopyRecapBtn" onclick="copyRecap\(\)"[^>]*><i class="ti ti-copy" aria-hidden="true"><\/i> Copy recap<\/button>/);
});

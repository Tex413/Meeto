'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const FUNCTIONS = ['fuEl', 'closeFollowUp', 'fuSay', 'showFollowUp', 'draftFollowUp', 'followUpText', 'writeClipboard', 'copyFollowUp', 'mailtoFor', 'openFollowUpMail'];

function page(app, cookie, meetingId, extra = {}) {
  const copied = [];
  const window = { location: { href: '' } };
  const navigator = { clipboard: { writeText: async text => { copied.push(text); } } };
  const ui = browserFunctions(FUNCTIONS, { fetch: app.fetch(cookie), navigator, window, currentHistMeetingId: meetingId, FU_MAIL_LIMIT: 1800, ...extra });
  const el = name => ui.document.getElementById(name);
  el('histFollowUpBtn').style = {};
  return { ui, copied, window, el };
}

async function ready(t) {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Release review', todos: [{ id: 1, text: 'Send the release notes', done: false, owner: 'Alex', due: '2026-12-18' }] });
  return { app, cookie, meetingId };
}

test('the editor is a real, editable text box with Copy and Open in mail program', () => {
  const box = html.slice(html.indexOf('id="histFuBox"'), html.indexOf('id="histFuNote"'));
  assert.match(box, /<textarea id="histFuBody"(?![^>]*readonly)/);
  assert.match(box, /<input type="text" id="histFuSubject"(?![^>]*readonly)/);
  assert.match(box, /Copy<\/button>/);
  assert.match(box, /Open in mail program<\/button>/);
  assert.match(box, /does not send the email/);
});

test('Draft follow-up email fills the editor; Copy puts the edited subject and message on the clipboard', async t => {
  const { app, cookie, meetingId } = await ready(t);
  const { ui, copied, el } = page(app, cookie, meetingId);
  await ui.context.draftFollowUp('meeting');
  assert.match(el('histFuSubject').value, /Release review/);
  assert.match(el('histFuBody').value, /- Send the release notes \(owner: Alex, due: 2026-12-18\)/);
  assert.equal(el('histFuBox').hidden, false);
  assert.match(el('histFuWho').textContent, /Written by your AI/);
  el('histFuBody').value += '\nP.S. Edited by hand.';
  await ui.context.copyFollowUp('hist');
  assert.equal(copied.length, 1);
  assert.match(copied[0], /^Subject: Follow-up: Release review\n\nHi all,/);
  assert.match(copied[0], /Edited by hand\./);
  assert.match(el('histFuNote').textContent, /Email copied/);
});

test('Open in mail program builds a mailto link with the edited subject and body', async t => {
  const { app, cookie, meetingId } = await ready(t);
  const { ui, window, el } = page(app, cookie, meetingId);
  await ui.context.draftFollowUp('meeting');
  el('histFuSubject').value = 'My own subject & more';
  await ui.context.openFollowUpMail('hist');
  assert.match(window.location.href, /^mailto:\?subject=My%20own%20subject%20%26%20more&body=Hi%20all%2C/);
  assert.match(decodeURIComponent(window.location.href), /owner: Alex, due: 2026-12-18/);
  assert.doesNotMatch(el('histFuNote').textContent, /full text was copied/);
});

test('a very long body is cut at a line end in the mailto link and the full text is copied instead', async t => {
  const { app, cookie, meetingId } = await ready(t);
  const { ui, copied, window, el } = page(app, cookie, meetingId);
  await ui.context.draftFollowUp('meeting');
  const long = Array.from({ length: 120 }, (_, i) => 'Line number ' + i + ' of a very long follow-up message.').join('\n');
  el('histFuBody').value = long;
  await ui.context.openFollowUpMail('hist');
  assert.ok(window.location.href.length <= 1800, 'link stays within the limit: ' + window.location.href.length);
  const body = decodeURIComponent(window.location.href.split('&body=')[1]);
  assert.match(body, /Shortened: the full text was copied/);
  assert.doesNotMatch(body, /Line number 119/);
  assert.match(body, /Line number 0 of a very long follow-up message\.\n/);
  assert.equal(copied.length, 1);
  assert.match(copied[0], /Line number 119 of a very long follow-up message\./, 'the whole text went to the clipboard');
  assert.match(el('histFuNote').textContent, /shortened version.*full text was copied/);
});

test('with no key the editor shows the local draft and says what to fix', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Release review', todos: [{ id: 1, text: 'Send the release notes', done: false }] });
  const { ui, el } = page(app, cookie, meetingId);
  await ui.context.draftFollowUp('meeting');
  assert.match(el('histFuNote').textContent, /Settings/);
  assert.match(el('histFuNote').className, /warn/);
  assert.match(el('histFuBody').value, /- Send the release notes/);
  assert.match(el('histFuWho').textContent, /without AI/);
});

test('copying or opening mail with an empty editor says so instead of doing nothing', async t => {
  const { app, cookie, meetingId } = await ready(t);
  const { ui, copied, window, el } = page(app, cookie, meetingId);
  await ui.context.copyFollowUp('hist');
  await ui.context.openFollowUpMail('hist');
  assert.deepEqual(copied, []);
  assert.equal(window.location.href, '');
  assert.match(el('histFuNote').textContent, /no text to send yet/);
});

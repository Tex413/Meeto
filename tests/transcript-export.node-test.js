'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey, LONG_TRANSCRIPT } = require('./fixtures/meetings');

async function download(app, cookie, meetingId) {
  const response = await app.fetch(cookie)(`/meeting/${meetingId}/transcript.txt`);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

test('the download is a text file named after the meeting with title, date and transcript', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Release review' });
  const file = await download(app, cookie, meetingId);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-type'), /^text\/plain/);
  assert.match(file.headers.get('content-disposition'), /^attachment; filename="Release review\.txt"/);
  const lines = file.text.split('\r\n');
  assert.equal(lines[0], 'Release review');
  assert.match(file.text, /Date: \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  assert.ok(file.text.includes(LONG_TRANSCRIPT), 'the full transcript is included');
  assert.doesNotMatch(file.text, /RECAP/, 'no recap section when there is none');
});

test('the recap is included once the meeting has one', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  const file = await download(app, cookie, meetingId);
  assert.match(file.text, /RECAP\r\n=====\r\nThe team reviewed the release plan/);
  assert.match(file.text, /Decisions:\r\n- Alex will send the release notes by Friday\./);
  assert.match(file.text, /Open questions:\r\n- When will the customer review take place\?/);
  assert.ok(file.text.indexOf('RECAP') < file.text.indexOf('TRANSCRIPT'), 'recap comes before the transcript');
  assert.ok(file.text.includes(LONG_TRANSCRIPT));
});

test('file names are safe and non-ASCII titles still download', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const unsafe = await seedMeeting(app, cookie, { title: '../Q3: plan/review?*' });
  const disposition = (await download(app, cookie, unsafe.meetingId)).headers.get('content-disposition');
  assert.match(disposition, /filename="\.\.\s?Q3 plan review\.txt"|filename="[^/\\:*?<>|]*\.txt"/);
  assert.doesNotMatch(disposition, /[/\\]/);
  const accented = await seedMeeting(app, cookie, { title: 'Réunion équipe' });
  const accentedFile = await download(app, cookie, accented.meetingId);
  assert.equal(accentedFile.status, 200);
  assert.match(accentedFile.headers.get('content-disposition'), /filename\*=UTF-8''R%C3%A9union%20%C3%A9quipe\.txt/);
  const blank = await seedMeeting(app, cookie, { title: '', transcript: '' });
  const blankFile = await download(app, cookie, blank.meetingId);
  assert.equal(blankFile.status, 200);
  assert.match(blankFile.text, /\(no transcript saved\)/);
});

test('another account\'s meeting, an unknown meeting and a signed-out request return not found or sign-in', async t => {
  const app = await server(t);
  const owner = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  const { meetingId } = await seedMeeting(app, owner);
  assert.equal((await download(app, other, meetingId)).status, 404);
  assert.equal((await download(app, other, 99999)).status, 404);
  assert.equal((await app.request('GET', `/meeting/${meetingId}/transcript.txt`)).status, 401);
});

test('the Download transcript button downloads the open meeting', () => {
  const ui = browserFunctions(['downloadTranscript'], { currentHistMeetingId: 7 });
  const created = [];
  const create = ui.document.createElement;
  ui.document.createElement = tag => { const el = create(tag); created.push(el); return el; };
  ui.context.downloadTranscript();
  assert.equal(created[0].href, '/meeting/7/transcript.txt');
  assert.equal(ui.downloads.length, 1, 'the link was clicked');
  const none = browserFunctions(['downloadTranscript'], { currentHistMeetingId: null });
  none.context.downloadTranscript();
  assert.equal(none.downloads.length, 0);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../meeting-tools');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

async function download(app, cookie, id) {
  const response = await app.fetch(cookie)(`/meeting/${id}/recap.md`);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

test('the recap file holds title, date, summary, decisions, cards and action items with done state', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, {
    title: 'Release review',
    cards: [{ tag: 'action', title: 'Release notes', body: 'Send by Friday' }],
    todos: [{ id: 1, text: 'Send the release notes', done: true }, { id: 2, text: 'Schedule the customer review', done: false }],
  });
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);

  const file = await download(app, cookie, meetingId);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-type'), /text\/markdown/);
  assert.match(file.headers.get('content-disposition'), /attachment; filename="Release review - recap\.md"/);
  assert.match(file.text, /^# Release review\n/);
  assert.match(file.text, /\*\*Date:\*\* \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  assert.match(file.text, /## Summary\n\nThe team reviewed the release plan/);
  assert.match(file.text, /## Decisions\n\n- Alex will send the release notes by Friday\./);
  assert.match(file.text, /## Open questions\n\n- When will the customer review take place\?/);
  assert.match(file.text, /## Key cards\n\n- \*\*Release notes\*\*: Send by Friday/);
  assert.match(file.text, /- \[x\] Send the release notes\n- \[ \] Schedule the customer review/);
  assert.match(file.text, /Check it against the transcript/);
});

test('a meeting with no recap yet still downloads and says how to get one', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Plain' });
  const file = await download(app, cookie, meetingId);
  assert.equal(file.status, 200);
  assert.match(file.text, /No recap has been written for this meeting yet/);
  assert.match(file.text, /No cards were saved/);
  assert.match(file.text, /No action items were saved/);
});

test('the download needs a signed-in owner of that meeting', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const other = await app.register('other@example.invalid');
  const { meetingId } = await seedMeeting(app, mine, { title: 'Private' });
  assert.equal((await app.request('GET', `/meeting/${meetingId}/recap.md`)).status, 401);
  assert.equal((await download(app, other, meetingId)).status, 404);
  assert.equal((await app.request('GET', '/meeting/999999/recap.md', undefined, mine)).status, 404);
});

test('file names are safe on Windows', () => {
  assert.equal(tools.fileNameFor('Q3: plan/review?', '.md', ' - recap'), 'Q3 plan review - recap.md');
  assert.equal(tools.fileNameFor('CON', '.md'), '_CON.md');
  assert.equal(tools.fileNameFor('nul.txt', '.md'), '_nul.txt.md');
  assert.equal(tools.fileNameFor('ends with dots...', '.md'), 'ends with dots.md');
  assert.equal(tools.fileNameFor('   ', '.md'), 'meeting.md');
  assert.equal(tools.fileNameFor('a'.repeat(300), '.md').length, 83);
  assert.doesNotMatch(tools.fileNameFor('<>|"*', '.md'), /[<>|"*]/);
  assert.equal(tools.fileNameFor('Plain title'), 'Plain title.txt', 'the transcript download is unchanged');
});

test('the title cannot break the header or the Markdown heading', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Ünïcode "quoted"\nsecond line' });
  const file = await download(app, cookie, meetingId);
  assert.equal(file.status, 200);
  assert.match(file.text, /^# Ünïcode "quoted" second line\n/);
  assert.doesNotMatch(file.headers.get('content-disposition'), /[\r\n]/);
});

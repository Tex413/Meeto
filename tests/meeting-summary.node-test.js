'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey, LONG_TRANSCRIPT } = require('./fixtures/meetings');

test('Summarize builds a recap with summary, decisions and open questions and saves it with the meeting', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie);

  const made = await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.match(made.body.summary.summary, /release plan/);
  assert.deepEqual(made.body.summary.decisions, ['Alex will send the release notes by Friday.']);
  assert.deepEqual(made.body.summary.open_questions, ['When will the customer review take place?']);

  const reopened = (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body;
  assert.deepEqual(JSON.parse(reopened.meeting.summary).decisions, made.body.summary.decisions);
});

test('Summarize also works with an Anthropic key', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'anthropic', 'sk-ant-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie);
  const made = await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.summary.open_questions.length, 1);
});

test('reopening a meeting shows the saved recap with no further AI call', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  // Breaking the key proves the recap shown next comes from storage, not from the provider.
  await useKey(app, cookie, 'openai', 'sk-flow-wrong');

  const doFetch = app.fetch(cookie);
  const calls = [];
  const ui = browserFunctions(['esc', 'loadMeetingDetail', 'renderRecap', 'showTab', 'setGenProgress', 'renderTranscriptTab', 'renderSpeakerLines', 'speakerLabel', 'setFollowUpButton'], {
    fetch(url, options) { calls.push(url); return doFetch(url, options); },
    currentHistMeetingId: null, historyTodos: [], _genBusy: false,
  });
  await ui.context.loadMeetingDetail(meetingId, 'Release review');
  const box = ui.document.getElementById('histRecap');
  assert.equal(box.style.display, '');
  assert.match(box.innerHTML, /<h4>Summary<\/h4>/);
  assert.match(box.innerHTML, /<h4>Decisions<\/h4>[\s\S]*Alex will send the release notes by Friday\./);
  assert.match(box.innerHTML, /<h4>Open questions<\/h4>[\s\S]*When will the customer review take place\?/);
  assert.match(box.innerHTML, /Check it against the transcript/);
  assert.equal(ui.document.getElementById('histSummarizeLabel').textContent, 'Summarize again');
  assert.deepEqual(calls, ['/meeting/' + meetingId], 'only the meeting itself was fetched');
});

test('the Summarize button shows the recap sections in the History screen', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { transcript: LONG_TRANSCRIPT });
  const ui = browserFunctions(['esc', 'summarizeMeeting', 'renderRecap', 'setFollowUpButton'], { fetch: app.fetch(cookie), currentHistMeetingId: meetingId });
  await ui.context.summarizeMeeting();
  const box = ui.document.getElementById('histRecap');
  assert.equal(box.className, 'hist-recap');
  assert.match(box.innerHTML, /Decisions/);
  assert.equal(ui.document.getElementById('histSummarizeBtn').disabled, false, 'button is usable again');
});

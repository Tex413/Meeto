'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

async function attempt(app, cookie, meetingId) {
  const res = await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  const stored = (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.summary;
  assert.ok(!stored, 'no partial summary is saved after a failure');
  assert.ok(res.body.message, 'every failure carries a message for the customer');
  assert.doesNotMatch(JSON.stringify(res.body), /sk-flow|stack|at .*\.js/i, 'no key or stack trace in the message');
  return res;
}

test('no transcript, or fewer than 20 words, says what to do', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const empty = await seedMeeting(app, cookie, { transcript: '' });
  const res = await attempt(app, cookie, empty.meetingId);
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'no_transcript');
  assert.match(res.body.message, /no saved transcript/i);
  assert.match(res.body.message, /Generate transcript|record/i);

  const short = await seedMeeting(app, cookie, { transcript: 'Only a few words were said here.' });
  const tooShort = await attempt(app, cookie, short.meetingId);
  assert.equal(tooShort.status, 400);
  assert.equal(tooShort.body.error, 'transcript_too_short');
  assert.match(tooShort.body.message, /only 7 words.*at least 20/i);

  const nineteen = await seedMeeting(app, cookie, { transcript: Array(19).fill('word').join(' ') });
  assert.equal((await attempt(app, cookie, nineteen.meetingId)).body.error, 'transcript_too_short');
  const twenty = await seedMeeting(app, cookie, { transcript: Array(20).fill('word').join(' ') });
  assert.equal((await app.request('POST', `/meeting/${twenty.meetingId}/summarize`, undefined, cookie)).status, 200, '20 words is enough');
});

test('a missing key, an invalid key and a provider outage each give a fix-it message', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie);

  const none = await attempt(app, cookie, meetingId);
  assert.equal(none.status, 400);
  assert.equal(none.body.error, 'no_ai_key');
  assert.match(none.body.message, /Settings/);

  await useKey(app, cookie, 'openai', 'sk-flow-wrong');
  const bad = await attempt(app, cookie, meetingId);
  assert.equal(bad.body.error, 'invalid_ai_key');
  assert.match(bad.body.message, /rejected your API key.*Settings/);

  await useKey(app, cookie, 'anthropic', 'sk-ant-flow-wrong');
  assert.equal((await attempt(app, cookie, meetingId)).body.error, 'invalid_ai_key');

  await useKey(app, cookie, 'openai', 'sk-flow-down');
  const down = await attempt(app, cookie, meetingId);
  assert.equal(down.status, 502);
  assert.equal(down.body.error, 'provider_error');
  assert.match(down.body.message, /overloaded.*Try again/i);

  await useKey(app, cookie, 'anthropic', 'sk-ant-flow-down');
  assert.equal((await attempt(app, cookie, meetingId)).body.error, 'provider_error');
});

test('an unusable AI reply is refused and nothing is saved; a failed retry keeps an earlier recap', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-garbage');
  const { meetingId } = await seedMeeting(app, cookie);
  const res = await attempt(app, cookie, meetingId);
  assert.equal(res.body.error, 'summary_unreadable');
  assert.match(res.body.message, /Nothing was saved/);

  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  await useKey(app, cookie, 'openai', 'sk-flow-down');
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 502);
  const kept = (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.meeting.summary;
  assert.match(JSON.parse(kept).summary, /release plan/, 'the earlier recap survives a failed retry');
});

test('another account\'s meeting and unknown meetings return not found', async t => {
  const app = await server(t);
  const owner = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  await useKey(app, other, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, owner);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, other)).status, 404);
  assert.equal((await app.request('POST', '/meeting/99999/summarize', undefined, other)).status, 404);
});

test('the History screen shows the message, ends the busy state and keeps no recap on failure', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie);
  const ui = browserFunctions(['esc', 'summarizeMeeting', 'renderRecap', 'setFollowUpButton'], { fetch: app.fetch(cookie), currentHistMeetingId: meetingId });
  await ui.context.summarizeMeeting();
  const box = ui.document.getElementById('histRecap');
  assert.equal(box.className, 'hist-recap error');
  assert.match(box.textContent, /No OpenAI API key is saved.*Settings/);
  assert.equal(ui.document.getElementById('histSummarizeBtn').disabled, false, 'no spinner or disabled button is left behind');

  const offline = browserFunctions(['esc', 'summarizeMeeting', 'renderRecap', 'setFollowUpButton'], {
    fetch: async () => { throw new Error('connect ECONNREFUSED'); }, currentHistMeetingId: meetingId });
  await offline.context.summarizeMeeting();
  assert.match(offline.document.getElementById('histRecap').textContent, /did not respond.*try again/i);
  assert.equal(offline.document.getElementById('histSummarizeBtn').disabled, false);
});

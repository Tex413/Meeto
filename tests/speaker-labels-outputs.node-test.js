'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey, LONG_TRANSCRIPT } = require('./fixtures/meetings');

const TURNS = [
  { who: 'me', text: 'We reviewed the release plan today.', time: '10:00:01' },
  { who: 'others', text: 'Alex will send the release notes by Friday.', time: '10:00:20' },
  { who: 'others', text: 'Jamie will schedule the customer review next week and bring the updated delivery schedule.', time: '10:00:40' },
  { who: 'me', text: 'Nothing else was settled.', time: '10:01:00' },
];

async function setup(t, names) {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { turns: TURNS });
  if (names) assert.equal((await app.request('POST', `/meeting/${meetingId}/speakers`, names, cookie)).status, 200);
  return { app, cookie, meetingId };
}

test('the transcript download names each line, using the default for anyone not named', async t => {
  const { app, cookie, meetingId } = await setup(t, { me: 'Dana', others: '', lines: { 2: 'Jamie' } });
  const text = await app.fetch(cookie)(`/meeting/${meetingId}/transcript.txt`).then(r => r.text());
  assert.match(text, /Dana: We reviewed the release plan today\./);
  assert.match(text, /Others: Alex will send the release notes by Friday\./);
  assert.match(text, /Jamie: Jamie will schedule the customer review/);
  assert.match(text, /Dana: Nothing else was settled\./);
});

test('the transcript sent to the AI provider for the recap carries the names', async t => {
  const { app, cookie, meetingId } = await setup(t, { me: 'Dana', others: 'Client', lines: {} });
  const made = await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const sent = app.sentToProvider().join('\n');
  assert.match(sent, /Dana: We reviewed the release plan today\./);
  assert.match(sent, /Client: Alex will send the release notes by Friday\./);
});

test('the follow-up email draft lists the people named, locally and in what the AI is given', async t => {
  const { app, cookie, meetingId } = await setup(t, { me: 'Dana', others: 'Client', lines: {} });
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  const draft = await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, cookie);
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.match(draft.body.body, /People in the meeting: Dana, Client/);
  assert.match(app.sentToProvider().join('\n'), /People named in the meeting: Dana, Client/);
});

test('with no names saved the download, the recap input and the draft are exactly what they were', async t => {
  const { app, cookie, meetingId } = await setup(t, null);
  const text = await app.fetch(cookie)(`/meeting/${meetingId}/transcript.txt`).then(r => r.text());
  assert.ok(text.includes(LONG_TRANSCRIPT), 'the plain saved transcript is exported unchanged');
  assert.doesNotMatch(text, /Others:|Me:/);
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  assert.ok(app.sentToProvider().join('\n').includes(LONG_TRANSCRIPT.slice(0, 60)));
  const draft = await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, cookie);
  assert.doesNotMatch(draft.body.body, /People in the meeting/);
});

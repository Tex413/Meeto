'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

test('no meeting matches: the customer is told so and the AI is never called', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-wrong');   // would fail loudly if the provider were called
  await seedMeeting(app, cookie, { title: 'Office move', transcript: 'The office move is scheduled for June and nobody has booked the van.' });
  const asked = await app.request('POST', '/meetings/ask', { question: 'What did we decide about pricing?' }, cookie);
  assert.equal(asked.status, 200);
  assert.equal(asked.body.answer, null);
  assert.deepEqual(asked.body.sources, []);
  assert.match(asked.body.message, /None of your saved meetings mention that/);
});

test('no AI key: the customer is told to add one in Settings', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Pricing', transcript: 'We talked about pricing for the team plan today.' });
  const asked = await app.request('POST', '/meetings/ask', { question: 'pricing' }, cookie);
  assert.equal(asked.status, 400);
  assert.equal(asked.body.error, 'no_ai_key');
  assert.match(asked.body.message, /Settings/);
  assert.equal(asked.body.answer, undefined, 'no invented answer');
});

test('a rejected key and an empty question both say what to do', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-wrong');
  await seedMeeting(app, cookie, { title: 'Pricing', transcript: 'We talked about pricing for the team plan today.' });
  const bad = await app.request('POST', '/meetings/ask', { question: 'pricing' }, cookie);
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /Settings/);
  const empty = await app.request('POST', '/meetings/ask', { question: '   ' }, cookie);
  assert.equal(empty.status, 400);
  assert.match(empty.body.message, /Type a question/);
});

test("another account's meetings are never sources", async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const theirs = await app.register('theirs@example.invalid');
  await useKey(app, mine, 'openai', 'sk-flow-valid');
  await useKey(app, theirs, 'openai', 'sk-flow-valid');
  await seedMeeting(app, theirs, { title: 'Their pricing secret', transcript: 'Our secret pricing is ninety dollars per seat for every customer.' });
  const none = await app.request('POST', '/meetings/ask', { question: 'what is the pricing?' }, mine);
  assert.equal(none.status, 200);
  assert.equal(none.body.answer, null);
  assert.deepEqual(none.body.sources, []);

  await seedMeeting(app, mine, { title: 'My pricing', transcript: 'We priced the starter plan at nine dollars today.' });
  const some = await app.request('POST', '/meetings/ask', { question: 'what is the pricing?' }, mine);
  assert.deepEqual(some.body.sources.map(s => s.title), ['My pricing']);
  assert.ok(!JSON.stringify(some.body).includes('secret'));
});

test('deleted meetings are not sources', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Pricing', transcript: 'We talked about pricing for the team plan today.' });
  await app.request('DELETE', `/meeting/${meetingId}`, undefined, cookie);
  const asked = await app.request('POST', '/meetings/ask', { question: 'pricing' }, cookie);
  assert.equal(asked.body.answer, null);
});

test('the screen shows each failure as a plain sentence in the answer panel, never blank', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Pricing', transcript: 'We talked about pricing for the team plan today.' });
  const doFetch = app.fetch(cookie);
  const ui = browserFunctions(['esc', 'askPastMeetings'], {
    fetch: doFetch, currentMeetingId: null, mayShareMeetingText: () => true, ASK_PAST_CONSENT_NOTICE: '', _answerHeld: false,
  });
  const box = ui.document.getElementById('histAnswer');
  ui.document.getElementById('histAskInput').value = 'pricing';
  await ui.context.askPastMeetings();   // no key saved
  assert.equal(box.className, 'hist-answer error');
  assert.match(box.textContent, /Settings/);

  ui.document.getElementById('histAskInput').value = 'unicorns';
  await ui.context.askPastMeetings();
  assert.equal(box.className, 'hist-answer notice');
  assert.match(box.textContent, /None of your saved meetings mention that/);

  const offline = browserFunctions(['esc', 'askPastMeetings'], {
    fetch: async () => { throw new Error('down'); }, currentMeetingId: null, mayShareMeetingText: () => true, ASK_PAST_CONSENT_NOTICE: '', _answerHeld: false,
  });
  offline.document.getElementById('histAskInput').value = 'pricing';
  await offline.context.askPastMeetings();
  assert.match(offline.document.getElementById('histAnswer').textContent, /did not respond/);
  assert.equal(offline.document.getElementById('histAskBtn').disabled, false);
});

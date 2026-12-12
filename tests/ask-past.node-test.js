'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

const PRICING_A = 'We talked about pricing today. We decided to keep the starter plan at nine dollars and raise the team plan in spring.';
const PRICING_B = 'Follow-up on pricing: the annual discount of twenty percent was approved by everyone present on the call.';
const OTHER = 'The office move is scheduled for June and nobody has booked the removal van yet.';

test('a question is answered from saved meetings and names the meetings it came from', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const a = await seedMeeting(app, cookie, { title: 'Pricing kickoff', transcript: PRICING_A });
  const b = await seedMeeting(app, cookie, { title: 'Pricing follow-up', transcript: PRICING_B });
  await seedMeeting(app, cookie, { title: 'Office move', transcript: OTHER });

  const asked = await app.request('POST', '/meetings/ask', { question: 'What did we decide about pricing?' }, cookie);
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.match(asked.body.answer, /covers it/);
  const ids = asked.body.sources.map(s => s.id);
  assert.ok(ids.includes(a.meetingId) || ids.includes(b.meetingId));
  assert.ok(!asked.body.sources.some(s => s.title === 'Office move'), 'an unrelated meeting is not a source');
  assert.ok(asked.body.sources.every(s => s.title && s.started_at));
});

test('only the matching excerpts and the question go to the provider', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  await seedMeeting(app, cookie, { title: 'Pricing kickoff', transcript: PRICING_A });
  await seedMeeting(app, cookie, { title: 'Office move', transcript: OTHER });
  const asked = await app.request('POST', '/meetings/ask', { question: 'pricing plan' }, cookie);
  assert.equal(asked.status, 200);
  assert.deepEqual(asked.body.sources.map(s => s.title), ['Pricing kickoff']);
});

test('the History screen sends the question, shows the answer with links that open the meetings', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const a = await seedMeeting(app, cookie, { title: 'Pricing <kickoff>', transcript: PRICING_A });
  const doFetch = app.fetch(cookie);
  const sent = [];
  const ui = browserFunctions(['esc', 'askPastMeetings', 'openMeetingById'], {
    fetch(url, options) { sent.push(url); return doFetch(url, options); },
    currentMeetingId: null, mayShareMeetingText: () => false, ASK_PAST_CONSENT_NOTICE: 'notice', _answerHeld: false,
    loadMeetingDetail: (id, title) => { ui.opened = [id, title]; },
  });
  ui.document.getElementById('histAskInput').value = 'what did we decide about pricing?';
  await ui.context.askPastMeetings();
  const box = ui.document.getElementById('histAnswer');
  assert.deepEqual(sent, ['/meetings/ask']);
  assert.match(box.innerHTML, /<h4>Answer<\/h4>/);
  assert.match(box.innerHTML, /From these meetings/);
  assert.match(box.innerHTML, /Pricing &lt;kickoff&gt;/, 'titles are escaped');
  assert.match(box.innerHTML, new RegExp(`openMeetingById\\(${a.meetingId},`));
  assert.equal(ui.document.getElementById('histAskBtn').disabled, false);
  ui.context.openMeetingById(a.meetingId, 'Pricing <kickoff>');
  assert.deepEqual(ui.opened, [a.meetingId, 'Pricing <kickoff>']);
});

test('the question goes nowhere while a live meeting has no recorded consent', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  await seedMeeting(app, cookie, { title: 'Pricing kickoff', transcript: PRICING_A });
  const doFetch = app.fetch(cookie);
  const sent = [];
  const globals = consented => ({
    fetch(url, options) { sent.push(url); return doFetch(url, options); },
    currentMeetingId: 77, mayShareMeetingText: () => consented, ASK_PAST_CONSENT_NOTICE: 'Consent first.', _answerHeld: false,
  });
  const blocked = browserFunctions(['esc', 'askPastMeetings'], globals(false));
  blocked.document.getElementById('histAskInput').value = 'pricing?';
  await blocked.context.askPastMeetings();
  assert.deepEqual(sent, [], 'nothing was sent, not even the question');
  assert.equal(blocked.document.getElementById('histAnswer').textContent, 'Consent first.');

  const allowed = browserFunctions(['esc', 'askPastMeetings'], globals(true));
  allowed.document.getElementById('histAskInput').value = 'pricing?';
  await allowed.context.askPastMeetings();
  assert.deepEqual(sent, ['/meetings/ask']);
});

test('signed out, asking is refused', async t => {
  const app = await server(t);
  assert.equal((await app.request('POST', '/meetings/ask', { question: 'pricing' })).status, 401);
});

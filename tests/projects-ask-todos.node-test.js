'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

const PRICING_A = 'We talked about pricing today. We decided to keep the starter plan at nine dollars and raise the team plan in spring.';
const PRICING_B = 'Follow-up on pricing: the annual discount of twenty percent was approved by everyone present on the call.';

async function seeded(t) {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const alpha = (await app.request('POST', '/projects', { name: 'Alpha' }, cookie)).body;
  const a = await seedMeeting(app, cookie, { title: 'Alpha pricing', transcript: PRICING_A, todos: [{ text: 'Send Alpha price sheet', done: false }, { text: 'Done Alpha thing', done: true }] });
  const b = await seedMeeting(app, cookie, { title: 'Other pricing', transcript: PRICING_B, todos: [{ text: 'Email Other discount terms', done: false }] });
  await app.request('POST', `/meeting/${a.meetingId}/project`, { projectId: alpha.id }, cookie);
  return { app, cookie, alpha, a, b };
}

test('asking limited to a project sends only that project\'s meetings to the provider', async t => {
  const { app, cookie, alpha, a } = await seeded(t);
  const asked = await app.request('POST', '/meetings/ask', { question: 'What did we decide about pricing?', projectId: alpha.id }, cookie);
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.deepEqual(asked.body.sources.map(s => s.id), [a.meetingId]);
  const sent = app.sentToProvider();
  assert.equal(sent.length, 1, 'one provider call');
  assert.match(sent[0], /Alpha pricing/);
  assert.match(sent[0], /starter plan at nine dollars/);
  assert.doesNotMatch(sent[0], /Other pricing|annual discount/, 'nothing from the other meeting left this computer');
});

test('asking without a project still searches everything, and "no project" limits to unfiled meetings', async t => {
  const { app, cookie, b } = await seeded(t);
  const all = await app.request('POST', '/meetings/ask', { question: 'What did we decide about pricing?' }, cookie);
  assert.equal(all.status, 200);
  const first = app.sentToProvider()[0];
  assert.match(first, /Alpha pricing/);
  assert.match(first, /Other pricing/);
  const unfiled = await app.request('POST', '/meetings/ask', { question: 'What did we decide about pricing?', projectId: 'none' }, cookie);
  assert.deepEqual(unfiled.body.sources.map(s => s.id), [b.meetingId]);
  const last = app.sentToProvider().pop();
  assert.doesNotMatch(last, /Alpha pricing/);
});

test('a project with no matching meeting answers plainly and sends nothing; another account\'s project is refused', async t => {
  const { app, cookie, alpha } = await seeded(t);
  const empty = (await app.request('POST', '/projects', { name: 'Empty' }, cookie)).body;
  const before = app.sentToProvider().length;
  const none = await app.request('POST', '/meetings/ask', { question: 'What did we decide about pricing?', projectId: empty.id }, cookie);
  assert.equal(none.status, 200);
  assert.equal(none.body.answer, null);
  assert.match(none.body.message, /selection/);
  assert.equal(app.sentToProvider().length, before, 'no provider call was made');
  const stranger = await app.register('stranger@example.invalid');
  const refused = await app.request('POST', '/meetings/ask', { question: 'pricing', projectId: alpha.id }, stranger);
  assert.equal(refused.status, 404);
});

test('open to-dos can be limited to one project (or to no project) and a bad project is refused', async t => {
  const { app, cookie, alpha } = await seeded(t);
  const texts = body => body.items.map(i => i.text).sort();
  assert.deepEqual(texts((await app.request('GET', '/todos/open', undefined, cookie)).body), ['Email Other discount terms', 'Send Alpha price sheet']);
  assert.deepEqual(texts((await app.request('GET', '/todos/open?project=' + alpha.id, undefined, cookie)).body), ['Send Alpha price sheet']);
  assert.deepEqual(texts((await app.request('GET', '/todos/open?project=none', undefined, cookie)).body), ['Email Other discount terms']);
  assert.deepEqual(texts((await app.request('GET', `/todos/open?project=${alpha.id}&done=1`, undefined, cookie)).body), ['Done Alpha thing', 'Send Alpha price sheet']);
  assert.equal((await app.request('GET', '/todos/open?project=424242', undefined, cookie)).status, 404);
});

test('the History screen sends the chosen project with a question and with the to-dos request', async t => {
  const { app, cookie, alpha } = await seeded(t);
  const doFetch = app.fetch(cookie);
  const sent = [];
  const ui = browserFunctions(['esc', 'askPastMeetings', 'openMeetingById', 'loadAllTodos', 'renderAllTodos'], {
    fetch(url, options) { sent.push([url, options && options.body]); return doFetch(url, options); },
    currentMeetingId: null, mayShareMeetingText: () => false, ASK_PAST_CONSENT_NOTICE: 'notice', _answerHeld: false,
    _projectFilter: String(alpha.id), _todoShowDone: false,
  });
  ui.run("_projects = [{ id: " + alpha.id + ", name: 'Alpha', meeting_count: 1 }];");
  ui.document.getElementById('histAskInput').value = 'what did we decide about pricing?';
  await ui.context.askPastMeetings();
  assert.deepEqual(JSON.parse(sent[0][1]), { question: 'what did we decide about pricing?', projectId: String(alpha.id) });
  assert.match(ui.document.getElementById('histAnswer').innerHTML, /Alpha pricing/);
  assert.doesNotMatch(ui.document.getElementById('histAnswer').innerHTML, /Other pricing/);
  await ui.context.loadAllTodos();
  assert.equal(sent[1][0], '/todos/open?project=' + alpha.id);
  const view = ui.document.getElementById('histTodoView').innerHTML;
  assert.match(view, /Send Alpha price sheet/);
  assert.doesNotMatch(view, /Email Other discount terms/);
  assert.match(view, /in the project “Alpha”/);
  assert.match(view, /Download these to-dos/);
});

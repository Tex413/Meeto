'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');

const TRANSCRIPT = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review next week and bring the updated delivery schedule.';

test('meeting UI starts, autosaves, extracts tasks, ends and reviews durable transcript, cards and task exports', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'openai', openaiKey: 'sk-flow-valid', model: 'gpt-4o-mini' }, cookie);
  const writes = [];
  const doFetch = app.fetch(cookie);
  let captureEnded = false;
  const ui = browserFunctions([
    'esc', 'startMeeting', 'autoSave', 'endMeeting', 'addTodo', 'renderTodos',
    'saveTodosToDb', 'aiExtractTodos', 'exportTodos', 'exportTodosIcs', 'icsEscape', 'icsFold',
    'loadHistoryList', 'loadMeetingDetail', 'renderRecap', 'showTab', 'setGenProgress', 'exportHistoryTodos',
  ], {
    fetch(url, options) { const result = doFetch(url, options); if (url === '/meeting/todos') writes.push(result); return result; },
    setInterval: () => 1, clearInterval() {},
    currentMeetingId: null, autoSaveTimer: null, _meetingEnded: false,
    transcript_final: '', cardCount: 0, todos: [], historyTodos: [], currentHistMeetingId: null, _genBusy: false,
    clearAll() {}, updateCaptureIndicator() {}, stopListen: async () => {}, openPaywall() { assert.fail('unexpected paywall'); },
    consent: { end() { captureEnded = true; } },
    mayShareMeetingText: () => true,
    wordCount: value => value.trim().split(/\s+/).filter(Boolean).length,
  });
  ui.document.getElementById('meetingTitle').value = 'Release review';
  ui.document.getElementById('ctx').value = 'Customer delivery planning';
  await ui.context.startMeeting();
  const meetingId = ui.context.currentMeetingId;
  assert.ok(Number.isInteger(meetingId));
  assert.match(ui.document.getElementById('meetingBadge').textContent, /Release review/);
  ui.context.transcript_final = TRANSCRIPT;
  await ui.context.autoSave();
  let saved = (await app.request('GET', '/meeting/' + meetingId, undefined, cookie)).body;
  assert.equal(saved.meeting.transcript, TRANSCRIPT);
  assert.equal(saved.meeting.ended_at, null, 'autosave does not pretend an active meeting ended');

  const cards = await app.request('POST', '/card/save', { meetingId, cards: [
    { tag: 'action', title: 'Release notes', body: 'Send by Friday' },
    { tag: 'idea', title: 'Discard this card', body: 'Not retained' },
  ], transcriptSnapshot: TRANSCRIPT }, cookie);
  assert.equal(cards.status, 200);
  const [pinned, deleted] = cards.body.ids;
  assert.equal((await app.request('POST', '/card/update', { id: pinned, pinned: true }, cookie)).status, 200);
  assert.equal((await app.request('POST', '/card/update', { id: deleted, deleted: true }, cookie)).status, 200);
  ui.context.cardCount = 1;
  await ui.context.aiExtractTodos();
  await Promise.all(writes);
  assert.deepEqual(Array.from(ui.context.todos, item => item.text), ['Send the release notes by Friday', 'Schedule the customer review']);
  assert.equal(new Set(ui.context.todos.map(item => item.id)).size, 2, 'each extracted task has its own identity');
  ui.context.exportTodos();
  assert.equal(ui.downloads.at(-1).download, 'action-items.txt');
  assert.match(await ui.blobs.at(-1).text(), /Send the release notes by Friday/);
  ui.context.exportTodosIcs();
  assert.match(await ui.blobs.at(-1).text(), /BEGIN:VTODO/);

  await ui.context.endMeeting();
  assert.equal(captureEnded, true);
  assert.equal(ui.context.currentMeetingId, null);
  assert.equal(ui.document.getElementById('meetingBadge').textContent, 'Saved');
  saved = (await app.request('GET', '/meeting/' + meetingId, undefined, cookie)).body;
  assert.equal(saved.meeting.transcript, TRANSCRIPT);
  assert.ok(saved.meeting.ended_at);
  assert.equal(saved.cards.length, 1);
  assert.equal(saved.cards[0].pinned, 1);
  assert.equal(saved.cards[0].title, 'Release notes');
  assert.equal(JSON.parse(saved.meeting.todos).length, 2);

  // A newly opened History must not accidentally reuse the active meeting's tasks.
  ui.context.todos = [];
  await ui.context.loadHistoryList();
  assert.match(ui.document.getElementById('histList').children[0].innerHTML, /Release review/);
  await ui.context.loadMeetingDetail(meetingId, 'Release review');
  assert.equal(ui.document.getElementById('histTranscript').textContent, TRANSCRIPT);
  assert.match(ui.document.getElementById('histCards').children[0].innerHTML, /Release notes/);
  assert.match(ui.document.getElementById('histTodos').innerHTML, /Send the release notes by Friday/);
  ui.context.exportHistoryTodos();
  assert.match(await ui.blobs.at(-1).text(), /Schedule the customer review/);
  const exported = await app.request('GET', '/export/csv', undefined, cookie);
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /text\/csv/);
  assert.match(exported.body, /Release notes/);
  assert.doesNotMatch(exported.body, /Discard this card|Not retained/);
  assert.equal((await app.request('DELETE', '/meeting/' + meetingId, undefined, cookie)).status, 200);
  assert.equal((await app.request('GET', '/meeting/' + meetingId, undefined, cookie)).status, 404);
  assert.deepEqual((await app.request('GET', '/meetings', undefined, cookie)).body, []);
});

test('End waits for the captured speech tail before closing consent and saving its transcript', async () => {
  const events = [];
  let finishCapture;
  const drained = new Promise(resolve => { finishCapture = resolve; });
  const ui = browserFunctions(['endMeeting'], {
    currentMeetingId: 42, autoSaveTimer: null, _meetingEnded: false, _meetingEnding: false,
    transcript_final: 'The release is ready.', cardCount: 0,
    wordCount: value => value.trim().split(/\s+/).length,
    clearInterval() {}, updateCaptureIndicator() {}, mayShareMeetingText: () => false,
    async stopListen(options) {
      assert.equal(options?.drain, true, 'ending must drain captured audio while consent is live');
      events.push('draining');
      await drained;
      ui.context.transcript_final += ' Send the release notes by Friday.';
      events.push('drained');
    },
    consent: { end() { events.push('consent-ended'); } },
    async saveTodosToDb() {},
    async fetch(url, options) {
      assert.equal(url, '/meeting/end');
      events.push('saved');
      assert.equal(JSON.parse(options.body).transcript, 'The release is ready. Send the release notes by Friday.');
      return { ok: true };
    },
  });
  const ending = ui.context.endMeeting();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['draining'], 'no consent close or save can race ahead of pending transcription');
  finishCapture();
  await ending;
  assert.deepEqual(events, ['draining', 'drained', 'consent-ended', 'saved']);
  assert.equal(ui.context.currentMeetingId, null);
});

test('after End, Extract is disabled with a before-End tooltip until the next meeting starts', async () => {
  let consented = true;
  let finishExtract;
  const ui = browserFunctions(['startMeeting', 'endMeeting', 'aiExtractTodos', 'mayShareMeetingText', 'clearAll'], {
    currentMeetingId: 42, autoSaveTimer: null, transcript_final: TRANSCRIPT, cardCount: 0, todos: [],
    consent: { end() { consented = false; }, current: () => (consented ? { consentId: 1 } : null) },
    wordCount: value => value.trim().split(/\s+/).length,
    setInterval: () => 1, clearInterval() {}, updateCaptureIndicator() {}, stopListen: async () => {},
    async saveTodosToDb() {}, renderTodos() {}, clearCardSearch() {},
    fetch(url) {
      if (url === '/proxy') return new Promise(resolve => { finishExtract = () => resolve({ json: async () => ({}) }); });
      return Promise.resolve({ ok: true, json: async () => ({ id: 43 }) });
    },
  });
  const button = ui.document.querySelector('.todo-ai-btn');

  const extracting = ui.context.aiExtractTodos();
  await ui.context.endMeeting();
  finishExtract();
  await extracting;
  assert.equal(button.disabled, true, 'an extraction finishing after End must not re-enable the button');
  assert.match(button.title, /Extract before End/);
  assert.doesNotMatch(button.title, /Start listening|Record/);
  assert.equal(ui.context.transcript_final, TRANSCRIPT, 'the ended meeting stays on screen');

  await ui.context.startMeeting();
  assert.equal(button.disabled, false);
  assert.equal(button.title, 'AI: extract action items from transcript');
});

test('meeting and card writes are isolated between accounts', async t => {
  const app = await server(t);
  const owner = await app.register('owner@example.invalid');
  const stranger = await app.register('stranger@example.invalid');
  const meetingId = (await app.request('POST', '/meeting/start', { title: 'Private meeting' }, owner)).body.id;
  const card = { tag: 'idea', title: 'Private card', body: 'Private body' };
  const saved = await app.request('POST', '/card/save', { meetingId, cards: [card] }, owner);
  assert.equal(saved.status, 200);
  assert.equal((await app.request('POST', '/card/save', { meetingId, cards: [card] }, stranger)).status, 404);
  assert.equal((await app.request('POST', '/card/update', { id: saved.body.ids[0], deleted: true }, stranger)).status, 404);
  assert.equal((await app.request('GET', '/meeting/' + meetingId, undefined, stranger)).status, 404);
  assert.equal((await app.request('DELETE', '/meeting/' + meetingId, undefined, stranger)).status, 404);
  await app.request('POST', '/meeting/todos', { id: meetingId, todos: '["intruder"]' }, stranger);
  const detail = (await app.request('GET', '/meeting/' + meetingId, undefined, owner)).body;
  assert.equal(detail.meeting.todos, null);
  assert.equal(detail.cards.length, 1);
  assert.doesNotMatch((await app.request('GET', '/export/csv', undefined, stranger)).body, /Private/);
});

test('recognized wake-word question reaches configured AI, creates an answer card and requests spoken playback', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'anthropic', anthropicKey: 'sk-ant-flow-valid' }, cookie);
  const spoken = [], cards = [], jobs = [];
  const ui = browserFunctions(['checkForAddressTrigger', 'answerDirectQuestion'], {
    fetch: app.fetch(cookie),
    BOARD_MEMBER_NAME: 'craig', ADDRESS_DEBOUNCE_MS: 0, _addressTimer: null,
    transcript_final: TRANSCRIPT,
    turnChunks: ['Craig, what did we agree about the release notes?'], turnAnswered: [],
    listening: true, mayShareMeetingText: () => true,
    wakeWordName: () => 'Craig', setPresenceState() {}, meetingCompetitorContext: async () => '',
    addCards: items => cards.push(...items), speakAnswer: async answer => spoken.push(answer),
  });
  const answer = ui.context.answerDirectQuestion;
  ui.context.answerDirectQuestion = question => { const job = answer(question); jobs.push(job); return job; };
  ui.context.checkForAddressTrigger();
  await new Promise(resolve => setTimeout(resolve, 20));
  await Promise.all(jobs);
  assert.equal(jobs.length, 1);
  assert.deepEqual(spoken, ['We agreed to send the release notes by Friday.']);
  assert.equal(cards[0].tag, 'board-member');
  assert.equal(cards[0].body, spoken[0]);
  ui.context.checkForAddressTrigger();
  assert.equal(jobs.length, 1, 'same recognized turn is answered once');
});

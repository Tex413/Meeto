'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');

const TRANSCRIPT = 'We reviewed the release plan today. Sam will send the quote by Friday. Somebody should also tidy the shared drive at some point. '
  + 'Jamie will schedule the customer review and bring the updated delivery schedule to the next call.';

async function extractWith(t, reply) {
  const app = await server(t, { FLOW_PROVIDER_EXTRACT: reply });
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'openai', openaiKey: 'sk-flow-valid', model: 'gpt-4o-mini' }, cookie);
  const meeting = (await app.request('POST', '/meeting/start', { title: 'Release review' }, cookie)).body;
  const ui = browserFunctions(['esc', 'addTodo', 'renderTodos', 'saveTodosToDb', 'aiExtractTodos'], {
    fetch: app.fetch(cookie),
    currentMeetingId: meeting.id, meetingStartedIso: '2026-03-02T09:00:00', todos: [], transcript_final: TRANSCRIPT,
    mayShareMeetingText: () => true, wordCount: value => value.trim().split(/\s+/).filter(Boolean).length,
  });
  await ui.context.aiExtractTodos();
  await ui.context.saveTodosToDb.last; // saves go out one at a time
  const stored = JSON.parse((await app.request('GET', `/meeting/${meeting.id}`, undefined, cookie)).body.meeting.todos);
  return { app, ui, stored };
}

test('Extract keeps an owner and a concrete date that were said, and leaves both blank where nothing was said', async t => {
  const { app, ui, stored } = await extractWith(t, JSON.stringify([
    { text: 'Send the quote', owner: 'Sam', due: '2026-03-06' },
    { text: 'Tidy the shared drive', owner: '', due: '' },
    { text: 'Schedule the customer review', owner: 'Jamie' },
  ]));
  assert.deepEqual(stored.map(i => [i.text, i.owner || '', i.due || '']), [
    ['Send the quote', 'Sam', '2026-03-06'],
    ['Tidy the shared drive', '', ''],
    ['Schedule the customer review', 'Jamie', ''],
  ]);
  assert.equal('owner' in stored[1], false, 'nothing is stored for a blank owner');
  assert.equal('due' in stored[1], false, 'nothing is stored for a blank date');
  assert.equal(ui.context.todos.length, 3);

  // The request tells the AI the meeting's own date, and forbids guessing.
  const sent = app.sentToProvider().map(line => JSON.parse(line)).find(body => JSON.stringify(body).includes('Extract action items'));
  const system = sent.system || sent.messages.find(m => m.role === 'system').content;
  assert.match(system, /took place on 2026-03-02 \(Monday\)/);
  assert.match(system, /Never guess an owner/);
  assert.match(system, /Never guess a date/);
});

test('a malformed owner or date from the AI is dropped and never saved; the to-do itself is kept', async t => {
  const { stored } = await extractWith(t, JSON.stringify([
    { text: 'Send the quote', owner: 'Sam', due: 'Friday' },
    { text: 'Book the venue', owner: 'x'.repeat(81), due: '2026-02-30' },
    { text: 'Call the supplier', owner: { name: 'Pat' }, due: 20260306 },
    { text: 'Review the contract', owner: 'unknown', due: '2026-3-6' },
    { text: 'File the report', owner: 'Dana', due: '2026-03-09' },
    { owner: 'Nobody', due: '2026-03-09' },
    42,
  ]));
  assert.deepEqual(stored.map(i => [i.text, i.owner || '', i.due || '']), [
    ['Send the quote', 'Sam', ''],
    ['Book the venue', '', ''],
    ['Call the supplier', '', ''],
    ['Review the contract', '', ''],
    ['File the report', 'Dana', '2026-03-09'],
  ]);
});

test('a save that is slow to arrive cannot overwrite a newer to-do list', async () => {
  let stored = [];
  let calls = 0;
  const ui = browserFunctions(['addTodo', 'renderTodos', 'saveTodosToDb'], {
    currentMeetingId: 1, todos: [],
    async fetch(url, options) {
      const list = JSON.parse(JSON.parse(options.body).todos);
      await new Promise(resolve => setTimeout(resolve, calls++ === 0 ? 30 : 0));
      stored = list.map(item => item.text);
      return { json: async () => ({}) };
    },
  });
  ui.context.addTodo('Send the quote');
  ui.context.addTodo('Book the venue');
  await ui.context.saveTodosToDb();
  await new Promise(resolve => setTimeout(resolve, 60)); // lets a save that was not waited for land
  assert.deepEqual(stored, ['Send the quote', 'Book the venue']);
});

test('an older reply that is just a list of sentences still adds to-dos with blank owner and date', async t => {
  const { stored } = await extractWith(t, '["Send the release notes by Friday","Schedule the customer review"]');
  assert.deepEqual(stored.map(i => [i.text, i.owner || '', i.due || '']), [['Send the release notes by Friday', '', ''], ['Schedule the customer review', '', '']]);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { server, browserFunctions } = require('./fixtures/flow-harness');

const TRANSCRIPT = 'We reviewed the release plan today. Sam will send the quote by Friday. Somebody should also tidy the shared drive at some point. '
  + 'Jamie will schedule the customer review and bring the updated delivery schedule to the next call.';
const TEXTS = ['Send the quote', 'Book the venue', 'Call the supplier', 'Review the contract', 'File the report'];

// The earlier a to-do save is made, the longer it takes to reach the server, as can happen under load.
async function meetingWithSlowEarlySaves(t) {
  const app = await server(t, { FLOW_PROVIDER_EXTRACT: JSON.stringify(TEXTS.map(text => ({ text }))) });
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'openai', openaiKey: 'sk-flow-valid', model: 'gpt-4o-mini' }, cookie);
  const meeting = (await app.request('POST', '/meeting/start', { title: 'Release review' }, cookie)).body;
  const doFetch = app.fetch(cookie);
  const saves = { made: [], landed: 0 };
  const ui = browserFunctions(['esc', 'addTodo', 'toggleTodoDone', 'deleteTodo', 'renderTodos', 'saveTodosToDb', 'aiExtractTodos'], {
    fetch(url, options) {
      if (url !== '/meeting/todos') return doFetch(url, options);
      const delay = Math.max(0, TEXTS.length - saves.made.length) * 150;
      const result = sleep(delay).then(() => doFetch(url, options)).finally(() => { saves.landed++; });
      saves.made.push(result);
      return result;
    },
    currentMeetingId: meeting.id, meetingStartedIso: '2026-03-02T09:00:00', todos: [], transcript_final: TRANSCRIPT,
    mayShareMeetingText: () => true, wordCount: value => value.trim().split(/\s+/).filter(Boolean).length,
  });
  const stored = async (id = meeting.id) => JSON.parse((await app.request('GET', `/meeting/${id}`, undefined, cookie)).body.meeting.todos || '[]');
  return { app, cookie, ui, saves, stored };
}

test('Extract stores every to-do in order when earlier saves are slower than later ones', async t => {
  const { ui, saves, stored } = await meetingWithSlowEarlySaves(t);
  await ui.context.aiExtractTodos();
  const landedWhenExtractFinished = saves.landed;
  await Promise.all(saves.made);
  assert.deepEqual((await stored()).map(item => item.text), TEXTS);
  assert.equal(landedWhenExtractFinished, TEXTS.length, 'every save has finished when Extract finishes');
});

test('quick add, tick and delete keep the newest list, and a waiting save stays with its own meeting', async t => {
  const { app, cookie, ui, stored } = await meetingWithSlowEarlySaves(t);
  const first = ui.context.currentMeetingId;
  ui.context.addTodo('Send the quote');
  ui.context.addTodo('Book the venue');
  ui.context.toggleTodoDone(ui.context.todos[0].id);
  ui.context.deleteTodo(ui.context.todos[1].id);
  // The page moves to another meeting while those saves are still waiting their turn.
  const next = (await app.request('POST', '/meeting/start', { title: 'Next meeting' }, cookie)).body;
  ui.context.currentMeetingId = next.id;
  ui.context.todos = [];
  ui.context.addTodo('Call the supplier');
  await ui.context.saveTodosToDb();

  assert.deepEqual((await stored(first)).map(item => [item.text, item.done]), [['Send the quote', true]]);
  assert.deepEqual((await stored(next.id)).map(item => item.text), ['Call the supplier']);
});

test('a save that fails does not stop the saves after it', async t => {
  const { ui, saves, stored } = await meetingWithSlowEarlySaves(t);
  const send = ui.context.fetch;
  ui.context.fetch = () => Promise.reject(new Error('offline'));
  ui.context.addTodo('Send the quote');
  await ui.context.saveTodosToDb();
  ui.context.fetch = send;
  ui.context.addTodo('Book the venue');
  await ui.context.saveTodosToDb();
  await Promise.all(saves.made);
  assert.deepEqual((await stored()).map(item => item.text), ['Send the quote', 'Book the venue']);
});

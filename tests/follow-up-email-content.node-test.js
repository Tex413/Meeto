'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const followUp = require('../follow-up-email');

const recap = JSON.stringify({ summary: 'We talked.', decisions: ['Ship on Friday.'], open_questions: [] });
const meeting = (todos, summary = recap) => ({ title: 'Plan', started_at: '2026-12-10T10:00:00Z', summary, todos: JSON.stringify(todos) });
const draft = m => followUp.buildDraft(followUp.meetingFacts(m), null);

test('a to-do already ticked done is left out', () => {
  const { body } = draft(meeting([{ text: 'Open one', done: false }, { text: 'Finished one', done: true }]));
  assert.match(body, /- Open one/);
  assert.doesNotMatch(body, /Finished one/);
});

test('a meeting with no to-dos has no to-do section and no empty headings', () => {
  const { body } = draft(meeting([]));
  assert.doesNotMatch(body, /to-dos/i);
  const allDone = draft(meeting([{ text: 'x', done: true }])).body;
  assert.doesNotMatch(allDone, /to-dos/i);
  const noDecisions = draft(meeting([{ text: 'Do it', done: false }], JSON.stringify({ summary: 'We talked.', decisions: [], open_questions: [] }))).body;
  assert.doesNotMatch(noDecisions, /Decisions/);
  for (const text of [body, allDone, noDecisions]) assert.doesNotMatch(text, /:\n\n(?:Best|$)/, 'no heading is followed by nothing');
});

test('owner and due date show only when set, and a blank owner never prints as undefined or null', () => {
  const { body } = draft(meeting([
    { text: 'A', done: false, owner: '   ', due: '' }, { text: 'B', done: false, owner: null, due: null },
    { text: 'C', done: false, owner: 'Sam' }, { text: 'D', done: false, due: '2026-01-02' },
    { text: 'E', done: false, owner: 'Kim', due: '2026-03-04' }, 'plain string to-do']));
  assert.match(body, /- A\n/);
  assert.match(body, /- B\n/);
  assert.match(body, /- C \(owner: Sam\)\n/);
  assert.match(body, /- D \(due: 2026-01-02\)\n/);
  assert.match(body, /- E \(owner: Kim, due: 2026-03-04\)\n/);
  assert.match(body, /- plain string to-do\n/);
  assert.doesNotMatch(body, /undefined|null|unassigned|no date/i);
});

test('an invalid due date is not printed', () => {
  const { body } = draft(meeting([{ text: 'A', done: false, due: 'next week' }]));
  assert.match(body, /- A\n/);
});

test('the AI reply is read safely: a missing subject or opening is refused', () => {
  assert.equal(followUp.parseAiReply('nonsense'), null);
  assert.equal(followUp.parseAiReply('{"subject":"","intro":"x"}'), null);
  assert.deepEqual(followUp.parseAiReply('Here: {"subject":"S","intro":"I","closing":""}'), { subject: 'S', intro: 'I', closing: '' });
});

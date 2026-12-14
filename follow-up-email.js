'use strict';
// Follow-up email drafts. The AI writes only the subject, a short opening and a short closing from the
// meeting's saved recap and open to-dos; the decisions and to-do lists are always assembled here from the
// saved data, so an owner or due date can never be dropped or invented.
const meetingTools = require('./meeting-tools');

const MAX_FIELD = 600;
const clean = text => String(text || '').replace(/\s+/g, ' ').trim();

const FOLLOW_UP_SYSTEM = 'You help a person write a short, friendly follow-up email after a meeting. '
  + 'You are given only the meeting title, date, a saved recap, decisions and open to-dos. Use nothing else and never invent '
  + 'names, dates, decisions or tasks. Return ONLY a JSON object with exactly these keys: '
  + '"subject" (under 90 characters, plain text), '
  + '"intro" (one or two plain sentences that thank the readers and say what the email recaps), '
  + '"closing" (one short plain sentence asking people to reply with corrections). '
  + 'Do not list the decisions or to-dos yourself; they are added for you. No markdown, no greeting, no sign-off.';

function dayOf(value) {
  const d = value ? new Date(value) : null;
  return d && !isNaN(d) ? d.toISOString().slice(0, 10) : '';
}

// "Send the notes (owner: Alex, due: 2026-12-18)"; each part only when set.
function todoLine(todo, withOwner = true) {
  const owner = withOwner ? clean(todo.owner) : '', due = clean(todo.due);
  const parts = [];
  if (owner) parts.push('owner: ' + owner);
  if (due) parts.push('due: ' + due);
  return '- ' + clean(todo.text) + (parts.length ? ' (' + parts.join(', ') + ')' : '');
}

function openTodos(todosJson) {
  return meetingTools.parseTodos(todosJson).filter(t => !t.done && clean(t.text))
    .map(t => ({ text: clean(t.text), owner: meetingTools.checkOwner(t.owner).error ? '' : clean(meetingTools.checkOwner(t.owner).value),
      due: meetingTools.checkDue(t.due).error ? '' : clean(meetingTools.checkDue(t.due).value) }));
}

// What is known about one meeting, from saved data only. Never the transcript.
function meetingFacts(meeting) {
  const recap = meetingTools.parseStoredSummary(meeting.summary);
  const list = v => (Array.isArray(v) ? v : []).map(clean).filter(Boolean);
  return {
    title: clean(meeting.title) || 'Untitled meeting',
    date: dayOf(meeting.started_at),
    participants: meetingTools.participantNames(meeting).map(clean).filter(Boolean),
    summary: recap ? clean(recap.summary) : '',
    decisions: recap ? list(recap.decisions) : [],
    todos: openTodos(meeting.todos),
  };
}

// Project facts: open to-dos of every meeting in the project, grouped by owner (no owner last).
function projectFacts(projectName, meetings) {
  const items = meetingTools.collectTodos(meetings, { view: 'origin' }).map(i => ({ text: clean(i.text), owner: clean(i.owner), due: clean(i.due), meeting: i.meetingTitle }));
  items.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const groups = new Map();
  for (const item of items) {
    const key = item.owner || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const owners = [...groups.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
  if (groups.has('')) owners.push('');
  return { title: clean(projectName), project: true, meetingCount: meetings.length,
    groups: owners.map(owner => ({ owner, todos: groups.get(owner) })), todoCount: items.length };
}

// The text the AI is given (and nothing more).
function aiInput(facts) {
  const lines = [facts.project ? 'Project: ' + facts.title : 'Meeting: ' + facts.title];
  if (facts.project) {
    lines.push('Meetings in project: ' + facts.meetingCount, 'Open to-dos: ' + facts.todoCount);
    for (const g of facts.groups) { lines.push((g.owner || 'No owner yet') + ':'); g.todos.forEach(t => lines.push(todoLine(t, false))); }
  } else {
    if (facts.date) lines.push('Date: ' + facts.date);
    if ((facts.participants || []).length) lines.push('People named in the meeting: ' + facts.participants.join(', '));
    if (facts.summary) lines.push('Recap: ' + facts.summary);
    if (facts.decisions.length) lines.push('Decisions:', ...facts.decisions.map(d => '- ' + d));
    if (facts.todos.length) lines.push('Open to-dos:', ...facts.todos.map(t => todoLine(t)));
  }
  return lines.join('\n');
}

function parseAiReply(reply) {
  const match = String(reply || '').match(/\{[\s\S]*\}/);
  if (!match) return null;
  let data; try { data = JSON.parse(match[0]); } catch (_) { return null; }
  const subject = clean(data && data.subject).slice(0, 150);
  const intro = clean(data && data.intro).slice(0, MAX_FIELD);
  const closing = clean(data && data.closing).slice(0, MAX_FIELD);
  return subject && intro ? { subject, intro, closing } : null;
}

// ai is null for the local, no-AI draft.
function buildDraft(facts, ai) {
  const subject = ai ? ai.subject : (facts.project ? 'Open to-dos: ' + facts.title : 'Follow-up: ' + facts.title + (facts.date ? ' (' + facts.date + ')' : ''));
  const lines = ['Hi all,', ''];
  if (ai) lines.push(ai.intro, '');
  else if (facts.project) lines.push('Here are the open to-dos for ' + facts.title + '.', '');
  else lines.push('Thanks for meeting' + (facts.date ? ' on ' + facts.date : '') + '. Here is a recap of ' + facts.title + '.', '');
  if (!facts.project && (facts.participants || []).length) lines.push('People in the meeting: ' + facts.participants.join(', '), '');
  if (!facts.project && facts.summary && !ai) lines.push(facts.summary, '');
  if (!facts.project && facts.decisions.length) lines.push('Decisions:', ...facts.decisions.map(d => '- ' + d), '');
  if (facts.project) {
    if (facts.groups.length) {
      lines.push('Open to-dos:', '');
      for (const g of facts.groups) lines.push((g.owner || 'No owner yet') + ':', ...g.todos.map(t => todoLine(t, false)), '');
    }
  } else if (facts.todos.length) {
    lines.push('Open to-dos:', ...facts.todos.map(t => todoLine(t)), '');
  }
  lines.push(ai && ai.closing ? ai.closing : 'Please reply if anything here is wrong or missing.', '', 'Best regards,');
  return { subject, body: lines.join('\n') + '\n' };
}

// Has something worth emailing: a recap, or at least one open to-do.
const hasContent = facts => !!(facts.summary || (facts.decisions || []).length || (facts.todos || []).length || (facts.groups || []).length);

module.exports = { FOLLOW_UP_SYSTEM, meetingFacts, projectFacts, aiInput, parseAiReply, buildDraft, hasContent, openTodos };

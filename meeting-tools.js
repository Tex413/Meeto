'use strict';

// Search, recap and transcript-export helpers for saved meetings. Pure functions: server.js owns the
// database, the routes and the call to the AI provider.

const MIN_SUMMARY_WORDS = 20;
const MAX_SUMMARY_CHARS = 150000;
const SNIPPET_RADIUS = 60;

function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function todoTexts(todosJson) {
  try {
    const items = JSON.parse(todosJson || '[]');
    if (!Array.isArray(items)) return [];
    return items.map(item => (typeof item === 'string' ? item : item && item.text)).filter(text => typeof text === 'string' && text);
  } catch (_) { return []; }
}

// A short piece of `text` around the first case-insensitive match, split so the page can highlight
// the match without inserting markup.
function snippetAround(text, needle) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const at = flat.toLowerCase().indexOf(needle.toLowerCase());
  if (at === -1) return null;
  const from = Math.max(0, at - SNIPPET_RADIUS);
  const to = Math.min(flat.length, at + needle.length + SNIPPET_RADIUS);
  return {
    before: (from > 0 ? '…' : '') + flat.slice(from, at),
    match: flat.slice(at, at + needle.length),
    after: flat.slice(at + needle.length, to) + (to < flat.length ? '…' : ''),
  };
}

// meetings: [{ id, title, started_at, ended_at, word_count, transcript, todos, cards: [{ title, body }] }]
// Cards the caller passes must already exclude deleted ones and other accounts' meetings.
function searchMeetings(meetings, query) {
  const needle = String(query || '').trim();
  if (!needle) return [];
  const results = [];
  for (const meeting of meetings) {
    const sources = [
      ['Title', [meeting.title]],
      ['Transcript', [meeting.transcript]],
      ['Card', (meeting.cards || []).map(card => `${card.title || ''}. ${card.body || ''}`)],
      ['To-do', todoTexts(meeting.todos)],
    ];
    for (const [field, texts] of sources) {
      const hit = texts.map(text => snippetAround(text, needle)).find(Boolean);
      if (hit) {
        results.push({
          id: meeting.id, title: meeting.title, started_at: meeting.started_at, ended_at: meeting.ended_at,
          word_count: meeting.word_count, card_count: (meeting.cards || []).length,
          project_id: meeting.project_id === undefined ? null : meeting.project_id, project_name: meeting.project_name || null,
          interrupted: !!meeting.interrupted,
          snippet: { field, ...hit },
        });
        break;
      }
    }
  }
  return results;
}

// ── Recap ───────────────────────────────────────────────────────────────────

const SUMMARY_SYSTEM = 'You write an honest recap of a meeting from its transcript. Use ONLY what the transcript says: '
  + 'never add names, numbers, dates, decisions or questions that are not in it. '
  + 'Return ONLY a JSON object with exactly these keys: '
  + '"summary" (a string of 2-5 plain sentences), '
  + '"decisions" (an array of short strings, one per decision the participants actually reached), '
  + '"open_questions" (an array of short strings, one per question or issue left unresolved). '
  + 'Use an empty array when the transcript has no decisions or no open questions. No markdown, no commentary.';

function summaryTranscript(transcript) {
  const text = String(transcript || '').trim();
  return text.length > MAX_SUMMARY_CHARS
    ? { text: text.slice(0, MAX_SUMMARY_CHARS), truncated: true }
    : { text, truncated: false };
}

// Null unless the transcript can be summarized; otherwise the message that says what to fix.
function transcriptProblem(transcript) {
  const words = countWords(transcript);
  if (words === 0) {
    return { error: 'no_transcript', message: 'This meeting has no saved transcript, so there is nothing to summarize. '
      + 'Record a meeting with speech, or use Generate transcript on a recording, then try again.' };
  }
  if (words < MIN_SUMMARY_WORDS) {
    return { error: 'transcript_too_short', message: `The transcript has only ${words} word${words === 1 ? '' : 's'}; `
      + `a recap needs at least ${MIN_SUMMARY_WORDS}. Record a longer meeting and try again.` };
  }
  return null;
}

function stringList(value) {
  if (!Array.isArray(value)) return null;
  return value.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim());
}

// Returns { summary, decisions, open_questions } or null when the reply is not a usable recap.
function parseSummary(reply) {
  const match = String(reply || '').match(/\{[\s\S]*\}/);
  if (!match) return null;
  let data;
  try { data = JSON.parse(match[0]); } catch (_) { return null; }
  const decisions = stringList(data && data.decisions);
  const openQuestions = stringList(data && data.open_questions);
  const summary = data && typeof data.summary === 'string' ? data.summary.trim() : '';
  if (!summary || !decisions || !openQuestions) return null;
  return { summary, decisions, open_questions: openQuestions };
}

// ── Transcript download ─────────────────────────────────────────────────────

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

// A file name that is safe on Windows: no reserved characters, no reserved device names, no trailing dots or spaces.
function fileNameFor(title, extension = '.txt', suffix = '') {
  let base = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  base = base.replace(/[. ]+$/, '');
  if (!base || WINDOWS_RESERVED.test(base.split('.')[0])) base = base ? '_' + base : 'meeting';
  return base + suffix + extension;
}

function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function parseStoredSummary(stored) {
  if (!stored) return null;
  try {
    const data = JSON.parse(stored);
    return data && typeof data.summary === 'string' ? data : null;
  } catch (_) { return null; }
}

function transcriptExport(meeting) {
  const lines = [meeting.title || 'Untitled meeting', ''];
  const date = meeting.started_at ? new Date(meeting.started_at) : null;
  lines.push('Date: ' + (date && !isNaN(date) ? date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown'), '');
  const recap = parseStoredSummary(meeting.summary);
  if (recap) {
    lines.push('RECAP', '=====', recap.summary, '');
    lines.push('Decisions:');
    lines.push(...(recap.decisions.length ? recap.decisions.map(item => '- ' + item) : ['- None recorded']), '');
    lines.push('Open questions:');
    lines.push(...(recap.open_questions.length ? recap.open_questions.map(item => '- ' + item) : ['- None recorded']), '');
  }
  lines.push('TRANSCRIPT', '==========', (meeting.transcript || '').trim() || '(no transcript saved)', '');
  return lines.join('\r\n');
}

// ── Action items across meetings ────────────────────────────────────────────

function parseTodos(todosJson) {
  try {
    const items = JSON.parse(todosJson || '[]');
    if (!Array.isArray(items)) return [];
    return items.map(item => (typeof item === 'string' ? { text: item, done: false } : item))
      .filter(item => item && typeof item.text === 'string' && item.text.trim());
  } catch (_) { return []; }
}

// meetings: [{ id, title, started_at, todos }] already limited to the signed-in account's live meetings.
// Newest meeting first; within a meeting the saved order. Items carry their position so one can be ticked.
function collectTodos(meetings, { includeDone = false, view = 'latest' } = {}) {
  const sorted = [...meetings].sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  const alive = new Set(meetings.map(m => m.id));
  const items = [];
  for (const meeting of sorted) {
    let raw = [];
    try { raw = JSON.parse(meeting.todos || '[]'); } catch (_) { raw = []; }
    if (!Array.isArray(raw)) raw = [];
    raw.forEach((entry, index) => {
      const todo = typeof entry === 'string' ? { text: entry, done: false } : entry;
      if (!todo || typeof todo.text !== 'string' || !todo.text.trim()) return;
      if (todo.done && !includeDone) return;
      // A to-do carried into a newer meeting is open once: in the newer one ('latest'), or under the
      // meeting that first raised it ('origin', used by the project download).
      const carriedOn = !!(todo.carried_to && todo.carried_to.meetingId);
      const copy = todo.carried && typeof todo.carried === 'object' ? todo.carried : null;
      if (view === 'latest' && carriedOn && !todo.done) return;
      if (view === 'origin' && copy && copy.meetingId && alive.has(copy.meetingId)) return;
      const carriedFrom = copy ? (copy.deleted || !copy.meetingId ? { deleted: true } : { meetingId: copy.meetingId, title: copy.title || 'Untitled meeting', startedAt: copy.startedAt || null }) : null;
      const movedTo = view === 'origin' && carriedOn ? meetings.find(m => m.id === todo.carried_to.meetingId) : null;
      items.push({ meetingId: meeting.id, meetingTitle: meeting.title || 'Untitled meeting', meetingStartedAt: meeting.started_at,
        index, id: todo.id === undefined ? null : todo.id, text: todo.text, done: !!todo.done, carriedFrom,
        ...(movedTo ? { carriedInto: movedTo.title || 'Untitled meeting' } : {}) });
    });
  }
  return items;
}

// Returns the new todos JSON, or null when no such item exists. The item is found by id when it has one,
// otherwise by position; the text must still match so a stale screen cannot tick the wrong item.
function setTodoDone(todosJson, { id, index, text }, done) {
  let items;
  try { items = JSON.parse(todosJson || '[]'); } catch (_) { return null; }
  if (!Array.isArray(items)) return null;
  let at = -1;
  if (id !== undefined && id !== null) at = items.findIndex(item => item && typeof item === 'object' && item.id === id);
  else if (Number.isInteger(index)) at = index;
  if (at < 0 || at >= items.length) return null;
  const current = typeof items[at] === 'string' ? { text: items[at], done: false } : items[at];
  if (!current || typeof current.text !== 'string') return null;
  if (typeof text === 'string' && text !== current.text) return null;
  items[at] = { ...current, done: !!done };
  return JSON.stringify(items);
}

function icsEscape(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function icsFold(line) {
  const out = [];
  let rest = line;
  while (rest.length > 73) { out.push(rest.slice(0, 73)); rest = ' ' + rest.slice(73); }
  out.push(rest);
  return out.join('\r\n');
}

// Every action item of one meeting; done ones are marked COMPLETED.
function todosIcs(meeting) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const body = parseTodos(meeting.todos).map((todo, i) => [
    'BEGIN:VTODO', `UID:meeteor-${meeting.id}-${i}@meeteor`, 'DTSTAMP:' + stamp,
    icsFold('SUMMARY:' + icsEscape(todo.text)),
    todo.done ? 'STATUS:COMPLETED' : 'STATUS:NEEDS-ACTION', 'PRIORITY:5', 'END:VTODO',
  ].join('\r\n'));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Meeteor//Tasks//1.0//EN', 'CALSCALE:GREGORIAN', ...body, 'END:VCALENDAR', ''].join('\r\n');
}

// The same items as plain text, done ones under COMPLETED.
function todosText(meeting) {
  const todos = parseTodos(meeting.todos);
  const lines = ['MEETING ACTION ITEMS', '===================', ''];
  const open = todos.filter(todo => !todo.done), done = todos.filter(todo => todo.done);
  if (open.length) lines.push('OPEN:', ...open.map(todo => '  [ ] ' + todo.text), '');
  if (done.length) lines.push('COMPLETED:', ...done.map(todo => '  [x] ' + todo.text), '');
  return lines.join('\r\n');
}

// ── Recap as Markdown ───────────────────────────────────────────────────────

function mdLine(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }

function recapMarkdown(meeting, cards) {
  const date = meeting.started_at ? new Date(meeting.started_at) : null;
  const lines = ['# ' + (mdLine(meeting.title) || 'Untitled meeting'), '',
    '**Date:** ' + (date && !isNaN(date) ? date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown'), ''];
  const recap = parseStoredSummary(meeting.summary);
  const none = '_None recorded in the transcript._';
  if (meeting.project_name) lines.splice(2, 0, '**Project:** ' + mdLine(meeting.project_name), '');
  if (meeting.interrupted) lines.push('> This meeting was interrupted: it was never ended, so the text stops at the last autosave.', '');
  lines.push('## Summary', '', recap ? mdLine(recap.summary)
    : '_No recap has been written for this meeting yet. Open it in Meeteor, press Summarize, then download again._', '');
  if (recap) {
    lines.push('## Decisions', '', ...(recap.decisions && recap.decisions.length ? recap.decisions.map(item => '- ' + mdLine(item)) : [none]), '');
    lines.push('## Open questions', '', ...(recap.open_questions && recap.open_questions.length ? recap.open_questions.map(item => '- ' + mdLine(item)) : [none]), '');
  }
  lines.push('## Key cards', '');
  if (cards.length) cards.forEach(card => lines.push('- **' + mdLine(card.title || card.tag || 'Card') + '**: ' + mdLine(card.body)));
  else lines.push('_No cards were saved for this meeting._');
  lines.push('', '## Action items', '');
  const todos = parseTodos(meeting.todos);
  if (todos.length) todos.forEach(todo => lines.push((todo.done ? '- [x] ' : '- [ ] ') + mdLine(todo.text)));
  else lines.push('_No action items were saved for this meeting._');
  lines.push('', '---', recap
    ? '_Recap written by AI from the saved transcript' + (recap.created_at ? ' on ' + String(recap.created_at).slice(0, 10) : '') + '. Check it against the transcript before relying on it._'
    : '_Exported from Meeteor._', '');
  return lines.join('\n');
}

// ── Asking about past meetings ──────────────────────────────────────────────

const STOPWORDS = new Set(('a an and are as at be but by can did do does for from had has have how i if in into is it its me my of on or our '
  + 'so than that the their them then there these they this to us was we were what when where which who why will with would you your '
  + 'about said say tell decide decided decision meeting meetings last past ever any all').split(' '));
const MAX_SOURCES = 5;
const EXCERPT_CHARS = 2500;

function questionTerms(question) {
  const words = String(question || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(words.filter(word => word.length > 2 && !STOPWORDS.has(word)))];
}

// Excerpts of one meeting around where the question's words occur, or null when none occur.
// meeting: { title, started_at, transcript, todos, summary, cards: [{ title, body }] }
function meetingExcerpt(meeting, terms) {
  const recap = parseStoredSummary(meeting.summary);
  const parts = [];
  if (recap) parts.push('Recap: ' + recap.summary + ' Decisions: ' + (recap.decisions || []).join('; '));
  (meeting.cards || []).forEach(card => parts.push(`Card "${card.title || ''}": ${card.body || ''}`));
  todoTexts(meeting.todos).forEach(text => parts.push('Action item: ' + text));
  const transcript = String(meeting.transcript || '').replace(/\s+/g, ' ');
  const haystack = ((meeting.title || '') + ' ' + parts.join(' ') + ' ' + transcript).toLowerCase();
  const matched = terms.filter(term => haystack.includes(term));
  if (!matched.length) return null;
  const windows = [];
  const lower = transcript.toLowerCase();
  let budget = EXCERPT_CHARS;
  for (const term of matched) {
    const at = lower.indexOf(term);
    if (at === -1 || budget <= 0) continue;
    const from = Math.max(0, at - 400), to = Math.min(transcript.length, at + 600);
    if (windows.some(([f, t]) => from < t && to > f)) continue;
    windows.push([from, to]);
    budget -= to - from;
  }
  windows.sort((a, b) => a[0] - b[0]);
  const spoken = windows.length
    ? '\nTranscript: ' + windows.map(([f, t]) => (f > 0 ? '…' : '') + transcript.slice(f, t) + (t < transcript.length ? '…' : '')).join(' … ')
    : '';
  return { score: matched.length, text: (parts.join('\n').slice(0, 1500) + spoken).trim() };
}

// The saved meetings that mention the question's words, best first (ties: newest first).
function pickSources(meetings, question) {
  const terms = questionTerms(question);
  if (!terms.length) return [];
  return meetings.map(meeting => ({ meeting, excerpt: meetingExcerpt(meeting, terms) })).filter(entry => entry.excerpt)
    .sort((a, b) => b.excerpt.score - a.excerpt.score || String(b.meeting.started_at || '').localeCompare(String(a.meeting.started_at || '')))
    .slice(0, MAX_SOURCES);
}

const ASK_SYSTEM = 'You answer a question about the user\'s past meetings using ONLY the numbered meeting excerpts provided. '
  + 'Never add facts that are not in them. Answer in 1-6 plain sentences and cite the meetings you used like [1] or [2]. '
  + 'If the excerpts do not answer the question, say so plainly instead of guessing.';

function askPrompt(question, sources) {
  return sources.map((entry, i) => `[${i + 1}] Meeting "${entry.meeting.title || 'Untitled'}" on ${String(entry.meeting.started_at || '').slice(0, 10)}\n${entry.excerpt.text}`).join('\n\n')
    + '\n\nQuestion: ' + question;
}

// The sources the answer cites; when it cites none, every meeting that was shown to the AI.
function citedSources(answer, sources) {
  const cited = new Set((String(answer).match(/\[(\d+)\]/g) || []).map(tag => Number(tag.slice(1, -1))));
  const used = sources.filter((_, i) => cited.has(i + 1));
  return used.length ? used : sources;
}

// ── Names, projects and interrupted meetings ────────────────────────────────

const MAX_TITLE = 120;
const MAX_PROJECT_NAME = 60;

// { value } with the name trimmed and its inner spaces collapsed, or { error, message } saying what to change.
function checkName(raw, what, max) {
  const value = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, ' ').trim();
  const label = what.charAt(0).toUpperCase() + what.slice(1);
  if (!value) return { error: 'name_required', message: `${label} cannot be empty. Type a ${what} and try again.` };
  if (value.length > max) return { error: 'name_too_long', message: `${label} is too long (${value.length} characters). Keep it to ${max} characters or fewer.` };
  return { value };
}

// A meeting with no end time whose live page has stopped saving: the app was closed or crashed mid-meeting.
function isInterrupted(meeting, liveWindowMs) {
  if (!meeting || meeting.ended_at) return false;
  const last = Date.parse(meeting.last_saved_at || meeting.started_at || '');
  return Number.isNaN(last) ? true : Date.now() - last > liveWindowMs;
}

// One text file with the open to-dos of every meeting in a project, grouped by meeting.
function projectTodosText(projectName, meetings) {
  const lines = ['OPEN TO-DOS: ' + projectName, '='.repeat(11 + projectName.length), ''];
  const items = collectTodos(meetings, { view: 'origin' });
  if (!items.length) lines.push('No open to-dos in this project.', '');
  let current = null;
  for (const item of items) {
    if (item.meetingId !== current) {
      current = item.meetingId;
      const date = item.meetingStartedAt ? new Date(item.meetingStartedAt).toISOString().slice(0, 10) : 'unknown date';
      lines.push(`${item.meetingTitle} (${date})`);
    }
    lines.push('  [ ] ' + item.text + (item.carriedInto ? ' (carried into ' + item.carriedInto + ')' : '')
      + (item.carriedFrom && item.carriedFrom.deleted ? ' (carried from a deleted meeting)' : ''));
  }
  return lines.join('\r\n') + (items.length ? '\r\n' : '');
}

module.exports = {
  checkName, isInterrupted, projectTodosText, MAX_TITLE, MAX_PROJECT_NAME,
  collectTodos, setTodoDone, todosIcs, todosText, recapMarkdown, pickSources, ASK_SYSTEM, askPrompt, citedSources, questionTerms,
  MIN_SUMMARY_WORDS, SUMMARY_SYSTEM, searchMeetings, summaryTranscript, transcriptProblem, parseSummary,
  parseStoredSummary, fileNameFor, contentDisposition, transcriptExport,
};

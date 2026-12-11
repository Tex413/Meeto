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

function fileNameFor(title) {
  const base = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return (base || 'meeting') + '.txt';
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

module.exports = {
  MIN_SUMMARY_WORDS, SUMMARY_SYSTEM, searchMeetings, summaryTranscript, transcriptProblem, parseSummary,
  parseStoredSummary, fileNameFor, contentDisposition, transcriptExport,
};

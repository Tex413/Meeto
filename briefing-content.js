'use strict';

// What a spoken briefing says and how it answers follow-ups. Pure functions over the account's saved
// meetings: every figure is counted here from those records, never written by a model, and anything the
// records do not hold is reported as unknown. briefing.js owns the database and the routes.

const meetingTools = require('./meeting-tools');
const { recapOf } = require('./project-memory');

const KINDS = new Set(['daily', 'weekly']);
const WINDOW_DAYS = { daily: 1, weekly: 7 };
const DAY_MS = 24 * 60 * 60 * 1000;
const SPOKEN_ITEMS = 3;
const LISTED_ITEMS = 10;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ORDINALS = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4, last: -1 };

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// The calendar day in the listener's own time, so an evening meeting is not reported as the next day.
const dayOf = (iso, tzOffset = 0) => (iso && !Number.isNaN(Date.parse(iso))
  ? clockLabel(iso, tzOffset).slice(0, 10) : 'an unknown date');

// "as of" in the listener's own time; offset is what Date#getTimezoneOffset returns in their browser.
function clockLabel(iso, tzOffset = 0) {
  return new Date(Date.parse(iso) - tzOffset * 60000).toISOString().slice(0, 16).replace('T', ' ');
}

const sourceOf = (meeting, tzOffset) => `“${meeting.title || 'Untitled meeting'}” on ${dayOf(meeting.started_at, tzOffset)}`;

// meetings: [{ id, title, started_at, summary, todos, project_name }] of one account.
// sessions: earlier briefings [{ id, kind, started_at, decisions: [{text, at}], actions: [{text, owner, due, done}] }].
function buildFacts({ kind, meetings, sessions = [], now = new Date(), today, tzOffset = 0 }) {
  const windowDays = WINDOW_DAYS[kind];
  const since = now.getTime() - windowDays * DAY_MS;
  const day = meetingTools.todayFrom(today);
  const sorted = [...meetings].sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  const inWindow = sorted.filter(m => Date.parse(m.started_at) >= since);
  const latest = sorted.find(m => !Number.isNaN(Date.parse(m.started_at))) || null;

  const decisions = [];
  const questions = [];
  let withoutRecap = 0;
  for (const meeting of inWindow) {
    const recap = recapOf(meeting.summary);
    if (!recap) { withoutRecap += 1; continue; }
    decisions.push(...recap.decisions.map(text => ({ text, source: sourceOf(meeting, tzOffset), meetingId: meeting.id })));
    questions.push(...recap.open_questions.map(text => ({ text, source: sourceOf(meeting, tzOffset), meetingId: meeting.id })));
  }

  const items = meetingTools.collectTodos(meetings, { includeDone: true })
    .map(item => ({ ...item, source: sourceOf({ title: item.meetingTitle, started_at: item.meetingStartedAt }, tzOffset) }));
  for (const session of sessions) {
    const source = `your ${session.kind} briefing on ${dayOf(session.started_at, tzOffset)}`;
    session.actions.forEach((action, index) => items.push({ ...action, sessionId: session.id, index, source }));
    decisions.push(...session.decisions.filter(d => Date.parse(d.at) >= since).map(d => ({ text: d.text, source })));
  }
  const open = meetingTools.arrangeTodos(items.filter(item => !item.done), { today: day });

  const stale = !!latest && Date.parse(latest.started_at) < since;
  const gaps = [];
  if (!latest) gaps.push('No saved meetings were found, so there is nothing to report from meetings.');
  else if (stale) {
    const age = Math.floor((now.getTime() - Date.parse(latest.started_at)) / DAY_MS);
    gaps.push(`Stale data: the latest saved meeting is ${sourceOf(latest, tzOffset)}, ${plural(age, 'day')} old.`);
  }
  if (withoutRecap) {
    gaps.push(`Missing: ${plural(withoutRecap, 'meeting')} in this period ${withoutRecap === 1 ? 'has' : 'have'} no recap, `
      + 'so their decisions and open questions are unknown.');
  }
  const noOwner = open.filter(item => !item.owner).length;
  const noDue = open.filter(item => !item.due).length;
  if (noOwner) gaps.push(`Missing: ${plural(noOwner, 'open action item')} ${noOwner === 1 ? 'has' : 'have'} no owner.`);
  if (noDue) gaps.push(`Missing: ${plural(noDue, 'open action item')} ${noDue === 1 ? 'has' : 'have'} no due date.`);

  return {
    kind, windowDays, asOf: now.toISOString(), today: day, tzOffset, stale, gaps,
    meetings: inWindow.map(m => ({ id: m.id, title: m.title || 'Untitled meeting', date: dayOf(m.started_at, tzOffset),
      project: m.project_name || '' })),
    // Without a single recap in the period, "no decisions" would be a claim the records cannot support.
    recapsMissing: inWindow.length > 0 && withoutRecap === inWindow.length,
    decisions, questions, open,
    overdue: open.filter(item => item.overdue),
    dueSoon: open.filter(item => item.dueSoon),
    doneCount: items.filter(item => item.done).length,
  };
}

function itemLine(item) {
  return `${item.text} (owner: ${item.owner || 'not recorded'}, due: ${item.due || 'not recorded'}), from ${item.source}`;
}

const textLine = entry => `${entry.text}, from ${entry.source}`;

function sentence(line) {
  return /[.!?]$/.test(line) ? line : line + '.';
}

function numbered(lines, limit = SPOKEN_ITEMS) {
  const shown = lines.slice(0, limit).map((line, i) => `${i + 1}: ${sentence(line)}`);
  if (lines.length > limit) shown.push(`And ${lines.length - limit} more; ask for the full list.`);
  return shown.join(' ');
}

// The opening, one paragraph per topic. `previous` is the last briefing of this kind, or null.
function script(facts, { previous = null, tzOffset = 0 } = {}) {
  const period = facts.kind === 'daily' ? 'the last 24 hours' : 'the last 7 days';
  const lines = [`Your ${facts.kind} briefing, as of ${clockLabel(facts.asOf, tzOffset)}. I am an AI assistant.`];
  if (previous && (previous.decisions.length || previous.actions.length)) {
    lines.push(`Last time, on ${dayOf(previous.started_at, tzOffset)}, you recorded ${plural(previous.decisions.length, 'decision')} `
      + `and ${plural(previous.actions.length, 'action item')}.`);
  }
  lines.push(`${plural(facts.meetings.length, 'saved meeting')} in ${period}.`);
  lines.push(`${plural(facts.open.length, 'open action item')}: ${facts.overdue.length} overdue and `
    + `${facts.dueSoon.length} due within 3 days.`);
  if (facts.overdue.length) lines.push(`Overdue. ${numbered(facts.overdue.map(itemLine))}`);
  if (facts.dueSoon.length) lines.push(`Due soon. ${numbered(facts.dueSoon.map(itemLine))}`);
  if (facts.decisions.length) lines.push(`Decisions. ${numbered(facts.decisions.map(textLine))}`);
  else lines.push(facts.recapsMissing ? 'Decisions: not available.' : 'No decisions are recorded for this period.');
  if (facts.kind === 'weekly') {
    const owners = meetingTools.ownersOf(facts.open)
      .map(owner => `${owner}: ${facts.open.filter(i => i.owner.toLowerCase() === owner.toLowerCase()).length}`);
    if (owners.length) lines.push(`Open items by owner. ${owners.join(', ')}.`);
    if (facts.questions.length) lines.push(`Open questions. ${numbered(facts.questions.map(textLine))}`);
  }
  lines.push(...facts.gaps);
  lines.push('Ask a follow-up, or say “action item”, “decision” or “schedule the next briefing”.');
  return lines;
}

// ── dates said out loud ──────────────────────────────────────────
function addDays(day, n) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
}

// A date named in `text`, relative to the listener's `today`, or ''.
function spokenDate(text, today) {
  const iso = /\b\d{4}-\d{2}-\d{2}\b/.exec(text);
  if (iso) return meetingTools.checkDue(iso[0]).value || '';
  if (/\btoday\b/i.test(text)) return today;
  if (/\btomorrow\b/i.test(text)) return addDays(today, 1);
  if (/\bnext week\b/i.test(text)) return addDays(today, 7);
  const named = WEEKDAYS.findIndex(name => new RegExp(`\\b${name}\\b`, 'i').test(text));
  if (named === -1) return '';
  const ahead = (named - new Date(today + 'T00:00:00Z').getUTCDay() + 7) % 7;
  return addDays(today, ahead || 7);
}

function spokenTime(text) {
  const match = /\bat (\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i.exec(text);
  if (!match) return '09:00';
  let hour = Number(match[1]);
  const half = (match[3] || '').toLowerCase();
  if (half.startsWith('p') && hour < 12) hour += 12;
  if (half.startsWith('a') && hour === 12) hour = 0;
  const minute = Number(match[2] || 0);
  return hour < 24 && minute < 60 ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : null;
}

// ── requests that would change something ─────────────────────────
const DUE_TAIL = /[\s,]+(?:due |by |on )?(?:today|tomorrow|next week|(?:next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day|\d{4}-\d{2}-\d{2})$/i;

function parseAction(body, today) {
  let text = body.trim().replace(/[.!]+$/, '');
  const due = spokenDate(text, today);
  if (due) text = text.replace(DUE_TAIL, '').trim();
  let owner = '';
  const assigned = /[\s,]+(?:owner|assigned? to|for owner)[\s:]+([\p{L}'-]+)$/iu.exec(text)
    || /[\s,]+for ([\p{Lu}][\p{L}'-]+)$/u.exec(text);
  const lead = /^(?:for )?([\p{Lu}][\p{L}'-]+) (?:to|will|should) /u.exec(text);
  if (assigned) { owner = assigned[1]; text = text.slice(0, assigned.index).trim(); }
  else if (lead) { owner = lead[1]; text = text.slice(lead[0].length).trim(); }
  return { text: text.slice(0, 300), owner: meetingTools.checkOwner(owner).value || '', due };
}

const YES = /^(yes|yes,? please|yes,? save it|yes,? do it|confirm|confirmed|save it|do it|go ahead)[.!]*$/i;
const NO = /^(no|no thanks|no,? don'?t|cancel|cancel that|don'?t|never ?mind|discard( it)?)[.!]*$/i;
const EXTERNAL = /^(?:please |can you |could you |would you )?(send|email|e-mail|share|post|publish|invite|message|text|call|delete|remove|upload|pay|buy|order)\b/i;

// A change the listener asked for, described but not made; null when the words ask for none.
function proposal(said, { today, focusItem }) {
  let match = /^(?:please )?(?:add|record|create|note|new)?\s*(?:an? )?(?:action item|action|to-?do|task)\s*[:,-]?\s+(?:to )?(.+)$/i.exec(said)
    || /^remind me to (.+)$/i.exec(said);
  if (match && !said.endsWith('?') && !/^(items?|list)\b/i.test(match[1])) {
    const action = parseAction(match[1], today);
    if (!action.text) return null;
    return { type: 'action', ...action,
      ask: `Action item: ${action.text}. Owner: ${action.owner || 'not named'}. Due: ${action.due || 'no date'}. Shall I save it?` };
  }
  match = /^(?:please )?(?:(?:record|add|note|log) (?:a |the )?decision|decision)\s*[:,-]?\s+(?:that )?(.+)$/i.exec(said)
    || /^we (?:have )?decided (?:that |to )?(.+)$/i.exec(said);
  if (match && !said.endsWith('?')) {
    const text = match[1].trim().replace(/[.!]+$/, '').slice(0, 300);
    return { type: 'decision', text, ask: `Decision: ${text}. Shall I save it?` };
  }
  if (/\b(schedule|book|set up|set)\b.*\b(next )?(briefing|meeting)\b|^next briefing\b.*\b(on|at|tomorrow)\b/i.test(said)) {
    const date = spokenDate(said, today);
    const time = spokenTime(said);
    if (!date || !time) return { type: 'unclear', ask: 'Say a day, for example “schedule the next briefing tomorrow at 9”.' };
    return { type: 'schedule', at: `${date}T${time}`,
      ask: `Next briefing on ${date} at ${time}. Shall I save it? No invitation is sent to anyone.` };
  }
  if (/^(?:please )?(?:mark|tick|check) .*\b(done|complete|completed|off)\b/i.test(said) || /\b(that|it) is done\b/i.test(said)) {
    if (!focusItem) return { type: 'unclear', ask: 'Which item? Ask for the list, then say “mark the first one done”.' };
    return { type: 'done', item: focusItem, ask: `Mark “${focusItem.text}” as done? Shall I?` };
  }
  return null;
}

// ── follow-up questions ──────────────────────────────────────────
const TOPICS = [
  ['overdue', /\b(overdue|late|behind|slipp)/i],
  ['dueSoon', /\b(due soon|due today|due this week|coming up|due)\b/i],
  ['gaps', /\b(missing|stale|unknown|out of date|how current|how fresh|gaps?)\b/i],
  ['previous', /\b(last time|previous briefing|last briefing)\b/i],
  ['decisions', /\b(decisions?|decided|decide|agreed)\b/i],
  ['questions', /\b(open questions?|questions|unresolved|blockers?|risks?)\b/i],
  ['numbers', /\b(metrics?|numbers?|figures|how many|status|summary|recap)\b/i],
  ['open', /\b(open|action items?|actions|to-?dos?|tasks|outstanding)\b/i],
  ['meetings', /\bmeetings?\b/i],
];
const ITEM_TOPICS = new Set(['open', 'overdue', 'dueSoon', 'owner']);

// What a list entry is a pointer to, so it can be found again on the next turn.
const refOf = item => (item.meetingId ? { meetingId: item.meetingId, id: item.id, index: item.index }
  : { sessionId: item.sessionId, index: item.index });
const sameRef = (a, b) => !!a && a.meetingId === b.meetingId && a.sessionId === b.sessionId && a.id === b.id
  && a.index === b.index;

function entriesFor(topic, facts, owner) {
  if (topic === 'decisions' || topic === 'questions') return facts[topic];
  if (topic === 'owner') return facts.open.filter(item => item.owner.toLowerCase() === owner.toLowerCase());
  return facts[topic === 'open' ? 'open' : topic] || [];
}

// Which listed entry "the second one", "it" or "that" points at; -1 when none.
function referencedIndex(said, state, length) {
  const word = /\b(first|second|third|fourth|fifth|last)\b(?! (time|briefing|week|meeting))/i.exec(said);
  const number = /\b(?:number|item) (\d{1,2})\b/i.exec(said);
  let at = -1;
  if (word) at = ORDINALS[word[1].toLowerCase()];
  else if (number) at = Number(number[1]) - 1;
  else if (/\b(it|that|that one|this one)\b/i.test(said)) at = state.focus ?? (length === 1 ? 0 : -1);
  else return -1;
  if (at === -1 && word && word[1].toLowerCase() === 'last') at = length - 1;
  return at >= 0 && at < length ? at : -1;
}

function describeTopic(topic, facts, owner, previous, limit) {
  const list = entriesFor(topic, facts, owner);
  if (topic === 'gaps') return facts.gaps.length ? facts.gaps.join(' ') : 'Nothing is marked missing or stale.';
  if (topic === 'numbers') {
    return `Counted from saved records: ${plural(facts.meetings.length, 'meeting')} in the period, `
      + `${plural(facts.open.length, 'open action item')}, ${facts.overdue.length} overdue, ${facts.dueSoon.length} due soon, `
      + `${facts.doneCount} marked done in total (when they were completed is not recorded), and `
      + `${facts.recapsMissing ? 'decisions not available' : plural(facts.decisions.length, 'decision')}.`;
  }
  if (topic === 'meetings') {
    return facts.meetings.length
      ? `Meetings in the period. ${numbered(facts.meetings.map(m => `“${m.title}” on ${m.date}`), limit)}`
      : 'No saved meetings in this period.';
  }
  if (topic === 'previous') {
    if (!previous) return 'There is no earlier saved briefing.';
    const lines = [...previous.decisions.map(d => 'Decision: ' + d.text), ...previous.actions.map(a => 'Action item: ' + a.text)];
    return lines.length ? `From ${dayOf(previous.started_at, facts.tzOffset)}. ${numbered(lines, limit)}`
      : `The briefing on ${dayOf(previous.started_at, facts.tzOffset)} recorded no decisions or action items.`;
  }
  const label = { open: 'open action item', overdue: 'overdue item', dueSoon: 'item due soon', decisions: 'decision',
    questions: 'open question', owner: `open item for ${owner}` }[topic];
  if (!list.length) {
    if ((topic === 'decisions' || topic === 'questions') && facts.recapsMissing) {
      return 'Not available: the meetings in this period have no recap.';
    }
    return `I find no ${label} in the saved records.`;
  }
  return `${numbered(list.map(ITEM_TOPICS.has(topic) ? itemLine : textLine), limit)}`;
}

// Answers one turn. state: { topic, owner, focus, last } from the previous turn; the returned state goes
// with the next one. reply is null when the words match nothing here, so a local model may be tried.
function answer(said, { facts, state = {}, previous = null }) {
  const respond = (reply, next = state) => ({ reply, state: { ...next, last: reply } });
  if (/^(please )?(say (that|it) again|repeat( that)?|pardon|what was that)[?.! ]*$/i.test(said)) {
    return respond(state.last || 'I have not said anything yet.');
  }
  if (EXTERNAL.test(said)) {
    return respond('I cannot do that from a briefing. It only reads your saved records, and saves a decision, '
      + 'an action item or the next briefing when you confirm it. Nothing is sent or shared.');
  }

  const owner = meetingTools.ownersOf(facts.open)
    .find(name => new RegExp(`(^|[^\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu').test(said));
  if (owner) return respond(describeTopic('owner', facts, owner, previous, LISTED_ITEMS), { topic: 'owner', owner });

  const list = state.topic ? entriesFor(state.topic, facts, state.owner) : [];
  const at = referencedIndex(said, state, list.length);
  if (at !== -1) {
    const entry = list[at];
    const next = { ...state, focus: at, ref: ITEM_TOPICS.has(state.topic) ? refOf(entry) : undefined };
    if (/\bwho\b/i.test(said) && ITEM_TOPICS.has(state.topic)) {
      return respond(`${entry.owner ? `${entry.owner} owns it` : 'No owner is recorded for it'}, from ${entry.source}.`, next);
    }
    if (/\bwhen\b/i.test(said) && ITEM_TOPICS.has(state.topic)) {
      const due = entry.due ? `It is due ${entry.due}${entry.overdue ? ', so it is overdue' : ''}`
        : 'No due date is recorded for it';
      return respond(`${due}, from ${entry.source}.`, next);
    }
    if (/\b(where|source)\b/i.test(said)) return respond(`It comes from ${entry.source}.`, next);
    return respond(sentence(ITEM_TOPICS.has(state.topic) ? itemLine(entry) : textLine(entry)), next);
  }

  const found = TOPICS.find(([, pattern]) => pattern.test(said));
  const more = /\b(all|full list|more|rest)\b/i.test(said);
  const topic = found ? found[0] : more && state.topic;
  if (!topic) return { reply: null, state };
  const limit = more ? LISTED_ITEMS : SPOKEN_ITEMS;
  const entries = entriesFor(topic, facts, state.owner);
  const ref = ITEM_TOPICS.has(topic) && entries.length === 1 ? refOf(entries[0]) : undefined;
  return respond(describeTopic(topic, facts, state.owner, previous, limit), { topic, owner: state.owner, ref });
}

// The item "mark it done" refers to, found again in the current records.
function focusItem(said, facts, state) {
  const list = state.topic && ITEM_TOPICS.has(state.topic) ? entriesFor(state.topic, facts, state.owner) : [];
  const at = referencedIndex(said.replace(/\b(that|it) is done\b/i, 'that'), { focus: null }, list.length);
  if (at !== -1 && !/\b(it|that|this)\b/i.test(said)) return list[at];
  const held = state.ref && facts.open.find(item => sameRef(state.ref, refOf(item)));
  return held || (at !== -1 ? list[at] : null);
}

// ── free-form questions for the local model ──────────────────────
function factsText(facts) {
  return [
    `As of ${facts.asOf}.`,
    'Meetings in period: ' + (facts.meetings.map(m => `“${m.title}” on ${m.date}`).join('; ') || 'none'),
    ...facts.open.slice(0, 40).map(i => 'Open item: ' + itemLine(i)),
    ...facts.decisions.slice(0, 30).map(d => 'Decision: ' + textLine(d)),
    ...facts.questions.slice(0, 30).map(q => 'Open question: ' + textLine(q)),
    ...facts.gaps,
  ].join('\n');
}

const BRIEFING_SYSTEM = 'You answer a follow-up in a spoken briefing using ONLY the BRIEFING FACTS. Never add a number, '
  + 'date, name or event that is not in them. Name the meeting your answer comes from. If the facts do not answer, say the '
  + 'saved records do not say. Two or three plain sentences. You cannot change, send or share anything.';

// False when a model's reply carries a number the records and the question do not.
function onlyKnownFigures(reply, facts, question) {
  const known = new Set((factsText(facts) + ' ' + question).match(/\d+/g) || []);
  return (String(reply).match(/\d+/g) || []).every(n => known.has(n));
}

module.exports = {
  KINDS, YES, NO, buildFacts, script, answer, proposal, focusItem, spokenDate, factsText, BRIEFING_SYSTEM,
  onlyKnownFigures, clockLabel, sameRef, refOf,
};

'use strict';

// Recurring meetings: the 'Last time' view of a project, carried-forward to-dos and the capped,
// consented project memory that live cards and answers may use. server.js owns the routes and the
// AI call; this module owns the rules, so each can be tested on its own.

const MEMORY_MAX_MEETINGS = 5;
const MEMORY_RECAP_CHARS = 1200;
const MEMORY_TODOS_PER_MEETING = 12;
const MEMORY_TOTAL_CHARS = 6000;
const MAX_NOTE = 1000;

function parseList(json) {
  try { const items = JSON.parse(json || '[]'); return Array.isArray(items) ? items : []; } catch (_) { return []; }
}
const asTodo = entry => (typeof entry === 'string' ? { text: entry, done: false } : entry);
const sameTodo = (item, ref) => {
  const todo = asTodo(item);
  if (!todo || typeof todo.text !== 'string') return false;
  if (ref.todoId !== undefined && ref.todoId !== null) return todo.id === ref.todoId;
  return false;
};

function findTodoIndex(items, ref) {
  let at = items.findIndex(item => sameTodo(item, ref));
  if (at === -1 && (ref.todoId === undefined || ref.todoId === null) && Number.isInteger(ref.index) && items[ref.index] !== undefined) {
    const todo = asTodo(items[ref.index]);
    if (todo && typeof todo.text === 'string' && (typeof ref.text !== 'string' || ref.text === todo.text)) at = ref.index;
  }
  return at;
}

function dayOf(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d) ? d.toISOString().slice(0, 10) : 'unknown date';
}

function recapOf(stored) {
  try {
    const data = JSON.parse(stored || 'null');
    if (!data || typeof data.summary !== 'string') return null;
    const list = value => (Array.isArray(value) ? value.filter(x => typeof x === 'string') : []);
    return { summary: data.summary, decisions: list(data.decisions), open_questions: list(data.open_questions) };
  } catch (_) { return null; }
}

function createProjectMemory({ getDb, dbGet, saveDb }) {
  const rows = (sql, params = []) => {
    const r = getDb().exec(sql, params);
    if (!r.length) return [];
    return r[0].values.map(values => { const row = {}; r[0].columns.forEach((c, i) => { row[c] = values[i]; }); return row; });
  };
  const setTodos = (meetingId, userId, items) => getDb().run('UPDATE meetings SET todos=? WHERE id=? AND user_id=?', [JSON.stringify(items), meetingId, userId]);

  function projectMeetings(userId, projectId) {
    return rows('SELECT id, title, started_at, ended_at, last_saved_at, summary, todos FROM meetings WHERE user_id=? AND project_id=? ORDER BY started_at DESC', [userId, projectId]);
  }

  // The project's standing note, memory setting and the customer's one-time confirmation.
  function projectRow(userId, projectId) {
    return dbGet('SELECT id, name, note, memory_enabled, memory_consent_at, memory_consent_provider FROM projects WHERE id=? AND user_id=?', [projectId, userId]);
  }

  function memoryState(project, provider) {
    const consented = !!project.memory_consent_at && project.memory_consent_provider === provider;
    return { enabled: !!project.memory_enabled && consented, wanted: !!project.memory_enabled, consented, provider };
  }

  // ── carried-forward to-dos ────────────────────────────────────
  // `items` is the new meeting's whole to-do list as the live page holds it. Items with `carried` name an
  // earlier meeting in the same project; each is checked here, never trusted. Ticking a carried item
  // closes the earlier one too, and an earlier item that is carried is hidden from open lists.
  function syncCarried(userId, meetingId, items) {
    const meeting = dbGet('SELECT id, project_id FROM meetings WHERE id=? AND user_id=?', [meetingId, userId]);
    if (!meeting || !Array.isArray(items)) return items;
    const touched = new Map();   // meeting id -> { row, items }
    const source = id => {
      if (!touched.has(id)) {
        const row = dbGet('SELECT id, title, started_at, project_id, todos FROM meetings WHERE id=? AND user_id=?', [id, userId]);
        touched.set(id, row ? { row, items: parseList(row.todos) } : null);
      }
      return touched.get(id);
    };
    const keep = new Set();
    const out = items.map(entry => {
      if (!entry || typeof entry !== 'object' || !entry.carried || typeof entry.carried !== 'object') return entry;
      const ref = entry.carried;
      if (ref.deleted) return { ...entry, carried: { deleted: true } };
      const from = Number.isInteger(ref.meetingId) && ref.meetingId !== meetingId ? source(ref.meetingId) : null;
      if (!from) return { ...entry, carried: { deleted: true } };
      if (meeting.project_id === null || from.row.project_id !== meeting.project_id) { const { carried, ...plain } = entry; return plain; }
      const at = findTodoIndex(from.items, ref);
      if (at === -1) return { ...entry, carried: { deleted: true } };
      const old = { ...asTodo(from.items[at]) };
      old.done = !!entry.done;
      old.carried_to = { meetingId };
      from.items[at] = old;
      keep.add(ref.meetingId + ':' + at);
      const inherit = {};
      if (entry.owner === undefined && old.owner) inherit.owner = old.owner;
      if (entry.due === undefined && old.due) inherit.due = old.due;
      return { ...entry, ...inherit, carried: { meetingId: ref.meetingId, todoId: old.id === undefined ? null : old.id, index: at,
        title: from.row.title || 'Untitled meeting', startedAt: from.row.started_at } };
    });
    // An earlier item that was carried here but is no longer in this list becomes open there again.
    if (meeting.project_id !== null) {
      for (const other of projectMeetings(userId, meeting.project_id)) {
        if (other.id === meetingId) continue;
        const list = source(other.id).items;
        list.forEach((item, at) => {
          if (item && typeof item === 'object' && item.carried_to && item.carried_to.meetingId === meetingId && !keep.has(other.id + ':' + at)) {
            const { carried_to, ...rest } = item; list[at] = rest;
          }
        });
      }
    }
    for (const [id, entry] of touched) if (entry) setTodos(id, userId, entry.items);
    return out;
  }

  // A meeting is gone: its to-dos copied elsewhere say so, and items it had carried away are open again.
  function meetingDeleted(userId, meetingId) {
    for (const other of rows('SELECT id, todos FROM meetings WHERE user_id=? AND todos LIKE ?', [userId, '%' + meetingId + '%'])) {
      const items = parseList(other.todos);
      let changed = false;
      items.forEach((item, at) => {
        if (!item || typeof item !== 'object') return;
        if (item.carried && item.carried.meetingId === meetingId) { items[at] = { ...item, carried: { deleted: true } }; changed = true; }
        else if (item.carried_to && item.carried_to.meetingId === meetingId) { const { carried_to, ...rest } = item; items[at] = rest; changed = true; }
      });
      if (changed) setTodos(other.id, userId, items);
    }
  }

  // Ticking a carried item on the History screen closes the earlier one as well.
  function mirrorDone(userId, meetingId, todosJson) {
    const items = parseList(todosJson);
    const carried = items.filter(item => item && typeof item === 'object' && item.carried && item.carried.meetingId);
    if (carried.length) syncCarried(userId, meetingId, items.map(item => item));
  }

  // ── Last time ─────────────────────────────────────────────────
  function lastTime(userId, projectId, { liveMeetingId = 0, collectTodos }) {
    const meetings = projectMeetings(userId, projectId).filter(m => m.id !== liveMeetingId);
    const previous = meetings[0] || null;
    const open = collectTodos(meetings.map(m => ({ id: m.id, title: m.title, started_at: m.started_at, todos: m.todos })));
    return {
      meeting_count: meetings.length,
      previous: previous && { id: previous.id, title: previous.title || 'Untitled meeting', started_at: previous.started_at,
        recap: recapOf(previous.summary) },
      open_todos: open.map(i => ({ meetingId: i.meetingId, meetingTitle: i.meetingTitle, meetingStartedAt: i.meetingStartedAt,
        id: i.id, index: i.index, text: i.text, owner: i.owner || '', due: i.due || '', carriedFrom: i.carriedFrom || null })),
    };
  }

  // ── project memory for live cards and answers ─────────────────
  // Only this project's saved meetings, never the one running now, newest first, capped in count and size.
  // Meetings with neither a recap nor a to-do add nothing and are not listed as used.
  function buildMemory(userId, projectId, { liveMeetingId = 0 } = {}) {
    const live = liveMeetingId ? dbGet('SELECT started_at FROM meetings WHERE id=? AND user_id=?', [liveMeetingId, userId]) : null;
    const blocks = [];
    const used = [];
    let total = 0;
    for (const m of projectMeetings(userId, projectId)) {
      if (blocks.length >= MEMORY_MAX_MEETINGS) break;
      if (m.id === liveMeetingId || (live && m.started_at >= live.started_at)) continue;
      const recap = recapOf(m.summary);
      const todos = parseList(m.todos).map(asTodo).filter(t => t && typeof t.text === 'string' && t.text.trim()).slice(0, MEMORY_TODOS_PER_MEETING);
      if (!recap && !todos.length) continue;
      const key = 'M' + (blocks.length + 1);
      const lines = [`[${key}] "${(m.title || 'Untitled meeting').slice(0, 120)}" (${dayOf(m.started_at)})`];
      if (recap) {
        let text = 'Recap: ' + recap.summary;
        if (recap.decisions.length) text += ' Decisions: ' + recap.decisions.join('; ') + '.';
        if (recap.open_questions.length) text += ' Open questions: ' + recap.open_questions.join('; ') + '.';
        lines.push(text.slice(0, MEMORY_RECAP_CHARS));
      }
      if (todos.length) lines.push('To-dos: ' + todos.map(t => (t.done ? '[done] ' : '[open] ') + t.text.slice(0, 200)).join(' | '));
      const block = lines.join('\n');
      if (total + block.length > MEMORY_TOTAL_CHARS) break;
      total += block.length;
      blocks.push(block);
      used.push({ key, id: m.id, title: m.title || 'Untitled meeting', started_at: m.started_at });
    }
    if (!blocks.length) return { text: '', used: [] };
    return {
      used,
      text: 'EARLIER MEETINGS IN THIS PROJECT (the customer turned on project memory; these are saved recaps and to-dos from earlier meetings, not what is being said now):\n'
        + blocks.join('\n\n')
        + '\nIf you use something from an earlier meeting, put its tag such as [M1] right after that statement (for a card, add "sources":["M1"]). Never add a tag for a meeting you did not use.',
    };
  }

  return { syncCarried, meetingDeleted, mirrorDone, lastTime, buildMemory, projectRow, memoryState, projectMeetings };
}

// Tags the model put on an answer: returns the answer without them and the tags it used.
function splitCitations(text) {
  const tags = new Set();
  const clean = String(text || '').replace(/\s*\[(M\d+)\]/g, (_, tag) => { tags.add(tag); return ''; }).trim();
  return { text: clean, tags: [...tags] };
}

module.exports = { createProjectMemory, splitCitations, recapOf, MAX_NOTE, MEMORY_MAX_MEETINGS, MEMORY_TOTAL_CHARS, MEMORY_RECAP_CHARS };

'use strict';
// Reads a "meeteor-all-my-data" file back in. This module only checks and cleans the file; server.js writes
// the result inside one database transaction, always into the signed-in account. Nothing here touches the
// network, the AI provider or the log.
const tools = require('./meeting-tools');

const FORMAT = 'meeteor-all-my-data';
const MAX_VERSION = 2;
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_MEETINGS = 5000;
const MAX_TRANSCRIPT = 3 * 1024 * 1024;
const MAX_CARDS = 2000;
const MAX_TODOS = 500;
const MAX_NOTE = 4000;
const SIZE_TEXT = '50 MB';

const refuse = (code, message) => ({ error: { code, message } });
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const validTime = v => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanTodos(list) {
  const known = ['id', 'text', 'done', 'owner', 'due', 'carried', 'carried_to'];
  const items = tools.parseTodos(JSON.stringify(list)).slice(0, MAX_TODOS).map(item => {
    const out = {};
    for (const key of known) if (key in item) out[key] = item[key];
    out.text = String(out.text).slice(0, 2000);
    out.done = !!out.done;
    return out;
  });
  return tools.sanitizeTodoList(items);
}

function cleanRecap(recap) {
  if (recap === null || recap === undefined) return null;
  if (!isObj(recap) || typeof recap.summary !== 'string' || !recap.summary.trim()) return false;
  const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 2000)) : []);
  return { summary: recap.summary.trim().slice(0, 20000), decisions: list(recap.decisions), open_questions: list(recap.open_questions),
    truncated: !!recap.truncated, created_at: validTime(recap.created_at) ? recap.created_at : null };
}

// text: the raw file contents. Returns { error: { code, message } } or { plan: { projects, meetings } }.
function check(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return refuse('empty_file', 'That file is empty. Choose the meeteor-all-my-data file you downloaded with All my data.');
  let data;
  try { data = JSON.parse(raw); } catch (_) {
    return refuse('not_json', 'That file is not a complete Meeteor backup. It may be the wrong file or it may have been cut off while copying. Choose the meeteor-all-my-data file you downloaded with All my data, or download a fresh one.');
  }
  if (!isObj(data) || data.format !== FORMAT) return refuse('wrong_product', 'That file is not a Meeteor "All my data" backup. Choose a file named meeteor-all-my-data-(date).json. Nothing was changed.');
  if (!Number.isInteger(data.version) || data.version < 1) return refuse('unknown_version', 'This backup does not say which version of Meeteor made it, so it cannot be read safely. Download a fresh All my data file and try again. Nothing was changed.');
  if (data.version > MAX_VERSION) return refuse('newer_version', 'This backup was made by a newer Meeteor (file version ' + data.version + '; this one reads up to ' + MAX_VERSION + '). Update Meeteor, then restore it again. Nothing was changed.');
  if (!Array.isArray(data.meetings)) return refuse('truncated', 'This backup has no list of meetings, so it looks incomplete. Download a fresh All my data file and try again. Nothing was changed.');
  if (Number.isInteger(data.meeting_count) && data.meeting_count !== data.meetings.length) {
    return refuse('truncated', 'This backup says it holds ' + data.meeting_count + ' meetings but only ' + data.meetings.length + ' are in it, so it looks cut off. Download a fresh All my data file and try again. Nothing was changed.');
  }
  if (data.meetings.length > MAX_MEETINGS) return refuse('too_many', 'This backup holds more than ' + MAX_MEETINGS + ' meetings, which is more than Meeteor restores at once. Nothing was changed.');
  if (data.projects !== undefined && !Array.isArray(data.projects)) return refuse('bad_projects', 'The project list in this backup is damaged. Download a fresh All my data file and try again. Nothing was changed.');

  const projects = new Map();   // lower-case name -> { name, note, created_at }
  const addProject = (rawName, note, created) => {
    const name = tools.checkName(rawName, 'project name', tools.MAX_PROJECT_NAME);
    if (name.error) return name;
    const key = name.value.toLowerCase();
    const have = projects.get(key) || { name: name.value, note: '', created_at: null };
    if (typeof note === 'string' && note.trim() && !have.note) have.note = note.trim().slice(0, MAX_NOTE);
    if (!have.created_at && validTime(created)) have.created_at = created;
    projects.set(key, have);
    return { value: have.name };
  };
  for (const [i, p] of (data.projects || []).entries()) {
    if (!isObj(p)) return refuse('bad_projects', 'Project ' + (i + 1) + ' in this backup is damaged. Nothing was changed.');
    const r = addProject(p.name, p.note, p.created_at);
    if (r.error) return refuse('bad_projects', 'Project ' + (i + 1) + ' in this backup has no usable name. Nothing was changed.');
  }

  const meetings = [];
  for (const [i, m] of data.meetings.entries()) {
    const label = 'Meeting ' + (i + 1) + (isObj(m) && typeof m.title === 'string' && m.title.trim() ? ' ("' + m.title.trim().slice(0, 40) + '")' : '');
    const bad = why => refuse('bad_meeting', label + ' ' + why + ' The whole file was refused and nothing was changed. Download a fresh All my data file and try again.');
    if (!isObj(m)) return bad('is damaged.');
    if (!validTime(m.started_at)) return bad('has no valid start time.');
    if (m.ended_at !== null && m.ended_at !== undefined && !validTime(m.ended_at)) return bad('has an end time that is not a date.');
    if (typeof m.transcript !== 'string') return bad('has no transcript.');
    if (m.transcript.length > MAX_TRANSCRIPT) return bad('has a transcript that is too long.');
    if (m.title !== undefined && m.title !== null && typeof m.title !== 'string') return bad('has a title that is not text.');
    if (m.todos !== undefined && !Array.isArray(m.todos)) return bad('has a to-do list that is damaged.');
    if (m.cards !== undefined && !Array.isArray(m.cards)) return bad('has a card list that is damaged.');
    if ((m.cards || []).length > MAX_CARDS) return bad('has too many cards.');
    const recap = cleanRecap(m.recap);
    if (recap === false) return bad('has a recap that is damaged.');
    const cards = [];
    for (const c of m.cards || []) {
      if (!isObj(c) || typeof c.title !== 'string' || typeof c.body !== 'string') return bad('has a card that is damaged.');
      cards.push({ captured_at: validTime(c.captured_at) ? c.captured_at : m.started_at, tag: text(c.tag, 40) || 'general', title: c.title.slice(0, 500), body: c.body.slice(0, 20000),
        pinned: !!c.pinned, documents: (Array.isArray(c.documents) ? c.documents : []).filter(d => typeof d === 'string' && d.trim()).map(d => d.slice(0, 255)).slice(0, 20),
        earlier: (Array.isArray(c.earlier_meeting_ids) ? c.earlier_meeting_ids : []).filter(n => Number.isInteger(n)).slice(0, 50) });
    }
    let project = null;
    if (m.project !== null && m.project !== undefined) {
      if (typeof m.project !== 'string') return bad('names a project that is not text.');
      if (m.project.trim()) { const r = addProject(m.project); if (r.error) return bad('names a project that cannot be used.'); project = r.value; }
    }
    const turns = tools.sanitizeTurns(m.speaker_lines);
    const names = tools.parseSpeakerNames(JSON.stringify(m.speaker_names || null));
    meetings.push({
      fileId: Number.isInteger(m.id) ? m.id : null,
      title: text(m.title, tools.MAX_TITLE).replace(/\s+/g, ' ').trim(),
      started_at: m.started_at, ended_at: m.ended_at || null, transcript: m.transcript, context: text(m.context, 20000),
      project, recap, todos: cleanTodos(m.todos || []), cards, turns, names: tools.hasSpeakerNames(names) ? names : null,
    });
  }
  return { plan: { projects: [...projects.values()], meetings } };
}

module.exports = { check, MAX_BYTES, SIZE_TEXT, FORMAT };

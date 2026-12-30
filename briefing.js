'use strict';

// Spoken daily and weekly briefings: their storage, consent step and routes. server.js passes in the
// database and services; briefing-content.js decides what is said. A briefing only reads meetings.
// The one write to them, marking an action item done, needs the listener's confirmation, as does
// saving a decision, an action item or the next briefing's time.

const crypto = require('node:crypto');
const content = require('./briefing-content');
const meetingTools = require('./meeting-tools');

const MAX_TEXT = 1000;
const MAX_BODY = 10000;
const MAX_TURNS = 200;
const MAX_CONFIRMER = 120;
const HISTORY_LIMIT = 50;
const DEFAULT_SETTINGS = Object.freeze({ keepHistory: true, bargeIn: true, useLocalAi: false });

function httpError(statusCode, message, code) {
  return Object.assign(new Error(message), { statusCode, code });
}

function parse(json, fallback) {
  try { return JSON.parse(json) ?? fallback; } catch (_) { return fallback; } // a damaged field reads as empty
}

function announcement(destination, settings) {
  const here = destination.server === 'this-computer' ? 'this computer' : 'the app server that serves this page';
  return 'Before we start: an AI assistant is part of this briefing. It is an AI, not a person. It will listen through '
    + `the microphone and turn speech into text on ${here}. The audio is not saved. `
    + (settings.keepHistory ? 'The text is saved with this briefing, where it can be exported or deleted. '
      : 'The text is discarded when the briefing ends. ')
    + (settings.useLocalAi && destination.ai === 'lmstudio'
      ? `Free-form questions and saved meeting records may be sent to LM Studio, the local AI server at ${destination.aiHost}. `
      : 'Nothing is sent to an AI provider. ')
    + 'Everyone present must agree before the microphone starts. Anyone who changes their mind can say so, and it stops.';
}

function createBriefings({
  getDb, saveDb, readBody, sendJson, getDestination, projectMemory, localComplete, log,
  hasCharacter = () => false, now = () => new Date(),
}) {
  function all(sql, params = []) {
    const statement = getDb().prepare(sql);
    try {
      statement.bind(params);
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return rows;
    } finally { statement.free(); }
  }
  const run = (sql, params) => { getDb().run(sql, params); };

  function migrate() {
    getDb().run(`CREATE TABLE IF NOT EXISTS briefing_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      project_id INTEGER,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      tz_offset INTEGER NOT NULL DEFAULT 0,
      turns TEXT NOT NULL DEFAULT '[]',
      state TEXT NOT NULL DEFAULT '{}',
      decisions TEXT NOT NULL DEFAULT '[]',
      actions TEXT NOT NULL DEFAULT '[]',
      meeting_ids TEXT NOT NULL DEFAULT '[]',
      next_at TEXT,
      consent TEXT
    )`);
    getDb().run('CREATE TABLE IF NOT EXISTS briefing_settings (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  }

  function settingsFor(userId) {
    const row = all('SELECT data FROM briefing_settings WHERE user_id = ?', [userId])[0];
    return { ...DEFAULT_SETTINGS, ...parse(row?.data, {}) };
  }

  const fromRow = row => row && ({
    ...row,
    turns: parse(row.turns, []), state: parse(row.state, {}), decisions: parse(row.decisions, []),
    actions: parse(row.actions, []), meetingIds: parse(row.meeting_ids, []), consent: parse(row.consent, null),
  });

  function sessionsOf(userId) {
    return all('SELECT * FROM briefing_sessions WHERE user_id = ? ORDER BY id DESC', [userId]).map(fromRow);
  }

  function findSession(userId, id) {
    const row = all('SELECT * FROM briefing_sessions WHERE id = ? AND user_id = ?', [Number(id) || 0, userId])[0];
    if (!row) throw httpError(404, 'That briefing no longer exists.', 'briefing_not_found');
    return fromRow(row);
  }

  function openSession(userId, id) {
    const session = findSession(userId, id);
    if (session.ended_at) throw httpError(409, 'That briefing has ended. Start a new one.', 'briefing_ended');
    return session;
  }

  function save(session) {
    run('UPDATE briefing_sessions SET ended_at = ?, turns = ?, state = ?, decisions = ?, actions = ?, meeting_ids = ?, '
      + 'next_at = ?, consent = ? WHERE id = ? AND user_id = ?',
    [session.ended_at || null, JSON.stringify(session.turns.slice(-MAX_TURNS)), JSON.stringify(session.state),
      JSON.stringify(session.decisions), JSON.stringify(session.actions), JSON.stringify(session.meetingIds),
      session.next_at || null, session.consent ? JSON.stringify(session.consent) : null, session.id, session.user_id]);
    saveDb();
  }

  function meetingsFor(userId, projectId) {
    const scope = projectId ? ' AND m.project_id = ?' : '';
    return all('SELECT m.id, m.title, m.started_at, m.summary, m.todos, p.name AS project_name FROM meetings m '
      + `LEFT JOIN projects p ON p.id = m.project_id AND p.user_id = m.user_id WHERE m.user_id = ?${scope}`,
    projectId ? [userId, projectId] : [userId]);
  }

  // Earlier briefings that may inform this one: same account, and the same project when one is chosen.
  function earlier(session) {
    return sessionsOf(session.user_id)
      .filter(s => s.id < session.id && (!session.project_id || s.project_id === session.project_id));
  }

  function current(session, today) {
    const meetings = meetingsFor(session.user_id, session.project_id);
    const sessions = earlier(session);
    const facts = content.buildFacts({
      kind: session.kind, meetings, sessions: [...sessions, session], now: now(), today, tzOffset: session.tz_offset,
    });
    // Every meeting that has informed this briefing, so deleting one later can scrub what was said.
    session.meetingIds = [...new Set([...session.meetingIds, ...meetings.map(m => m.id)])];
    const previous = sessions.find(s => s.kind === session.kind) || null;
    return { facts, previous };
  }

  function recapOf(session) {
    return {
      decisions: session.decisions.map(d => d.text),
      actions: session.actions.map(a => ({ text: a.text, owner: a.owner, due: a.due, done: !!a.done })),
      completed: session.state.completed || [],
      nextAt: session.next_at || null,
    };
  }

  function recapText(recap) {
    const next = recap.nextAt ? `Next briefing: ${recap.nextAt.replace('T', ' at ')}.` : 'The next briefing is not scheduled.';
    const list = (label, items) => (items.length ? `${label}: ${items.join('; ')}.` : `No ${label.toLowerCase()} were saved.`);
    return [
      'Recap.',
      list('Decisions', recap.decisions),
      list('Action items', recap.actions.map(a => `${a.text} (owner: ${a.owner || 'not named'}, due: ${a.due || 'no date'})`)),
      ...(recap.completed.length ? [`Marked done: ${recap.completed.join('; ')}.`] : []),
      next,
    ].join(' ');
  }

  // Carries out a change the listener has just confirmed.
  function apply(session, pending) {
    const at = now().toISOString();
    if (pending.type === 'decision') {
      session.decisions.push({ text: pending.text, at });
      return 'Decision saved.';
    }
    if (pending.type === 'action') {
      session.actions.push({ text: pending.text, owner: pending.owner, due: pending.due, done: false, at });
      return 'Action item saved in this briefing. It was not sent anywhere.';
    }
    if (pending.type === 'schedule') {
      session.next_at = pending.at;
      return `Next briefing saved for ${pending.at.replace('T', ' at ')}.`;
    }
    const ref = pending.item;
    if (ref.meetingId) {
      const meeting = all('SELECT todos FROM meetings WHERE id = ? AND user_id = ?', [ref.meetingId, session.user_id])[0];
      const result = meeting && meetingTools.updateTodo(meeting.todos, { id: ref.id, index: ref.index, text: ref.text },
        { done: true });
      if (!result?.json) return 'That item has changed since I read it, so nothing was marked.';
      run('UPDATE meetings SET todos = ? WHERE id = ? AND user_id = ?', [result.json, ref.meetingId, session.user_id]);
      projectMemory.mirrorDone(session.user_id, ref.meetingId, result.json);
    } else {
      const holder = ref.sessionId === session.id ? session : findSession(session.user_id, ref.sessionId);
      if (holder.actions[ref.index]?.text !== ref.text) return 'That item has changed since I read it, so nothing was marked.';
      holder.actions[ref.index].done = true;
      if (holder !== session) save(holder);
    }
    session.state.completed = [...(session.state.completed || []), ref.text];
    return 'Marked done.';
  }

  async function askLocal(session, said, facts) {
    const earlierTurns = session.turns.slice(-6)
      .map(t => `${t.role === 'user' ? 'Listener' : 'Assistant'}: ${t.text.slice(0, 600)}`).join('\n');
    const reply = await localComplete({
      system: content.BRIEFING_SYSTEM,
      messages: [{ role: 'user', content: `BRIEFING FACTS:\n${content.factsText(facts)}\n\n`
        + `EARLIER IN THIS BRIEFING:\n${earlierTurns}\n\nQUESTION: ${said}` }],
      max_tokens: 800,
    });
    if (!content.onlyKnownFigures(reply, facts, said)) {
      return 'The local AI answered with a figure that is not in your records, so I have left its answer out.';
    }
    return `${reply.trim()} (Local AI, from records as of ${content.clockLabel(facts.asOf, session.tz_offset)}.)`;
  }

  async function replyTo(session, said, today) {
    const { facts, previous } = current(session, today);
    const pending = session.state.pending;
    delete session.state.pending;
    if (pending && content.YES.test(said)) return { reply: apply(session, pending) };
    if (pending && content.NO.test(said)) return { reply: 'Discarded. Nothing was saved.' };
    const dropped = pending ? 'I did not save the last request. ' : '';
    if (content.YES.test(said)) return { reply: 'There is nothing waiting to be confirmed.' };
    if (/^(stop|stop talking|be quiet|quiet|that'?s enough)[.!]*$/i.test(said)) return { reply: dropped, stop: true };
    if (/^(please )?(recap|wrap up|read (me )?the recap)[.!?]*$/i.test(said)) {
      return { reply: dropped + recapText(recapOf(session)) };
    }

    const item = content.focusItem(said, facts, session.state);
    const proposed = content.proposal(said, { today: facts.today, focusItem: item });
    if (proposed) {
      const { ask, ...change } = proposed;
      if (change.type === 'unclear') return { reply: dropped + ask };
      if (change.item) {
        const { meetingId, sessionId, id, index, text } = change.item;
        change.item = { meetingId, sessionId, id, index, text };
      }
      session.state.pending = { ...change, id: crypto.randomUUID() };
      return { reply: dropped + ask };
    }

    const { reply, state } = content.answer(said, { facts, state: session.state, previous });
    session.state = { ...state, completed: session.state.completed }; // the recap's list outlives a change of topic
    if (reply !== null) return { reply: dropped + reply };
    const settings = settingsFor(session.user_id);
    if (settings.useLocalAi && getDestination(session.user_id).ai === 'lmstudio') {
      try {
        return { reply: dropped + await askLocal(session, said, facts) };
      } catch (e) {
        log('Briefing local AI request failed:', e.logMessage || e.message);
        return { reply: dropped + 'The local AI did not answer. Check that LM Studio is running.' };
      }
    }
    return { reply: dropped + 'I can answer about overdue or open items, decisions, open questions, meetings, what is '
      + 'missing, a person by name, or one item from a list, such as “who owns the first one”.' };
  }

  // Why /transcribe must reject audio for a briefing, or null.
  function transcriptionRefusal({ sessionId, userId, consentId }) {
    const session = fromRow(all('SELECT * FROM briefing_sessions WHERE id = ? AND user_id = ?',
      [Number(sessionId) || 0, userId])[0]);
    const consent = session?.consent;
    if (!consent || consent.id !== consentId || session.ended_at) return 'No consent record for this briefing.';
    if (consent.withdrawnAt) return 'Consent for this briefing was withdrawn.';
    if (consent.destinationKey !== getDestination(userId).key) return 'Briefing data would now go somewhere new. Ask again.';
    return null;
  }

  // A deleted meeting's words must not live on in what was said about it. What the listener chose to
  // save (decisions, action items) is their own and stays.
  function meetingDeleted(userId, meetingId) {
    for (const session of sessionsOf(userId)) {
      if (!session.meetingIds.includes(meetingId)) continue;
      session.turns = [];
      session.state = {};
      session.meetingIds = session.meetingIds.filter(id => id !== meetingId);
      save(session);
    }
  }

  function deleteUserData(userId) {
    run('DELETE FROM briefing_sessions WHERE user_id = ?', [userId]);
    run('DELETE FROM briefing_settings WHERE user_id = ?', [userId]);
    saveDb();
  }

  const summaryOf = s => ({ id: s.id, kind: s.kind, started_at: s.started_at, ended_at: s.ended_at, ...recapOf(s) });

  function validKind(kind) {
    if (!content.KINDS.has(kind)) throw httpError(400, 'Choose a daily or weekly briefing.');
    return kind;
  }

  const routes = {
    'GET /briefing/overview': ({ userId }) => {
      const sessions = sessionsOf(userId);
      const settings = settingsFor(userId);
      const destination = getDestination(userId);
      return {
        settings,
        character: hasCharacter(),
        localAiAvailable: destination.ai === 'lmstudio',
        announcement: announcement(destination, settings),
        projects: all('SELECT id, name FROM projects WHERE user_id = ? ORDER BY name COLLATE NOCASE', [userId]),
        nextAt: sessions.find(s => s.next_at)?.next_at || null,
        history: sessions.slice(0, HISTORY_LIMIT).map(summaryOf),
      };
    },

    'POST /briefing/start': ({ userId, body }) => {
      const kind = validKind(body.kind);
      let projectId = null;
      if (body.projectId) {
        projectId = Number(body.projectId);
        if (!all('SELECT id FROM projects WHERE id = ? AND user_id = ?', [projectId, userId]).length) {
          throw httpError(404, 'That project no longer exists.', 'project_not_found');
        }
      }
      const offset = Number.isInteger(body.tzOffset) && Math.abs(body.tzOffset) <= 14 * 60 ? body.tzOffset : 0;
      // With history off, a briefing left open by a closed page is removed here.
      if (!settingsFor(userId).keepHistory) run('DELETE FROM briefing_sessions WHERE user_id = ?', [userId]);
      run('INSERT INTO briefing_sessions (user_id, kind, project_id, started_at, tz_offset) VALUES (?,?,?,?,?)',
        [userId, kind, projectId, now().toISOString(), offset]);
      const session = findSession(userId, all('SELECT last_insert_rowid() AS id')[0].id);
      const { facts, previous } = current(session, body.today);
      const lines = content.script(facts, { previous, tzOffset: offset });
      session.turns.push({ role: 'assistant', text: lines.join(' '), at: facts.asOf });
      save(session);
      return { sessionId: session.id, lines, facts };
    },

    'POST /briefing/consent': ({ userId, body }) => {
      const session = openSession(userId, body.sessionId);
      const confirmer = typeof body.confirmer === 'string' ? body.confirmer.trim() : '';
      if (!confirmer || confirmer.length > MAX_CONFIRMER) {
        throw httpError(400, `Name of the person confirming is required (up to ${MAX_CONFIRMER} characters).`);
      }
      if (body.everyoneAgreed !== true) throw httpError(400, 'Everyone present must have heard it and agreed.');
      const destination = getDestination(userId);
      session.consent = {
        id: crypto.randomUUID(), confirmer, grantedAt: now().toISOString(), destinationKey: destination.key,
        announcement: announcement(destination, settingsFor(userId)),
      };
      save(session);
      return { consentId: session.consent.id };
    },

    'POST /briefing/consent/withdraw': ({ userId, body }) => {
      const session = findSession(userId, body.sessionId);
      if (session.consent && !session.consent.withdrawnAt) {
        session.consent.withdrawnAt = now().toISOString();
        save(session);
      }
      return { ok: true };
    },

    'POST /briefing/turn': async ({ userId, body }) => {
      const session = openSession(userId, body.sessionId);
      let said = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
      if (body.confirm !== undefined) {
        // The buttons name the request they answer, so a late press cannot confirm a different one.
        if (!body.confirm || session.state.pending?.id !== body.confirm) {
          throw httpError(409, 'That request is no longer waiting. Ask again.', 'nothing_pending');
        }
        said = body.accept === true ? 'yes' : 'no';
      }
      if (!said || said.length > MAX_TEXT) throw httpError(400, `Say or type up to ${MAX_TEXT} characters.`);
      said = said.replace(/^(hey |ok |okay )?meeteor[,:]?\s+/i, '');
      const before = JSON.stringify(session.turns);
      const { reply, stop } = await replyTo(session, said, body.today);
      // The local AI can take a while: what happened to the briefing meanwhile must not be overwritten.
      const latest = openSession(userId, session.id);
      if (JSON.stringify(latest.turns) !== before) {
        throw httpError(409, 'The briefing changed while I was answering. Ask again.', 'briefing_changed');
      }
      session.consent = latest.consent;
      const at = now().toISOString();
      session.turns.push({ role: 'user', text: said, at });
      if (reply) session.turns.push({ role: 'assistant', text: reply, at });
      save(session);
      const pending = session.state.pending;
      return { reply, stop: !!stop, pending: pending ? { id: pending.id, type: pending.type } : null,
        recap: recapOf(session), asOf: at };
    },

    'POST /briefing/end': ({ userId, body }) => {
      const session = openSession(userId, body.sessionId);
      session.ended_at = now().toISOString();
      delete session.state.pending;
      const recap = recapOf(session);
      const kept = settingsFor(userId).keepHistory;
      if (kept) save(session);
      else {
        run('DELETE FROM briefing_sessions WHERE id = ? AND user_id = ?', [session.id, userId]);
        saveDb();
      }
      return { recap, text: recapText(recap), kept };
    },

    'POST /briefing/settings': ({ userId, body }) => {
      const settings = settingsFor(userId);
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (typeof body[key] === 'boolean') settings[key] = body[key];
      }
      run('INSERT OR REPLACE INTO briefing_settings (user_id, data) VALUES (?, ?)', [userId, JSON.stringify(settings)]);
      saveDb();
      return { settings, announcement: announcement(getDestination(userId), settings) };
    },

    'GET /briefing/export': ({ userId, res }) => {
      res.setHeader('Content-Disposition', 'attachment; filename="briefings.json"');
      return {
        exportedAt: now().toISOString(),
        settings: settingsFor(userId),
        briefings: sessionsOf(userId).map(({ user_id, meeting_ids, meetingIds, state, ...session }) => session),
      };
    },

    'POST /briefing/delete': ({ userId, body }) => {
      if (body.all === true) run('DELETE FROM briefing_sessions WHERE user_id = ?', [userId]);
      else run('DELETE FROM briefing_sessions WHERE id = ? AND user_id = ?', [findSession(userId, body.sessionId).id, userId]);
      saveDb();
      return { ok: true };
    },
  };

  async function jsonBody(req) {
    // A JSON content type forces a CORS preflight, so another web page cannot post here.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      throw httpError(415, 'Content-Type must be application/json');
    }
    const raw = await readBody(req);
    if (raw.length > MAX_BODY) throw httpError(413, 'That request is too large.');
    let body;
    try { body = JSON.parse(raw); } catch (_) { throw httpError(400, 'invalid JSON'); }
    if (!body || typeof body !== 'object') throw httpError(400, 'invalid JSON');
    return body;
  }

  // Returns true when handled. `blocked` is why new briefings are not allowed (licence or trial), or null;
  // reading, exporting and deleting one's own briefings stay open.
  async function handle(req, res, userId, { blocked = null } = {}) {
    const key = `${req.method} ${req.url.split('?')[0]}`;
    const route = Object.hasOwn(routes, key) ? routes[key] : null;
    if (!route) return false;
    try {
      if (blocked && /\/(start|consent|turn)$/.test(key)) throw httpError(402, blocked.message, blocked.error);
      const body = req.method === 'POST' ? await jsonBody(req) : null;
      sendJson(res, 200, await route({ userId, body, res }));
    } catch (e) {
      if (!e.statusCode) throw e;
      sendJson(res, e.statusCode, { error: e.code || 'briefing_error', message: e.message });
    }
    return true;
  }

  return { migrate, handle, transcriptionRefusal, meetingDeleted, deleteUserData };
}

module.exports = { createBriefings, DEFAULT_SETTINGS };

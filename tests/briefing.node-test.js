'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const content = require('../briefing-content');
const client = require('../briefing-client');
const { createSpokenAudio } = require('../speech-mute');
const { createBriefings } = require('../briefing');
const { createTrialCleanup } = require('../trial-cleanup');

const NOW = new Date('2026-12-28T15:00:00.000Z');
const TODAY = '2026-12-28';
const recap = (decisions, questions = []) => JSON.stringify({ summary: 'Synthetic recap.', decisions, open_questions: questions });

function meetings() {
  return [
    { id: 1, title: 'Release review', started_at: '2026-12-28T09:00:00.000Z', summary: recap(['Ship on Tuesday'], ['Who tests it?']),
      todos: JSON.stringify([
        { id: 'a', text: 'Send release notes', done: false, owner: 'Sam', due: '2026-12-24' },
        { id: 'b', text: 'Book the review', done: false, owner: 'Jamie', due: '2026-12-29' },
        { id: 'c', text: 'Archive drafts', done: true },
      ]) },
    { id: 2, title: 'Planning', started_at: '2026-12-23T09:00:00.000Z', summary: null,
      todos: JSON.stringify([{ id: 'd', text: 'Draft the plan', done: false }]) },
  ];
}

const facts = (extra = {}) => content.buildFacts({ kind: 'daily', meetings: meetings(), now: NOW, today: TODAY, ...extra });

test('a daily briefing counts from the records, stamps the time and marks what is missing', () => {
  const result = facts();
  assert.equal(result.asOf, NOW.toISOString());
  assert.deepEqual(result.meetings.map(m => m.id), [1]);
  assert.deepEqual([result.open.length, result.overdue.length, result.dueSoon.length, result.doneCount], [3, 1, 1, 1]);
  assert.deepEqual(result.decisions.map(d => d.text), ['Ship on Tuesday']);
  assert.ok(result.gaps.some(g => /1 open action item has no owner/.test(g)), result.gaps.join());
  assert.ok(result.gaps.some(g => /no due date/.test(g)));
  assert.equal(result.stale, false);
  const spoken = content.script(result, { tzOffset: 360 }).join(' ');
  assert.match(spoken, /as of 2026-12-28 09:00/);
  assert.match(spoken, /I am an AI assistant/);
  assert.match(spoken, /Send release notes \(owner: Sam, due: 2026-12-24\), from “Release review” on 2026-12-28/);
});

test('a weekly briefing covers seven days, lists owners and says which recaps are unknown', () => {
  const result = content.buildFacts({ kind: 'weekly', meetings: meetings(), now: NOW, today: TODAY });
  assert.deepEqual(result.meetings.map(m => m.id), [1, 2]);
  assert.ok(result.gaps.some(g => /1 meeting in this period has no recap/.test(g)));
  const spoken = content.script(result).join(' ');
  assert.match(spoken, /last 7 days/);
  assert.match(spoken, /Open items by owner\. Jamie: 1, Sam: 1\./);
  assert.match(spoken, /Open questions\. 1: Who tests it\?/);
});

test('source dates are the listener\'s calendar day, not the UTC one', () => {
  const evening = [{ ...meetings()[0], started_at: '2026-12-28T03:00:00.000Z' }];
  const result = content.buildFacts({ kind: 'daily', meetings: evening, now: NOW, today: TODAY, tzOffset: 360 });
  assert.equal(result.meetings[0].date, '2026-12-27');
  assert.match(result.decisions[0].source, /on 2026-12-27$/);
  assert.match(result.open[0].source, /on 2026-12-27$/);
});

test('old data is called stale, and no records or no recaps are never reported as zero decisions', () => {
  const later = content.buildFacts({ kind: 'daily', meetings: meetings(), now: new Date('2027-01-05T00:00:00Z'), today: '2027-01-05' });
  assert.equal(later.stale, true);
  assert.ok(later.gaps.some(g => /Stale data: the latest saved meeting is “Release review” on 2026-12-28, 7 days old/.test(g)));
  const empty = content.buildFacts({ kind: 'daily', meetings: [], now: NOW, today: TODAY });
  assert.ok(empty.gaps.some(g => /No saved meetings/.test(g)));
  const unrecapped = content.buildFacts({ kind: 'daily', meetings: [{ ...meetings()[1], started_at: NOW.toISOString() }], now: NOW, today: TODAY });
  assert.equal(unrecapped.recapsMissing, true);
  assert.match(content.script(unrecapped).join(' '), /Decisions: not available\./);
  assert.match(content.answer('what did we decide?', { facts: unrecapped }).reply, /Not available/);
});

test('follow-up questions use the turn before them', () => {
  const data = facts();
  const first = content.answer('which items are open?', { facts: data });
  const who = content.answer('who owns the second one?', { facts: data, state: first.state });
  assert.equal(who.reply, 'Jamie owns it, from “Release review” on 2026-12-28.');
  assert.equal(content.answer('when is it due?', { facts: data, state: who.state }).reply,
    'It is due 2026-12-29, from “Release review” on 2026-12-28.');
  assert.match(content.answer('where is that from?', { facts: data, state: who.state }).reply, /Release review/);
  const sam = content.answer('what about Sam?', { facts: data, state: who.state });
  assert.match(sam.reply, /Send release notes/);
  assert.doesNotMatch(sam.reply, /Book the review/);
  assert.equal(content.answer('say that again', { facts: data, state: sam.state }).reply, sam.reply);
  assert.equal(content.answer('what is the weather like?', { facts: data }).reply, null);
});

test('requests to change something are only proposals, and outward actions are refused', () => {
  const action = content.proposal('add an action item: send the budget to Alex for Sam by Friday', { today: TODAY });
  assert.deepEqual([action.type, action.text, action.owner, action.due], ['action', 'send the budget to Alex', 'Sam', '2027-01-01']);
  const named = content.proposal('action item: Jamie to book the room tomorrow', { today: TODAY });
  assert.deepEqual([named.text, named.owner, named.due], ['book the room', 'Jamie', '2026-12-29']);
  assert.equal(content.proposal('decision: we keep the old name', { today: TODAY }).type, 'decision');
  assert.equal(content.proposal('what did we decide?', { today: TODAY }), null);
  assert.equal(content.proposal('which action items are open?', { today: TODAY }), null);
  assert.equal(content.proposal('schedule the next briefing tomorrow at 2:30 pm', { today: TODAY }).at, '2026-12-29T14:30');
  assert.equal(content.proposal('schedule the next briefing', { today: TODAY }).type, 'unclear');
  assert.equal(content.proposal('mark it done', { today: TODAY, focusItem: null }).type, 'unclear');
  for (const said of ['send the recap to everyone', 'please delete the meeting', 'email Sam the list']) {
    assert.match(content.answer(said, { facts: facts() }).reply, /cannot do that/, said);
  }
});

test('a local model reply with a figure the records do not hold is rejected', () => {
  assert.equal(content.onlyKnownFigures('Revenue grew 47 percent.', facts(), 'how are we doing?'), false);
  assert.equal(content.onlyKnownFigures('Sam has an item due 2026-12-24.', facts(), 'what about it?'), true);
});

test('speech is cut into segments while the person talks and ends after a pause', () => {
  const events = [];
  const detector = client.createTurnDetector({
    sampleRate: 1000, onSpeechStart: () => events.push('start'), onSegment: s => events.push('segment ' + s.length),
    onTurnEnd: () => events.push('end'),
  });
  const feed = (level, ms) => { for (let t = 0; t < ms; t += 20) detector.push(new Float32Array(20).fill(level)); };
  feed(0, 500);
  feed(0.2, 60); // a click, not speech
  feed(0, 500);
  assert.deepEqual(events, []);
  feed(0.2, 120);
  assert.deepEqual(events, ['start'], 'speech is noticed within 120 ms');
  feed(0.2, 800);
  feed(0, 500);
  assert.equal(events.length, 2, 'the first segment arrives before the turn is over');
  feed(0.2, 600);
  feed(0, 1400);
  assert.deepEqual(events.map(e => e.split(' ')[0]), ['start', 'segment', 'segment', 'end']);
});

test('the assistant\'s own quiet echo does not interrupt it, and a voice does', () => {
  let starts = 0;
  const detector = client.createTurnDetector({
    sampleRate: 1000, isAssistantSpeaking: () => true, onSpeechStart: () => { starts += 1; },
    onSegment: () => {}, onTurnEnd: () => {},
  });
  for (let i = 0; i < 20; i += 1) detector.push(new Float32Array(20).fill(0.025));
  assert.equal(starts, 0);
  for (let i = 0; i < 8; i += 1) detector.push(new Float32Array(20).fill(0.2));
  assert.equal(starts, 1);
});

// The product's own playback, with a fake audio element that runs until paused or ended.
function fakeSpeaker() {
  const clips = [];
  const audio = createSpokenAudio({
    synthesize: async text => text,
    createUrl: text => text,
    revokeUrl: () => {},
    createAudio: url => {
      const clip = { url, paused: false, play: async () => {}, pause() { this.paused = true; } };
      clips.push(clip);
      return clip;
    },
    storage: { getItem: () => null, setItem: () => {} }, onPlaying: () => {}, onIdle: () => {}, log: () => {},
  });
  return { clips, audio, speaker: client.createSpeaker({ audio }) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('a briefing is spoken a sentence at a time and an interruption stops the rest', async () => {
  const { clips, speaker, audio } = fakeSpeaker();
  const spoken = speaker.say(['First part. Second part.', 'Third part.']);
  await settle();
  assert.deepEqual(clips.map(c => c.url), ['First part.']);
  clips[0].onended();
  await settle();
  assert.equal(clips[1].url, 'Second part.');
  speaker.stop();
  assert.equal(clips[1].paused, true);
  await spoken;
  assert.equal(clips.length, 2, 'nothing more was spoken');
  assert.equal(audio.isMuted(), false, 'stopping is not muting');
});

test('muting ends the speech queue at once', async () => {
  const { clips, speaker, audio } = fakeSpeaker();
  const spoken = speaker.say(['One. Two.']);
  await settle();
  audio.setMuted(true);
  await spoken;
  assert.equal(clips[0].paused, true);
  assert.equal(clips.length, 1);
});

test('expired trial data includes the account\'s briefings and no one else\'s', async () => {
  const SQL = await require('sql.js')();
  const db = new SQL.Database();
  db.run('CREATE TABLE users (id INTEGER, tier TEXT, trial_seconds_used INTEGER, data_deleted_at TEXT, trial_expired_at TEXT)');
  db.run('CREATE TABLE meetings (id INTEGER, user_id INTEGER)');
  db.run('CREATE TABLE documents (id INTEGER, user_id INTEGER)');
  db.run("INSERT INTO users VALUES (1, 'trial', 100, NULL, '2020-01-01')");
  const briefings = createBriefings({ getDb: () => db, saveDb: () => {} });
  briefings.migrate();
  for (const user of [1, 2]) {
    db.run("INSERT INTO briefing_sessions (user_id, kind, started_at) VALUES (?, 'daily', '2020-01-01')", [user]);
  }
  createTrialCleanup({
    getDb: () => db, saveDb: () => {}, deleteMeeting: () => ({ status: 200 }), log: () => {}, trialSeconds: 100,
    deleteAfterMs: 1000, deleteUserData: briefings.deleteUserData,
  })();
  assert.deepEqual(db.exec('SELECT user_id FROM briefing_sessions')[0].values, [[2]]);
});

test('the avatar follows state and mouth level, and stop closes its mouth', () => {
  const element = () => ({ attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } });
  const parts = { figure: element(), mouth: element(), label: element() };
  const avatar = client.createAvatar(parts);
  avatar.setState('speaking');
  avatar.setMouthLevel(5);
  assert.deepEqual([parts.figure.attributes.class, parts.label.textContent, parts.mouth.attributes.height],
    ['speaking', 'AI assistant · speaking', '17']);
  avatar.stop();
  assert.equal(parts.mouth.attributes.height, '3');
});

test('an Avatomic character talks while the voice plays and goes back to listening or waiting', () => {
  const said = [];
  const character = Object.fromEntries(['talk', 'listening', 'attend'].map(name => [name, () => said.push(name)]));
  const label = {};
  const avatar = client.createCharacterAvatar({ character, label });
  for (const state of ['ready', 'speaking']) avatar.setState(state);
  avatar.stop(); // the voice was cut off
  avatar.stop(); // a second stop changes nothing
  avatar.setState('listening');
  avatar.stop();
  assert.deepEqual(said, ['attend', 'talk', 'attend', 'listening']);
  assert.equal(label.textContent, 'AI assistant · listening');
});

test('echo, mouth levels and the calendar file', () => {
  assert.equal(client.isEcho('one saved meeting in the last', '1 saved. One saved meeting in the last 24 hours.'), true);
  assert.equal(client.isEcho('who owns it', 'Ask who owns it, or say stop.'), false);
  const levels = client.lipEnvelope(Float32Array.from({ length: 200 }, (_, i) => (i < 100 ? 0.5 : 0)), 2000);
  assert.deepEqual(levels, [1, 0]);
  assert.equal(client.mouthAt(levels, 9), 0);
  assert.match(client.briefingIcs('2026-12-29T09:00', 'daily'), /DTSTART:20261229T090000\r\n/);
});

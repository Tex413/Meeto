'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

const FAST_CLEANUP = path.join(__dirname, 'fixtures', 'fast-trial-cleanup-preload.js');
const LONG_AGO = '2020-01-01T00:00:00.000Z';

// Reads or edits the database file of a stopped server (or one that has finished saving).
async function withDb(dataDir, work, { save = false } = {}) {
  const SQL = await initSqlJs();
  const file = path.join(dataDir, 'minutesboss.sqlite');
  const db = new SQL.Database(fs.readFileSync(file));
  try {
    const result = work(db);
    if (save) fs.writeFileSync(file, Buffer.from(db.export()));
    return result;
  } finally {
    db.close();
  }
}

function column(db, sql) {
  const [result] = db.exec(sql);
  return result ? result.values.map(row => row[0]) : [];
}

// A user with one document and two meetings, each with a card and a meeting-scoped intel_cache row.
async function seedUser(server, email) {
  const registered = await server.send('POST', '/auth/register', { body: { email, password: 'test-password' } });
  assert.equal(registered.status, 200);
  const headers = { cookie: registered.headers['set-cookie'][0].split(';')[0] };
  const meetingIds = [];
  for (const title of ['First', 'Second']) {
    const started = await server.send('POST', '/meeting/start', { headers, body: { title } });
    const meetingId = started.body.id;
    await server.send('POST', '/card/save', {
      headers, body: { meetingId, cards: [{ tag: 'idea', title: 'Card', body: 'Body' }] },
    });
    const cached = await server.send('POST', '/api/meeting-cache', {
      headers, body: { meetingId, category: 'competitor', key: 'acme', payload: { note: 'cached' } },
    });
    assert.equal(cached.status, 200);
    meetingIds.push(meetingId);
  }
  return { email, meetingIds };
}

// Recordings are written straight to disk and the database: upload is desktop-only, and desktop users never expire.
function addRecording(db, dataDir, meetingId, name) {
  const file = path.join(dataDir, 'recordings', name);
  fs.writeFileSync(file, 'webm-bytes');
  db.run('UPDATE meetings SET recording_path=? WHERE id=?', [name, meetingId]);
  return file;
}

// An earlier part of the same meeting, known only from its consent record.
function addConsentRecording(db, dataDir, meetingId, name) {
  const file = path.join(dataDir, 'recordings', name);
  fs.writeFileSync(file, 'webm-bytes');
  db.run('INSERT INTO consent_records (id, meeting_id, user_id, granted_at, wording_version, wording_approved, '
    + 'announcement, modes, destination, destination_key, confirmer, announced_by, announcement_recorded, '
    + 'recording_path) SELECT ?, id, user_id, ?, \'v1\', 0, \'text\', \'["recording"]\', \'{}\', \'k\', \'Host\', '
    + '\'speech\', 1, ? FROM meetings WHERE id=?', [name, LONG_AGO, name, meetingId]);
  return file;
}

function expireTrial(db, email) {
  db.run('UPDATE users SET trial_seconds_used=999999, trial_expired_at=? WHERE email=?', [LONG_AGO, email]);
}

// Restarts the real server and waits for its own cleanup timer to have run once.
async function runCleanup(t, dataDir) {
  const server = await startServer(t, { dataDir, env: { NODE_OPTIONS: `--require ${JSON.stringify(FAST_CLEANUP)}` } });
  const deadline = Date.now() + 10_000;
  while (!server.output().includes('test: trial cleanup ran')) {
    assert.ok(Date.now() < deadline, 'cleanup did not run:\n' + server.output());
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  await server.stop();
  return server.output();
}

function stored(db) {
  return {
    meetings: column(db, 'SELECT id FROM meetings ORDER BY id'),
    cards: column(db, 'SELECT meeting_id FROM cards ORDER BY meeting_id'),
    cache: column(db, 'SELECT meeting_id FROM intel_cache WHERE scope=\'meeting\' ORDER BY meeting_id'),
    consents: column(db, 'SELECT meeting_id FROM consent_records ORDER BY meeting_id'),
    globalCache: column(db, 'SELECT key FROM intel_cache WHERE scope=\'global\''),
    documentOwners: column(db, 'SELECT u.email FROM documents d JOIN users u ON u.id=d.user_id ORDER BY u.email'),
    chunkDocs: column(db, 'SELECT doc_id FROM document_chunks'),
  };
}

function dataDeletedAt(db, email) {
  return column(db, `SELECT data_deleted_at FROM users WHERE email='${email}'`)[0];
}

test('expired-trial cleanup removes intel_cache rows and recordings, and reports a failed file deletion', async t => {
  const dataDir = tempDataDir(t);
  const setup = await startServer(t, { dataDir });
  const expired = await seedUser(setup, 'expired@test.invalid');
  const active = await seedUser(setup, 'active@test.invalid');
  await setup.stop();

  const [clean, stuck] = expired.meetingIds;
  const files = await withDb(dataDir, db => {
    for (const { email } of [expired, active]) {
      db.run('INSERT INTO documents (user_id, name) SELECT id, \'notes.txt\' FROM users WHERE email=?', [email]);
      db.run('INSERT INTO document_chunks (doc_id, chunk_index, text) VALUES (last_insert_rowid(), 0, \'x\')');
    }
    db.run('INSERT INTO intel_cache (scope, category, key, payload, fetched_at) '
      + 'VALUES (\'global\', \'commodity_price\', \'WTI\', \'{}\', ?)', [LONG_AGO]);
    expireTrial(db, expired.email);
    return {
      earlierPart: addConsentRecording(db, dataDir, clean, 'clean-part-1.webm'),
      latest: addRecording(db, dataDir, clean, 'clean-part-2.webm'),
      stuck: addRecording(db, dataDir, stuck, 'stuck.webm'),
      active: addRecording(db, dataDir, active.meetingIds[0], 'active.webm'),
    };
  }, { save: true });
  // A directory in the file's place makes unlink fail on every platform.
  fs.rmSync(files.stuck);
  fs.mkdirSync(files.stuck);

  const output = await runCleanup(t, dataDir);

  assert.ok(!fs.existsSync(files.earlierPart), 'consent-record recording removed');
  assert.ok(!fs.existsSync(files.latest), 'meeting recording removed');
  assert.ok(fs.existsSync(files.active), 'another user\'s recording kept');
  assert.match(output, new RegExp(`Recording delete failed for meeting ${stuck} `));
  assert.match(output, /Expired trial cleanup incomplete for user \d+: 1 meeting\(s\) kept/);
  assert.doesNotMatch(output, /Deleted expired trial data/);
  await withDb(dataDir, db => {
    const kept = [stuck, ...active.meetingIds];
    const now = stored(db);
    assert.deepEqual(now.meetings, kept);
    assert.deepEqual(now.cards, kept);
    assert.deepEqual(now.cache, kept);
    assert.deepEqual(now.consents, []);
    assert.deepEqual(now.globalCache, ['WTI']);
    assert.deepEqual(now.documentOwners, [active.email]);
    assert.equal(now.chunkDocs.length, 1);
    assert.equal(dataDeletedAt(db, expired.email), null, 'not marked deleted while a recording remains');
  });

  // With the obstacle gone, the next run finishes the job.
  fs.rmdirSync(files.stuck);
  fs.writeFileSync(files.stuck, 'webm-bytes');
  const retry = await runCleanup(t, dataDir);

  assert.match(retry, /Deleted expired trial data for user \d+/);
  assert.ok(!fs.existsSync(files.stuck));
  assert.ok(fs.existsSync(files.active));
  await withDb(dataDir, db => {
    const now = stored(db);
    assert.deepEqual(now.meetings, active.meetingIds);
    assert.deepEqual(now.cache, active.meetingIds);
    assert.deepEqual(now.globalCache, ['WTI']);
    assert.ok(dataDeletedAt(db, expired.email));
    assert.equal(dataDeletedAt(db, active.email), null);
  });
});

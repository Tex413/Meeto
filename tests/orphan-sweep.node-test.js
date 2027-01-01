'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { startServer, tempDataDir } = require('./fixtures/server-harness');
const { grantConsent } = require('./fixtures/consent');

const FAST_SWEEP = path.join(__dirname, 'fixtures', 'fast-orphan-sweep-preload.js');
const DESKTOP = { DESKTOP_MODE: '1', DESKTOP_DEV: '1' };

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

function cacheRows(db) {
  const [result] = db.exec('SELECT scope, meeting_id, key FROM intel_cache ORDER BY id');
  return result ? result.values : [];
}

async function startMeeting(server) {
  const started = await server.send('POST', '/meeting/start', { body: { title: 'Planning' } });
  assert.equal(started.status, 200);
  return started.body.id;
}

async function waitFor(condition, what) {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

// Waits until two whole sweeps have run since the call.
async function sweptAgain(server) {
  const count = () => server.output().split('test: orphan sweep ran').length;
  const before = count();
  await waitFor(() => count() >= before + 2, 'the orphan sweep');
}

test('the startup sweep removes only orphaned data, reports a failed deletion and is repeatable', async t => {
  const dataDir = tempDataDir(t);
  const recordings = path.join(dataDir, 'recordings');
  const setup = await startServer(t, { dataDir });
  const registered = await setup.send('POST', '/auth/register', {
    body: { email: 'old@test.invalid', password: 'test-password' },
  });
  const headers = { cookie: registered.headers['set-cookie'][0].split(';')[0] };
  const ids = [];
  for (let i = 0; i < 3; i += 1) {
    const { body } = await setup.send('POST', '/meeting/start', { headers, body: { title: 'Planning' } });
    await setup.send('POST', '/api/meeting-cache', {
      headers, body: { meetingId: body.id, category: 'competitor', key: 'acme', payload: {} },
    });
    ids.push(body.id);
  }
  await setup.stop();

  const [gone, goneStuck, kept] = ids;
  const orphans = [`meeting-${gone}.webm`, `meeting-${gone}-0a1b-2c3d.webm`];
  const stuck = `meeting-${goneStuck}-4e5f.webm`;
  const byMeeting = `meeting-${gone}-aaaa.webm`;
  const byConsent = `meeting-${gone}-bbbb.webm`;
  const keep = [
    `meeting-${kept}-6a7b.webm`, // an existing meeting's file, not yet referenced
    byMeeting, // named for a gone meeting, but an existing meeting refers to it
    byConsent,
    `meeting-${kept + 100}-8c9d.webm`, // an id this database never issued
    'holiday.webm', // not a name the app gives recordings
    `meeting-${gone}-notes.txt`,
  ];
  for (const name of [...orphans, ...keep]) fs.writeFileSync(path.join(recordings, name), 'webm-bytes');
  // A directory in the file's place makes unlink fail on every platform.
  fs.mkdirSync(path.join(recordings, stuck));

  // What the old cleanup left: meetings gone, their cache rows and files still there, the user marked done.
  await withDb(dataDir, db => {
    db.run('DELETE FROM meetings WHERE id IN (?, ?)', [gone, goneStuck]);
    db.run('UPDATE users SET data_deleted_at = ?', ['2020-01-01T00:00:00.000Z']);
    db.run('UPDATE meetings SET recording_path = ? WHERE id = ?', [byMeeting, kept]);
    db.run('INSERT INTO consent_records (id, meeting_id, user_id, granted_at, wording_version, wording_approved, '
      + 'announcement, modes, destination, destination_key, confirmer, announced_by, announcement_recorded, '
      + 'recording_path) VALUES (\'c1\', ?, 1, \'2020\', \'v1\', 0, \'text\', \'[]\', \'{}\', \'k\', \'Host\', '
      + '\'speech\', 1, ?)', [kept, byConsent]);
    db.run('INSERT INTO intel_cache (scope, meeting_id, category, key, payload, fetched_at) VALUES '
      + '(\'meeting\', NULL, \'competitor\', \'nobody\', \'{}\', \'2020\'), '
      + '(\'global\', NULL, \'commodity_price\', \'WTI\', \'{}\', \'2020\')');
  }, { save: true });
  const keptRows = [['meeting', kept, 'acme'], ['global', null, 'WTI']];

  const first = await startServer(t, { dataDir });
  await first.stop();
  assert.deepEqual(fs.readdirSync(recordings).sort(), [...keep, stuck].sort());
  assert.deepEqual(await withDb(dataDir, cacheRows), keptRows);
  assert.match(first.output(), new RegExp(`Orphan sweep could not delete recording ${stuck} E[A-Z]+`));
  assert.match(first.output(), /removed 3 cache row\(s\) and 2 recording file\(s\); 1 file\(s\) could not be deleted/);

  // With the obstacle gone, the next run finishes the job.
  fs.rmdirSync(path.join(recordings, stuck));
  fs.writeFileSync(path.join(recordings, stuck), 'webm-bytes');
  const retry = await startServer(t, { dataDir });
  await retry.stop();
  assert.match(retry.output(), /removed 0 cache row\(s\) and 1 recording file\(s\); 0 file\(s\) could not/);
  assert.deepEqual(fs.readdirSync(recordings).sort(), [...keep].sort());

  const again = await startServer(t, { dataDir });
  await again.stop();
  assert.doesNotMatch(again.output(), /Orphan sweep/);
  assert.deepEqual(fs.readdirSync(recordings).sort(), [...keep].sort());
  assert.deepEqual(await withDb(dataDir, cacheRows), keptRows);
});

test('a replaced database does not make the sweep delete the recordings left beside it', async t => {
  const dataDir = tempDataDir(t);
  const recordings = path.join(dataDir, 'recordings');
  fs.mkdirSync(recordings);
  fs.writeFileSync(path.join(recordings, 'meeting-1-0a1b.webm'), 'webm-bytes');

  const server = await startServer(t, { dataDir });
  await server.stop();

  assert.deepEqual(fs.readdirSync(recordings), ['meeting-1-0a1b.webm']);
});

test('the sweep leaves an upload in progress alone, even when its meeting is deleted mid-upload', async t => {
  const dataDir = tempDataDir(t);
  const server = await startServer(t, {
    dataDir, env: { ...DESKTOP, NODE_OPTIONS: `--require ${JSON.stringify(FAST_SWEEP)}` },
  });
  const meetingId = await startMeeting(server);
  const consentId = await grantConsent(server, meetingId, ['recording']);
  const file = path.join(dataDir, 'recordings', `meeting-${meetingId}-${consentId}.webm`);

  const upload = http.request({
    host: '127.0.0.1', port: server.port, method: 'POST',
    path: `/recording/upload?meetingId=${meetingId}&consentId=${consentId}`,
  });
  t.after(() => upload.destroy());
  const answered = new Promise((resolve, reject) => {
    upload.on('error', reject);
    upload.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  });
  upload.write('first-half');
  await waitFor(() => fs.existsSync(file), 'the upload file');
  await sweptAgain(server);
  assert.ok(fs.existsSync(file), 'kept while its meeting exists');

  assert.equal((await server.send('DELETE', `/meeting/${meetingId}`)).status, 200);
  await sweptAgain(server);
  assert.ok(fs.existsSync(file), 'kept while still being written');

  upload.end('second-half');
  assert.equal(await answered, 200);
  // Nothing refers to the finished file, so a later sweep takes it.
  await waitFor(() => !fs.existsSync(file), 'removal after the upload ended');
});

test('an abandoned upload stops being protected once its meeting is deleted', async t => {
  const dataDir = tempDataDir(t);
  const server = await startServer(t, {
    dataDir, env: { ...DESKTOP, NODE_OPTIONS: `--require ${JSON.stringify(FAST_SWEEP)}` },
  });
  const meetingId = await startMeeting(server);
  const consentId = await grantConsent(server, meetingId, ['recording']);
  const file = path.join(dataDir, 'recordings', `meeting-${meetingId}-${consentId}.webm`);

  const upload = http.request({
    host: '127.0.0.1', port: server.port, method: 'POST',
    path: `/recording/upload?meetingId=${meetingId}&consentId=${consentId}`,
  });
  upload.on('error', () => { /* the test breaks the connection on purpose */ });
  upload.write('first-half');
  await waitFor(() => fs.existsSync(file), 'the upload file');
  upload.destroy();
  await sweptAgain(server);
  assert.ok(fs.existsSync(file), 'a partial recording of an existing meeting is kept');

  assert.equal((await server.send('DELETE', `/meeting/${meetingId}`)).status, 200);
  await waitFor(() => !fs.existsSync(file), 'removal of the abandoned file');
});

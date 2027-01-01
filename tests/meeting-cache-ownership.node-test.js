'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

async function register(server, email) {
  const res = await server.send('POST', '/auth/register', { body: { email, password: 'test-password' } });
  assert.equal(res.status, 200);
  return { cookie: res.headers['set-cookie'][0].split(';')[0] };
}

// A meeting with one meeting-scoped intel_cache row under the 'acme' key.
async function seedMeeting(server, headers) {
  const started = await server.send('POST', '/meeting/start', { headers, body: { title: 'Planning' } });
  const meetingId = started.body.id;
  await server.send('POST', '/api/meeting-cache', {
    headers, body: { meetingId, category: 'competitor', key: 'acme', payload: { note: 'cached' } },
  });
  return meetingId;
}

async function cacheKeys(server, headers, meetingId) {
  const res = await server.send('GET', `/api/meeting-cache/all?meetingId=${meetingId}&category=competitor`, { headers });
  assert.equal(res.status, 200);
  return Object.keys(res.body.entries);
}

test('another user\'s meetingId gets 404 on all three meeting-cache routes and nothing is read or written', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const owner = await register(server, 'owner@test.invalid');
  const other = await register(server, 'other@test.invalid');
  const meetingId = await seedMeeting(server, owner);

  const read = await server.send('GET', `/api/meeting-cache?meetingId=${meetingId}&category=competitor&key=acme`, { headers: other });
  assert.equal(read.status, 404);
  assert.equal(read.body.cached, undefined);
  assert.ok(!JSON.stringify(read.body).includes('cached'), 'no cached payload in the response');

  const all = await server.send('GET', `/api/meeting-cache/all?meetingId=${meetingId}&category=competitor`, { headers: other });
  assert.equal(all.status, 404);
  assert.equal(all.body.entries, undefined);

  const write = await server.send('POST', '/api/meeting-cache', {
    headers: other, body: { meetingId, category: 'competitor', key: 'injected', payload: { note: 'planted' } },
  });
  assert.equal(write.status, 404);
  assert.deepEqual(await cacheKeys(server, owner, meetingId), ['acme']);
});

test('the owner can still read and write meeting-cache entries for their meeting', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const owner = await register(server, 'owner@test.invalid');
  const meetingId = await seedMeeting(server, owner);

  const read = await server.send('GET', `/api/meeting-cache?meetingId=${meetingId}&category=competitor&key=acme`, { headers: owner });
  assert.equal(read.status, 200);
  assert.equal(read.body.cached, true);
  assert.equal(read.body.note, 'cached');

  const write = await server.send('POST', '/api/meeting-cache', {
    headers: owner, body: { meetingId, category: 'competitor', key: 'beta', payload: { note: 'new' } },
  });
  assert.equal(write.status, 200);
  assert.deepEqual((await cacheKeys(server, owner, meetingId)).sort(), ['acme', 'beta']);
});

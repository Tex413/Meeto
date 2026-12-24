'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

async function register(server, email) {
  const res = await server.send('POST', '/auth/register', { body: { email, password: 'test-password' } });
  assert.equal(res.status, 200);
  return { cookie: res.headers['set-cookie'][0].split(';')[0] };
}

test('a reset without SMTP logs no token, and the administrator can still retrieve a working link', async t => {
  const dataDir = tempDataDir(t);
  const server = await startServer(t, { dataDir, env: { MINUTESBOSS_ADMIN_EMAIL: 'admin@test.invalid' } });
  const admin = await register(server, 'admin@test.invalid');
  const user = await register(server, 'forgetful@test.invalid');

  assert.equal((await server.send('POST', '/auth/forgot', { body: { email: 'forgetful@test.invalid' } })).status, 200);

  assert.equal((await server.send('GET', '/admin/reset-links', { headers: user })).status, 403);
  const links = (await server.send('GET', '/admin/reset-links', { headers: admin })).body;
  assert.equal(links.length, 1);
  assert.equal(links[0].email, 'forgetful@test.invalid');
  const link = new URL(links[0].url);
  const token = link.searchParams.get('token');
  assert.match(token, /^[a-f0-9]{64}$/);

  // Opening the link must not log it either.
  assert.equal((await server.send('GET', link.pathname + link.search)).status, 200);
  const reset = await server.send('POST', '/auth/reset-password', { body: { token, password: 'new-password' } });
  assert.equal(reset.status, 200);

  const logged = fs.readFileSync(path.join(dataDir, 'minutesboss.log'), 'utf8');
  assert.match(logged, /SMTP is not configured; the administrator can copy the link from \/admin/);
  assert.ok(!logged.includes(token));
  assert.ok(!server.output().includes(token));
});

test('startup redacts reset links already in the current and the pre-rename log', async t => {
  const dataDir = tempDataDir(t);
  const at = '2026-06-01T10:00:00.000Z';
  const token = 'ab'.repeat(32);
  const old = `${at} POST /auth/forgot\n${at} RESET LINK (no SMTP): http://localhost:7432/reset?token=${token}\n`;
  const files = ['minutesboss.log', 'meetintel.log'].map(name => path.join(dataDir, name));
  for (const file of files) fs.writeFileSync(file, old);

  const server = await startServer(t, { dataDir });
  await server.stop();

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes(token), file);
    assert.ok(content.startsWith(`${at} POST /auth/forgot\n${at} RESET LINK (no SMTP): [redacted]\n`), file);
  }
});

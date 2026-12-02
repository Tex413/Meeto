'use strict';

// Runs the real server.js with a synthetic keypair and a fake Stripe. The preload swaps the
// embedded public key only inside these child processes; the product has no such override.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createLicensing } = require('../license');

const SERVER = path.join(__dirname, '..', 'server.js');
const pemOptions = {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
};
const pair = crypto.generateKeyPairSync('ed25519', pemOptions);
const otherPair = crypto.generateKeyPairSync('ed25519', pemOptions);

const paid = {
  payment_status: 'paid',
  status: 'complete',
  mode: 'payment',
  created: 1795000000,
  metadata: { product: 'meetintel' },
  customer_details: { email: 'buyer@example.com' },
};
const SESSIONS = {
  cs_paid: paid,
  cs_annual: { ...paid, mode: 'subscription' },
  cs_unpaid: { ...paid, payment_status: 'unpaid' },
  cs_open: { ...paid, payment_status: 'unpaid', status: 'open' },
  cs_foreign: { ...paid, metadata: {} },
};

const PRELOAD = `
const crypto = require('crypto');
const Module = require('module');
const sessions = ${JSON.stringify(SESSIONS)};
const realCreatePublicKey = crypto.createPublicKey;
crypto.createPublicKey = input => realCreatePublicKey(
  typeof input === 'string' && input.includes('BEGIN PUBLIC KEY') ? process.env.TEST_PUBLIC_PEM : input);
// Keep the inference worker from loading or downloading models.
require('worker_threads').Worker = class extends require('events') {
  postMessage({ id, type }) {
    if (type === 'transcribe') setImmediate(() => this.emit('message', {
      id, result: { text: 'Synthetic licensed meeting transcript.' }
    }));
  }
};
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request !== 'stripe') return load.call(this, request, ...rest);
  return () => ({ checkout: { sessions: {
    retrieve: async id => { if (!sessions[id]) throw new Error('No such session'); return sessions[id]; },
    create: async () => ({ url: 'https://checkout.invalid/session' }),
  } } });
};
`;

function freePort() {
  return new Promise(resolve => {
    const probe = net.createServer();
    // Match server.js: wildcard listeners reserve the port across local interfaces.
    probe.listen(0, '0.0.0.0', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(t, extraEnv = {}, initialPort = null) {
  const dir = fs.mkdtempSync(path.join(testTempRoot(), 'meeteor-license-'));
  // .cjs: a "type": "module" package.json above the temp directory must not change how this loads.
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);
  fs.writeFileSync(path.join(dir, '.env'), 'STRIPE_SECRET_KEY=fake\n');
  let port = initialPort || await freePort();
  const env = { ...process.env, DATA_DIR: dir, TEST_PUBLIC_PEM: pair.publicKey };
  delete env.DESKTOP_MODE;
  delete env.DESKTOP_DEV;
  delete env.MEETEOR_LICENSE_SIGNING_PEM;
  delete env.MEETEOR_ADMIN_EMAIL;
  let child;
  let exited;
  t.after(async () => {
    if (child && exited) {
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let output = '';
  while (true) {
    child = spawn(process.execPath, ['-r', preload, SERVER], {
      env: { ...env, PORT: String(port), ...extraEnv },
    });
    exited = new Promise(resolve => child.once('exit', resolve));
    const started = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error(`server did not start: ${output}`)); }
      }, 20000);
      child.stdout.on('data', chunk => {
        output += chunk;
        if (!settled && output.includes('running at')) { settled = true; clearTimeout(timer); resolve(true); }
      });
      child.stderr.on('data', chunk => { output += chunk; });
      child.once('exit', () => {
        if (!settled) { settled = true; clearTimeout(timer); resolve(false); }
      });
    });
    if (started) break;
    if (!output.includes('EADDRINUSE')) throw new Error(`server exited before starting: ${output}`);
    port = await freePort();
    output = '';
  }
  const base = `http://127.0.0.1:${port}`;
  const request = async (url, { body, cookie } = {}) => {
    const res = await fetch(base + url, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    return { status: res.status, text: await res.text(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  };
  return { request, dataDir: dir, output: () => output };
}

test('the shipped signing CLI mints a key that unlocks consented desktop transcription; web needs no licence', async t => {
  const cliRoot = fs.mkdtempSync(path.join(testTempRoot(), 'license-cli-'));
  t.after(() => fs.rmSync(cliRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  fs.mkdirSync(path.join(cliRoot, 'tools'));
  fs.mkdirSync(path.join(cliRoot, 'keys'));
  const shipped = path.join(__dirname, '..', 'tools', 'sign-license.js');
  const copied = path.join(cliRoot, 'tools', 'sign-license.js');
  // The utility resolves its private key relative to __dirname. An exact copy
  // preserves its real CLI contract without ever touching the owner's keys/.
  fs.copyFileSync(shipped, copied);
  assert.deepEqual(fs.readFileSync(copied), fs.readFileSync(shipped));
  const missing = spawnSync(process.execPath, [copied, 'lifetime'], { encoding: 'utf8', windowsHide: true });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing keys\/license-private.pem/);
  fs.writeFileSync(path.join(cliRoot, 'keys', 'license-private.pem'), pair.privateKey);
  const minted = spawnSync(process.execPath, [copied, 'lifetime', 'cli-buyer@example.invalid', '365'], {
    encoding: 'utf8', windowsHide: true,
  });
  assert.equal(minted.status, 0, minted.stderr);
  const key = minted.stdout.trim();
  assert.match(key, /^MEETINTEL2-[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const verified = createLicensing({ publicKey: pair.publicKey, env: {} }).verify(key);
  assert.equal(verified.plan, 'lifetime');
  assert.equal(verified.email, 'cli-buyer@example.invalid');
  const updateWindow = new Date(verified.updatesUntil) - new Date(verified.purchasedAt);
  // The CLI reads the clock twice; allow the milliseconds between those reads.
  assert.ok(updateWindow >= 365 * 86400000 && updateWindow < 365 * 86400000 + 1000);

  const desktop = await startServer(t, { DESKTOP_MODE: '1' });
  const audio = Buffer.from(new Float32Array(1600).buffer).toString('base64');
  assert.equal(JSON.parse((await desktop.request('/license/status')).text).licensed, false);
  let transcribed = await desktop.request('/transcribe', { body: { audio, sampleRate: 16000 } });
  assert.equal(transcribed.status, 402);
  assert.equal(JSON.parse(transcribed.text).error, 'license_required');
  const foreign = createLicensing({ publicKey: otherPair.publicKey, env: { MEETEOR_LICENSE_SIGNING_PEM: otherPair.privateKey } }).issue({ plan: 'lifetime' });
  for (const invalid of ['', 'unknown-license', 'MEETINTEL2-bad.bad', foreign, key.replace('MEETINTEL2-', 'MEETINTEL2-A')]) {
    const rejected = await desktop.request('/license/activate', { body: { key: invalid } });
    assert.equal(rejected.status, 400, 'malformed, tampered or unknown-signer key must be refused');
    assert.equal(JSON.parse((await desktop.request('/license/status')).text).licensed, false);
  }
  assert.equal((await desktop.request('/license/activate', { body: { key } })).status, 200);
  assert.equal(fs.readFileSync(path.join(desktop.dataDir, 'license.key'), 'utf8'), key);
  assert.equal(JSON.parse((await desktop.request('/license/status')).text).licensed, true);
  assert.match((await desktop.request('/')).text, /id="startMeetingBtn"/);

  async function consentedTranscription(app, cookie) {
    const start = await app.request('/meeting/start', { cookie, body: { title: 'License check meeting' } });
    assert.equal(start.status, 200, start.text);
    const meetingId = JSON.parse(start.text).id;
    const preview = JSON.parse((await app.request(`/consent/preview?meetingId=${meetingId}&modes=microphone`, { cookie })).text);
    const granted = await app.request('/consent/grant', { cookie, body: {
      meetingId, modes: ['microphone'], wordingVersion: preview.wordingVersion, destinationKey: preview.destination.key,
      confirmer: 'Synthetic host', announcedBy: 'speech', announcementRecorded: false, everyoneAgreed: true,
    } });
    assert.equal(granted.status, 200, granted.text);
    const consentId = JSON.parse(granted.text).consentId;
    return app.request('/transcribe', { cookie, body: { meetingId, consentId, audio, sampleRate: 16000 } });
  }
  transcribed = await consentedTranscription(desktop);
  assert.equal(transcribed.status, 200, transcribed.text);
  assert.equal(JSON.parse(transcribed.text).text, 'Synthetic licensed meeting transcript.');
  assert.doesNotMatch(desktop.output(), /Synthetic licensed meeting transcript/);

  const web = await startServer(t);
  const registered = await web.request('/auth/register', { body: { email: 'web-license@example.invalid', password: 'synthetic-password' } });
  assert.equal(registered.status, 200);
  assert.deepEqual(JSON.parse((await web.request('/license/status')).text), { licensed: true, mode: 'web' });
  const webTranscript = await consentedTranscription(web, registered.cookie);
  assert.equal(webTranscript.status, 200, webTranscript.text);
  assert.equal(JSON.parse(webTranscript.text).text, 'Synthetic licensed meeting transcript.');
  assert.equal(fs.existsSync(path.join(web.dataDir, 'license.key')), false);
});

test('an occupied selected port is replaced with a usable port', async t => {
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '0.0.0.0', resolve));
  const occupiedPort = blocker.address().port;
  try {
    const server = await startServer(t, signingEnv, occupiedPort);
    assert.match(server.output(), /running at/);
    assert.doesNotMatch(server.output(), new RegExp(`:${occupiedPort}(?:\\D|$)`));
  } finally {
    await new Promise(resolve => blocker.close(resolve));
  }
});

async function successKey(server, sessionId) {
  const res = await server.request(`/checkout/success?session_id=${sessionId}`);
  assert.equal(res.status, 200);
  return res.text.match(/<span id="keyText">(.*?)<\/span>/)[1];
}

const signingEnv = { MEETEOR_LICENSE_SIGNING_PEM: pair.privateKey };

test('a paid checkout key activates the desktop app', async t => {
  const web = await startServer(t, signingEnv);
  const desktop = await startServer(t, { DESKTOP_MODE: '1' });
  for (const [id, plan] of [['cs_paid', 'lifetime'], ['cs_annual', 'annual']]) {
    const key = await successKey(web, id);
    assert.match(key, /^MEETINTEL2-/);
    const res = await desktop.request('/license/activate', { body: { key } });
    assert.equal(res.status, 200, res.text);
    assert.equal(JSON.parse(res.text).plan, plan);
    const status = JSON.parse((await desktop.request('/license/status')).text);
    assert.equal(status.licensed, true);
    assert.equal(status.email, 'buyer@example.com');
  }
});

test('reloading the success page returns the same key', async t => {
  const web = await startServer(t, signingEnv);
  const first = await successKey(web, 'cs_paid');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await successKey(web, 'cs_paid'), first);
  const payload = createLicensing({ publicKey: pair.publicKey, env: {} }).verify(first);
  assert.equal(payload.purchasedAt, new Date(paid.created * 1000).toISOString());
});

test('unpaid, foreign and unknown sessions get no key', async t => {
  const web = await startServer(t, signingEnv);
  for (const id of ['cs_unpaid', 'cs_open', 'cs_foreign', 'cs_missing']) {
    assert.equal(await successKey(web, id), '', id);
  }
});

test('without a matching signing key nothing is issued and checkout takes no payment', async t => {
  for (const extraEnv of [{}, { MEETEOR_LICENSE_SIGNING_PEM: otherPair.privateKey }]) {
    const web = await startServer(t, extraEnv);
    assert.equal(await successKey(web, 'cs_paid'), '');
    const res = await web.request('/checkout/create', { body: { plan: 'lifetime' } });
    assert.equal(res.status, 503);
    assert.ok(!web.output().includes('PRIVATE KEY'));
  }
});

test('a signing PEM with escaped newlines works and checkout opens', async t => {
  const web = await startServer(t, { MEETEOR_LICENSE_SIGNING_PEM: pair.privateKey.replace(/\n/g, '\\n') });
  assert.match(await successKey(web, 'cs_paid'), /^MEETINTEL2-/);
  assert.equal((await web.request('/checkout/create', { body: { plan: 'annual' } })).status, 200);
});

test('only the configured admin can mint licences, and the keys verify', async t => {
  const web = await startServer(t, { ...signingEnv, MEETEOR_ADMIN_EMAIL: 'Admin@example.com' });
  const register = async email =>
    (await web.request('/auth/register', { body: { email, password: 'synthetic-pass' } })).cookie;
  const admin = await register('admin@example.com');
  const user = await register('user@example.com');

  for (const url of ['/admin/generate-key', '/admin/grant-license', '/admin/reset-password']) {
    const res = await web.request(url, { cookie: user, body: { targetUserId: 2, newPassword: 'changed-pass' } });
    assert.equal(res.status, 403, url);
  }
  assert.equal((await web.request('/admin/reset-links', { cookie: user })).status, 403);

  const generated = JSON.parse((await web.request('/admin/generate-key', { cookie: admin, body: { type: 'annual' } })).text);
  const checked = JSON.parse((await web.request('/admin/verify-key', { cookie: admin, body: { key: generated.key } })).text);
  assert.equal(checked.valid, true);
  assert.equal(checked.plan, 'annual');

  const granted = JSON.parse((await web.request('/admin/grant-license',
    { cookie: admin, body: { targetUserId: 2, licenseType: 'lifetime' } })).text);
  assert.match(granted.key, /^MEETINTEL2-/);
  const missing = await web.request('/admin/grant-license', { cookie: admin, body: { targetUserId: 999 } });
  assert.equal(missing.status, 404);

  const redeemed = await web.request('/license/activate', { cookie: user, body: { key: generated.key } });
  assert.deepEqual(JSON.parse(redeemed.text), { ok: true, type: 'annual' });
});

test('admin routes are closed when no admin is configured', async t => {
  const web = await startServer(t, signingEnv);
  const { cookie } = await web.request('/auth/register',
    { body: { email: 'user@example.com', password: 'synthetic-pass' } });
  assert.equal((await web.request('/admin/generate-key', { cookie, body: { type: 'lifetime' } })).status, 403);
});

function testTempRoot() {
  const root = path.join(__dirname, '..', 'data', 'test-tmp');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

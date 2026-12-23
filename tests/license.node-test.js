'use strict';

// Format 1 keys: license.js is checked with the published TEST keyring, and the real server.js is
// started in desktop mode with that keyring swapped in only inside the child process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createLicensing, KEYRING, PRODUCT, EARLIER_PRODUCTS } = require('../license.js');
const fixtures = require('./fixtures/minutesboss-test-keys.json');

const SERVER = path.join(__dirname, '..', 'server.js');
const BUILD_DATE = '2026-12-21';
const testLicensing = () => createLicensing({ keys: fixtures.keys, buildDate: BUILD_DATE });
// Flips one character in the signed part of the key.
const tamper = key => key.slice(0, 60) + (key[60] === 'A' ? 'B' : 'A') + key.slice(61);

test('the product trusts only k2026, for minutesboss and its one earlier license id', () => {
  assert.equal(PRODUCT, 'minutesboss');
  assert.deepEqual(EARLIER_PRODUCTS, ['verbatimely']);
  assert.deepEqual(KEYRING, { k2026: '05201544544187f72927019901cdad567ffdf85a33984bd2254464b1c63261b2' });
});

test('a valid minutesboss key unlocks and carries its edition and add-ons', async () => {
  const result = await testLicensing().verify(fixtures.valid);
  assert.equal(result.valid, true, result.message);
  assert.equal(result.payload.product, 'minutesboss');
  const addon = await testLicensing().verify(fixtures.addon);
  assert.equal(addon.valid, true, addon.message);
  assert.ok(addon.payload.addons.length > 0);
});

test('a key for another product is refused', async () => {
  const result = await testLicensing().verify(fixtures.other_product);
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'wrong_product');
  // The license id is internal: the refusal a customer reads must not print it.
  assert.doesNotMatch(result.message, new RegExp(PRODUCT, 'i'));
});

test('a tampered key is refused', async () => {
  const result = await testLicensing().verify(tamper(fixtures.valid));
  assert.equal(result.valid, false);
  assert.notEqual(result.reason, 'valid');
});

test('expired keys and keys whose updates ended before the build are refused', async () => {
  assert.equal((await testLicensing().verify(fixtures.expired)).reason, 'expired');
  assert.equal((await testLicensing().verify(fixtures.updates_ended)).reason, 'updates_ended');
});

test('empty input and keys signed by an unknown key id are refused', async () => {
  assert.equal((await testLicensing().verify('')).valid, false);
  assert.equal((await testLicensing().verify(undefined)).valid, false);
  // The shipped keyring does not know the published test key.
  const result = await createLicensing({ buildDate: BUILD_DATE }).verify(fixtures.valid);
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'unknown_key');
});

// A preload that gives license.js the TEST keyring; the product has no such override.
const PRELOAD = `
const Module = require('module');
const keys = ${JSON.stringify(fixtures.keys)};
require('worker_threads').Worker = class extends require('events') { postMessage() {} };
const load = Module._load;
Module._load = function (request, ...rest) {
  const loaded = load.call(this, request, ...rest);
  if (request !== './license.js') return loaded;
  return { ...loaded, createLicensing: options => loaded.createLicensing({ ...options, keys }) };
};
`;

function freePort() {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.listen(0, '0.0.0.0', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(t, { testKeyring = true, desktop = true, port: wantedPort, extraEnv = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minutesboss-license-'));
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);
  let port = wantedPort || await freePort();
  const env = { ...process.env, DATA_DIR: dir, PORT: String(port) };
  delete env.DESKTOP_DEV;
  delete env.DESKTOP_MODE;
  delete env.MINUTESBOSS_ADMIN_EMAIL;
  Object.assign(env, desktop ? { DESKTOP_MODE: '1' } : {}, extraEnv);
  const args = testKeyring ? ['-r', preload, SERVER] : ['-r', path.join(dir, 'noop.cjs'), SERVER];
  if (!testKeyring) fs.writeFileSync(path.join(dir, 'noop.cjs'), PRELOAD.split('\n').filter(l => l.includes('Worker')).join('\n'));
  let child;
  let exited;
  t.after(async () => {
    if (child) {
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let output = '';
  // A port can be taken between choosing it and listening on it: pick another and start again.
  while (true) {
    output = '';
    child = spawn(process.execPath, args, { env: { ...env, PORT: String(port) } });
    exited = new Promise(resolve => child.once('exit', resolve));
    const started = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`server did not start: ${output}`)), 20000);
      child.stdout.on('data', chunk => {
        output += chunk;
        if (output.includes('running at')) { clearTimeout(timer); resolve(true); }
      });
      child.stderr.on('data', chunk => { output += chunk; });
      child.once('exit', () => { clearTimeout(timer); resolve(false); });
    });
    if (started) break;
    if (!output.includes('EADDRINUSE')) throw new Error(`server exited before starting: ${output}`);
    port = await freePort();
  }
  const request = async (url, body, cookie) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method: body ? 'POST' : 'GET',
      headers: cookie ? { cookie } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const sessionCookie = (res.headers.get('set-cookie') || '').split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null), cookie: sessionCookie };
  };
  return { request, dir, port: () => port, output: () => output };
}

test('the desktop app stays locked without a key and unlocks with a valid minutesboss key', async t => {
  const app = await startServer(t);
  assert.equal((await app.request('/license/status')).json.licensed, false);
  const res = await app.request('/license/activate', { key: fixtures.valid });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const status = (await app.request('/license/status')).json;
  assert.equal(status.licensed, true);
  assert.ok(status.edition);
  assert.ok(fs.existsSync(path.join(app.dir, 'license.key')));
});

test('the desktop app refuses a tampered key and a key for another product', async t => {
  const app = await startServer(t);
  for (const key of [tamper(fixtures.valid), fixtures.other_product, 'not a key', '']) {
    const res = await app.request('/license/activate', { key });
    assert.equal(res.status, 400, key);
    assert.ok(res.json.error);
    assert.doesNotMatch(res.json.error, new RegExp(PRODUCT, 'i'), key);
  }
  assert.equal((await app.request('/license/status')).json.licensed, false);
  assert.ok(!fs.existsSync(path.join(app.dir, 'license.key')));
});

test('the shipped keyring refuses a key made with the published test key', async t => {
  const app = await startServer(t, { testKeyring: false });
  const res = await app.request('/license/activate', { key: fixtures.valid });
  assert.equal(res.status, 400);
  assert.equal(res.json.reason, 'unknown_key');
});

test('an occupied selected port is replaced with a usable port', async t => {
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '0.0.0.0', resolve));
  const occupiedPort = blocker.address().port;
  try {
    const server = await startServer(t, { desktop: false, port: occupiedPort });
    assert.notEqual(server.port(), occupiedPort);
    assert.equal((await server.request('/version')).status, 200);
  } finally {
    await new Promise(resolve => blocker.close(resolve));
  }
});

const register = async (server, email) =>
  (await server.request('/auth/register', { email, password: 'synthetic-pass' })).cookie;

test('only the configured admin reaches the admin routes, and can verify a key', async t => {
  const web = await startServer(t, { desktop: false, extraEnv: { MINUTESBOSS_ADMIN_EMAIL: 'Admin@example.com' } });
  const admin = await register(web, 'admin@example.com');
  const user = await register(web, 'user@example.com');
  const reset = { targetUserId: 2, newPassword: 'changed-pass' };
  assert.equal((await web.request('/admin/reset-password', reset, user)).status, 403);
  assert.equal((await web.request('/admin/reset-links', undefined, user)).status, 403);
  assert.equal((await web.request('/admin/verify-key', { key: fixtures.valid }, user)).status, 403);
  const checked = await web.request('/admin/verify-key', { key: fixtures.valid }, admin);
  assert.equal(checked.json.valid, true, JSON.stringify(checked.json));
  const refused = await web.request('/admin/verify-key', { key: fixtures.other_product }, admin);
  assert.equal(refused.json.reason, 'wrong_product');
});

test('admin routes are closed when no admin is configured', async t => {
  const web = await startServer(t, { desktop: false });
  const user = await register(web, 'user@example.com');
  assert.equal((await web.request('/admin/verify-key', { key: fixtures.valid }, user)).status, 403);
});

test('no MINUTESBOSS key path remains in the shipped code', () => {
  const root = path.join(__dirname, '..');
  for (const file of ['server.js', 'license.js', 'activate.html', 'admin.html', 'landing.html', 'index.html']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /MINUTESBOSS2?-|MINUTESBOSS_LICENSE_SIGNING/, file);
  }
  assert.ok(!fs.existsSync(path.join(root, 'tools', 'sign-license.js')));
});

test('the activation screen and the packaged build carry the legal notices', () => {
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'activate.html'), 'utf8'), /&copy; 2026 Bandera Pass Labs\. All rights reserved\./);
  const packaged = require('../package.json').build.files;
  const excluded = packaged.indexOf('!**/*.{md,map}');
  for (const file of ['LICENSE', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(fs.existsSync(path.join(root, file)), file);
    // A later pattern wins: the notices must come after the rule that drops Markdown files.
    assert.ok(packaged.indexOf(file) > excluded, file + ' is packaged');
  }
});

test('the license module is loaded by its full file name, so the LICENSE notice file cannot shadow it', () => {
  // On Windows require('./license') finds the LICENSE text file first and the server fails to start.
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /require\('\.\/license\.js'\)/);
  assert.doesNotMatch(server, /require\('\.\/license'\)/);
});

test('a key issued under the earlier license id still unlocks; one for another product does not', async t => {
  const earlier = await testLicensing().verify(fixtures.earlier_id);
  assert.equal(earlier.valid, true, earlier.message);
  assert.equal(earlier.payload.product, 'verbatimely');
  assert.equal((await testLicensing().verify(tamper(fixtures.earlier_id))).valid, false);
  // With no earlier ids configured the same key is a different product's key.
  const strict = createLicensing({ keys: fixtures.keys, earlierProducts: [], buildDate: BUILD_DATE });
  assert.equal((await strict.verify(fixtures.earlier_id)).reason, 'wrong_product');
  const app = await startServer(t);
  assert.equal((await app.request('/license/activate', { key: fixtures.earlier_id })).status, 200);
  assert.equal((await app.request('/license/status')).json.licensed, true);
});

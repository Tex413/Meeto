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
const { createLicensing, KEYRING, PRODUCT } = require('../license');
const fixtures = require('./fixtures/verbatimely-test-keys.json');

const SERVER = path.join(__dirname, '..', 'server.js');
const BUILD_DATE = '2026-12-21';
const testLicensing = () => createLicensing({ keys: fixtures.keys, buildDate: BUILD_DATE });
// Flips one character in the signed part of the key.
const tamper = key => key.slice(0, 60) + (key[60] === 'A' ? 'B' : 'A') + key.slice(61);

test('the product trusts only k2026 and the verbatimely product', () => {
  assert.equal(PRODUCT, 'verbatimely');
  assert.deepEqual(KEYRING, { k2026: '05201544544187f72927019901cdad567ffdf85a33984bd2254464b1c63261b2' });
});

test('a valid verbatimely key unlocks and carries its edition and add-ons', async () => {
  const result = await testLicensing().verify(fixtures.valid);
  assert.equal(result.valid, true, result.message);
  assert.equal(result.payload.product, 'verbatimely');
  const addon = await testLicensing().verify(fixtures.addon);
  assert.equal(addon.valid, true, addon.message);
  assert.ok(addon.payload.addons.length > 0);
});

test('a key for another product is refused', async () => {
  const result = await testLicensing().verify(fixtures.other_product);
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'wrong_product');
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
  if (request !== './license') return loaded;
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

async function startDesktop(t, { testKeyring = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeteor-license-'));
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);
  const port = await freePort();
  const env = { ...process.env, DATA_DIR: dir, PORT: String(port), DESKTOP_MODE: '1' };
  delete env.DESKTOP_DEV;
  const args = testKeyring ? ['-r', preload, SERVER] : ['-r', path.join(dir, 'noop.cjs'), SERVER];
  if (!testKeyring) fs.writeFileSync(path.join(dir, 'noop.cjs'), PRELOAD.split('\n').filter(l => l.includes('Worker')).join('\n'));
  const child = spawn(process.execPath, args, { env });
  const exited = new Promise(resolve => child.once('exit', resolve));
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start: ${output}`)), 20000);
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('running at')) { clearTimeout(timer); resolve(); }
    });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(`server exited: ${output}`)); });
  });
  const request = async (url, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    return { status: res.status, json: await res.json() };
  };
  return { request, dir };
}

test('the desktop app stays locked without a key and unlocks with a valid verbatimely key', async t => {
  const app = await startDesktop(t);
  assert.equal((await app.request('/license/status')).json.licensed, false);
  const res = await app.request('/license/activate', { key: fixtures.valid });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const status = (await app.request('/license/status')).json;
  assert.equal(status.licensed, true);
  assert.ok(status.edition);
  assert.ok(fs.existsSync(path.join(app.dir, 'license.key')));
});

test('the desktop app refuses a tampered key and a key for another product', async t => {
  const app = await startDesktop(t);
  for (const key of [tamper(fixtures.valid), fixtures.other_product, 'not a key', '']) {
    const res = await app.request('/license/activate', { key });
    assert.equal(res.status, 400, key);
    assert.ok(res.json.error);
  }
  assert.equal((await app.request('/license/status')).json.licensed, false);
  assert.ok(!fs.existsSync(path.join(app.dir, 'license.key')));
});

test('the shipped keyring refuses a key made with the published test key', async t => {
  const app = await startDesktop(t, { testKeyring: false });
  const res = await app.request('/license/activate', { key: fixtures.valid });
  assert.equal(res.status, 400);
  assert.equal(res.json.reason, 'unknown_key');
});

test('no MEETINTEL key path remains in the shipped code', () => {
  const root = path.join(__dirname, '..');
  for (const file of ['server.js', 'license.js', 'activate.html', 'admin.html', 'landing.html', 'index.html']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /MEETINTEL2?-|MEETEOR_LICENSE_SIGNING/, file);
  }
  assert.ok(!fs.existsSync(path.join(root, 'tools', 'sign-license.js')));
});

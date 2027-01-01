'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');

test('the installed npm start entry point boots a fresh database and serves its actual port without an AI key', async t => {
  assert.equal(require('../package.json').scripts.start, 'node server.js');
  const runtime = path.join(ROOT, 'data', 'startup-tests');
  fs.mkdirSync(runtime, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(runtime, 'fresh-'));
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '0.0.0.0', () => { const actual = probe.address().port; probe.close(() => resolve(actual)); });
  });
  const env = { ...process.env };
  for (const key of ['NODE_OPTIONS', 'DESKTOP_MODE', 'DESKTOP_DEV', 'PUBLIC_URL', 'APP_URL', 'MINUTESBOSS_LICENSE_SIGNING_PEM', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'LOCAL_CONTROL_TOKEN', 'LOCAL_CONTROL_ALLOW_TOKENLESS']) delete env[key];
  Object.assign(env, { DATA_DIR: dataDir, PORT: String(port) });
  // No preload, fake worker, model stub, provider stub or database fixture: this
  // is the same entry point npm start executes. Serving does not wait for models.
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, windowsHide: true });
  const exited = new Promise(resolve => child.once('exit', resolve));
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timed out:\n' + output)), 20000);
    const read = chunk => { output += chunk; if (output.includes('running at http://')) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', reject);
    child.once('close', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}:\n${output}`)); });
  });
  const get = url => fetch(`http://127.0.0.1:${port}${url}`, { signal: AbortSignal.timeout(10000) });
  const version = await get('/version');
  assert.equal(version.status, 200);
  assert.match((await version.json()).version, /^\d+\.\d+\.\d+$/);
  const status = await get('/auth/status');
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { authenticated: false });
  const root = await get('/');
  assert.equal(root.status, 200);
  assert.match(await root.text(), /auth\/login/);
  assert.ok(fs.statSync(path.join(dataDir, 'minutesboss.sqlite')).size > 0, 'fresh database persisted');
  assert.match(output, new RegExp(`running at http://0\\.0\\.0\\.0:${port}`));
});

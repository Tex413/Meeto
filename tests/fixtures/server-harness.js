'use strict';

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const PRELOAD = path.join(__dirname, 'server-preload.js');
const INHERITED_SETTINGS = [
  'PUBLIC_URL', 'APP_URL', 'LOCAL_CONTROL_TOKEN', 'LOCAL_CONTROL_ALLOW_TOKENLESS', 'DESKTOP_MODE', 'DESKTOP_DEV',
  'DATA_DIR', 'PORT', 'LM_STUDIO_URL', 'LM_STUDIO_MODEL',
];

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    // Probe the address server.js listens on: a port free on loopback alone can still be taken.
    probe.listen(0, '0.0.0.0', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// t.after hooks run in registration order, so the directory's cleanup stops its servers before removing it.
const stopsByDataDir = new Map();

function tempDataDir(t) {
  const dir = fs.mkdtempSync(path.join(testTempRoot(), 'minutesboss-test-'));
  stopsByDataDir.set(dir, []);
  t.after(async () => {
    await Promise.all(stopsByDataDir.get(dir).map(stop => stop()));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return dir;
}

function send(port, method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch (_) { /* not every route answers with JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`timeout: ${method} ${url}`)));
    const payload = body === undefined || typeof body === 'string' ? body : JSON.stringify(body);
    req.end(payload);
  });
}

const PORT_ATTEMPTS = 5;

// Starts the real server.js against an isolated data directory and stops it when the test ends.
<<<<<<< HEAD
async function startServer(t, { dataDir, env = {}, pickPort = freePort }) {
  // Another test can take a picked port before the server listens on it. A port the caller chose is not retried.
  for (let attempt = 1; ; attempt += 1) {
    const port = await pickPort();
    try {
      return await launch(t, { dataDir, env, port });
    } catch (err) {
      if (env.PORT || attempt === 3 || !err.message.includes('EADDRINUSE')) throw err;
=======
// A chosen port can be taken before the server binds it, so another is tried; a PORT in env is kept.
async function startServer(t, { dataDir, env = {}, pickPort = freePort }) {
  for (let attempt = 1; ; attempt += 1) {
    const port = await pickPort();
    try {
      return await startOnPort(dataDir, port, env);
    } catch (e) {
      if (env.PORT || attempt === PORT_ATTEMPTS || !e.message.includes('EADDRINUSE')) throw e;
>>>>>>> softboss/work
    }
  }
}

<<<<<<< HEAD
async function launch(t, { dataDir, env, port }) {
=======
async function startOnPort(dataDir, port, env) {
>>>>>>> softboss/work
  const childEnv = { ...process.env };
  for (const name of INHERITED_SETTINGS) delete childEnv[name];
  Object.assign(childEnv, { DATA_DIR: dataDir, PORT: String(port) }, env);
  const child = spawn(process.execPath, ['--require', PRELOAD, path.join(ROOT, 'server.js')], { env: childEnv });
  let output = '';
  const exited = new Promise(resolve => child.on('exit', resolve));
  const stop = async () => { child.kill(); await exited; };
  stopsByDataDir.get(dataDir).push(stop);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start:\n' + output)), 60_000);
    const watch = chunk => {
      output += chunk;
      if (!output.includes('running at http://')) return;
      clearTimeout(timer);
      resolve();
    };
    child.stdout.on('data', watch);
    child.stderr.on('data', watch);
    // 'close', not 'exit': it waits for the output that says why the server stopped.
    child.on('close', code => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${output}`)); });
  });
  return {
    port,
    stop,
    output: () => output,
    send: (method, url, options) => send(port, method, url, options),
  };
}

module.exports = { ROOT, startServer, tempDataDir };

function testTempRoot() {
  const root = path.join(__dirname, '..', '..', 'data', 'test-tmp');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

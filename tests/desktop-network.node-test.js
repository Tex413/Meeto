'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const http = require('node:http');
const Module = require('node:module');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { ROOT, startServer, tempDataDir } = require('./fixtures/server-harness');

// This machine's own LAN addresses: what another computer on the network would connect to.
const LAN_ADDRESSES = Object.values(os.networkInterfaces()).flat()
  .filter(entry => entry.family === 'IPv4' && !entry.internal)
  .map(entry => entry.address);

// Resolves 'connected', or the error code that stopped the connection.
function connect(host, port) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port });
    const finish = outcome => { socket.destroy(); resolve(outcome); };
    socket.setTimeout(10_000, () => finish('timeout'));
    socket.once('connect', () => finish('connected'));
    socket.once('error', error => finish(error.code));
  });
}

test('desktop mode refuses non-loopback connections and still serves loopback', async t => {
  assert.ok(LAN_ADDRESSES.length > 0, 'this test needs a non-loopback IPv4 interface');
  const server = await startServer(t, { dataDir: tempDataDir(t), env: { DESKTOP_MODE: '1' } });

  for (const address of LAN_ADDRESSES) {
    assert.equal(await connect(address, server.port), 'ECONNREFUSED', address);
  }
  assert.equal((await server.send('GET', '/version')).status, 200);
  assert.match(server.output(), new RegExp(`running at http://127\\.0\\.0\\.1:${server.port}`));
});

// Hosted and Docker installs depend on this, and it shows the addresses above are reachable when not restricted.
test('hosted mode still accepts non-loopback connections', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });

  for (const address of LAN_ADDRESSES) {
    assert.equal(await connect(address, server.port), 'connected', address);
  }
  assert.equal(await connect('127.0.0.1', server.port), 'connected');
});

// What a web page in a browser on this machine would send, by DNS rebinding or a cross-site request.
const WEB_PAGE_HEADERS = {
  'rebound Host': { host: 'meet.example.com' },
  'look-alike Host': { host: 'localhost.example.com' },
  'cross-site Origin': { origin: 'https://evil.example.com' },
  'opaque Origin': { origin: 'null' },
  'cross-site fetch': { 'sec-fetch-site': 'cross-site' },
};

// JSON routes, routes that write their own headers, public routes and signed-in ones, and an unknown path.
const DESKTOP_ROUTES = [
  ['GET', '/'], ['GET', '/version'], ['GET', '/auth/status'], ['GET', '/license/status'], ['POST', '/license/activate'],
  ['GET', '/speech-mute.js'], ['GET', '/api/local/events'], ['POST', '/api/local/start-recording'],
  ['POST', '/api/local/stop-recording'], ['GET', '/meetings'], ['GET', '/meetings/export'], ['GET', '/admin'],
  ['POST', '/settings'], ['OPTIONS', '/settings'], ['GET', '/no-such-route'],
];

test('desktop mode refuses web-page requests on every route', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t), env: { DESKTOP_MODE: '1' } });

  for (const [name, headers] of Object.entries(WEB_PAGE_HEADERS)) {
    for (const [method, url] of DESKTOP_ROUTES) {
      const res = await server.send(method, url, { headers });
      assert.deepEqual([res.status, res.body], [403, { error: 'forbidden' }], `${name} ${method} ${url}`);
      assert.equal(res.headers['access-control-allow-origin'], undefined, `${name} ${method} ${url}`);
    }
  }
});

test('desktop mode serves the app window and grants no other origin read access', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t), env: { DESKTOP_MODE: '1' } });
  const host = `localhost:${server.port}`;

  for (const headers of [
    { host, 'sec-fetch-site': 'none' }, // the window's first navigation
    { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' },
  ]) {
    for (const url of ['/', '/auth/status', '/meetings']) {
      const res = await server.send('GET', url, { headers });
      assert.equal(res.status, 200, url);
      assert.equal(res.headers['access-control-allow-origin'], undefined, url);
    }
  }
});

test('hosted mode still serves requests addressed to its public name', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const headers = { host: 'meet.example.com', origin: 'https://meet.example.com' };

  assert.equal((await server.send('GET', '/version', { headers })).status, 200);
});

test('a busy port fails startup and leaves the process holding it running', async t => {
  const holder = http.createServer((req, res) => res.end('holder'));
  await new Promise(resolve => holder.listen(0, '127.0.0.1', resolve));
  t.after(() => holder.close());
  const { port } = holder.address();

  await assert.rejects(
    startServer(t, { dataDir: tempDataDir(t), env: { DESKTOP_MODE: '1', PORT: String(port) } }),
    /server exited [\s\S]*EADDRINUSE/,
  );
  assert.equal(await connect('127.0.0.1', port), 'connected');
});

// Every variable main.js writes. Restored one by one: replacing process.env would leave a plain object behind.
const MAIN_ENV_KEYS = ['DESKTOP_MODE', 'DESKTOP_DEV', 'DATA_DIR', 'PORT'];

function restoreEnvAfter(t, keys) {
  const saved = keys.map(key => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

// Runs the real main.js with Electron and the embedded server replaced, recording what it does.
async function launchDesktop(t, { hasLock = true, startError = null } = {}) {
  const calls = { quit: 0, errors: [], loaded: [], switches: [], processCommands: [], serverRequired: 0, focused: 0 };
  const handlers = {};
  class BrowserWindow {
    constructor() { this.webContents = { openDevTools() {} }; }
    setMenuBarVisibility() {}
    loadURL(url) { calls.loaded.push(url); }
    isMinimized() { return false; }
    focus() { calls.focused += 1; }
  }
  const electron = {
    app: {
      isPackaged: true,
      getPath: () => os.tmpdir(),
      requestSingleInstanceLock: () => hasLock,
      commandLine: { appendSwitch: (...args) => calls.switches.push(args) },
      whenReady: () => Promise.resolve(),
      on: (name, handler) => { handlers[name] = handler; },
      quit: () => { calls.quit += 1; },
    },
    BrowserWindow,
    dialog: { showErrorBox: (title, message) => calls.errors.push(message) },
    session: {
      defaultSession: 
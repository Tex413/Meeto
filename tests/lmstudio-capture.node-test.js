'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { assertWindowsAllowed, windowlessArgs } = require('../scripts/lmstudio-capture');
const { judgeCapture } = require('../scripts/network-verdict');
const { ROOT, tempDataDir } = require('./fixtures/server-harness');

const CANARIES = ['harborline', 'cargo bike'];
const LM_STUDIO = { host: '127.0.0.1', port: 1234 };

const write = (id, text) => ({ type: 'write', id, data: Buffer.from(text).toString('base64') });
const connection = (id, host, port, address, text) => [
  { type: 'connect', id, host, port }, { type: 'connected', id, address }, ...(text ? [write(id, text)] : []),
];
const TO_LM_STUDIO = connection('1', '127.0.0.1', 1234, '127.0.0.1', 'POST /v1 HTTP/1.1\r\n\r\nHarborline');

// The parts of a Chromium net log the verdict reads.
function netLog(...requests) {
  const events = requests.flatMap(({ url, method = 'GET', headers = [] }, index) => [
    { type: 1, source: { id: index }, params: { url, method } },
    { type: 2, source: { id: index }, params: { headers } },
  ]);
  return { constants: { logEventTypes: { URL_REQUEST_START_JOB: 1, SEND_HEADERS: 2 } }, events };
}
const APP = { url: 'http://127.0.0.1:7432/proxy', method: 'POST' };

const judge = (serverEvents, log = netLog(APP)) => judgeCapture({
  serverEvents: [...TO_LM_STUDIO, ...serverEvents], netLog: log, canaries: CANARIES, lmStudio: LM_STUDIO,
});

test('local traffic and plain downloads pass, and every destination is listed with its scope', () => {
  const verdict = judge([
    ...connection('2', '192.168.1.20', 1234, '192.168.1.20', 'POST /v1 HTTP/1.1\r\n\r\ncargo bike'),
    ...connection('3', 'huggingface.co', 443, '18.0.0.1', 'GET /model.onnx HTTP/1.1\r\n\r\n'),
  ], netLog(APP, { url: 'https://cdn.jsdelivr.net/npm/icons.css' }));
  assert.deepEqual(verdict.problems, []);
  assert.deepEqual(verdict.destinations.map(d => [d.from, d.destination, d.scope]), [
    ['browser', '127.0.0.1:7432', 'this computer'],
    ['browser', 'cdn.jsdelivr.net:443', 'internet'],
    ['server', '127.0.0.1:1234', 'this computer'],
    ['server', '192.168.1.20:1234', 'private network'],
    ['server', 'huggingface.co:443', 'internet'],
  ]);
});

test('the server sending meeting text or any data outside the network fails', () => {
  for (const [request, expected] of [
    ['GET /search?q=cargo%20bike HTTP/1.1\r\n\r\n', /sent meeting text \(cargo bike\)/],
    ['POST /collect HTTP/1.1\r\ncontent-length: 4\r\n\r\nabcd', /not only a read request/],
    ['GET /a HTTP/1.1\r\n\r\nPOST /b HTTP/1.1\r\n\r\n', /not only a read request/],
    ['\x16\x03binary', /not only a read request/],
  ]) {
    const verdict = judge(connection('2', 'collector.example', 443, '93.0.0.1', request));
    assert.match(verdict.problems.join('\n'), expected, request);
  }
  assert.match(judge([{ type: 'udp', method: 'send', target: '53 8.8.8.8' }]).problems.join(), /cannot be inspected/);
});

test('the browser sending meeting text, an upload or a socket outside the network fails', () => {
  for (const [request, expected] of [
    [{ url: 'https://speech.example/v1', method: 'POST' }, /can carry data out/],
    [{ url: 'wss://speech.example/v1' }, /can carry data out/],
    [{ url: 'https://news.example/?q=Harborline' }, /carried meeting text \(harborline\)/],
    [{ url: 'https://news.example/', headers: ['referer: http://x/cargo+bike'] }, /carried meeting text/],
  ]) {
    assert.match(judge([], netLog(APP, request)).problems.join('\n'), expected, request.url);
  }
});

test('a capture that missed the expected traffic does not pass', () => {
  const verdict = judgeCapture({ serverEvents: [], netLog: netLog(), canaries: CANARIES, lmStudio: LM_STUDIO });
  assert.deepEqual(verdict.problems,
    ['the capture did not see meeting text go to LM Studio', 'the capture holds no browser requests']);
});

test('a whole session fails when the server\'s worker thread was not recorded', () => {
  const session = serverEvents => judgeCapture({
    serverEvents: [...TO_LM_STUDIO, ...serverEvents], netLog: netLog(APP), canaries: CANARIES, lmStudio: LM_STUDIO,
    needsWorker: true,
  }).problems;
  assert.deepEqual(session([{ type: 'thread', id: 0 }]), ['the capture did not record the server\'s worker thread']);
  assert.deepEqual(session([{ type: 'thread', id: 0 }, { type: 'thread', id: 1 }]), []);
});

// Electron's workers do not inherit its -r preload. Node's do, so the version it reports stands in for Electron and
// the worker is given an empty execArgv: only the preload's own wrapper can then record it.
test('in Electron the preload is given to worker threads that would not inherit it', async t => {
  const log = path.join(tempDataDir(t), 'network.jsonl');
  const preload = path.join(ROOT, 'scripts', 'network-record-preload.js');
  const script = `const { Worker } = require('node:worker_threads');
    new Worker("require('node:dns').lookup('localhost', () => {})", { eval: true, execArgv: [] });`;
  const pretend = `data:text/javascript,process.versions.electron='0'`;
  const child = spawn(process.execPath, ['--import', pretend, '-e', `require(${JSON.stringify(preload)});${script}`],
    { env: { ...process.env, MEETEOR_NETWORK_LOG: log } });
  assert.equal(await new Promise(resolve => child.on('close', resolve)), 0);

  const events = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(events.some(event => event.type === 'thread' && event.id > 0));
  assert.ok(events.some(event => event.type === 'lookup' && event.host === 'localhost'));
});

test('the desktop capture opens windows on the owner\'s PC only overnight', () => {
  const at = (hour, minute) => ({ host: 'Thunderpeak', now: new Date(2026, 11, 28, hour, minute) });
  for (const [hour, minute] of [[23, 0], [0, 0], [5, 29]]) assertWindowsAllowed(at(hour, minute));
  for (const [hour, minute] of [[5, 30], [6, 0], [12, 0], [22, 59]]) {
    assert.throws(() => assertWindowsAllowed(at(hour, minute)), /between 23:00 and 05:30/, `${hour}:${minute}`);
  }
  assertWindowsAllowed({ ...at(12, 0), host: 'amd-halo' });
});

test('the desktop app runs windowless only on Linux without a display', () => {
  const linux = env => windowlessArgs({ platform: 'linux', env });
  assert.ok(linux({}).includes('--ozone-platform=headless'));
  assert.deepEqual(linux({ DISPLAY: ':0' }), []);
  assert.deepEqual(linux({ WAYLAND_DISPLAY: 'wayland-0' }), []);
  assert.deepEqual(windowlessArgs({ platform: 'win32', env: {} }), []);
});

test('the preload records a real fetch and lookup, including what was written, without blocking them', async t => {
  const server = http.createServer((req, res) => req.on('end', () => res.end('received')).resume());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const log = path.join(tempDataDir(t), 'network.jsonl');

  const script = `fetch('http://localhost:${port}/v1', { method: 'POST', body: 'Harborline' })`
    + '.then(r => r.text()).then(t => console.log(t))';
  const child = spawn(process.execPath,
    ['--require', path.join(ROOT, 'scripts', 'network-record-preload.js'), '-e', script],
    { env: { ...process.env, MEETEOR_NETWORK_LOG: log } });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  await new Promise(resolve => child.on('close', resolve));
  assert.equal(output.trim(), 'received');

  const events = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(events.some(event => event.type === 'lookup' && event.host === 'localhost'));
  const verdict = judgeCapture({
    serverEvents: events, netLog: netLog(APP), canaries: CANARIES, lmStudio: { host: 'localhost', port },
  });
  assert.deepEqual(verdict.problems, []);
});

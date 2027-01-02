'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '../..');

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '0.0.0.0', () => { const p = probe.address().port; probe.close(() => resolve(p)); });
  });
}

async function server(t, extraEnv = {}, { pickPort = freePort } = {}) {
  const runtime = path.join(ROOT, 'data', 'flow-tests');
  fs.mkdirSync(runtime, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(runtime, 'run-'));
  let port = await pickPort();
  const env = { ...process.env };
  for (const key of ['NODE_OPTIONS', 'PUBLIC_URL', 'APP_URL', 'DESKTOP_MODE', 'DESKTOP_DEV', 'MINUTESBOSS_ADMIN_EMAIL', 'MINUTESBOSS_LICENSE_SIGNING_PEM', 'LOCAL_CONTROL_TOKEN', 'LOCAL_CONTROL_ALLOW_TOKENLESS']) delete env[key];
  Object.assign(env, { PORT: String(port), DATA_DIR: dataDir, FLOW_PROVIDER_LOG: path.join(dataDir, 'provider-requests.log'), MINUTESBOSS_LIVE_WINDOW_SECONDS: '6' }, extraEnv);
  let output = '';
  let child = null;
  let exit = null;
  async function launch() {
    child = spawn(process.execPath, ['--require', path.join(__dirname, 'flow-provider-preload.js'), path.join(ROOT, 'server.js')], { env, windowsHide: true });
    const mine = child;
    exit = new Promise(resolve => mine.once('exit', resolve));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timed out: ' + output)), 60000);
      const read = chunk => { output += chunk; if (output.includes('running at http://')) { clearTimeout(timer); resolve(); } };
      mine.stdout.on('data', read);
      mine.stderr.on('data', read);
      mine.once('error', reject);
      mine.once('close', code => { clearTimeout(timer); reject(new Error('Server exited ' + code + ': ' + output)); });
    });
  }
  // Stop and start the server again on the same data directory and port.
  async function restart() { child.kill(); await exit; output = ''; await launch(); }
  t.after(async () => { child.kill(); await exit; fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  // The probed port is free only until someone else takes it, and test files run in parallel.
  for (let attempt = 1; ; attempt++) {
    try {
      await launch();
      break;
    } catch (error) {
      if (attempt === 3 || !output.includes('EADDRINUSE')) throw error;
      port = await pickPort();
      env.PORT = String(port);
      output = '';
    }
  }
  async function request(method, url, body, cookie) {
    const response = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, redirect: 'manual', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const raw = await response.text();
    let parsed = raw;
    try { parsed = JSON.parse(raw); } catch (_) {}
    return { status: response.status, body: parsed, headers: response.headers };
  }
  async function register(email = 'flow@example.invalid') {
    const response = await request('POST', '/auth/register', { email, password: 'flow-password' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.headers.get('set-cookie').split(';')[0];
  }
  const sentToProvider = () => { try { return fs.readFileSync(path.join(dataDir, 'provider-requests.log'), 'utf8').split('\n').filter(Boolean); } catch (_) { return []; } };
  return { request, register, restart, dataDir, sentToProvider, output: () => output,
    fetch: cookie => (url, options = {}) => fetch(`http://127.0.0.1:${port}${url}`, {
      ...options, signal: AbortSignal.timeout(30000), headers: { ...options.headers, cookie },
    }),
  };
}

// Execute the actual shipped functions with a tiny deterministic DOM. Native
// capture/voice synthesis are verified separately; this checks their orchestration.
const PROJECT_HELPERS = ['projectScopeValue', 'projectScopeName', 'loadProjects', 'renderProjectControls', 'setMeetingProjectSelect',
  // The live page's project helpers: what the cards and answers send about the project, and the labels they get back.
  'esc', 'fmtDay', 'liveProjectId', 'projectMinutesBoss', 'noteMemory', 'renderMemoryUsed', 'sourcesFromAnswer', 'attachCardSources', 'sourceLine', 'setStripOpen', 'loadLastTime', 'carriedLabel',
  // Owner and due date helpers used by the to-do screens.
  'escAttr', 'todayLocal', 'fmtDue', 'dueBadge', 'todoMetaHtml', 'ownerDueText', 'ownerDueSuffix', 'renderHistoryTodos', 'saveHistoryTodoField', 'extractSystemPrompt', 'meetingDayForExtract', 'parseExtractedTodos', 'openTodosQuery', 'saveOpenTodoField', 'setTodoFilter', 'updateExtractButton'];
function browserFunctions(names, globals = {}) {
  const source = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const elements = new Map();
  const downloads = [];
  function element() {
    let html = '';
    return { value: '', get innerHTML() { return html; }, set innerHTML(v) { html = v; this.children = []; }, textContent: '', disabled: false, style: {}, children: [],
      classList: { add() {}, remove() {}, toggle() {} },
      appendChild(el) { this.children.push(el); },
      removeChild(el) { this.children = this.children.filter(child => child !== el); },
      insertBefore(el) { this.children.unshift(el); },
      querySelector() { return null; }, remove() {}, removeAttribute() {}, load() {}, pause() {},
      click() { downloads.push(this); },
    };
  }
  const document = {
    body: element(),
    getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    querySelector(selector) { return this.getElementById(selector); },
    createElement() { const el = element(); el.querySelector = () => element(); return el; },
  };
  const blobs = [];
  const logs = [];
  const context = vm.createContext({ console, AbortSignal, Blob, Date, setTimeout, clearTimeout, setInterval, clearInterval,
    document, _projects: [], _lastTime: null, _memoryMeetings: [], _projectFilter: '', _todoOwner: '', _todoOverdueOnly: false, _unfiledCount: 0, _meetingEnded: false, _extracting: false, URL: { createObjectURL(blob) { blobs.push(blob); return 'blob:test'; }, revokeObjectURL() {} },
    alert: message => logs.push(message), dbg: message => logs.push(message), openSettings() {}, ...globals });
  // The History screen's project helpers are loaded alongside whatever else a test asks for.
  for (const name of [...names, ...PROJECT_HELPERS.filter(n => !names.includes(n))]) {
    const start = source.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
    assert.notEqual(start, -1, 'Missing shipped function: ' + name);
    const end = source.indexOf('\n}', start);
    const singleEnd = source.indexOf('\n', start);
    // Functions with their closing brace on the declaration line are also used.
    const line = source.slice(start, singleEnd).trimEnd();
    const code = line.endsWith('}') ? line : source.slice(start, end + 2);
    vm.runInContext(code, context, { filename: 'index.html:' + name });
  }
  return { context, document, elements, downloads, blobs, logs, run: code => vm.runInContext(code, context) };
}
module.exports = { server, browserFunctions };

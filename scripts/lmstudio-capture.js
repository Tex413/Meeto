'use strict';

// Gate item 4 for the local claim (docs/decisions/local-ai-backend-pre-sale.md). Runs a whole meeting on the real
// server.js and page with local Whisper and LM Studio, captures the server's sockets and Chromium's own network
// log, lists every destination, and fails when meeting data could have left the private network. All meeting
// content is invented.
//   node scripts/lmstudio-capture.js [--stand-in] [--desktop | --docker] [output-dir]
// --desktop captures the Electron app (main.js) instead of server.js in Edge.
// --docker checks instead that a container built from the Dockerfile gets an answer from LM Studio on this host.
// --stand-in rehearses either one without LM Studio. It is not evidence about LM Studio.
// Settings: LM_STUDIO_URL and LM_STUDIO_MODEL (else SOFTBOSS_LOCAL_LLM_URL and _MODEL), EDGE_PATH.
// The model must already be loaded: this script never loads one.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const { DEFAULT_MODEL, DEFAULT_URL } = require('../lm-studio');
const { until, startBrowser, createDriver } = require('./devtools');
const capture = require('./marketing-capture');
const { judgeCapture } = require('./network-verdict');

const ROOT = path.join(__dirname, '..');
const FLAGS = new Set(process.argv.slice(2).filter(argument => argument.startsWith('--')));
const OUTPUT_ARGUMENT = process.argv.slice(2).find(argument => !argument.startsWith('--'));
const STAND_IN = FLAGS.has('--stand-in');
const DESKTOP = FLAGS.has('--desktop');
const LM_URL = process.env.LM_STUDIO_URL || process.env.SOFTBOSS_LOCAL_LLM_URL || DEFAULT_URL;
const LM_MODEL = process.env.LM_STUDIO_MODEL || process.env.SOFTBOSS_LOCAL_LLM_MODEL || DEFAULT_MODEL;
// Kept between runs so the speech and search models download once.
const MODEL_CACHE = path.join(os.tmpdir(), 'meeteor-capture-models');
const IMAGE = 'meeteor-lmstudio-check';
// server.js starts its market and stock jobs at 30 s and 35 s; a shorter capture would miss them.
const MIN_CAPTURE_MS = 45_000;
const TITLE = 'Harborline cargo bike launch review';
const STATEMENT = 'Today we need to confirm the launch plan for the Harborline cargo bike, and Priya will send the '
  + 'dealer kit to the first shops next week.';
const TYPED_QUESTION = 'Who owns the dealer kit for Harborline?';
// Strings that occur only in this meeting and its document.
const CANARIES = ['harborline', 'cargo bike', 'dealer kit', 'launch budget', '42,000', '42000', 'dana reyes', 'priya'];
// The test browser's own vendor services (updates, sign-in, form and page hints) are not part of the product.
const NO_BROWSER_SERVICES = [
  '--disable-component-update', '--disable-sync', '--allow-browser-signin=false', '--disable-domain-reliability',
  '--disable-features=OptimizationHints,OptimizationGuideModelDownloading,AutofillServerCommunication,Translate',
];
// The desktop app opens real windows. On the owner's PC that is allowed only overnight (rulings R13259, R13266);
// the last half hour is left out so that a run does not last past 06:00.
const OWNER_PC = 'thunderpeak';
const OVERNIGHT_START = 23 * 60;
const OVERNIGHT_LAST_START = 5 * 60 + 30;
const CARDS = '#cards .card[class*="tag-"]:not(.tag-board-member)';
const ANSWERS = '#cards .card.tag-board-member';

// Answers each kind of call the app makes, so a rehearsal can reach the end of a session.
function standInReply(system) {
  if (system.includes('Return ONLY a JSON array of names')) return '["Harborline"]';
  if (system.includes('recap of a meeting')) {
    return '{"summary":"The Harborline launch plan was reviewed.","decisions":[],"open_questions":[]}';
  }
  if (system.includes('CARD FORMAT')) {
    return '[{"tag":"action-item","title":"Send the dealer kit","body":"Priya sends it next week."}]';
  }
  return 'The Harborline launch plan says the launch budget is 42,000 dollars and Priya owns the dealer kit.';
}

async function startStandIn(cleanups, host) {
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      const messages = data ? JSON.parse(data).messages : [];
      const system = messages.find(message => message.role === 'system')?.content || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(req.method === 'GET' ? { data: [{ id: LM_MODEL }] }
        : { choices: [{ message: { content: standInReply(system) } }] }));
    });
  });
  await new Promise(resolve => server.listen(0, host, resolve));
  cleanups.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return server.address().port;
}

// Naming a model that is not loaded would make LM Studio load it, so the run stops here instead.
async function requireModel(url) {
  const listed = await fetch(url.replace(/\/+$/, '') + '/models', { signal: AbortSignal.timeout(10_000) })
    .then(response => response.json())
    .catch(error => { throw new Error(`LM Studio does not answer at ${url} (${error.cause?.code || error.message})`); });
  const ids = (listed.data || []).map(model => model.id);
  assert.ok(ids.includes(LM_MODEL), `LM Studio at ${url} lists ${ids.join(', ') || 'no model'}, not ${LM_MODEL}`);
}

function tempDir(cleanups, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `meeteor-${name}-`));
  cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

// Without a networkLog this is the preparation server. The captured one starts empty, like a new installation, so
// that its first-run downloads appear among the destinations.
async function startServer(cleanups, lmUrl, networkLog) {
  const dataDir = tempDir(cleanups, 'capture-data');
  if (!networkLog) {
    fs.mkdirSync(MODEL_CACHE, { recursive: true });
    const link = path.join(dataDir, 'models');
    fs.symlinkSync(MODEL_CACHE, link, 'junction');
    cleanups.push(async () => fs.unlinkSync(link));   // the link only: the downloaded models stay
  }
  const port = await capture.freePort();
  const env = {
    ...process.env,
    DATA_DIR: dataDir, PORT: String(port), DESKTOP_MODE: '1', DESKTOP_DEV: '1', ROOM_CAMERA_DEV: '0',
    LM_STUDIO_URL: lmUrl, LM_STUDIO_MODEL: LM_MODEL,
  };
  const preload = networkLog ? ['--require', path.join(__dirname, 'network-record-preload.js')] : [];
  if (networkLog) env.MEETEOR_NETWORK_LOG = networkLog;
  const child = spawn(process.execPath, [...preload, path.join(ROOT, 'server.js')], { env });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const exited = new Promise(resolve => child.on('exit', resolve));
  cleanups.push(async () => { child.kill(); await exited; });
  await until(() => output.includes('running at http://'), 'the server', 30_000);
  return { url: `http://127.0.0.1:${port}`, started: Date.now(), output: () => output };
}

function assertWindowsAllowed({ host = os.hostname(), now = new Date() } = {}) {
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (host.split('.')[0].toLowerCase() !== OWNER_PC) return;
  if (minutes >= OVERNIGHT_START || minutes < OVERNIGHT_LAST_START) return;
  throw new Error('--desktop opens windows: on Thunderpeak start it between 23:00 and 05:30');
}

// Linux without a display can still run the app, with no window anywhere. The default headless screen is too
// small to click in.
function windowlessArgs({ platform = process.platform, env = process.env } = {}) {
  if (platform !== 'linux' || env.DISPLAY || env.WAYLAND_DISPLAY) return [];
  return ['--ozone-platform=headless', '--ozone-override-screen-size=1600,1000'];
}

// The desktop app as main.js builds it: it serves the product from its own process, with its data in the
// throwaway profile, so the recorder is preloaded into Electron itself. It opens real windows where there is a
// display.
async function desktopApp(lmUrl, networkLog) {
  const port = await capture.freePort();
  return {
    executable: require('electron'),
    args: ['-r', path.join(__dirname, 'network-record-preload.js'), path.join(ROOT, 'main.js'), ...windowlessArgs()],
    env: {
      ...process.env,
      PORT: String(port), ROOM_CAMERA_DEV: '0', LM_STUDIO_URL: lmUrl, LM_STUDIO_MODEL: LM_MODEL,
      MEETEOR_NETWORK_LOG: networkLog, ELECTRON_RUN_AS_NODE: undefined,
    },
    url: `http://localhost:${port}`,
  };
}

async function openPage(cleanups, url, args, desktop) {
  const devtools = await startBrowser(cleanups,
    // Chromium's renderer sandbox stalls page DevTools commands in isolated runners.
    desktop ? args : ['--no-sandbox', '--window-size=1280,900', ...args], { replyTimeoutMs: 240_000, desktop });
  cleanups.push(async () => devtools.close());
  const page = createDriver(devtools);
  const dialogs = [];
  devtools.on('Page.javascriptDialogOpening', ({ message }) => {
    dialogs.push(message);
    devtools.send('Page.handleJavaScriptDialog', { accept: true }).catch(error => console.error(error.message));
  });
  await devtools.send('Page.enable');
  await devtools.send('DOM.enable');
  if (!desktop) await devtools.send('Page.navigate', { url });
  await page.waitFor("document.readyState === 'complete' && typeof consent !== 'undefined'", 'the page');
  return { devtools, page, dialogs };
}

// Spoken by the app's own voice runtime in a separate browser, which the capture does not cover.
async function recordSpeech(url, file) {
  const cleanups = [];
  try {
    const { page } = await openPage(cleanups, url, []);
    // The question goes first, at the offset where the app is known to hear its wake word whole.
    const speech = await page.evaluate(capture.synthesizeQuestion([capture.QUESTION, STATEMENT], 12));
    fs.writeFileSync(file, Buffer.from(speech, 'base64'));
  } finally {
    await runCleanups(cleanups);
  }
}

async function runCleanups(cleanups) {
  // Newest first: the browser closes, then the server, then their folders.
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch (error) {
      console.error('cleanup failed: ' + error.message);
      process.exitCode = 1;
    }
  }
}

async function type(devtools, page, id, text) {
  await page.click(id);
  await devtools.send('Input.insertText', { text });
}

const count = selector => `document.querySelectorAll(${JSON.stringify(selector)}).length`;

// Start, consent, speak, ask, cards, documents, end, summary: each through the screen's own controls.
async function meeting(devtools, page, workDir, step) {
  await step('LM Studio is selected in Settings and stays selected', async () => {
    // A new installation opens Settings itself after a delay. Acting before that would let it reopen over the meeting.
    await page.waitFor("_userSettings.provider === 'lmstudio' || _userSettings.hasOpenaiKey "
      + "|| _userSettings.hasAnthropicKey || document.getElementById('settingsOverlay').style.display === 'flex'",
    'the first-run Settings window');
    await page.evaluate("openSettings(); document.getElementById('settingsProvider').value = 'lmstudio'; "
      + 'updateModelOptions()');
    await page.click('saveSettingsBtn');
    await page.waitFor("_userSettings.provider === 'lmstudio'", 'the saved provider');
    await page.evaluate('closeSettings()');
  });
  await step('the document is uploaded and indexed', async () => {
    // Title first: browser autofill sends the filled boxes when the next empty one, here a textarea, is focused.
    await type(devtools, page, 'meetingTitle', TITLE);
    await type(devtools, page, 'ctx', capture.CONTEXT);
    await capture.uploadDocument(devtools, page, workDir);
  });
  await step('the meeting starts and capture waits for consent', async () => {
    await page.click('listenBtn');
    await page.waitFor("/Announcement spoken|could not speak/.test(document.getElementById('consentStatus')"
      + '.textContent)', 'the announcement', 240_000);
    await capture.agree(devtools, page);
    await page.waitFor('listening && currentMeetingId !== null', 'capture');
  }, { required: true });
  await step('speech is transcribed locally', () =>
    page.waitFor('wordCount(transcript_final) >= 12', 'the transcript', 120_000), { required: true });
  await step('insight cards appear', () => page.waitFor(`${count(CARDS)} > 0`, 'a card', 240_000));
  await step('a spoken wake-word question is answered', () =>
    page.waitFor(`${count(ANSWERS)} > 0`, 'the spoken answer', 240_000));
  await step('a typed question is answered from the document', async () => {
    const before = await page.evaluate(count(ANSWERS));
    await type(devtools, page, 'askInput', TYPED_QUESTION);
    await page.click('askBtn');
    await page.waitFor(`${count(ANSWERS)} > ${before}`, 'the typed answer', 240_000);
    assert.match(await page.evaluate(`[...document.querySelectorAll('${ANSWERS}')].map(c => c.innerText).join(' ')`),
      /priya|42,?000/i, 'no answer holds a fact from the document');
  });
  let meetingId;
  await step('the meeting ends and is saved', async () => {
    meetingId = await page.evaluate('currentMeetingId');
    await page.click('endMeetingBtn');
    await page.waitFor('currentMeetingId === null', 'the saved meeting', 240_000);
  });
  await step('a summary is written', async () => {
    assert.ok(meetingId, 'there is no saved meeting');
    await page.evaluate(`openHistory(); openMeetingById(${Number(meetingId)})`);
    await page.click('histSummarizeBtn');
    await page.waitFor("!document.getElementById('histRecap').classList.contains('busy')", 'the recap', 240_000);
    assert.equal(await page.evaluate("document.getElementById('histRecap').className"), 'hist-recap');
  });
}

// The log is complete only once the browser has closed itself.
async function readNetLog(devtools, file) {
  // Closing the desktop app's window quits it; DevTools cannot close an Electron app.
  const close = DESKTOP
    ? devtools.send('Runtime.evaluate', { expression: 'window.close()' })
    : devtools.send('Browser.close');
  close.catch(() => { /* the connection closes with the browser, so no reply is due */ });
  return until(() => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (_) {
      return null; // still being written
    }
  }, 'the network log');
}

function report(directory, result) {
  fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(result, null, 2) + '\n');
  console.log('\nDestinations:');
  for (const { from, destination, scope, methods, count: times } of result.destinations) {
    console.log(`  ${from.padEnd(22)} ${destination.padEnd(52)} ${scope.padEnd(16)} ${methods.join(',')} x${times}`);
  }
  console.log(`\nProblems: ${result.problems.length ? '' : 'none'}`);
  result.problems.forEach(problem => console.log('  - ' + problem));
}

async function sessionRun(cleanups, output) {
  const workDir = tempDir(cleanups, 'capture-work');
  const lmUrl = STAND_IN ? `http://127.0.0.1:${await startStandIn(cleanups, '127.0.0.1')}/v1` : LM_URL;
  await requireModel(lmUrl);
  const microphone = path.join(workDir, 'meeting.wav');
  const preparing = [];
  try {
    await recordSpeech((await startServer(preparing, lmUrl)).url, microphone);
  } finally {
    await runCleanups(preparing);
  }

  const networkLog = path.join(workDir, 'server-network.jsonl');
  const netLogFile = path.join(workDir, 'browser-netlog.json');
  const desktop = DESKTOP ? await desktopApp(lmUrl, networkLog) : undefined;
  const app = desktop
    ? { url: desktop.url, started: Date.now(), output: () => '' }
    : await startServer(cleanups, lmUrl, networkLog);
  const { devtools, page, dialogs } = await openPage(cleanups, app.url, [
    `--use-file-for-fake-audio-capture=${microphone}%noloop`,
    `--log-net-log=${netLogFile}`, '--net-log-capture-mode=Default', ...(desktop ? [] : NO_BROWSER_SERVICES),
  ], desktop);
  const steps = [];
  let stopped = false;
  // The steps after a failed `required` one cannot work, so they are recorded as not run instead of timing out.
  const step = async (name, action, { required = false } = {}) => {
    if (stopped) {
      steps.push({ name, passed: false, error: 'not run' });
      return;
    }
    try {
      await action();
      steps.push({ name, passed: true });
      console.log('PASS  ' + name);
    } catch (error) {
      stopped = required;
      steps.push({ name, passed: false, error: error.message });
      console.log(`FAIL  ${name}: ${error.message}`);
      await capture.reportScreen(devtools).catch(reason => console.error('no screen state: ' + reason.message));
    }
  };
  await meeting(devtools, page, workDir, step);
  const transcript = await page.evaluate('transcript_final');
  await sleep(Math.max(0, MIN_CAPTURE_MS - (Date.now() - app.started)));
  const netLog = await readNetLog(devtools, netLogFile);
  const serverEvents = fs.readFileSync(networkLog, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const endpoint = new URL(lmUrl);
  const verdict = judgeCapture({
    serverEvents, netLog, canaries: CANARIES, needsWorker: true,
    lmStudio: { host: endpoint.hostname, port: Number(endpoint.port || (endpoint.protocol === 'https:' ? 443 : 80)) },
  });
  const failed = steps.filter(entry => !entry.passed);
  report(output, {
    rehearsal: STAND_IN, build: DESKTOP ? 'Electron desktop app' : 'server.js in Edge', lmStudio: lmUrl, model: LM_MODEL, steps, transcript, alerts: dialogs, ...verdict,
  });
  if (failed.length) console.log(app.output().slice(-3000));
  return !failed.length && !verdict.problems.length;
}

const docker = (...args) => execFileSync('docker', args, { cwd: ROOT, encoding: 'utf8' }).trim();

// The container takes its LM Studio address from docker-defaults.env, as docker-compose.yml gives it.
async function dockerRun(cleanups) {
  const overrides = ['-e', `LM_STUDIO_MODEL=${LM_MODEL}`];
  if (STAND_IN) {
    // All interfaces, because a container cannot reach the host's loopback address.
    const port = await startStandIn(cleanups, '0.0.0.0');
    overrides.push('-e', `LM_STUDIO_URL=http://host.docker.internal:${port}/v1`);
  } else {
    await requireModel(LM_URL);
    if (process.env.LM_STUDIO_URL) overrides.push('-e', `LM_STUDIO_URL=${process.env.LM_STUDIO_URL}`);
  }
  docker('build', '-q', '-t', IMAGE, '.');
  const name = `${IMAGE}-${process.pid}`;
  docker('run', '-d', '--name', name, '-p', '127.0.0.1::7432', '--add-host', 'host.docker.internal:host-gateway',
    '--env-file', 'docker-defaults.env', ...overrides, IMAGE);
  cleanups.push(async () => { docker('rm', '-f', name); });
  const app = `http://${docker('port', name, '7432/tcp').split('\n')[0]}`;
  await until(() => fetch(app + '/auth/status').then(response => response.ok, () => false), 'the container', 60_000);
  let cookie = '';
  const post = async (route, body) => {
    const response = await fetch(app + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
    cookie = response.headers.get('set-cookie')?.split(';')[0] || cookie;
    const reply = await response.json();
    assert.equal(response.status, 200, `${route} answered ${response.status}: ${JSON.stringify(reply)}`);
    return reply;
  };
  await post('/auth/register', { email: 'synthetic@example.invalid', password: 'synthetic-password' });
  await post('/user/settings', { provider: 'lmstudio' });
  const reply = await post('/proxy', {
    max_tokens: 2048, messages: [{ role: 'user', content: 'Reply with just the word OK' }],
  });
  const address = docker('exec', name, 'node', '-e',
    "require('dns').lookup('host.docker.internal', (error, found) => console.log(error ? error.code : found))");
  console.log(`PASS  the container got an answer${STAND_IN ? ' from the stand-in' : ''}: `
    + `${JSON.stringify(reply.content[0].text.slice(0, 80))} (model ${reply.model}, host at ${address})`);
  return true;
}

async function main() {
  const cleanups = [];
  const output = path.resolve(OUTPUT_ARGUMENT || fs.mkdtempSync(path.join(os.tmpdir(), 'meeteor-capture-report-')));
  fs.mkdirSync(output, { recursive: true });
  if (STAND_IN) console.log('REHEARSAL with a stand-in: nothing here is evidence about LM Studio.');
  try {
    if (DESKTOP && !FLAGS.has('--docker')) assertWindowsAllowed();
    if (!await (FLAGS.has('--docker') ? dockerRun(cleanups) : sessionRun(cleanups, output))) process.exitCode = 1;
    if (!FLAGS.has('--docker')) console.log('report: ' + path.join(output, 'report.json'));
  } finally {
    await runCleanups(cleanups);
  }
}

module.exports = { assertWindowsAllowed, windowlessArgs };

if (require.main === module) {
  main().catch(error => {
    console.error('FAIL  ' + error.message);
    process.exitCode = 1;
  });
}

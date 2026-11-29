'use strict';

// Runs the consent gate in a real browser: the real server.js and page in headless Edge, driven
// with real clicks over the DevTools protocol. Synthetic only: a temporary data folder, Chromium's
// fake camera, microphone and screen, a stubbed speech model, and no external hosts. Web Speech is
// a stand-in, because the real one sends audio to the browser maker.
//   node scripts/consent-ui-run.js [screenshot-dir]
// EDGE_PATH points at any other Chromium-based browser.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const { startServer, tempDataDir } = require('../tests/fixtures/server-harness');

const EDGE_PATH = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SCREENSHOT_DIR = process.argv[2] || '';
const SPOKEN = 'synthetic spoken words';

// Counts every capture the page opens, and keeps the tracks so their state can be read later.
const INSTRUMENT = `
  window.__opens = []; window.__tracks = []; window.__speech = { starts: 0, running: false };
  window.__failLiveMic = false;
  for (const name of ['getUserMedia', 'getDisplayMedia']) {
    const real = navigator.mediaDevices[name].bind(navigator.mediaDevices);
    navigator.mediaDevices[name] = async constraints => {
      const kind = name === 'getDisplayMedia' ? 'screen' : constraints.video ? 'camera' : 'microphone';
      // Set once the announcement clip is open, so only the recording's own microphone fails.
      if (window.__failLiveMic && kind === 'microphone') throw new DOMException('forced failure', 'NotReadableError');
      window.__opens.push(kind);
      const stream = await real(constraints);
      stream.getTracks().forEach(track => window.__tracks.push({ kind, track }));
      return stream;
    };
  }
  // Lengths of everything the page decodes; the first during a recording is its announcement clip.
  window.__decoded = [];
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = async function (...args) {
    const audio = await decode.apply(this, args);
    window.__decoded.push(audio.duration);
    return audio;
  };
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() { window.__speech.starts += 1; window.__speech.running = true; }
    stop() { window.__speech.running = false; }
  };
`;

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('DevTools connection failed'));
  });
  const waiting = new Map();
  const listeners = new Map();
  let nextId = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      (listeners.get(message.method) || []).forEach(listener => listener(message.params));
      return;
    }
    const { resolve, reject, method } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(new Error(`${method}: ${message.error.message}`));
    else resolve(message.result);
  };
  return {
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`DevTools timeout: ${method}`)), 30_000);
        waiting.set(id, {
          method,
          resolve: value => { clearTimeout(timer); resolve(value); },
          reject: error => { clearTimeout(timer); reject(error); },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, listener) { listeners.set(method, [...(listeners.get(method) || []), listener]); },
    close: () => socket.close(),
  };
}

async function until(check, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out waiting for ' + label);
}

async function startBrowser(cleanups) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meeteor-ui-profile-'));
  const browser = spawn(EDGE_PATH, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--window-size=1280,900', 'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise(resolve => {
    browser.on('exit', resolve);
    browser.on('error', error => { console.error('FAIL  the browser did not start: ' + error.message); resolve(); });
  });
  cleanups.push(async () => {
    browser.kill();
    await exited;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0],
    'the browser to start');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  return connect(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
}

// What the person at the screen can do and see.
function createPage(devtools) {
  const dialogs = [];
  const requests = [];
  const byId = new Map();
  devtools.on('Page.javascriptDialogOpening', ({ message }) => {
    dialogs.push(message);
    devtools.send('Page.handleJavaScriptDialog', { accept: true }).catch(error => console.error(error.message));
  });
  devtools.on('Network.requestWillBeSent', ({ requestId, request }) => {
    const entry = { url: new URL(request.url).pathname, status: null };
    byId.set(requestId, entry);
    requests.push(entry);
  });
  devtools.on('Network.responseReceived', ({ requestId, response }) => {
    if (byId.has(requestId)) byId.get(requestId).status = response.status;
  });

  async function evaluate(expression) {
    const { result, exceptionDetails } = await devtools.send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  }

  const waitFor = (expression, label, timeoutMs) => until(() => evaluate(expression), label || expression, timeoutMs);

  async function click(id) {
    const point = await waitFor(`(() => {
      const el = document.getElementById('${id}');
      if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      return box.width && el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`, `a clickable #${id}`).catch(async error => {
      // Say what is in the way: a covered or off-screen control is a fault a person would hit too.
      throw new Error(error.message + ' ' + await evaluate(`(() => {
        const el = document.getElementById('${id}');
        const box = el.getBoundingClientRect();
        const over = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return JSON.stringify({ disabled: el.disabled, top: box.top, bottom: box.bottom, window: innerHeight,
          covering: over && (over.id || over.parentElement.id || over.className || over.tagName) });
      })()`));
    });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await devtools.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }

  async function pressEscape() {
    for (const type of ['keyDown', 'keyUp']) {
      await devtools.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape' });
    }
  }

  const state = () => evaluate(`({
    opens: [...window.__opens],
    live: window.__tracks.filter(t => t.track.readyState === 'live').map(t => t.kind),
    speech: { ...window.__speech },
    asking: document.getElementById('consentOverlay').style.display !== 'none',
    bar: document.getElementById('captureBar').style.display === 'none'
      ? '' : document.getElementById('captureText').textContent,
  })`);

  async function screenshot(name) {
    if (!SCREENSHOT_DIR) return;
    const { data } = await devtools.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENSHOT_DIR, name + '.png'), Buffer.from(data, 'base64'));
  }

  async function load(url) {
    await devtools.send('Page.navigate', { url });
    await waitFor("document.readyState === 'complete' && typeof consent !== 'undefined'", 'the page');
    await waitFor("document.getElementById('stxt') !== null && _userSettings.hasOpenaiKey === true", 'settings');
  }

  return { evaluate, waitFor, click, pressEscape, state, screenshot, load, dialogs, requests, devtools };
}

const asked = page => page.waitFor("document.getElementById('consentOverlay').style.display !== 'none'",
  'the consent prompt');

// Reads the announcement aloud (the local voice cannot load here), ticks the boxes and confirms.
async function agree(page, { clip = false, clipMs = 0 } = {}) {
  await asked(page);
  if (clip) await page.click('consentPlayBtn');
  // The page gives the voice 30 s to start before it asks the host to read.
  await page.waitFor("document.getElementById('consentReadRow').style.display !== 'none'", 'the read-aloud box',
    45_000);
  assert.equal(await page.evaluate("document.getElementById('consentAgreeBtn').disabled"), true);
  if (clipMs) await sleep(clipMs);
  await page.click('consentReadAloud');
  await page.click('consentEveryone');
  await page.evaluate("document.getElementById('consentConfirmer').value = ''");
  await page.click('consentConfirmer');
  await page.devtools.send('Input.insertText', { text: 'Synthetic Host' });
  await page.click('consentAgreeBtn');
}

async function assertOff(page, label) {
  await page.waitFor("window.__tracks.every(t => t.track.readyState === 'ended') && !window.__speech.running",
    label + ': every track ended');
  // The prompt closes before the answer is saved, and the page ignores a new start until then.
  await page.waitFor('!consent.isAsking() && !_listenStarting && !_recStarting && !_cameraStarting',
    label + ': the page to finish');
  const now = await page.state();
  assert.deepEqual(now.live, [], label);
  assert.equal(now.asking, false, label);
  assert.ok(!/^Capturing/.test(now.bar), `${label}: ${now.bar}`);
}

async function resetCounters(page) {
  await page.evaluate('window.__opens = []; window.__tracks = []; window.__speech = { starts: 0, running: false }');
}

async function untouched(page, label) {
  const now = await page.state();
  assert.deepEqual(now.opens, [], label + ': a device was opened');
  assert.equal(now.speech.starts, 0, label + ': speech recognition started');
}

const meetingId = page => page.evaluate('currentMeetingId');
const records = async (server, id) => (await server.send('GET', '/meeting/' + id)).body.consents;
const transcribed = page => page.requests.filter(r => r.url === '/transcribe');
const uploads = page => page.requests.filter(r => r.url === '/recording/upload');

async function closeAfter(page, server, reason) {
  const id = await meetingId(page);
  await until(async () => (await records(server, id)).at(-1)?.close_reason === reason, 'saved ' + reason);
}

function step(name) { console.log('PASS  ' + name); }

async function gateRun(page, server) {
  assert.equal(await page.evaluate("document.getElementById('cameraToggleBtn').style.display"), 'none');
  await untouched(page, 'page load');
  step('page load opens no device; the camera button is hidden by default');

  // Microphone: nothing before consent; Escape and Decline both leave it off.
  await page.click('listenBtn');
  await asked(page);
  await untouched(page, 'microphone prompt');
  assert.match(await page.evaluate("document.getElementById('consentDraft').textContent"), /not approved by counsel/);
  await page.screenshot('1-prompt');
  await page.pressEscape();
  await assertOff(page, 'Escape');
  await page.click('listenBtn');
  await asked(page);
  await page.click('consentDeclineBtn');
  await assertOff(page, 'decline');
  await untouched(page, 'declined microphone');
  assert.deepEqual(await records(server, await meetingId(page)), []);
  assert.equal(transcribed(page).length, 0);
  step('microphone: prompt, Escape and Decline open nothing and save no consent record');

  // Web Speech.
  await page.click('btnWebSpeech');
  await page.click('listenBtn');
  await asked(page);
  await untouched(page, 'Web Speech prompt');
  await page.click('consentDeclineBtn');
  await assertOff(page, 'declined Web Speech');
  await untouched(page, 'declined Web Speech');
  step('Web Speech: neither the service nor the microphone starts before consent or after decline');

  // Screen recording: no device until the host starts the clip; declining discards it.
  await page.click('btnWhisper');
  await page.click('recordBtn');
  await asked(page);
  await sleep(500);
  await untouched(page, 'recording prompt');
  await page.click('consentPlayBtn');
  await page.waitFor("window.__tracks.some(t => t.track.readyState === 'live')", 'the announcement clip');
  assert.deepEqual((await page.state()).opens, ['microphone']);
  await page.waitFor("/consent announcement clip/.test(document.getElementById('captureText').textContent)",
    'the clip indicator');
  await page.click('consentDeclineBtn');
  await assertOff(page, 'declined recording');
  assert.deepEqual((await page.state()).opens, ['microphone']);
  assert.equal(uploads(page).length, 0);
  step('A/V recording: nothing opens before the clip click; the clip never opens the screen; decline discards it');

  // Remote start only opens the prompt; remote stop closes it.
  await resetCounters(page);
  assert.equal((await server.send('POST', '/api/local/start-recording')).body.listeners, 1);
  await asked(page);
  await sleep(500);
  await untouched(page, 'remote start');
  await server.send('POST', '/api/local/stop-recording');
  await assertOff(page, 'remote stop');
  await untouched(page, 'remote stop');
  step('remote start only opens the prompt and captures nothing; remote stop closes it');

  // Accepted microphone run, the saved record, then withdrawal.
  await page.click('listenBtn');
  await agree(page);
  await page.waitFor("/^Capturing: microphone/.test(document.getElementById('captureText').textContent)",
    'the microphone indicator');
  await until(() => transcribed(page).some(r => r.status === 200), 'an accepted /transcribe', 30_000);
  await page.waitFor(`transcript_final.includes('${SPOKEN}')`, 'the transcript');
  await page.screenshot('2-capturing');
  const id = await meetingId(page);
  const [record] = (await records(server, id)).slice(-1);
  assert.ok(!Number.isNaN(Date.parse(record.granted_at)));
  assert.equal(record.wording_version, 'unapproved-draft-2');
  assert.equal(record.wording_approved, 0);
  assert.deepEqual(record.modes, ['microphone']);
  assert.equal(record.destination.server, 'this-computer');
  assert.equal(record.destination.ai, 'openai');
  assert.equal(record.confirmer, 'Synthetic Host');
  assert.equal(record.announced_by, 'host');
  assert.equal(record.closed_at, null);
  console.log('      saved record:', JSON.stringify({ ...record, announcement: record.announcement.slice(0, 60) + '…' }));
  step('microphone: after consent it captures, shows the indicator and saves the record');

  await page.click('withdrawBtn');
  await assertOff(page, 'withdraw');
  await closeAfter(page, server, 'withdrawn');
  const sentAtWithdrawal = transcribed(page).length;
  await sleep(6000);   // longer than the longest audio chunk
  assert.equal(transcribed(page).length, sentAtWithdrawal);
  assert.ok((await records(server, id)).at(-1).closed_at);
  step('withdrawal: every track ends, no more audio is sent, and the withdrawal is saved');

  // Late arrival: capture stops while asking, restarts on agreement, stays off on refusal.
  await resetCounters(page);
  await page.click('listenBtn');
  await agree(page);
  await page.waitFor("window.__tracks.some(t => t.track.readyState === 'live')", 'the microphone');
  await page.click('lateArrivalBtn');
  await asked(page);
  assert.deepEqual((await page.state()).live, []);
  await agree(page);
  await page.waitFor("window.__tracks.some(t => t.track.readyState === 'live')", 'the restarted microphone');
  await page.click('lateArrivalBtn');
  await asked(page);
  await page.click('consentDeclineBtn');
  await assertOff(page, 'late arrival refused');
  assert.ok((await records(server, id)).some(r => r.close_reason === 'late_arrival'));
  step('late arrival: capture stops while asking, restarts only on agreement');

  // A provider switch is a new destination.
  await page.click('listenBtn');
  await agree(page);
  await page.waitFor("window.__tracks.some(t => t.track.readyState === 'live')", 'the microphone');
  await page.evaluate(`openSettings(); document.getElementById('settingsProvider').value = 'anthropic';
    updateModelOptions(); document.getElementById('settingsAnthropicKey').value = 'sk-ant-synthetic';`);
  await page.click('saveSettingsBtn');
  await asked(page);
  assert.deepEqual((await page.state()).live, []);
  assert.match(await page.evaluate("document.getElementById('consentText').textContent"), /Anthropic/);
  await page.click('consentDeclineBtn');
  await assertOff(page, 'provider switch refused');
  assert.ok((await records(server, id)).some(r => r.close_reason === 'destination_changed'));
  step('provider switch: capture stops, the new destination is announced, decline keeps it off');

  // Web Speech accepted, then withdrawn.
  await resetCounters(page);
  await page.click('btnWebSpeech');
  await page.click('listenBtn');
  await agree(page);
  await page.waitFor('window.__speech.running', 'speech recognition');
  await page.waitFor("/Web Speech \\(cloud\\)/.test(document.getElementById('captureText').textContent)",
    'the Web Speech indicator');
  assert.deepEqual((await records(server, id)).at(-1).modes, ['webspeech']);
  await page.click('withdrawBtn');
  await assertOff(page, 'Web Speech withdrawn');
  step('Web Speech (stand-in service): starts only after consent and stops on withdrawal');

  // Ending the meeting stops capture, and consent does not carry into the next one.
  await page.click('btnWhisper');
  await page.click('listenBtn');
  await agree(page);
  await page.waitFor("window.__tracks.some(t => t.track.readyState === 'live')", 'the microphone');
  await page.click('endMeetingBtn');
  await assertOff(page, 'end meeting');
  await page.waitFor('currentMeetingId === null', 'the meeting to end');
  await resetCounters(page);
  await page.click('listenBtn');
  await asked(page);
  await untouched(page, 'next meeting');
  await page.click('consentDeclineBtn');
  await assertOff(page, 'next meeting declined');
  assert.equal((await records(server, id)).at(-1).close_reason, 'meeting_ended');
  step('end meeting: capture stops, and the next meeting asks again');
}

async function recordingRun(page, server) {
  // Accepted recording: the file must be at least as long as the announcement clip.
  const CLIP_MS = 6000;
  await resetCounters(page);
  await page.evaluate('window.__decoded = []');
  await page.click('recordBtn');
  await agree(page, { clip: true, clipMs: CLIP_MS });
  await page.waitFor("/screen and audio recording/.test(document.getElementById('captureText').textContent)",
    'the recording indicator');
  const screenTracks = await page.evaluate(
    "window.__tracks.filter(t => t.kind === 'screen').map(t => t.track.kind + ': ' + t.track.label)");
  console.log('      screen tracks:', screenTracks.join(', '));
  const clipSeconds = await page.evaluate('window.__decoded[0]');
  await sleep(1000);
  await page.screenshot('3-recording');
  await page.click('withdrawBtn');
  await assertOff(page, 'recording withdrawn');
  await until(() => uploads(page).some(r => r.status === 200), 'the upload', 30_000);
  const id = await meetingId(page);
  const saved = await until(async () => (await records(server, id)).find(r => r.recording_path), 'the saved path');
  assert.deepEqual(saved.modes, ['recording']);
  assert.equal(saved.announcement_recorded, 1);
  const seconds = await page.evaluate(`(async () => {
    const bytes = await (await fetch('/recording/${id}?part=${saved.id}')).arrayBuffer();
    const context = new AudioContext();
    const audio = await context.decodeAudioData(bytes);
    await context.close();
    return audio.duration;
  })()`);
  console.log(`      clip: ${clipSeconds.toFixed(3)} s, recording: ${seconds.toFixed(3)} s`);
  assert.ok(seconds >= clipSeconds, 'the recording is shorter than the announcement clip');
  step('A/V recording: captures after consent, every track ends on withdrawal, the announcement is in the file');

  // The recording's own microphone fails: no recording at all.
  const before = uploads(page).length;
  await resetCounters(page);
  await page.click('recordBtn');
  await asked(page);
  await page.click('consentPlayBtn');
  await page.waitFor("window.__tracks.some(t => t.track.readyState === 'live')", 'the announcement clip');
  await page.evaluate('window.__failLiveMic = true');
  await agree(page, { clipMs: 1000 });   // a clip confirmed at once can hold no audio at all
  await until(() => page.dialogs.some(m => /Recording did not start: the microphone/.test(m)), 'the alert');
  await assertOff(page, 'microphone failure');
  assert.ok((await page.state()).opens.includes('screen'));
  assert.equal(await page.evaluate('_recording'), false);
  assert.equal(uploads(page).length, before);
  await page.evaluate('window.__failLiveMic = false');
  step('A/V recording: a microphone failure abandons the recording, closes the screen and says why');

  // A failed upload is shown to the user.
  await page.devtools.send('Network.setBlockedURLs', { urls: ['*/recording/upload*'] });
  await page.click('recordBtn');
  await agree(page, { clip: true, clipMs: 1000 });
  await page.waitFor('_recording', 'the recording');
  await page.click('recordBtn');
  await until(() => page.dialogs.some(m => /The recording was not saved/.test(m)), 'the upload alert', 30_000);
  await page.devtools.send('Network.setBlockedURLs', { urls: [] });
  await page.click('withdrawBtn');
  await assertOff(page, 'after the failed upload');
  step('A/V recording: a failed upload is reported on screen');
}

// The server's own checks, against the same running app.
async function refusalRun(server) {
  const created = await server.send('POST', '/meeting/start', {
    headers: { 'content-type': 'application/json' }, body: { title: 'No consent' },
  });
  const audio = Buffer.from(new Float32Array(1600).buffer).toString('base64');
  const live = await server.send('POST', '/transcribe', {
    headers: { 'content-type': 'application/json' }, body: { meetingId: created.body.id, audio },
  });
  assert.equal(live.status, 403);
  const upload = await server.send('POST', `/recording/upload?meetingId=${created.body.id}`, {
    headers: { 'content-type': 'video/webm' }, body: 'synthetic',
  });
  assert.equal(upload.status, 403);
  step('server: /transcribe and /recording/upload answer 403 for a meeting with no consent record');
}

async function cameraRun(page, server) {
  await page.waitFor("document.getElementById('cameraToggleBtn').style.display !== 'none'", 'the camera button');
  await resetCounters(page);
  await page.click('cameraToggleBtn');
  await asked(page);
  await untouched(page, 'camera prompt');
  await page.click('consentDeclineBtn');
  await assertOff(page, 'declined camera');
  await untouched(page, 'declined camera');
  await page.click('cameraToggleBtn');
  await agree(page);
  await page.waitFor("window.__opens.includes('camera')", 'the camera');
  const id = await meetingId(page);
  assert.deepEqual((await records(server, id)).at(-1).modes, ['camera']);
  // The vision model is on an external host, which this run blocks, so the camera may already be off.
  await page.click('withdrawBtn');
  await assertOff(page, 'camera withdrawn');
  step('camera (ROOM_CAMERA_DEV=1): opens only after consent; no track stays live');
}

async function main() {
  const cleanups = [];
  // The shared server harness registers its cleanup on a test context.
  const harness = { after: cleanup => cleanups.push(cleanup) };
  try {
    const devtools = await startBrowser(cleanups);
    cleanups.push(async () => devtools.close());
    const page = createPage(devtools);
    await devtools.send('Page.enable');
    await devtools.send('Network.enable');
    await devtools.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });

    for (const camera of [false, true]) {
      const env = { DESKTOP_MODE: '1', DESKTOP_DEV: '1', FAKE_TRANSCRIPT: SPOKEN, FAKE_REFINED: SPOKEN };
      env.ROOM_CAMERA_DEV = camera ? '1' : '0';
      const server = await startServer(harness, { dataDir: tempDataDir(harness), env });
      // A synthetic key gives the announcement a cloud destination; outbound calls are stubbed.
      await server.send('POST', '/user/settings', {
        headers: { 'content-type': 'application/json' }, body: { provider: 'openai', openaiKey: 'sk-synthetic' },
      });
      await page.load(`http://127.0.0.1:${server.port}/`);
      await until(() => page.requests.some(r => r.url === '/api/local/events' && r.status === 200),
        'the remote control channel');
      try {
        if (camera) {
          await cameraRun(page, server);
        } else {
          await gateRun(page, server);
          await recordingRun(page, server);
          await refusalRun(server);
        }
      } catch (error) {
        await page.screenshot('failure');
        console.error('state:', JSON.stringify(await page.state()), 'dialogs:', JSON.stringify(page.dialogs));
        console.error('page:', await page.evaluate(`JSON.stringify({ sttMode, listening, starting: _listenStarting,
          recStarting: _recStarting, asking: consent.isAsking(), meeting: currentMeetingId,
          log: [...document.getElementById('dbgLog').children].slice(0, 12).map(line => line.textContent) })`));
        console.error('requests:', JSON.stringify(page.requests.slice(-12)));
        throw error;
      }
      page.requests.length = 0;
    }
    console.log('Consent UI run passed.');
  } finally {
    // Newest first: servers stop before their data folders go, and the browser goes last.
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        console.error('cleanup failed: ' + error.message);
        process.exitCode = 1;
      }
    }
  }
}

main().catch(error => {
  console.error('FAIL  ' + error.stack);
  process.exitCode = 1;
});

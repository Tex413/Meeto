'use strict';

// Runs the spoken briefing in a real headless browser against the real server.js: clicks, microphone,
// audio playback and interruption. Synthetic only: a temporary data folder, a stubbed speech model and
// voice (both need a download), and a microphone fed by a tone generator or a generated WAV file.
//   node scripts/briefing-ui-run.js [screenshot-dir] [avatomic-files-dir]
// EDGE_PATH points at any other Chromium-based browser.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const { startServer, tempDataDir } = require('../tests/fixtures/server-harness');
const { until, startBrowser, createDriver } = require('./devtools');

const SCREENSHOT_DIR = process.argv[2] || '';
const CHARACTER_DIR = process.argv[3] || process.env.AVATOMIC_DIR || '';
const JSON_TYPE = { 'content-type': 'application/json' };
const ACCOUNT = { email: 'briefing-ui@example.invalid', password: 'synthetic-pass' };
const CLIP_SECONDS = 4;

// A WAV of `seconds` of tone, after `lead` and before `tail` seconds of silence.
const WAV_SOURCE = `(seconds, lead = 0, tail = 0) => {
  const rate = 16000, total = Math.round((lead + seconds + tail) * rate);
  const bytes = new ArrayBuffer(44 + total * 2), view = new DataView(bytes);
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, total * 2, true);
  for (let i = Math.round(lead * rate); i < Math.round((lead + seconds) * rate); i++) {
    view.setInt16(44 + i * 2, Math.sin(i * 2 * Math.PI * 300 / rate) * 12000, true);
  }
  return bytes;
}`;

// Stands in for the Piper voice: every sentence is a few seconds of tone.
const VOICE_STUB = `
  const wav = ${WAV_SOURCE};
  export const WASM_BASE = '/unused';
  export const TtsSession = { create: async () => ({ predict: async text => {
    (window.__spoken ||= []).push(text);
    return new Blob([wav(${CLIP_SECONDS})], { type: 'audio/wav' });
  } }) };
`;

// The real getUserMedia is still asked (permission and device); the returned stream is one the run can
// "talk" into. window.__deny makes the request fail the way a refusal does.
const INSTRUMENT = `
  window.__tracks = []; window.__clips = []; window.__pausedAt = 0;
  const realMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async constraints => {
    if (window.__deny) throw new DOMException('refused', 'NotAllowedError');
    window.__constraints = constraints;
    (await realMedia(constraints)).getTracks().forEach(track => track.stop());
    const context = new AudioContext({ sampleRate: 16000 });
    const out = context.createMediaStreamDestination();
    const tone = context.createOscillator(), gain = context.createGain();
    gain.gain.value = 0; tone.frequency.value = 300; tone.connect(gain); gain.connect(out); tone.start();
    window.__talk = ms => {
      const startedAt = performance.now();
      gain.gain.setValueAtTime(0.5, context.currentTime);
      gain.gain.setValueAtTime(0, context.currentTime + ms / 1000);
      return startedAt;
    };
    window.__tracks.push(...out.stream.getTracks());
    return out.stream;
  };
  const RealAudio = window.Audio;
  window.Audio = function (url) { const audio = new RealAudio(url); window.__clips.push(audio); return audio; };
  const realPause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function () { window.__pausedAt = performance.now(); return realPause.call(this); };
`;

const step = message => console.log('ok   ' + message);

async function seed(server) {
  const register = await server.send('POST', '/auth/register', { headers: JSON_TYPE, body: ACCOUNT });
  const headers = { ...JSON_TYPE, cookie: register.headers['set-cookie'][0].split(';')[0] };
  const post = async (url, body) => {
    const res = await server.send('POST', url, { headers, body });
    assert.equal(res.status, 200, url + ' ' + JSON.stringify(res.body));
    return res.body;
  };
  // A configured account: without a provider or key the meeting screen opens Settings over its toolbar.
  await post('/user/settings', { provider: 'lmstudio' });
  const { id } = await post('/meeting/start', { title: 'Synthetic release review' });
  await post('/meeting/end', { id, transcript: 'Synthetic transcript.', wordCount: 2 });
  await post('/meeting/todos', { id, todos: JSON.stringify([
    { id: 'a', text: 'Send release notes', done: false, owner: 'Sam', due: '2020-01-01' },
    { id: 'b', text: 'Book the review', done: false },
  ]) });
}

async function openPage(cleanups, server, { args = [], instrument = true } = {}) {
  const devtools = await startBrowser(cleanups, args);
  const requests = [];
  const errors = [];
  devtools.on('Network.requestWillBeSent', ({ request }) => requests.push(request.url));
  devtools.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
  });
  devtools.on('Page.javascriptDialogOpening', () => {
    devtools.send('Page.handleJavaScriptDialog', { accept: true }).catch(error => console.error(error.message));
  });
  devtools.on('Fetch.requestPaused', ({ requestId }) => {
    devtools.send('Fetch.fulfillRequest', {
      requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
      body: Buffer.from(VOICE_STUB).toString('base64'),
    }).catch(error => console.error(error.message));
  });
  for (const domain of ['Page', 'Runtime', 'Network']) await devtools.send(domain + '.enable');
  await devtools.send('Fetch.enable', { patterns: [{ urlPattern: '*/vendor/piper/piper-tts-web.js' }] });
  if (instrument) await devtools.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });

  const origin = `http://localhost:${server.port}`;
  const driver = createDriver(devtools);
  await devtools.send('Page.navigate', { url: origin + '/' });
  await driver.waitFor('document.readyState === "complete"');
  await driver.evaluate(`fetch('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: ${JSON.stringify(JSON.stringify(ACCOUNT))} }).then(r => r.ok)`);

  async function screenshot(name) {
    if (!SCREENSHOT_DIR) return;
    const { data } = await devtools.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(SCREENSHOT_DIR, name + '.png'), Buffer.from(data, 'base64'));
  }
  const goto = async url => {
    await devtools.send('Page.navigate', { url: origin + url });
    await driver.waitFor('document.readyState === "complete"');
  };
  return { ...driver, devtools, requests, errors, screenshot, goto, origin };
}

async function turnMicOn(page) {
  await page.click('mic');
  await page.waitFor('!document.getElementById("consent").hidden', 'the consent step');
  await page.evaluate('document.getElementById("confirmer").value = "Test Host"');
  await page.click('agreed');
  await page.click('consentYes');
  await page.waitFor('document.getElementById("mic").classList.contains("on")', 'the mic on');
}

const logText = page => page.evaluate('[...document.querySelectorAll("#log li")].map(li => li.textContent).join("\\n")');
const playing = 'window.__clips.some(a => !a.paused && !a.ended)';

async function conversation(cleanups, server, heard) {
  const page = await openPage(cleanups, server);
  await page.goto('/');
  await page.evaluate('currentMeetingId = 1');
  await page.click('openBriefingBtn');
  await sleep(300);
  assert.equal(await page.evaluate('location.pathname'), '/', 'a running meeting is not left');
  await page.evaluate('currentMeetingId = null');
  await page.click('openBriefingBtn');
  await page.waitFor('location.pathname === "/briefing" && document.readyState === "complete"', 'the briefing page');
  step('the meeting screen loads and its Briefing button opens the briefing');

  await page.click('start');
  await page.waitFor(playing, 'the briefing to be spoken');
  assert.match(await logText(page), /2 open action items: 1 overdue/);
  assert.match(await logText(page), /Missing: 1 open action item has no owner/);
  await page.waitFor('Number(document.getElementById("mouth").getAttribute("height")) > 6', 'the mouth to move');
  assert.equal(await page.evaluate('window.__tracks.length'), 0);
  step('a daily briefing is shown with its gaps and spoken with a moving mouth; the mic is not open');

  await page.click('mic');
  await page.waitFor('!document.getElementById("consent").hidden', 'the consent step');
  await page.click('consentYes'); // no name, not agreed
  await page.waitFor('!document.getElementById("error").hidden', 'the refusal');
  assert.equal(await page.evaluate('window.__tracks.length'), 0);
  await page.click('consentNo');
  await page.evaluate('window.__deny = true');
  await page.click('mic');
  await page.evaluate('document.getElementById("confirmer").value = "Test Host"');
  await page.click('agreed');
  await page.click('consentYes');
  await page.waitFor('document.getElementById("error").textContent.includes("refused")', 'the permission message');
  await page.evaluate('window.__deny = false');
  step('no mic without consent; a refused permission says so and leaves typing available');

  await turnMicOn(page);
  assert.equal(await page.evaluate('window.__constraints.audio.echoCancellation'), true);
  await page.click('stopTalking');
  // Start a long reply, then talk over it.
  fs.writeFileSync(heard, 'which items are open');
  await page.click('tomorrow');
  await page.waitFor(playing, 'the assistant speaking');
  await page.click('discard');
  await page.waitFor('document.querySelector("#log li:last-child").textContent.includes("Nothing was saved")', 'discard');
  await page.waitFor(playing, 'the assistant speaking');
  await sleep(300);
  const startedAt = await page.evaluate('window.__pausedAt = 0, window.__talk(900)');
  await page.waitFor('window.__pausedAt > 0', 'the interruption', 3000);
  const latency = Math.round(await page.evaluate('window.__pausedAt') - startedAt);
  assert.ok(latency < 600, `speech stopped after ${latency} ms`);
  assert.equal(await page.evaluate(playing), false);
  await page.waitFor('document.getElementById("mouth").getAttribute("height") === "3"', 'the mouth to close', 1000);
  step(`talking over the assistant stopped its voice and mouth in ${latency} ms`);

  await page.waitFor('document.querySelector("#log li.user:nth-last-child(2)")?.textContent === "which items are open"',
    'the spoken question and its answer');
  assert.ok(page.requests.some(url => url.endsWith('/transcribe')));
  assert.match(await logText(page), /1: Send release notes \(owner: Sam/);
  step('speech is streamed to /transcribe and answered');

  const ask = async said => {
    await page.click('stopTalking');
    fs.writeFileSync(heard, said);
    const before = await page.evaluate('document.querySelectorAll("#log li.user").length');
    await page.evaluate('window.__talk(700)');
    await page.waitFor(`document.querySelectorAll("#log li.user").length > ${before}`, `a turn for "${said}"`);
    await page.waitFor('document.querySelector("#log li:last-child").className === "assistant"', 'the reply');
    return page.evaluate('document.querySelector("#log li:last-child").textContent');
  };
  assert.match(await ask('who owns the first one'), /^Sam owns it, from “Synthetic release review”/);
  step('a spoken follow-up is answered from the turn before it');

  // A reply that lands while the listener is talking is shown, not spoken over them.
  await page.click('stopTalking');
  fs.writeFileSync(heard, 'what is overdue');
  const spokenBefore = await page.evaluate('window.__clips.length');
  const usersBefore = await page.evaluate('document.querySelectorAll("#log li.user").length');
  await page.evaluate('window.__talk(3000)');
  await sleep(400);
  await page.evaluate('document.getElementById("text").value = "what is overdue"');
  await page.evaluate('document.getElementById("ask").requestSubmit()');
  await page.waitFor(`document.querySelectorAll("#log li.user").length > ${usersBefore}`, 'the typed reply');
  await sleep(500);
  assert.equal(await page.evaluate('window.__clips.length'), spokenBefore);
  await page.waitFor(`document.querySelectorAll("#log li.user").length > ${usersBefore + 1}`, 'the spoken turn');
  await page.waitFor('document.querySelector("#log li:last-child").className === "assistant"', 'its reply');
  step('a reply that arrives while the listener is talking is not spoken over them');

  assert.match(await ask('add an action item: write the summary for Jamie tomorrow'), /Shall I save it\?$/);
  await page.waitFor('!document.getElementById("confirmRow").hidden', 'the confirm buttons');
  await page.screenshot('briefing-desktop');
  await page.click('save');
  await page.waitFor('document.getElementById("log").textContent.includes("Action item saved")', 'the save');
  step('an action item is saved only after confirmation');

  await page.click('mute');
  await page.click('stopTalking');
  const clips = await page.evaluate('window.__clips.length');
  await ask('what is overdue');
  await sleep(500);
  assert.equal(await page.evaluate('window.__clips.length'), clips);
  assert.equal(await page.evaluate(playing), false);
  await page.click('mute');
  step('muted: the answer is shown and nothing is played');

  await page.click('mic');
  await page.waitFor('window.__tracks.every(t => t.readyState === "ended")', 'the mic released');
  await page.click('end');
  await page.waitFor('document.getElementById("recapText").textContent.includes("write the summary")', 'the recap');
  step('turning the mic off releases it, and ending gives a recap with the saved item');

  await page.goto('/briefing');
  await page.waitFor('document.getElementById("history").textContent.includes("write the summary")', 'saved history');
  await page.evaluate('document.getElementById("kind").value = "weekly"');
  await page.click('start');
  await page.waitFor('document.getElementById("log").textContent.includes("last 7 days")', 'the weekly briefing');
  assert.match(await logText(page), /Last time|Open items by owner/);
  step('after a reload the saved item is in the history, and the weekly template runs');

  await page.devtools.send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  assert.ok(await page.evaluate('document.documentElement.scrollWidth <= 390'), 'no sideways scrolling on a phone');
  await page.click('stopTalking');
  await page.click('mute');
  await page.screenshot('briefing-mobile');
  step('at 390 px the page fits and its controls are clickable');

  const outside = page.requests.filter(url => /^https?:/.test(url) && !url.startsWith(page.origin)
    && !url.startsWith('https://cdn.jsdelivr.net/npm/@tabler/')); // the meeting screen's icon font
  assert.deepEqual(outside, []);
  assert.deepEqual(page.errors, []);
  step('no page errors and no request to another host from the briefing');
}

const talkFor = 'window.__talk(900)';

async function settings(cleanups, server) {
  const page = await openPage(cleanups, server);
  await page.goto('/briefing');
  const checked = id => page.evaluate(`document.getElementById("${id}").checked`);
  await page.waitFor('document.getElementById("keepHistory").checked', 'the settings');
  await page.click('start');
  await page.waitFor(playing, 'the briefing to be spoken');
  await turnMicOn(page);
  await page.click('bargeIn');
  await page.click('tomorrow');
  await page.waitFor(playing, 'the assistant speaking');
  await page.evaluate('window.__pausedAt = 0, ' + talkFor);
  await sleep(1000);
  assert.equal(await page.evaluate('window.__pausedAt'), 0);
  step('with interrupting turned off, talking does not stop the voice');

  await page.click('keepHistory');
  await page.waitFor('!document.getElementById("mic").classList.contains("on")', 'the mic off');
  await page.goto('/briefing');
  await page.waitFor('document.getElementById("announcement") && !document.getElementById("keepHistory").checked',
    'the saved setting');
  assert.equal(await checked('bargeIn'), false);
  step('settings survive a reload, and changing what is kept closes the mic so people are asked again');
  await page.click('keepHistory');
  await page.waitFor('document.getElementById("keepHistory").checked', 'history on');
  await page.click('bargeIn');
  await sleep(300);
}

// Only when AVATOMIC_DIR holds the character files: they are not part of this repository.
async function character(cleanups, t, dataDir) {
  const server = await startServer(t, { dataDir, env: { AVATOMIC_DIR: CHARACTER_DIR } });
  await seed(server);
  const page = await openPage(cleanups, server);
  await page.goto('/briefing');
  const state = name => page.waitFor(`document.getElementById("avatar").dataset.character === "${name}"`, name)
    .catch(async error => {
      const seen = await page.evaluate('JSON.stringify([document.getElementById("avatar").dataset.character, '
        + '!!document.querySelector(".av-canvas"), document.getElementById("state").textContent, '
        + 'document.getElementById("avatar").style.visibility, document.querySelector(".av-canvas")?.style.cssText, '
        + 'await import("/vendor/avatomic/avatomic.js").then(() => "imports", e => e.message)])'
          .replace("await import", "0 || import"));
      console.log('DEBUG ' + await page.evaluate(`(async () => {
        const seen = [];
        const { createAvatomic } = await import('/vendor/avatomic/avatomic.js');
        try {
          const c = await createAvatomic({ wasmUrl: '/vendor/avatomic/avatomic.wasm',
            packUrl: '/vendor/avatomic/robot.avpack', proxyUrl: '', height: 160, onEvent: e => seen.push(e) });
          c.attend();
          await new Promise(r => setTimeout(r, 2000));
        } catch (e) { seen.push(e.message); }
        return JSON.stringify(seen);
      })()`));
      throw new Error(`${error.message}; character, canvas, label: ${seen}; ${page.errors.join(' ')}`);
    });
  await state('attend');
  assert.equal(await page.evaluate('getComputedStyle(document.getElementById("avatar")).visibility'), 'hidden');
  await page.click('start');
  await state('talk');
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".av-bubble")).display'), 'none');
  await page.screenshot('briefing-character');
  await page.click('stopTalking');
  await state('attend');
  const offset = await page.evaluate(`(() => {
    const a = document.querySelector('.av-canvas').getBoundingClientRect();
    const b = document.getElementById('avatar').getBoundingClientRect();
    return [Math.abs(a.x + a.width / 2 - b.x - b.width / 2), Math.abs(a.y - b.y)];
  })()`);
  assert.ok(offset.every(gap => gap < 3), 'the character stands in the drawing\'s place: ' + offset);
  await turnMicOn(page);
  await state('listen');
  assert.deepEqual(page.errors, []);
  step('the Avatomic character talks with the voice, stops with it, and shows that it is listening');
}

// The microphone path with nothing replaced: the browser's own capture device, fed from a WAV file.
async function realDevice(cleanups, server, heard, dataDir) {
  const file = path.join(dataDir, 'speech.wav');
  const wavBytes = new Function(`return Array.from(new Uint8Array((${WAV_SOURCE})(1, 1, 3)))`)();
  fs.writeFileSync(file, Buffer.from(wavBytes));
  fs.writeFileSync(heard, 'what is overdue');
  const page = await openPage(cleanups, server, { args: [`--use-file-for-fake-audio-capture=${file}`], instrument: false });
  await page.goto('/briefing');
  await page.click('start');
  await page.waitFor('document.querySelectorAll("#log li").length > 0', 'the briefing');
  await turnMicOn(page);
  await page.waitFor('document.querySelector("#log").textContent.includes("what is overdue")', 'a heard question');
  step('audio from the browser\'s capture device goes through consent, /transcribe and an answer');
  await page.click('mic');
}

async function main() {
  const cleanups = [];
  const t = { after: fn => cleanups.unshift(fn) };
  try {
    if (SCREENSHOT_DIR) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const dataDir = tempDataDir(t);
    const heard = path.join(dataDir, 'heard.txt');
    fs.writeFileSync(heard, '');
    const server = await startServer(t, { dataDir, env: { FAKE_TRANSCRIPT_FILE: heard, AVATOMIC_DIR: '' } });
    await seed(server);
    const browsers = [];
    cleanups.unshift(async () => { for (const stop of browsers.reverse()) await stop(); });
    await conversation(browsers, server, heard);
    await realDevice(browsers, server, heard, dataDir);
    await settings(browsers, server);
    if (CHARACTER_DIR) await character(browsers, t, tempDataDir(t));
    else console.log('skip Avatomic character: no folder of its files was given');
    console.log('PASS briefing browser run');
  } finally {
    for (const cleanup of cleanups) await cleanup();
  }
}

main().catch(error => {
  console.error('FAIL  ' + (error.stack || error.message));
  process.exitCode = 1;
});

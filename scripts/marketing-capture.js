'use strict';

// Captures marketing material from the running app: the real server.js and page in headless Edge, with local
// Whisper, document search and Piper voice. All content is invented. The only stand-in is the model that writes
// the answer (scripts/marketing-capture-preload.js). The first run downloads the speech and search models.
//   node scripts/marketing-capture.js [output-dir]
// The local model is configured by SOFTBOSS_LOCAL_LLM_URL and SOFTBOSS_LOCAL_LLM_MODEL.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');

const { until, startBrowser, createDriver } = require('./devtools');
const { chatEndpoint } = require('./marketing-capture-preload');

const ROOT = path.join(__dirname, '..');
const OUTPUT_DIR = path.resolve(process.argv[2] || path.join(ROOT, 'docs', 'marketing', 'captures'));
const LLM_URL = process.env.SOFTBOSS_LOCAL_LLM_URL;
// Kept between runs so the speech and search models download once.
const MODEL_CACHE = path.join(os.tmpdir(), 'minutesboss-capture-models');
const WIDTH = 1920;
const HEIGHT = 1080;
const MIN_SECONDS = 20;
const MAX_SECONDS = 30;
const SKIPPED_LEAD_MS = 2500;

// Invented sample content: the company, the people and the figures do not exist.
const DOCUMENT_NAME = 'Harborline launch plan.md';
const DOCUMENT = `# Harborline Bikes: cargo bike launch plan

The launch budget for the Harborline cargo bike is 42,000 dollars.
The launch date is Tuesday, May 18.
The first production run is 120 bikes, assembled at the Pier Street workshop.
Priya owns the dealer kit. Marcus owns the photo shoot. Lena owns the test-ride calendar.
`;
// Typed into the app's Context box. The app corrects what it hears toward these words, so it hears the wake word.
// The figure asked for is left out: it can only come from the uploaded document.
const CONTEXT = 'Harborline Bikes weekly meeting about the cargo bike launch. Craig is the AI board member in the room. '
  + 'Priya, Marcus and Lena are attending.';
const QUESTION = 'Hey Craig, what is our launch budget for the cargo bike?';
const ANSWER_PATTERN = /42,?000|forty.two thousand/i;
const SOURCE_PATTERN = /Harborline launch plan/i;
// A public-domain Piper voice, so the person asking does not sound like the app. The app's Whisper model hears its
// "Hey Craig" correctly; several other voices, and "Craig" without "Hey", come out as "Cray" or "Craid".
const QUESTION_VOICE = 'en_US-john-medium';
// MINUTESBOSS_CAPTURE_MEETING=1 runs one whole invented meeting instead of the advert material: the question and
// its answer, more talk, to-dos extracted by the model, the meeting ended, then its recap written in History.
// It writes four 1920x1080 stills: meeting-consent.png, meeting-live.png, meeting-history.png and meeting-todos.png.
const WHOLE_MEETING = process.env.MINUTESBOSS_CAPTURE_MEETING === '1';
const MORE_TALK = 'Thank you. Marcus will book the harbor photo shoot by Friday. '
  + 'Lena will open the test ride calendar next week. I will send the price list to the first six shops. '
  + 'That is all for today.';
const MORE_TALK_AFTER_S = 24;
const TODOS = [
  'Priya: send the dealer kit to the first six shops',
  'Marcus: book the harbor photo shoot',
  'Lena: publish the test-ride calendar',
  'Confirm the 120-bike production run with the workshop',
];

function checkAnswer(transcript, answer) {
  assert.match(transcript, /craig/i, 'the wake word was not transcribed');
  // The transcript and the card are on screen, so a misheard word spoils the take.
  assert.match(transcript, /launch budget for the cargo bike/i, 'the question was misheard; run it again');
  assert.match(answer, ANSWER_PATTERN, 'the answer does not give the figure in the document');
  assert.match(answer, SOURCE_PATTERN, 'the spoken answer does not name its document source');
}

// Keeps what the page hears and says, with wall-clock times, so the recording can carry the same audio.
const INSTRUMENT = `
  window.__audio = [];
  const toBase64 = blob => new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
  const realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async constraints => {
    const stream = await realGetUserMedia(constraints);
    if (constraints.audio) {
      const recorder = new MediaRecorder(stream.clone());
      const chunks = [];
      const heard = { who: 'participant', at: 0 };
      recorder.onstart = () => { heard.at = Date.now(); };
      recorder.ondataavailable = event => chunks.push(event.data);
      window.__stopHearing = () => new Promise(resolve => {
        recorder.onstop = async () => {
          heard.data = await toBase64(new Blob(chunks, { type: recorder.mimeType }));
          window.__audio.push(heard);
          resolve();
        };
        recorder.stop();
      });
      recorder.start();
    }
    return stream;
  };
  const realPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (this.src.startsWith('blob:')) {
      const said = { who: 'app', at: 0 };
      const data = fetch(this.src).then(r => r.blob()).then(toBase64);
      this.addEventListener('playing', () => { said.at = Date.now(); }, { once: true });
      this.addEventListener('ended', async () => {
        said.endedAt = Date.now();
        said.data = await data;
        window.__audio.push(said);
      }, { once: true });
    }
    return realPlay.call(this);
  };
`;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function localModel() {
  assert.ok(LLM_URL, 'SOFTBOSS_LOCAL_LLM_URL is required');
  assert.ok(process.env.SOFTBOSS_LOCAL_LLM_MODEL, 'SOFTBOSS_LOCAL_LLM_MODEL is required');
  chatEndpoint(LLM_URL);
  return process.env.SOFTBOSS_LOCAL_LLM_MODEL;
}

async function startApp(cleanups, model) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minutesboss-capture-data-'));
  fs.mkdirSync(MODEL_CACHE, { recursive: true });
  const link = path.join(dataDir, 'models');
  let copiedModels = false;
  try {
    fs.symlinkSync(MODEL_CACHE, link, 'junction');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    // Sandboxed Windows sessions cannot create junctions; keep the downloaded models across takes.
    fs.cpSync(MODEL_CACHE, link, { recursive: true });
    copiedModels = true;
  }
  cleanups.push(async () => {
    if (copiedModels) fs.cpSync(link, MODEL_CACHE, { recursive: true, force: true });
    else fs.unlinkSync(link);   // the link only: the downloaded models stay
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const port = await freePort();
  const env = {
    ...process.env,
    DATA_DIR: dataDir, PORT: String(port), DESKTOP_MODE: '1', DESKTOP_DEV: '1', ROOM_CAMERA_DEV: '0',
    MINUTESBOSS_CAPTURE_LLM_URL: LLM_URL, MINUTESBOSS_CAPTURE_LLM_MODEL: model,
  };
  const child = spawn(process.execPath,
    ['--require', path.join(__dirname, 'marketing-capture-preload.js'), path.join(ROOT, 'server.js')], { env });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const exited = new Promise(resolve => child.on('exit', resolve));
  cleanups.push(async () => { child.kill(); await exited; });
  await until(() => output.includes('running at http://'), 'the server', 30_000);
  const url = `http://127.0.0.1:${port}`;
  // A made-up key: the page needs one saved before it will ask a model anything.
  const saved = await fetch(url + '/user/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'openai', openaiKey: 'sk-synthetic-capture' }),
  });
  assert.equal(saved.status, 200);
  return { url, output: () => output };
}

<<<<<<< HEAD
// The microphone input: the question as 16-bit PCM, after a pause and at a normal microphone level
// (the app boosts its input ten times).
const synthesizeQuestion = `(async () => {
  const speak = async text => {
    const wav = await (await getPiper()).predict({ text, voiceId: '${QUESTION_VOICE}' });
    const context = new AudioContext();
    const audio = await context.decodeAudioData(await wav.arrayBuffer());
    await context.close();
    return audio;
  };
  const audio = await speak(${JSON.stringify(QUESTION)});
  const rate = audio.sampleRate;
  const voice = audio.getChannelData(0);
  const peak = voice.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const more = ${WHOLE_MEETING} ? (await speak(${JSON.stringify(MORE_TALK)})).getChannelData(0) : new Float32Array(0);
  const morePeak = more.reduce((max, value) => Math.max(max, Math.abs(value)), 0) || 1;
  // The app ends a chunk after 0.6 s of quiet. This voice pauses longer at the comma, and the app would then
  // answer "Hey Craig" before the question arrived, so no pause here is longer than 0.25 s.
  let quiet = 0;
  const samples = voice.filter(value => {
    quiet = Math.abs(value) < peak * 0.03 ? quiet + 1 : 0;
    return quiet <= rate * 0.25;
  });
=======
// The microphone input: the sentences as 16-bit PCM, after a pause and at a normal microphone level
// (the app boosts its input ten times). `gapSeconds` of silence separates one sentence from the next.
const synthesizeQuestion = (sentences = [QUESTION], gapSeconds = 0) => `(async () => {
  const context = new AudioContext();
  const parts = [];
  let rate;
  for (const text of ${JSON.stringify(sentences)}) {
    const wav = await (await getPiper()).predict({ text, voiceId: '${QUESTION_VOICE}' });
    const audio = await context.decodeAudioData(await wav.arrayBuffer());
    rate = audio.sampleRate;
    const voice = audio.getChannelData(0);
    const peak = voice.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    // The app ends a chunk after 0.6 s of quiet. This voice pauses longer at the comma, and the app would then
    // answer "Hey Craig" before the question arrived, so no pause within a sentence is longer than 0.25 s.
    let quiet = 0;
    const trimmed = voice.filter(value => {
      quiet = Math.abs(value) < peak * 0.03 ? quiet + 1 : 0;
      return quiet <= rate * 0.25;
    });
    if (parts.length) parts.push(new Float32Array(Math.round(rate * ${gapSeconds})));
    parts.push(trimmed.map(value => value / peak * 0.1));
  }
  await context.close();
  const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => { samples.set(part, at); return at + part.length; }, 0);
>>>>>>> softboss/work
  // Just past the app's first 4 s audio chunk, so the question is not cut in two.
  const lead = Math.round(rate * 4.1);
  const total = lead + samples.length + rate * 60;
  const view = new DataView(new ArrayBuffer(44 + total * 2));
  const text = (offset, value) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, total * 2, true);
<<<<<<< HEAD
  samples.forEach((value, i) => view.setInt16(44 + (lead + i) * 2, Math.round(value / peak * 0.1 * 32767), true));
  // The rest of the meeting, after the app has answered. It fits inside the minute of quiet that follows.
  const moreAt = lead + samples.length + rate * ${MORE_TALK_AFTER_S};
  more.forEach((value, i) => view.setInt16(44 + (moreAt + i) * 2, Math.round(value / morePeak * 0.1 * 32767), true));
=======
  samples.forEach((value, i) => view.setInt16(44 + (lead + i) * 2, Math.round(value * 32767), true));
>>>>>>> softboss/work
  const bytes = new Uint8Array(view.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
})()`;

async function screenshot(devtools, name) {
  const { data } = await devtools.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUTPUT_DIR, name), Buffer.from(data, 'base64'));
  console.log('      wrote ' + name);
}

const viewport = (devtools, scale) => devtools.send('Emulation.setDeviceMetricsOverride',
  { width: WIDTH, height: HEIGHT, deviceScaleFactor: scale, mobile: false });

async function uploadDocument(devtools, page, workDir) {
  const file = path.join(workDir, DOCUMENT_NAME);
  fs.writeFileSync(file, DOCUMENT);
  const { root } = await devtools.send('DOM.getDocument');
  const { nodeId } = await devtools.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#docFileInput' });
  await devtools.send('DOM.setFileInputFiles', { nodeId, files: [file] });
  await page.waitFor("document.getElementById('docsCount').textContent === '1 file'", 'the indexed document',
    300_000);
}

const readAloudShown = "document.getElementById('consentReadRow').style.display !== 'none'";

// Starts listening, photographs the dialog as it opens, then waits for the app's own announcement. A voice that
// is not ready within the app's 30 s makes it ask the host to read the announcement instead.
async function captureConsentDialog(devtools, page) {
  await page.click('listenBtn');
  await page.waitFor("/Speaking the announcement/.test(document.getElementById('consentStatus').textContent)",
    'the consent prompt');
  await screenshot(devtools, 'consent-dialog.png');
  await page.waitFor(`_speaking || ${readAloudShown}`, 'the announcement', 240_000);
  await page.waitFor('!_speaking', 'the announcement to finish', 240_000);
  const readByHost = await page.evaluate(readAloudShown);
  console.log('      announcement: ' + (readByHost ? 'the voice was too slow, the host reads it' : 'spoken by the app'));
}

async function agree(devtools, page) {
  if (await page.evaluate(readAloudShown)) await page.click('consentReadAloud');
  await page.click('consentEveryone');
  await page.click('consentConfirmer');
  await devtools.send('Input.insertText', { text: 'Dana Reyes' });
  await page.click('consentAgreeBtn');
}

// From just before the question to the end of the spoken answer, in real time with no cuts.
async function recordAnswer(devtools, page) {
  const frames = [];
  devtools.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp * 1000 });
    devtools.send('Page.screencastFrameAck', { sessionId }).catch(error => console.error(error.message));
  });
  await agree(devtools, page);
  await devtools.send('Page.startScreencast',
    { format: 'jpeg', quality: 85, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 2 });
  await page.waitFor("transcript_final.length > 0", 'the transcribed question', 60_000);
  await page.waitFor("window.__audio.some(a => a.who === 'app' && a.data)", 'the spoken answer', 120_000);
  // The silence before the question is not part of the clip.
  const start = await page.evaluate('window.__listenStartedAt') + SKIPPED_LEAD_MS;
  const answered = await page.evaluate("window.__audio.find(a => a.who === 'app').endedAt");
  const end = Math.max(answered + 2000, start + MIN_SECONDS * 1000 + 500);
  await sleep(Math.max(0, end - Date.now()));
  await devtools.send('Page.stopScreencast');
  await page.evaluate('window.__stopHearing()');
  const audio = await page.evaluate('window.__audio');
  const seconds = (end - start) / 1000;
  assert.ok(seconds <= MAX_SECONDS, `the take ran ${seconds.toFixed(1)} s; run it again`);
  return { frames, audio, start, seconds };
}

// Plays the frames and both voices in real time into a canvas and an audio graph, and records the pair.
// The browser does the encoding, so no video tool is needed.
async function encodeVideo(devtools, page, { frames, audio, start, seconds }) {
  await devtools.send('Page.navigate', { url: 'about:blank' });
  await page.waitFor("document.readyState === 'complete'", 'a blank page');
  await page.evaluate('window.__frames = []');
  for (const frame of frames) {
    await page.evaluate(`window.__frames.push({ at: ${(frame.at - start) / 1000}, data: '${frame.data}' })`);
  }
  const clips = audio.map(clip => ({ at: (clip.at - start) / 1000, data: clip.data }));
  await page.evaluate(`(async () => {
    const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const images = await Promise.all(window.__frames.map(async f =>
      ({ at: f.at, image: await createImageBitmap(new Blob([bytes(f.data)], { type: 'image/jpeg' })) })));
    const canvas = Object.assign(document.createElement('canvas'), { width: ${WIDTH}, height: ${HEIGHT} });
    const draw = time => {
      const frame = images.findLast(f => f.at <= time) || images[0];
      canvas.getContext('2d').drawImage(frame.image, 0, 0, canvas.width, canvas.height);
    };
    const context = new AudioContext();
    const out = context.createMediaStreamDestination();
    const sources = await Promise.all(${JSON.stringify(clips)}.map(async clip => {
      const source = context.createBufferSource();
      source.buffer = await context.decodeAudioData(bytes(clip.data).buffer);
      source.connect(out);
      return { source, at: clip.at };
    }));
    // A silent source keeps the audio track continuous between the two voices.
    const silence = context.createConstantSource();
    silence.offset.value = 0;
    silence.connect(out);
    const stream = new MediaStream([...canvas.captureStream(30).getTracks(), ...out.stream.getTracks()]);
    const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/webm;codecs=vp9,opus']
      .find(t => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream,
      { mimeType: type, videoBitsPerSecond: 2500000, audioBitsPerSecond: 96000 });
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.onstop = async () => {
      const reader = new FileReader();
      // The MP4 type lists two codecs with a comma, so the data does not start at the first comma.
      reader.onload = () => { window.__video = { type, data: reader.result.split(';base64,')[1] }; };
      reader.readAsDataURL(new Blob(chunks, { type }));
    };
    draw(0);
    await context.resume();
    const zero = context.currentTime + 0.1;
    silence.start(zero);
    sources.forEach(({ source, at }) => source.start(zero + Math.max(0, at), Math.max(0, -at)));
    recorder.start(1000);
    const timer = setInterval(() => {
      const time = context.currentTime - zero;
      draw(time);
      if (time >= ${seconds}) { clearInterval(timer); recorder.stop(); }
    }, 33);
  })()`);
  await page.waitFor('Boolean(window.__video)', 'the encoded video', (seconds + 30) * 1000);
  const { type, data } = await page.evaluate('window.__video');
  const name = 'wake-word-answer.' + (type.startsWith('video/mp4') ? 'mp4' : 'webm');
  fs.writeFileSync(path.join(OUTPUT_DIR, name), Buffer.from(data, 'base64'));
  console.log(`      wrote ${name} (${seconds.toFixed(1)} s, ${frames.length} frames)`);
  return name;
}

// Reads the written file back as a player would: length, picture size, and where there is sound.
async function checkVideo(devtools, page, name, { audio, start }) {
  const data = fs.readFileSync(path.join(OUTPUT_DIR, name)).toString('base64');
  const result = await page.evaluate(`(async () => {
    const bytes = Uint8Array.from(atob('${data}'), c => c.charCodeAt(0));
    const video = document.createElement('video');
    video.src = URL.createObjectURL(new Blob([bytes]));
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = reject; });
    const context = new AudioContext();
    const decoded = await context.decodeAudioData(bytes.slice().buffer);
    const samples = decoded.getChannelData(0);
    const loudness = [];
    for (let s = 0; s < decoded.duration; s += 1) {
      const part = samples.subarray(s * decoded.sampleRate, (s + 1) * decoded.sampleRate);
      loudness.push(Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length));
    }
    return { seconds: decoded.duration, width: video.videoWidth, height: video.videoHeight, loudness };
  })()`);
  console.log(`      ${name}: ${result.width}x${result.height}, ${result.seconds.toFixed(1)} s of audio`);
  console.log('      loudness by second:', result.loudness.map(v => v.toFixed(3)).join(' '));
  assert.ok(result.seconds >= MIN_SECONDS && result.seconds <= MAX_SECONDS + 1, 'the video length is out of range');
  const said = audio.find(clip => clip.who === 'app');
  const middle = Math.floor((said.at + said.endedAt) / 2 / 1000 - start / 1000);
  assert.ok(result.loudness[middle] > 0.01, 'the spoken answer is not audible in the video');
  assert.ok(Math.max(...result.loudness.slice(0, middle - 2)) > 0.005, 'the question is not audible in the video');
}

async function captureStills(devtools, page, downloadDir) {
  for (const todo of TODOS) {
    await page.click('todoInput');
    await devtools.send('Input.insertText', { text: todo });
    await page.clickSelector('.todo-add-btn');
  }
  await page.waitFor(`document.querySelectorAll('.todo-item').length === ${TODOS.length}`, 'the to-dos');
  await page.evaluate('document.activeElement.blur(); window.scrollTo(0, 0)');
  await screenshot(devtools, 'live-screen-todos.png');
  const bar = await page.evaluate(`(() => {
    const box = document.getElementById('captureBar').getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height, text: document.getElementById('captureText').textContent };
  })()`);
  assert.match(bar.text, /^Capturing: microphone/);
  const { data } = await devtools.send('Page.captureScreenshot',
    { format: 'png', clip: { x: bar.x, y: bar.y, width: bar.width, height: bar.height, scale: 1 } });
  fs.writeFileSync(path.join(OUTPUT_DIR, 'capture-bar.png'), Buffer.from(data, 'base64'));
  console.log(`      wrote capture-bar.png ("${bar.text}")`);

  await devtools.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
  await page.clickSelector('button[title="Export action items"]');
  const exported = path.join(downloadDir, 'action-items.txt');
  await until(() => fs.existsSync(exported) && fs.statSync(exported).size > 0, 'the export');
  const text = fs.readFileSync(exported, 'utf8');
  TODOS.forEach(todo => assert.ok(text.includes(todo), 'missing from the export: ' + todo));
  fs.copyFileSync(exported, path.join(OUTPUT_DIR, 'action-items.txt'));
  // The still is the exported file itself, opened by the browser.
  await devtools.send('Page.navigate', { url: pathToFileURL(exported).href });
  await page.waitFor("document.body && document.body.innerText.includes('MEETING ACTION ITEMS')", 'the open export');
  await page.evaluate("document.body.style.cssText = 'font-size:20px;padding:32px;background:#fff;color:#111'");
  await screenshot(devtools, 'action-items-export.png');
}

// The rest of an invented meeting, as a person would run it: extract the to-dos, end the meeting, open it in
// History and ask for the recap.
async function finishMeeting(devtools, page) {
  await page.waitFor('wordCount(transcript_final) >= 38', 'the rest of the talk to be transcribed', 120_000);
  console.log('      transcript: ' + await page.evaluate('transcript_final'));
  await page.clickSelector('.todo-ai-btn');
  await page.waitFor("document.querySelectorAll('.todo-item').length >= 3", 'the extracted to-dos', 90_000);
  await page.waitFor("document.querySelectorAll('#cards .card').length >= 2", 'a card from the talk', 90_000);
  await page.evaluate('document.activeElement.blur(); window.scrollTo(0, 0)');
  await sleep(500);
  await screenshot(devtools, 'meeting-live.png');
  console.log('PASS  the model extracted ' + await page.evaluate("document.querySelectorAll('.todo-item').length")
    + ' to-dos and the talk produced a card');

  await page.click('endMeetingBtn');
  await page.waitFor('_meetingEnded === true && !listening', 'the meeting to end', 60_000);
  await sleep(1500);
  await page.click('openHistoryBtn');
  await page.clickSelector('#histList .hist-item');
  await page.clickSelector('#histSummarizeBtn');
  await page.waitFor("document.querySelector('#histRecap.hist-recap:not(.busy):not(.error) h4') !== null",
    'the recap', 90_000);
  await sleep(500);
  await screenshot(devtools, 'meeting-history.png');
  const recap = await page.evaluate("document.getElementById('histRecap').innerText");
  assert.match(recap, /Decisions/i);
  await page.click('tabTodos');
  await sleep(500);
  await screenshot(devtools, 'meeting-todos.png');
  console.log('PASS  the ended meeting is in History with its transcript, and the recap was written');
}

async function reportScreen(devtools) {
  const { data } = await devtools.send('Page.captureScreenshot', { format: 'png' });
  const failure = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minutesboss-capture-')), 'failure.png');
  fs.writeFileSync(failure, Buffer.from(data, 'base64'));
  console.error('screen at failure: ' + failure);
}

async function main() {
  const model = await localModel();
  console.log('      local model standing in for the cloud provider: ' + model);
  const cleanups = [];
  try {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minutesboss-capture-work-'));
    cleanups.push(async () => fs.rmSync(workDir, { recursive: true, force: true }));
    const app = await startApp(cleanups, model);
    const microphone = path.join(workDir, 'question.wav');
    // Only this machine and the hosts the page itself loads its icons, voices and voice runtime from.
    const devtools = await startBrowser(cleanups, [
      `--use-file-for-fake-audio-capture=${microphone}%noloop`, `--window-size=${WIDTH},${HEIGHT}`,
      // Edge's renderer sandbox stalls page DevTools commands in the isolated capture runner.
      '--no-sandbox',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE huggingface.co, EXCLUDE *.huggingface.co, '
        + 'EXCLUDE *.hf.co, EXCLUDE cdn.jsdelivr.net, EXCLUDE cdnjs.cloudflare.com',
    ], { replyTimeoutMs: 240_000 });   // the app's voice synthesis holds the page's main thread
    cleanups.push(async () => devtools.close());
    const page = createDriver(devtools);
    const dialogs = [];
    devtools.on('Page.javascriptDialogOpening', ({ message }) => {
      dialogs.push(message);
      devtools.send('Page.handleJavaScriptDialog', { accept: true }).catch(error => console.error(error.message));
    });
    await devtools.send('Page.enable');
    await devtools.send('DOM.enable');
    await devtools.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });
    await viewport(devtools, 1);
    await devtools.send('Page.navigate', { url: app.url });
    await page.waitFor("document.readyState === 'complete' && typeof consent !== 'undefined'", 'the page');
    await page.waitFor('_userSettings.hasOpenaiKey === true', 'settings');

    try {
      await page.click('ctx');
      await devtools.send('Input.insertText', { text: CONTEXT });
      await uploadDocument(devtools, page, workDir);
      console.log('PASS  the sample document is uploaded and indexed');
      fs.writeFileSync(microphone, Buffer.from(await page.evaluate(synthesizeQuestion()), 'base64'));
      // The page downloads its own voice at start-up. A second download at the same time breaks the file.
      await page.waitFor('(async () => (await (await getPiper()).stored()).includes(PIPER_VOICE))()',
        'the app voice', 300_000);
      await sleep(5000);

      await viewport(devtools, WHOLE_MEETING ? 1 : 2);
      await captureConsentDialog(devtools, page);
      await viewport(devtools, 1);
      // Only audio from here on belongs in the recording; the clock starts when the microphone opens.
      await page.evaluate(`window.__audio = [];
        const open = navigator.mediaDevices.getUserMedia;
        navigator.mediaDevices.getUserMedia = async c => {
          const stream = await open(c);
          window.__listenStartedAt = Date.now();
          return stream;
        };`);
      const take = await recordAnswer(devtools, page);
      const transcript = await page.evaluate('transcript_final');
      const answer = await page.evaluate("document.querySelector('#cards .card')?.innerText || ''");
      checkAnswer(transcript, answer);
      console.log('PASS  a spoken wake-word question is answered aloud from the uploaded document');
      if (WHOLE_MEETING) {
        fs.renameSync(path.join(OUTPUT_DIR, 'consent-dialog.png'), path.join(OUTPUT_DIR, 'meeting-consent.png'));
        await finishMeeting(devtools, page);
        return;
      }

      await viewport(devtools, 2);
      await captureStills(devtools, page, workDir);
      console.log('PASS  stills of the to-dos, consent dialog, capture bar and export');

      const name = await encodeVideo(devtools, page, take);
      await checkVideo(devtools, page, name, take);
      console.log('PASS  the recording has both voices and is 20 to 30 seconds long');
      assert.deepEqual(dialogs, [], 'the page raised an alert');
    } catch (error) {
      console.error('FAILED: ' + error.message + '  alerts: ' + JSON.stringify(dialogs));
      // The page may be what failed, so reading it must not hide the first error.
      await reportScreen(devtools).catch(reason => console.error('no screen state: ' + reason.message));
      throw error;
    }
  } finally {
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
}

if (require.main === module) {
  main().catch(error => {
    console.error('FAIL  ' + error.stack);
    process.exitCode = 1;
  });
}

module.exports = {
  CONTEXT, DOCUMENT_NAME, QUESTION, agree, checkAnswer, freePort, reportScreen, synthesizeQuestion, uploadDocument,
};

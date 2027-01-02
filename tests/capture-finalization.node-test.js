'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { browserFunctions } = require('./fixtures/flow-harness');

const PRIVATE_TAIL = 'The confidential zephyr launch budget is approved.';
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function response(text) { return { ok: true, status: 200, json: async () => ({ text }) }; }
function voiceSamples() { return new Float32Array(1600).fill(0.25); }

class CaptureEvents {
  constructor() { this.events = new Map(); }
  addEventListener(name, callback, options) {
    const listeners = this.events.get(name) || [];
    listeners.push({ callback, once: options?.once });
    this.events.set(name, listeners);
  }
  emit(name, event = {}) {
    this['on' + name]?.(event);
    for (const entry of [...(this.events.get(name) || [])]) entry.callback(event);
    this.events.set(name, (this.events.get(name) || []).filter(entry => !entry.once));
  }
}

function captureUi(t, overrides = {}, extraFunctions = []) {
  const timers = new Set(), saves = [], requests = [], turns = [], stops = [];
  const state = { live: true, generation: 1, starts: 0 };
  const consent = {
    current: () => state.live ? { meetingId: 42, consentId: 'consent-42' } : null,
    ticket(_mode, meetingId) {
      const generation = state.generation;
      return () => state.live && generation === state.generation && meetingId === 42;
    },
    end() { state.live = false; state.generation++; ui.context.stopListen(); },
    async withdraw() { this.end(); },
  };
  const ui = browserFunctions([
    'finishListening', 'stopListen', 'startListen', 'queueChunk', 'processChunkQueue',
    'isHallucinatedRepetition', ...extraFunctions,
  ], {
    Float32Array, AbortSignal,
    setTimeout(callback, milliseconds) {
      const timer = setTimeout(callback, milliseconds);
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { clearTimeout(timer); timers.delete(timer); },
    clearInterval() {},
    listening: true, _listenStarting: false, _listenMode: 'microphone', sttMode: 'whisper',
    _listenDrainPromise: null, _drainingListen: false, _mediaDecodePromise: Promise.resolve(),
    recognition: null, mediaRecorder: null, _sampleBuf: [], _hasSpeechInBuf: false,
    _silentSamplesRun: 0, _chunkQueue: [], _chunkProcessing: false, _speaking: false,
    currentMeetingId: 42, transcript_final: '', iAmTalking: false, CAPTURE_RATE: 16000,
    audioCtx: { sampleRate: 16000, close() { stops.push('audio'); } },
    micStream: { getTracks: () => [{ stop() { stops.push('microphone'); } }] },
    processorNode: { disconnect() { stops.push('processor'); } }, workletNode: null,
    analyserNode: null, _gainNode: null, tickInterval: null,
    consent, stopViz() {}, setStatus() {}, refineTurns() {}, updateCaptureIndicator() {},
    async ensureConsent() { state.starts++; return true; },
    async startWhisper() { state.starts++; },
    async resampleTo16k(samples) { return samples; }, encodeAudioBase64: () => 'synthetic-audio',
    wordCount: text => text.trim().split(/\s+/).filter(Boolean).length,
    pushTurn: text => turns.push(text), checkForAddressTrigger() {}, renderTranscript() {},
    async loadUserSettings() {}, openPaywall() { assert.fail('unexpected paywall'); },
    showApiError: message => assert.fail(message),
    async fetch(url, options) {
      requests.push({ url, body: JSON.parse(options.body) });
      return response(PRIVATE_TAIL);
    },
    async autoSave() { saves.push(ui.context.transcript_final.trim()); },
    ...overrides,
  });
  t.after(() => { for (const timer of timers) clearTimeout(timer); });
  return { ...ui, state, saves, requests, turns, stops };
}

test('Stop drains in-flight and buffered Whisper audio, preserves consent identity, and refuses a listener restart', async t => {
  const first = deferred(), firstRequested = deferred();
  const requests = [];
  const ui = captureUi(t, {
    async fetch(url, options) {
      requests.push({ url, body: JSON.parse(options.body) });
      if (requests.length === 1) { firstRequested.resolve(); return first.promise; }
      return response(PRIVATE_TAIL);
    },
  });
  ui.context.queueChunk(voiceSamples(), false, 16000);
  await firstRequested.promise;
  ui.context._sampleBuf = Array.from(voiceSamples());
  ui.context._hasSpeechInBuf = true;
  const finishing = ui.context.stopListen({ drain: true });
  assert.equal(ui.context.listening, false);
  assert.equal(ui.document.getElementById('listenBtn').disabled, true);
  assert.deepEqual(ui.stops, ['processor', 'audio', 'microphone']);
  await ui.context.startListen();
  assert.equal(ui.state.starts, 0, 'no new permission prompt or capture may start during drain');
  assert.deepEqual(ui.saves, [], 'pending transcription must precede autosave');
  assert.equal(ui.context._chunkQueue.length, 1, 'buffered speech must survive device shutdown');
  // A queued chunk belongs to the meeting and consent that captured it, not
  // mutable UI globals observed later when the preceding HTTP call completes.
  ui.context.currentMeetingId = 99;
  first.resolve(response('Send the release notes on Friday.'));
  await finishing;
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.body.meetingId, 42);
    assert.equal(request.body.consentId, 'consent-42');
  }
  assert.deepEqual(ui.saves, ['Send the release notes on Friday. ' + PRIVATE_TAIL]);
  assert.equal(ui.context._listenDrainPromise, null);
  assert.equal(ui.document.getElementById('listenBtn').disabled, false);
  assert.doesNotMatch(ui.logs.join('\n'), /confidential|zephyr|release notes/i, 'browser diagnostics must exclude transcript text');
});

test('consent withdrawal immediately drops queued and buffered audio and ignores an in-flight result', async t => {
  const pending = deferred(), requested = deferred();
  const ui = captureUi(t, {
    async fetch() { requested.resolve(); return pending.promise; },
  });
  ui.context.queueChunk(voiceSamples(), false, 16000);
  await requested.promise;
  ui.context.queueChunk(voiceSamples(), false, 16000);
  ui.context._sampleBuf = Array.from(voiceSamples());
  ui.context._hasSpeechInBuf = true;
  await ui.context.consent.withdraw();
  assert.equal(ui.context.listening, false);
  assert.equal(ui.context._chunkQueue.length, 0);
  assert.equal(ui.context._sampleBuf.length, 0);
  pending.resolve(response(PRIVATE_TAIL));
  await tick();
  assert.equal(ui.context._chunkProcessing, false);
  assert.equal(ui.context.transcript_final, '');
  assert.deepEqual(ui.turns, []);
  assert.deepEqual(ui.saves, []);
  assert.doesNotMatch(ui.logs.join('\n'), /confidential|zephyr/i);
});

test('Web Speech final result arrives before End closes consent and saves, without transcript text in diagnostics', async t => {
  let speech;
  class Recognition extends CaptureEvents {
    constructor() { super(); speech = this; }
    start() {}
    stop() { this.stopping = true; }
  }
  const saved = [];
  const ui = captureUi(t, {
    listening: false, window: { SpeechRecognition: Recognition }, _userSettings: { provider: 'openai' },
    async initAudioGraph() {}, startCountdown() {},
    autoSaveTimer: null, _meetingEnded: false, cardCount: 0, mayShareMeetingText: () => ui.state.live,
    async saveTodosToDb() {},
    async fetch(url, options) {
      assert.equal(url, '/meeting/end');
      assert.equal(ui.state.live, false, 'consent closes only after the final result');
      saved.push(JSON.parse(options.body).transcript);
      return { ok: true };
    },
  }, ['startWebSpeech', 'endMeeting']);
  await ui.context.startWebSpeech(ui.context.consent.ticket('webspeech', 42));
  const ending = ui.context.endMeeting();
  assert.equal(speech.stopping, true);
  assert.equal(ui.state.live, true);
  assert.deepEqual(saved, []);
  const finalResult = [{ transcript: PRIVATE_TAIL }];
  finalResult.isFinal = true;
  speech.emit('result', { resultIndex: 0, results: [finalResult] });
  assert.equal(ui.context.transcript_final.trim(), PRIVATE_TAIL);
  speech.emit('end');
  await ending;
  assert.deepEqual(saved, [PRIVATE_TAIL]);
  assert.equal(ui.context.currentMeetingId, null);
  assert.doesNotMatch(ui.logs.join('\n'), /confidential|zephyr/i);
});

test('MediaRecorder final blob decoding and its Whisper result finish before autosave', async t => {
  const decoded = deferred(), decoding = deferred();
  let recorder, starts = 0;
  class Recorder extends CaptureEvents {
    static isTypeSupported() { return true; }
    constructor() { super(); recorder = this; this.mimeType = 'audio/webm'; this.state = 'inactive'; }
    start() { starts++; this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.emit('dataavailable', { data: new Blob(['synthetic encoded audio']) });
        this.emit('stop');
      });
    }
  }
  const ui = captureUi(t, {
    MediaRecorder: Recorder, CHUNK_SEC: 4,
    audioCtx: {
      sampleRate: 48000, close() {},
      decodeAudioData() { decoding.resolve(); return decoded.promise; },
    },
  }, ['startMediaRecorder']);
  ui.context.startMediaRecorder();
  assert.equal(recorder.state, 'recording');
  const finishing = ui.context.stopListen({ drain: true });
  await decoding.promise;
  assert.deepEqual(ui.saves, [], 'decode completion must precede autosave');
  assert.equal(ui.context.audioCtx, null, 'the mic graph closes immediately');
  decoded.resolve({ sampleRate: 16000, getChannelData: () => voiceSamples() });
  await finishing;
  assert.equal(starts, 1, 'recorder must not restart while stopping');
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.requests[0].body.meetingId, 42);
  assert.equal(ui.requests[0].body.consentId, 'consent-42');
  assert.deepEqual(ui.saves, [PRIVATE_TAIL]);
  assert.doesNotMatch(ui.logs.join('\n'), /confidential|zephyr/i);
});

test('withdrawing consent during final MediaRecorder decoding drops that audio before transcription', async t => {
  const decoded = deferred(), decoding = deferred();
  class Recorder extends CaptureEvents {
    static isTypeSupported() { return true; }
    constructor() { super(); this.mimeType = 'audio/webm'; this.state = 'inactive'; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.emit('dataavailable', { data: new Blob(['synthetic encoded audio']) });
        this.emit('stop');
      });
    }
  }
  const ui = captureUi(t, {
    MediaRecorder: Recorder, CHUNK_SEC: 4,
    transcript_final: 'Earlier consented words. ',
    audioCtx: {
      sampleRate: 16000, close() {},
      decodeAudioData() { decoding.resolve(); return decoded.promise; },
    },
  }, ['startMediaRecorder']);
  ui.context.startMediaRecorder();
  const finishing = ui.context.stopListen({ drain: true });
  await decoding.promise;
  await ui.context.consent.withdraw();
  decoded.resolve({ sampleRate: 16000, getChannelData: () => voiceSamples() });
  await finishing;
  assert.equal(ui.requests.length, 0, 'revoked audio must not reach the transcription server');
  assert.equal(ui.context.transcript_final, 'Earlier consented words. ');
  assert.deepEqual(ui.saves, ['Earlier consented words.']);
});

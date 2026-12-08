'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { until, startBrowser, createDriver } = require('./devtools');

const MODEL_CACHE = path.join(os.tmpdir(), 'meeteor-capture-models');
const VOICES = process.argv.slice(2);

const synth = (voice, text) => `(async () => {
  const wav = await (await getPiper()).predict({ text: ${JSON.stringify(text)}, voiceId: '${voice}' });
  const context = new AudioContext();
  const audio = await context.decodeAudioData(await wav.arrayBuffer());
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * 16000), 16000);
  const source = off.createBufferSource();
  source.buffer = audio; source.connect(off.destination); source.start();
  const samples = (await off.startRendering()).getChannelData(0);
  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  await context.close();
  return Array.from(samples, v => v / peak);
})()`;

async function main() {
  const cleanups = [];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeteor-probe-voice-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, DATA_DIR: dataDir, PORT: '47931', DESKTOP_MODE: '1', DESKTOP_DEV: '1' } });
  cleanups.push(async () => child.kill());
  let output = '';
  child.stdout.on('data', c => { output += c; });
  try {
    await until(() => output.includes('running at http://'), 'server', 30000);
    const devtools = await startBrowser(cleanups, [], { replyTimeoutMs: 400000 });
    cleanups.push(async () => devtools.close());
    const page = createDriver(devtools);
    await devtools.send('Page.navigate', { url: 'http://127.0.0.1:47931' });
    await page.waitFor("document.readyState === 'complete' && typeof getPiper !== 'undefined'", 'page');
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = MODEL_CACHE;
    const whisper = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base.en', { dtype: 'q8' });
    for (const voice of VOICES) {
      for (const text of ['Craig, what is our launch budget for the cargo bike?',
        'Hey Craig, what is our launch budget for the cargo bike?']) {
        const started = Date.now();
        const speech = await page.evaluate(synth(voice, text));
        const heard = [];
        for (const lead of [0.05, 0.2, 0.4]) {
          const chunk = new Float32Array(Math.max(64000, speech.length + 16000));
          chunk.set(speech, Math.round(lead * 16000));
          heard.push((await whisper(chunk, { sampling_rate: 16000 })).text.trim().split('what')[0]);
        }
        console.log(voice, (speech.length / 16000).toFixed(1) + 's', Math.round((Date.now() - started) / 1000) + 's',
          JSON.stringify(heard));
      }
    }
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup().catch(e => console.error(e.message));
  }
}

main().catch(e => { console.error(e.stack); process.exitCode = 1; });

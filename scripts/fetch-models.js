'use strict';

// Fetches the two speech and search models the app uses into models-bundle/, so the installer can carry
// them and a new install transcribes without a download. Run by `npm run installer`; safe to run again.
//   node scripts/fetch-models.js
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'models-bundle');
// Must match inference-worker.js.
const MODELS = [
  ['automatic-speech-recognition', 'Xenova/whisper-base.en'],
  ['feature-extraction', 'Xenova/all-MiniLM-L6-v2'],
];

async function main() {
  const tf = await import('@huggingface/transformers');
  tf.env.cacheDir = OUT;
  tf.env.allowRemoteModels = true;
  for (const [task, id] of MODELS) {
    await tf.pipeline(task, id, { dtype: 'q8' });
    if (!fs.existsSync(path.join(OUT, id, 'config.json'))) throw new Error(id + ' was not saved under ' + OUT);
    console.log('ready: ' + id);
  }
}

main().then(() => process.exit(0), error => { console.error('Could not fetch the models: ' + error.message); process.exit(1); });

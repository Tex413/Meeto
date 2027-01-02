'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { chatEndpoint, createLocalModelRequest } = require('../scripts/marketing-capture-preload');
const { checkAnswer, reportScreen } = require('../scripts/marketing-capture');
const { buildSystemPrompt } = require('../prompts');

test('capture failure diagnostics do not read or print meeting text', async () => {
  const originalError = console.error;
  const messages = [];
  let screenshot;
  console.error = message => messages.push(message);
  try {
    await reportScreen({ send: async () => ({ data: Buffer.from('screenshot').toString('base64') }) });
    assert.equal(messages.length, 1);
    screenshot = messages[0].slice('screen at failure: '.length);
    assert.ok(screenshot.startsWith(path.join(os.tmpdir(), 'minutesboss-capture-')));
    assert.equal(fs.readFileSync(screenshot, 'utf8'), 'screenshot');
    assert.deepEqual(messages, ['screen at failure: ' + screenshot]);
  } finally {
    console.error = originalError;
    if (screenshot) fs.rmSync(path.dirname(screenshot), { recursive: true, force: true });
  }
});

test('direct answers require the spoken source name', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(app, /kind: 'answer'/);
  assert.match(buildSystemPrompt({ kind: 'answer' }), /When using a document for a fact, name that document in the answer/);
  const heard = 'Hey Craig, what is our launch budget for the cargo bike?';
  assert.throws(() => checkAnswer(heard, 'The budget is $42,000.'), /document source/);
  assert.doesNotThrow(() => checkAnswer(heard, 'The Harborline launch plan says the budget is $42,000.'));
});

test('the capture requires the configured local model and URL before starting the app', () => {
  const script = path.join(__dirname, '..', 'scripts', 'marketing-capture.js');
  for (const [missing, env] of [
    ['SOFTBOSS_LOCAL_LLM_URL', { SOFTBOSS_LOCAL_LLM_MODEL: 'local-model' }],
    ['SOFTBOSS_LOCAL_LLM_MODEL', { SOFTBOSS_LOCAL_LLM_URL: 'http://127.0.0.1:1234/v1' }],
  ]) {
    const result = spawnSync(process.execPath, [script], {
      env: { ...process.env, SOFTBOSS_LOCAL_LLM_URL: '', SOFTBOSS_LOCAL_LLM_MODEL: '', ...env },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`${missing} is required`));
  }
});

// Voices whose model card and training chain allow commercial use (docs/marketing/captures/README.md). Add one only
// after reading its card and the card of any voice it was finetuned from.
const COMMERCIAL_USE_VOICES = new Set(['en_US-norman-medium', 'en_US-john-medium']);

test('both voices in the marketing recording are cleared for commercial use', () => {
  for (const [file, constant] of [['index.html', 'PIPER_VOICE'], ['scripts/marketing-capture.js', 'QUESTION_VOICE']]) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const voice = source.match(new RegExp(`^const ${constant} = '([^']+)';`, 'm'))?.[1];
    assert.ok(COMMERCIAL_USE_VOICES.has(voice), `${file} speaks with ${voice}, which is not cleared`);
  }
});

// Stands in for http.request and records what would have been sent.
function fakeHttp() {
  const sent = [];
  const request = (url, options, onResponse) => {
    const local = new EventEmitter();
    local.end = payload => sent.push({ url: url.href, options, onResponse, body: JSON.parse(payload) });
    return local;
  };
  return { sent, request };
}

function ask(standIn, options, onResponse = () => {}) {
  const outgoing = standIn(options, onResponse);
  outgoing.write(JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'synthetic' }] }));
  return outgoing;
}

test('the capture model must be on this machine', () => {
  assert.equal(chatEndpoint('http://localhost:1234/v1').href, 'http://localhost:1234/v1/chat/completions');
  assert.equal(chatEndpoint('http://127.0.0.1:1234').href, 'http://127.0.0.1:1234/v1/chat/completions');
  for (const url of ['http://example.com/v1', 'https://localhost:1234/v1', 'http://localhost.example.com/v1',
    'http://127.0.0.1@example.com/v1']) {
    assert.throws(() => chatEndpoint(url), /on this machine/, url);
  }
});

test('the app\'s OpenAI chat call goes to the local model', () => {
  const { sent, request } = fakeHttp();
  const standIn = createLocalModelRequest({ baseUrl: 'http://localhost:1234/v1', model: 'local-model', request });
  const onResponse = () => {};
  ask(standIn, { hostname: 'api.openai.com', path: '/v1/chat/completions' }, onResponse).end();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'http://localhost:1234/v1/chat/completions');
  assert.equal(sent[0].onResponse, onResponse);
  assert.equal(sent[0].body.model, 'local-model');
  assert.deepEqual(sent[0].body.messages, [{ role: 'user', content: 'synthetic' }]);
  assert.equal(sent[0].options.headers.Authorization, undefined);
});

test('every other outbound request is refused and never sent', async () => {
  const { sent, request } = fakeHttp();
  const standIn = createLocalModelRequest({ baseUrl: 'http://localhost:1234/v1', model: 'local-model', request });
  for (const options of [{ hostname: 'api.anthropic.com', path: '/v1/messages' },
    { hostname: 'api.openai.com', path: '/v1/audio/transcriptions' }]) {
    const outgoing = ask(standIn, options);
    const failed = new Promise(resolve => outgoing.on('error', resolve));
    outgoing.end();
    assert.match((await failed).message, /blocked/);
  }
  assert.equal(sent.length, 0);
});

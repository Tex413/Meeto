'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { chatEndpoint, createLocalModelRequest } = require('../scripts/marketing-capture-preload');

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

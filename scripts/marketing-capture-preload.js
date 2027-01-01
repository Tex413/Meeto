'use strict';

// Preloaded into server.js by scripts/marketing-capture.js and by nothing else. This version of the product only
// talks to OpenAI or Anthropic, so a capture with no cloud account sends the server's OpenAI chat call to a model
// on this machine instead. Every other server-side HTTPS request is refused.

const { EventEmitter } = require('node:events');
const http = require('node:http');
const https = require('node:https');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MODEL_TIMEOUT_MS = 60_000;

function chatEndpoint(baseUrl) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error('The capture model must be a http:// address on this machine');
  }
  return new URL(url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '') + '/v1/chat/completions', url);
}

// A stand-in for https.request with the part of its interface that server.js uses.
function createLocalModelRequest({ baseUrl, model, request = http.request }) {
  const endpoint = chatEndpoint(baseUrl);
  return (options, onResponse) => {
    const outgoing = new EventEmitter();
    const chunks = [];
    outgoing.write = chunk => chunks.push(Buffer.from(chunk));
    outgoing.end = () => {
      if (options.hostname !== 'api.openai.com' || options.path !== '/v1/chat/completions') {
        setImmediate(() => outgoing.emit('error', new Error('outbound blocked during capture')));
        return;
      }
      // Low reasoning effort: a reasoning model must not spend the app's 300-token answer limit on thinking.
      const payload = JSON.stringify({
        ...JSON.parse(Buffer.concat(chunks).toString('utf8')), model, reasoning_effort: 'low',
      });
      const local = request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        timeout: MODEL_TIMEOUT_MS,
      }, onResponse);
      local.on('timeout', () => local.destroy(new Error('the capture model timed out')));
      local.on('error', error => outgoing.emit('error', error));
      local.end(payload);
    };
    return outgoing;
  };
}

if (process.env.MINUTESBOSS_CAPTURE_LLM_URL) {
  https.request = createLocalModelRequest({
    baseUrl: process.env.MINUTESBOSS_CAPTURE_LLM_URL,
    model: process.env.MINUTESBOSS_CAPTURE_LLM_MODEL,
  });
}

module.exports = { chatEndpoint, createLocalModelRequest };

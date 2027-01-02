'use strict';

// The local AI backend: one OpenAI-compatible chat call to LM Studio. Meeting text goes in the
// request, so the address must be on this computer or the customer's private network, and no
// failure ever falls back to another provider.

const dns = require('node:dns');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const DEFAULT_URL = 'http://localhost:1234/v1';
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const DEFAULT_TIMEOUT_MS = 120000;
const MAX_DETAIL = 200;

const PRIVATE_NETWORKS = new net.BlockList();
for (const [address, prefix] of [
  ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16],
]) PRIVATE_NETWORKS.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]]) {
  PRIVATE_NETWORKS.addSubnet(address, prefix, 'ipv6');
}

function isPrivateAddress(address) {
  const family = net.isIP(address);
  return !!family && PRIVATE_NETWORKS.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

function lmStudioError(message) {
  return new Error(`LM Studio: ${message}`);
}

function refusedAddress() {
  return lmStudioError('the configured address is not on this computer or your private network, so nothing was sent.');
}

// One `NAME=value` line of an env file. Commented lines do not count.
function envFileValue(content, name) {
  const match = content.match(new RegExp(`^[ \\t]*${name}[ \\t]*=(.*)$`, 'm'));
  return match ? match[1].trim().replace(/^(["'])(.*)\1$/, '$2') : '';
}

// The process environment wins over the data folder's .env file.
function readConfig({ env, envFile }) {
  let content = '';
  try {
    content = fs.readFileSync(envFile, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const value = (name, fallback) => env[name] || envFileValue(content, name) || fallback;
  return { url: value('LM_STUDIO_URL', DEFAULT_URL), model: value('LM_STUDIO_MODEL', DEFAULT_MODEL) };
}

// Checks the addresses actually connected to, so a name cannot resolve elsewhere after a check.
function privateLookup(resolve) {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!addresses.length || !addresses.every(entry => isPrivateAddress(entry.address))) {
        return callback(refusedAddress());
      }
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function parseEndpoint(url) {
  try {
    const endpoint = new URL(url.replace(/\/+$/, '') + '/chat/completions');
    return ['http:', 'https:'].includes(endpoint.protocol) ? endpoint : null;
  } catch (_) {
    return null; // reported by every call, so a bad setting does not stop the app from starting
  }
}

// Turns LM Studio's answer into the Anthropic-shaped reply the screen reads.
function readReply(status, raw, model) {
  let result = null;
  try {
    result = JSON.parse(raw);
  } catch (_) {
    // Not quoted: the reply can contain meeting text. Reported below.
  }
  if (status !== 200) {
    const detail = String(result?.error?.message || result?.error || '').slice(0, MAX_DETAIL);
    const failed = `the request failed with HTTP ${status}`;
    // The user sees LM Studio's reason; the log does not, in case it quotes meeting text.
    throw Object.assign(lmStudioError(`${failed}${detail ? ` (${detail})` : ''}.`),
      { logMessage: `LM Studio: ${failed}.` });
  }
  const choice = result?.choices?.[0];
  const text = choice?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw lmStudioError(choice?.finish_reason === 'length'
      ? 'the model used the whole reply limit without answering.'
      : 'the reply had no text.');
  }
  return {
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text }],
    model: result.model || model,
    usage: {
      input_tokens: result.usage?.prompt_tokens || 0,
      output_tokens: result.usage?.completion_tokens || 0,
    },
  };
}

function createLmStudioClient({ url, model, timeoutMs = DEFAULT_TIMEOUT_MS, resolve = dns.lookup }) {
  const endpoint = parseEndpoint(url);

  // Only system, messages and max_tokens are forwarded: cloud tools such as web search never are.
  function complete({ system, messages, max_tokens: maxTokens } = {}) {
    return new Promise((done, fail) => {
      if (!endpoint) return fail(lmStudioError('the configured server address is not a valid http or https URL.'));
      const literal = endpoint.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(literal) && !isPrivateAddress(literal)) return fail(refusedAddress());
      const data = JSON.stringify({
        model,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...(messages || [])],
        max_tokens: maxTokens || 1024,
      });
      const transport = endpoint.protocol === 'https:' ? https : http;
      const request = transport.request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        agent: false,
        lookup: privateLookup(resolve),
      }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('error', error => fail(lmStudioError(`the connection failed (${error.code || error.message}).`)));
        response.on('end', () => {
          try {
            done(readReply(response.statusCode, Buffer.concat(chunks).toString('utf8'), model));
          } catch (error) {
            fail(error);
          }
        });
      });
      const timer = setTimeout(() => request.destroy(lmStudioError('the request timed out.')), timeoutMs);
      request.on('close', () => clearTimeout(timer));
      request.on('error', error => fail(error.message.startsWith('LM Studio:')
        ? error
        : lmStudioError(`could not connect (${error.code || error.message}). Check that the server is running.`)));
      request.end(data);
    });
  }

  return { model, host: endpoint ? endpoint.host : 'an invalid address', complete };
}

module.exports = { DEFAULT_URL, DEFAULT_MODEL, createLmStudioClient, isPrivateAddress, readConfig };

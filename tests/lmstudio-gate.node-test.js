'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

const JSON_TYPE = { 'content-type': 'application/json' };

async function localServer(t) {
  const server = await startServer(t, {
    dataDir: tempDataDir(t),
    env: { DESKTOP_MODE: '1', DESKTOP_DEV: '1', NODE_ENV: 'test', LM_STUDIO_URL: 'http://127.0.0.1:1/v1' },
  });
  return (method, url, body) => server.send(method, url, {
    body,
    headers: body === undefined ? {} : JSON_TYPE,
  });
}

test('LM Studio setting persists and unsupported providers are rejected', async t => {
  const call = await localServer(t);
  assert.equal((await call('POST', '/user/settings', { provider: 'lmstudio' })).status, 200);
  const settings = await call('GET', '/user/settings');
  assert.equal(settings.body.provider, 'lmstudio');
  assert.equal(settings.body.model, 'qwen/qwen3.8-27b');
  assert.equal((await call('POST', '/user/settings', { provider: 'other' })).status, 400);
  assert.equal((await call('GET', '/user/settings')).body.provider, 'lmstudio');
});

test('LM Studio proxy returns local connection failure without cloud fallback', async t => {
  const call = await localServer(t);
  await call('POST', '/user/settings', { provider: 'lmstudio' });
  const response = await call('POST', '/proxy', { messages: [{ role: 'user', content: 'synthetic prompt' }] });
  assert.equal(response.status, 500);
  assert.match(response.body.error, /connect|refused|outbound blocked/i);
});

test('LM Studio blocks Microsoft To Do routes at the server boundary', async t => {
  const call = await localServer(t);
  await call('POST', '/user/settings', { provider: 'lmstudio' });
  for (const [method, url, body] of [
    ['GET', '/msft/status'],
    ['POST', '/msft/start-auth', {}],
    ['POST', '/msft/create-tasks', { listId: 'synthetic', tasks: ['synthetic action'] }],
  ]) {
    const response = await call(method, url, body);
    assert.equal(response.status, 403, `${method} ${url}`);
  }
});

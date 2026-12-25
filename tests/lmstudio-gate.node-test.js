'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { ROOT, startServer, tempDataDir } = require('./fixtures/server-harness');
const { createLmStudioClient, isPrivateAddress, readConfig } = require('../lm-studio');
const { buildAnnouncement, destinationFor } = require('../consent-gate');

const JSON_TYPE = { 'content-type': 'application/json' };
const TURN = 'synthetic turn with enough words to clean up';
// How the test preload reports an attempted call to a cloud AI or Microsoft.
const CLOUD_CALL = /outbound (api\.openai|api\.anthropic|graph\.microsoft|login\.microsoft)/;

// A stand-in for LM Studio. It is not evidence about a real model.
async function fakeLmStudio(t, reply = () => ({ choices: [{ message: { content: 'local answer' } }] })) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, body: JSON.parse(data) });
      const { status = 200, ...body } = reply();
      res.writeHead(status, JSON_TYPE);
      res.end(JSON.stringify(body));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { requests, url: `http://127.0.0.1:${server.address().port}/v1` };
}

async function localServer(t, { url = 'http://127.0.0.1:1/v1', dataDir = tempDataDir(t), env } = {}) {
  const server = await startServer(t, {
    dataDir,
    env: {
      DESKTOP_MODE: '1', DESKTOP_DEV: '1', NODE_ENV: 'test',
      // A cloud fallback would show up as this text, which the preload's fake OpenAI returns.
      FAKE_REFINED: 'CLOUD FALLBACK',
      ...(env || { LM_STUDIO_URL: url }),
    },
  });
  const call = (method, route, body) => server.send(method, route, {
    body,
    headers: body === undefined ? {} : JSON_TYPE,
  });
  call.output = server.output;
  return call;
}

// A saved meeting with a transcript, for the summary and ask-past-meetings calls.
async function savedMeeting(call) {
  const id = (await call('POST', '/meeting/start', { title: 'Synthetic zebrafish review' })).body.id;
  const transcript = 'We agreed the zebrafish budget review moves to Friday and Sam sends the synthetic notes to '
    + 'everyone before then so the group can read them first.';
  await call('POST', '/meeting/end', { id, transcript, wordCount: 27 });
  return id;
}

test('a stopped LM Studio is reported, with no cloud fallback', async t => {
  const call = await localServer(t);
  await call('POST', '/user/settings', { provider: 'lmstudio', openaiKey: 'sk-synthetic' });
  const response = await call('POST', '/proxy', { messages: [{ role: 'user', content: 'synthetic prompt' }] });
  assert.equal(response.status, 500);
  assert.match(response.body.error, /^LM Studio: could not connect/);
  assert.doesNotMatch(call.output(), CLOUD_CALL);
});

test('LM Studio setting persists and unsupported providers are rejected', async t => {
  const call = await localServer(t);
  assert.equal((await call('POST', '/user/settings', { provider: 'lmstudio' })).status, 200);
  const settings = await call('GET', '/user/settings');
  assert.equal(settings.body.provider, 'lmstudio');
  assert.equal(settings.body.model, 'qwen/qwen3.8-27b');
  assert.equal((await call('POST', '/user/settings', { provider: 'other' })).status, 400);
  assert.equal((await call('GET', '/user/settings')).body.provider, 'lmstudio');
});

test('chat and cleanup use the configured model and never forward cloud tools', async t => {
  const fake = await fakeLmStudio(t);
  const call = await localServer(t, { env: { LM_STUDIO_URL: fake.url, LM_STUDIO_MODEL: 'configured-model' } });
  await call('POST', '/user/settings', { provider: 'lmstudio', openaiKey: 'sk-synthetic' });
  assert.equal((await call('GET', '/user/settings')).body.model, 'configured-model');

  const answer = await call('POST', '/proxy', {
    model: 'claude-sonnet-4-6', system: 'synthetic system', max_tokens: 50,
    messages: [{ role: 'user', content: 'synthetic prompt' }],
    tools: [{ type: 'web_search_20250305', name: 'web_search' }],
  });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body.content, [{ type: 'text', text: 'local answer' }]);
  const cleaned = await call('POST', '/transcribe/refine', { text: TURN });
  assert.deepEqual(cleaned.body, { text: 'local answer' });

  assert.deepEqual(fake.requests.map(r => r.url), ['/v1/chat/completions', '/v1/chat/completions']);
  for (const { body } of fake.requests) {
    assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model']);
    assert.equal(body.model, 'configured-model');
  }
  assert.deepEqual(fake.requests[0].body.messages[0], { role: 'system', content: 'synthetic system' });
  assert.doesNotMatch(call.output(), CLOUD_CALL);
});

test('meeting summary and ask-past-meetings use LM Studio, not a saved cloud key', async t => {
  let next = 'local answer';
  const fake = await fakeLmStudio(t, () => ({ choices: [{ message: { content: next } }] }));
  const call = await localServer(t, { url: fake.url });
  await call('POST', '/user/settings', { provider: 'lmstudio', openaiKey: 'sk-synthetic' });
  const id = await savedMeeting(call);

  next = JSON.stringify({ summary: 'local recap', decisions: ['Friday'], open_questions: [] });
  const summary = await call('POST', `/meeting/${id}/summarize`, {});
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  next = 'The review moves to Friday.';
  const asked = await call('POST', '/meetings/ask', { question: 'When is the zebrafish budget review?' });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal(asked.body.answer, 'The review moves to Friday.');

  assert.equal(fake.requests.length, 2);
  assert.doesNotMatch(call.output(), CLOUD_CALL);
});

test('LM Studio failures are shown for every AI route, with no cloud fallback', async t => {
  let next = { choices: [{ message: { content: 'local answer' } }] };
  const fake = await fakeLmStudio(t, () => next);
  const call = await localServer(t, { url: fake.url });
  await call('POST', '/user/settings', { provider: 'lmstudio', openaiKey: 'sk-synthetic' });
  const id = await savedMeeting(call);
  for (const [reply, expected] of [
    [{ status: 500, error: { message: 'model crashed' } }, /^LM Studio: .*HTTP 500 \(model crashed\)/],
    [{ choices: [{ message: { content: '' } }] }, /^LM Studio: the reply had no text/],
    [{ choices: [{ message: { content: '' }, finish_reason: 'length' }] }, /^LM Studio: .*reply limit/],
  ]) {
    next = reply;
    const chat = await call('POST', '/proxy', { messages: [{ role: 'user', content: 'synthetic prompt' }] });
    assert.equal(chat.status, 500);
    assert.match(chat.body.error, expected);
    const cleanup = await call('POST', '/transcribe/refine', { text: TURN });
    assert.equal(cleanup.status, 502);
    assert.equal(cleanup.body.error, 'ai_failed');
    assert.match(cleanup.body.message, expected);
    const summary = await call('POST', `/meeting/${id}/summarize`, {});
    assert.equal(summary.status, 502);
    assert.match(summary.body.message, expected);
  }
  assert.doesNotMatch(call.output(), CLOUD_CALL);
  assert.doesNotMatch(call.output(), /model crashed/);
});

test('with LM Studio, consent names only the local server and refuses Web Speech', async t => {
  const call = await localServer(t, { url: 'http://192.168.1.20:1234/v1' });
  await call('POST', '/user/settings', { provider: 'lmstudio', openaiKey: 'sk-synthetic' });
  const meetingId = (await call('POST', '/meeting/start', { title: 'Synthetic meeting' })).body.id;

  const preview = await call('GET', `/consent/preview?meetingId=${meetingId}&modes=microphone`);
  assert.equal(preview.body.destination.ai, 'lmstudio');
  assert.equal(preview.body.destination.key, 'this-computer|lmstudio@192.168.1.20:1234|no-microsoft');
  assert.match(preview.body.announcement, /sent to LM Studio, .* at 192\.168\.1\.20:1234\./);
  assert.doesNotMatch(preview.body.announcement, /OpenAI|Anthropic|cloud|search the web|Microsoft/);

  const grant = {
    meetingId, modes: ['webspeech'], wordingVersion: preview.body.wordingVersion,
    destinationKey: preview.body.destination.key, confirmer: 'Synthetic host', announcedBy: 'host',
    everyoneAgreed: true,
  };
  for (const response of [
    await call('GET', `/consent/preview?meetingId=${meetingId}&modes=webspeech`),
    await call('POST', '/consent/grant', grant),
  ]) {
    assert.equal(response.status, 403);
    assert.equal(response.body.error, 'webspeech_disabled');
  }
  assert.deepEqual((await call('GET', '/meeting/' + meetingId)).body.consents, []);
  assert.equal((await call('POST', '/consent/grant', { ...grant, modes: ['microphone'] })).status, 200);
});

test('a saved Microsoft sign-in is not announced with LM Studio', () => {
  const settings = { ai_provider: 'lmstudio', openai_key: 'sk-synthetic', msft_tokens: '{}' };
  const destination = destinationFor({ settings, desktop: true, lmStudioHost: 'localhost:1234' });
  assert.equal(destination.microsoft, false);
  assert.doesNotMatch(buildAnnouncement(['microphone'], destination), /Microsoft|cloud/);
});

test('LM Studio blocks Microsoft To Do routes at the server boundary', async t => {
  const call = await localServer(t);
  await call('POST', '/user/settings', { provider: 'lmstudio' });
  for (const [method, route, body] of [
    ['GET', '/msft/status'],
    ['POST', '/msft/start-auth', {}],
    ['POST', '/msft/create-tasks', { listId: 'synthetic', tasks: ['synthetic action'] }],
  ]) {
    assert.equal((await call(method, route, body)).status, 403, `${method} ${route}`);
  }
  assert.doesNotMatch(call.output(), CLOUD_CALL);
});

test('the address and model come from data/.env, ignoring comments; the environment wins', t => {
  const envFile = path.join(tempDataDir(t), '.env');
  fs.writeFileSync(envFile, '# LM_STUDIO_URL=http://10.0.0.9/v1\r\nLM_STUDIO_MODEL="file-model"\r\n');
  assert.deepEqual(readConfig({ env: {}, envFile }), { url: 'http://localhost:1234/v1', model: 'file-model' });
  fs.appendFileSync(envFile, 'LM_STUDIO_URL=http://10.0.0.5:1234/v1\r\n');
  assert.equal(readConfig({ env: {}, envFile }).url, 'http://10.0.0.5:1234/v1');
  assert.equal(readConfig({ env: { LM_STUDIO_MODEL: 'env-model' }, envFile }).model, 'env-model');
});

test('the server reads the LM Studio settings from the data folder', async t => {
  const fake = await fakeLmStudio(t);
  const dataDir = tempDataDir(t);
  fs.writeFileSync(path.join(dataDir, '.env'), `LM_STUDIO_URL=${fake.url}\nLM_STUDIO_MODEL=file-model\n`);
  const call = await localServer(t, { dataDir, env: {} });
  await call('POST', '/user/settings', { provider: 'lmstudio' });
  assert.equal((await call('POST', '/proxy', { messages: [{ role: 'user', content: 'x' }] })).status, 200);
  assert.equal(fake.requests[0].body.model, 'file-model');
});

test('Docker Compose defaults to the host and lets data/.env override them', () => {
  const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /env_file:\s+- \.\/docker-defaults\.env\s+- \.\/data\/\.env/);
  assert.doesNotMatch(compose, /LM_STUDIO_/); // an environment: entry would override data/.env
  assert.match(compose, /host\.docker\.internal:host-gateway/);
  const defaults = readConfig({ env: {}, envFile: path.join(ROOT, 'docker-defaults.env') });
  assert.deepEqual(defaults, { url: 'http://host.docker.internal:1234/v1', model: 'qwen/qwen3.8-27b' });
});

test('only loopback and private-network addresses count as local', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.65.254', '::1', 'fd00::1',
    '::ffff:192.168.1.1']) assert.equal(isPrivateAddress(address), true, address);
  for (const address of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '0.0.0.0', '2606:4700::1111',
    '::ffff:8.8.8.8', 'example.com']) assert.equal(isPrivateAddress(address), false, address);
});

test('a public address is refused before anything is sent', async () => {
  const messages = [{ role: 'user', content: 'synthetic prompt' }];
  const resolveTo = (...addresses) => (host, options, callback) =>
    callback(null, addresses.map(address => ({ address, family: 4 })));
  for (const client of [
    createLmStudioClient({ url: 'http://8.8.8.8:1234/v1', model: 'm' }),
    createLmStudioClient({ url: 'http://[2606:4700::1111]/v1', model: 'm' }),
    createLmStudioClient({ url: 'http://ai.example:1234/v1', model: 'm', resolve: resolveTo('8.8.8.8') }),
    createLmStudioClient({ url: 'http://ai.example/v1', model: 'm', resolve: resolveTo('10.0.0.1', '8.8.8.8') }),
  ]) await assert.rejects(client.complete({ messages }), /not on this computer or your private network/);
  await assert.rejects(createLmStudioClient({ url: 'file:///x', model: 'm' }).complete({ messages }),
    /not a valid http/);
});

test('a name that resolves to a private address is used, and a silent server times out', async t => {
  const fake = await fakeLmStudio(t);
  const { port } = new URL(fake.url);
  const resolve = (host, options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]);
  const client = createLmStudioClient({ url: `http://lmstudio.lan:${port}/v1`, model: 'm', resolve });
  assert.equal((await client.complete({ messages: [] })).content[0].text, 'local answer');

  const silent = http.createServer(() => {});
  await new Promise(done => silent.listen(0, '127.0.0.1', done));
  t.after(() => { silent.closeAllConnections(); silent.close(); });
  const slow = createLmStudioClient({
    url: `http://127.0.0.1:${silent.address().port}/v1`, model: 'm', timeoutMs: 100,
  });
  await assert.rejects(slow.complete({ messages: [] }), /^Error: LM Studio: the request timed out/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { startServer, tempDataDir, ROOT } = require('./fixtures/server-harness');
const { pdf, docx } = require('./fixtures/documents-files');
const { rankDocumentChunks } = require('../document-context');

async function register(server, email) {
  const result = await server.send('POST', '/auth/register', { body: { email, password: 'document-test-password' } });
  assert.equal(result.status, 200);
  return { cookie: result.headers['set-cookie'][0].split(';')[0] };
}

async function upload(server, headers, name, bytes) {
  try {
    return await server.send('POST', '/documents/upload', { headers, body: { name, data: bytes.toString('base64') } });
  } catch (error) {
    throw new Error(`${name}: ${error.message}\n${server.output()}`, { cause: error });
  }
}

// Execute the application's actual analysis function. Real local HTTP retrieves
// document passages and sends the resulting prompt through the fake provider.
async function analyze(server, headers, transcript) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const start = html.indexOf('async function maybeAnalyze()');
  const end = html.indexOf('\nfunction addCards(', start);
  assert.ok(start > 0 && end > start);
  let sentPrompt;
  const noOp = () => {};
  const context = vm.createContext({
    refineTurns: noOp, analysisRunning: false, mayShareMeetingText: () => true,
    transcript_final: transcript, lastSent: '', wordCount: value => value.split(/\s+/).length,
    dbg: noOp, setStatus: noOp, showThinking: noOp, removeThinking: noOp,
    extractEntities: noOp, projectMeeteor: () => undefined, noteMemory: noOp, attachCardSources: noOp, terseLevel: 2, speakerMode: 'consultant',
    _userSettings: {}, totalInputTokens: 0, totalOutputTokens: 0,
    document: { getElementById: () => ({ value: '' }), querySelectorAll: () => [] },
    addCards: noOp, showApiError: message => assert.fail(message),
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      if (url === '/proxy') sentPrompt = body;
      const result = await server.send(options.method || 'GET', url, { headers, body });
      assert.equal(result.status, 200, `${url}: ${JSON.stringify(result.body)}`);
      return { json: async () => result.body };
    },
  });
  // The page's own helper that tags and labels the excerpts, evaluated beside maybeAnalyze.
  const helperStart = html.indexOf('function documentContext(');
  const helperEnd = html.indexOf('\nfunction sourcesFromAnswer(', helperStart);
  assert.ok(helperStart > 0 && helperEnd > helperStart);
  await vm.runInContext(html.slice(helperStart, helperEnd) + '\n' + html.slice(start, end) + '\nmaybeAnalyze();', context);
  assert.ok(sentPrompt, 'analysis must call the AI provider');
  return sentPrompt;
}

test('real PDF, Word and text uploads are retrieved and included in meeting analysis', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t), env: { FAKE_REFINED: '[]' } });
  const cases = [
    ['pdf', pdf('Orbital budget is 4700 dollars. The launch owner is Dana.')],
    ['docx', docx('Orbital budget is 4700 dollars. The launch owner is Dana.')],
    ['txt', Buffer.from('Orbital budget is 4700 dollars. The launch owner is Dana.')],
  ];
  for (const [ext, bytes] of cases) {
    const headers = await register(server, `${ext}@documents.invalid`);
    const uploaded = await upload(server, headers, `Brief.${ext}`, bytes);
    assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
    assert.ok(uploaded.body.chunks >= 1);
    const docs = await server.send('GET', '/documents', { headers });
    assert.equal(docs.body.length, 1);
    assert.equal(docs.body[0].name, `Brief.${ext}`);
    const found = await server.send('POST', '/documents/search', { headers, body: { query: 'Orbital budget launch owner' } });
    assert.equal(found.status, 200);
    assert.equal(found.body.chunks[0].docName, `Brief.${ext}`);
    assert.match(found.body.chunks[0].text, /4700 dollars/);
    await server.send('POST', '/user/settings', { headers, body: { provider: 'openai', openaiKey: 'sk-document-test-only' } });
    const prompt = await analyze(server, headers,
      'Please discuss the Orbital budget and launch owner so that everyone understands the next steps for our meeting.');
    assert.match(prompt.system, /RELEVANT DOCUMENT EXCERPTS/);
    assert.ok(prompt.system.includes(`[Brief.${ext}]`));
    assert.match(prompt.system, /4700 dollars/);
  }
});

test('unreadable files explain the problem without consuming a trial upload', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const headers = await register(server, 'unreadable@documents.invalid');
  for (const ext of ['pdf', 'docx']) {
    const result = await upload(server, headers, `Broken.${ext}`, Buffer.from('not a document'));
    assert.equal(result.status, 400);
    assert.match(result.body.error, /could not read|readable|extraction failed/i);
  }
  const blank = await upload(server, headers, 'Blank.pdf', pdf());
  assert.equal(blank.status, 400);
  assert.match(blank.body.error, /no text|text layer/i);
  const unsupported = await upload(server, headers, 'Legacy.doc', Buffer.from('not a supported format'));
  assert.equal(unsupported.status, 400);
  assert.match(unsupported.body.error, /unsupported/i);
  assert.deepEqual((await server.send('GET', '/documents', { headers })).body, []);
  const uploaded = await upload(server, headers, 'Readable.txt', Buffer.from('Orbital launch checklist for the upcoming planning meeting.'));
  assert.equal(uploaded.status, 200);
});

test('document reads and deletion are isolated by account and owner deletion removes context', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const owner = await register(server, 'owner@documents.invalid');
  const stranger = await register(server, 'stranger@documents.invalid');
  const result = await upload(server, owner, 'Private.txt', Buffer.from('Confidential zephyr roadmap launch budget details for internal planning.'));
  assert.equal(result.status, 200);
  const id = result.body.id;
  assert.deepEqual((await server.send('GET', '/documents', { headers: stranger })).body, []);
  assert.deepEqual((await server.send('POST', '/documents/search', { headers: stranger, body: { query: 'zephyr roadmap' } })).body.chunks, []);
  assert.equal((await server.send('DELETE', `/documents/${id}`, { headers: stranger })).status, 404);
  const retained = await server.send('POST', '/documents/search', { headers: owner, body: { query: 'zephyr roadmap' } });
  assert.equal(retained.body.chunks.length, 1, 'foreign deletion must not remove document chunks');
  assert.equal((await server.send('DELETE', `/documents/${id}`, { headers: owner })).status, 200);
  assert.deepEqual((await server.send('GET', '/documents', { headers: owner })).body, []);
  assert.deepEqual((await server.send('POST', '/documents/search', { headers: owner, body: { query: 'zephyr roadmap' } })).body.chunks, []);
});

test('context retrieval supports semantic matches and useful keyword fallback when models are unavailable', () => {
  const rows = [
    ['Orbital budget belongs to Dana.', '[]', 'Budget.txt'],
    ['Spacecraft expenditures belong to Lee.', '[1,0]', 'Semantic.txt'],
    ['Unrelated cafeteria menu.', '[0,1]', 'Lunch.txt'],
  ];
  assert.equal(rankDocumentChunks(rows, 'orbital budget', [])[0].docName, 'Budget.txt');
  assert.equal(rankDocumentChunks(rows, 'project costs', [1, 0])[0].docName, 'Semantic.txt');
  assert.deepEqual(rankDocumentChunks(rows, 'ocean salinity', []), []);
  assert.deepEqual(rankDocumentChunks(rows, 'what is the', []), []);
});

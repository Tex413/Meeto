'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadSet, createClient, syncKnowledge, checkAnswers, main } = require('../scripts/kb-sync.js');
const localCheck = require('../scripts/kb-check-local.js');

const ROOT = path.join(__dirname, '..');
const KEY = 'synthetic-admin-key-for-tests-only';
const ENV = { AGENTA_URL: 'http://127.0.0.1:5999', AGENTA_ADMIN_KEY: KEY };
const noNetwork = async () => { throw new Error('unexpected network call'); };

// Follows Agenta's id rules: lineup/docs upserts by the given id and stores it unpublished; admin/articles creates on an empty id,
// updates a known id and answers 404 to an unknown one. `cite` picks the article id a reply cites.
function fakeAgenta({ tenants = [], articles = [], cite = () => [], closes = () => false } = {}) {
  const db = { tenants: [...tenants], articles: [...articles], cases: [] };
  const calls = [];
  let nextId = 0;
  const fetchFn = async (url, init) => {
    const route = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ route, method: init.method, headers: init.headers, redirect: init.redirect, body });
    const reply = (value, status = 200) => ({ ok: status < 300, status, json: async () => structuredClone(value) });
    if (route === '/api/admin/workspace') {
      return reply({ tenants: db.tenants.map((tenant) => ({ tenant })), articles: db.articles });
    }
    if (route === '/api/lineup/tenants') {
      db.tenants.push(body);
      return reply(body);
    }
    if (route === '/api/lineup/docs' || /^\/api\/lineup\/tenants\/[^/]+\/docs$/.test(route)) {
      for (const item of body.articles) {
        const saved = { ...item, tenantId: body.tenantId, product: body.product, version: body.version, sku: '', published: false };
        const index = db.articles.findIndex((a) => a.id === saved.id && a.tenantId === saved.tenantId);
        if (index < 0) db.articles.push(saved); else db.articles[index] = saved;
      }
      return reply({ articlesRegistered: body.articles.length });
    }
    if (route === '/api/admin/articles') {
      const index = db.articles.findIndex((a) => a.id === body.id && a.tenantId === body.tenantId);
      if (body.id && index < 0) return reply({ error: 'not found' }, 404);
      const saved = { ...body, id: body.id || `random-${nextId += 1}` };
      if (index < 0) db.articles.push(saved); else db.articles[index] = saved;
      return reply(saved);
    }
    if (route.endsWith('/cases')) {
      // Agenta's default new-case limit; its rate limiter answers with no body.
      if (db.cases.length >= 5) return reply(null, 429);
      db.cases.push([]);
      return reply({ id: String(db.cases.length - 1), token: 'case-token' });
    }
    const messages = db.cases[Number(route.split('/')[5])];
    if (route.endsWith('/context')) {
      messages.push({ role: 'system' });
      return reply({ success: true });
    }
    if (route.endsWith('/messages')) {
      if (messages.closed) return reply({ error: 'This case is closed.' }, 409);
      // Like Agenta, the sources depend on every question asked since the context was last set.
      messages.push({ role: 'user', text: body.text });
      const context = messages.slice(messages.findLastIndex((m) => m.role === 'system') + 1);
      const asked = context.filter((m) => m.role === 'user').map((m) => m.text);
      messages.push({ role: 'assistant', sources: cite(asked.join(' ')) });
      messages.closed = closes(body.text);
      return reply({ status: messages.closed ? 'unresolved_no_human_available' : 'open' });
    }
    return reply({ messages });
  };
  return { db, calls, fetchFn, client: createClient({ baseUrl: ENV.AGENTA_URL, adminKey: KEY, fetchFn }) };
}

const writes = (calls) => calls.filter((call) => call.method === 'POST');

test('the dry run loads every docs/kb article without contacting a server', async () => {
  const files = fs.readdirSync(path.join(ROOT, 'docs', 'kb'))
    .filter((name) => name.endsWith('.md') && name !== 'README.md').sort();
  const index = fs.readFileSync(path.join(ROOT, 'docs', 'kb', 'README.md'), 'utf8');
  const indexed = [...index.matchAll(/^- \[[^\]]+\]\(([a-z0-9-]+\.md)\)/gm)].map((match) => match[1]).sort();
  const set = loadSet();
  assert.deepEqual(set.errors, []);
  assert.deepEqual(set.articles.map((article) => `${article.stem}.md`), files);
  assert.deepEqual(files, indexed);

  const lines = [];
  assert.equal(await main([], { env: {}, fetchFn: noNetwork, log: (line) => lines.push(line) }), 0);
  assert.match(lines.join('\n'), new RegExp(`Loaded ${files.length} articles`));
  for (const article of set.articles) assert.ok(lines.includes(`  ${article.stem}: ${article.title}`));
});

test('the first sync creates the tenant and each article; a repeat sync writes nothing', async () => {
  const agenta = fakeAgenta();
  const set = loadSet();
  const first = await syncKnowledge({ client: agenta.client, set });
  assert.equal(first.tenantCreated, true);
  assert.equal(first.created, set.articles.length);
  assert.equal(agenta.db.articles.length, set.articles.length);
  assert.ok(agenta.db.articles.every((article) => article.published === true), 'every new article is published');

  const before = writes(agenta.calls).length;
  const repeat = await syncKnowledge({ client: agenta.client, set });
  assert.deepEqual(
    [repeat.tenantCreated, repeat.created, repeat.updated, repeat.unchanged],
    [false, 0, 0, set.articles.length],
  );
  assert.equal(writes(agenta.calls).length, before);
  assert.equal(agenta.db.articles.length, set.articles.length);
  assert.equal(agenta.db.tenants.length, 1);
  assert.deepEqual(repeat.ids, first.ids);
});

test('a changed or retitled file updates its article in place', async () => {
  const agenta = fakeAgenta();
  const set = loadSet();
  await syncKnowledge({ client: agenta.client, set });
  set.articles[0] = { ...set.articles[0], title: 'A new title', body: `${set.articles[0].body}\nMore.` };
  const result = await syncKnowledge({ client: agenta.client, set });
  assert.deepEqual([result.created, result.updated], [0, 1]);
  assert.equal(agenta.db.articles.length, set.articles.length);
  assert.equal(agenta.db.articles.find((a) => a.id === result.ids[set.articles[0].stem]).title, 'A new title');
});

test('hand-added articles keep their ids, SKU and source link; the tenant is not reset', async () => {
  const set = loadSet();
  const [first] = set.articles;
  const agenta = fakeAgenta({
    tenants: [{ id: 'abc123', name: 'MinutesBoss', inferenceMode: 'local_first' }],
    articles: [
      {
        id: 'hand-1', tenantId: 'abc123', title: first.title, product: 'MinutesBoss', version: '2.1.0', body: 'old',
        published: true, tags: [], sku: 'SKU-1', sourceUrl: 'https://example.com/help',
      },
      { id: 'old-1', tenantId: 'abc123', title: 'Retired page', product: 'MinutesBoss', published: true },
      { id: 'other-1', tenantId: 'someone-else', title: first.title, product: 'MinutesBoss', published: true },
    ],
  });
  const result = await syncKnowledge({ client: agenta.client, set });
  assert.equal(result.tenantId, 'abc123');
  assert.equal(agenta.calls.some((call) => call.route === '/api/lineup/tenants'), false);
  assert.equal(result.ids[first.stem], 'hand-1');
  const saved = agenta.db.articles.find((a) => a.id === 'hand-1');
  assert.deepEqual([saved.sku, saved.sourceUrl, saved.body], ['SKU-1', 'https://example.com/help', first.body]);
  assert.equal(agenta.db.articles.filter((a) => a.tenantId === 'abc123' && a.title === first.title).length, 1);
  assert.deepEqual(result.stale, ['Retired page']);
  assert.equal(agenta.db.articles.find((a) => a.id === 'other-1').body, undefined);
});

test('an ambiguous title match stops the sync before any article is written', async () => {
  const set = loadSet();
  const title = set.articles.at(-1).title;
  const copy = { tenantId: 'minutesboss', title, product: 'MinutesBoss', published: true };
  const agenta = fakeAgenta({
    tenants: [{ id: 'minutesboss', name: 'MinutesBoss' }],
    articles: [{ ...copy, id: 'a' }, { ...copy, id: 'b' }],
  });
  await assert.rejects(syncKnowledge({ client: agenta.client, set }), /2 tenant articles are titled/);
  assert.equal(writes(agenta.calls).length, 0);
});

test('--apply passes only when every reply cites the expected article, and keeps the key off public routes', async () => {
  const set = loadSet();
  const expected = new Map(set.manifest.answerChecks.map((c) => [c.question, `minutesboss-${c.expectArticle}`]));
  const good = fakeAgenta({ cite: (question) => [expected.get(question)] });
  const lines = [];
  const log = (line) => lines.push(line);
  assert.equal(await main(['--apply'], { env: ENV, fetchFn: good.fetchFn, log }), 0);
  assert.match(lines.at(-1), new RegExp(`${expected.size}/${expected.size} passed`));
  for (const call of good.calls) {
    assert.equal(call.headers['X-Agenta-Admin-Key'], call.route.startsWith('/api/public/') ? undefined : KEY);
    assert.equal(call.redirect, 'error');
  }
  assert.equal(lines.join('\n').includes(KEY), false);

  const bad = fakeAgenta({ cite: () => ['minutesboss-getting-started'] });
  assert.equal(await main(['--apply'], { env: ENV, fetchFn: bad.fetchFn, log }), 1);
  const synced = await syncKnowledge({ client: bad.client, set });
  const checks = await checkAnswers({ client: bad.client, set, tenantId: synced.tenantId, ids: synced.ids });
  assert.deepEqual(checks.filter((c) => c.ok).map((c) => c.expectArticle), ['getting-started']);
});

test('--apply is refused without a URL and key, and never sends the key over remote http', async () => {
  const log = () => {};
  assert.equal(await main(['--apply'], { env: {}, fetchFn: noNetwork, log }), 2);
  assert.equal(await main(['--aply'], { env: ENV, fetchFn: noNetwork, log }), 2);
  const env = { ...ENV, AGENTA_URL: 'http://sulenna.example.com' };
  await assert.rejects(main(['--apply'], { env, fetchFn: noNetwork, log }), /must be https/);
});

test('a rejected request reports the route and status', async () => {
  const fetchFn = async () => ({ ok: false, status: 401, json: async () => ({ error: 'Sign in to continue.' }) });
  await assert.rejects(main(['--apply'], { env: ENV, fetchFn, log: () => {} }), /workspace failed \(401\): Sign in/);
});

test('the local check passes a good tenant and fails one where a repeat sync writes again', async (t) => {
  const set = loadSet();
  const expected = new Map(set.manifest.answerChecks.map((c) => [c.question, `minutesboss-${c.expectArticle}`]));
  const cite = (question) => [expected.get(question)];
  const verify = (fetchFn) => {
    const work = fs.mkdtempSync(path.join(testTempRoot(), 'kb-check-test-'));
    t.after(() => fs.rmSync(work, { recursive: true, force: true }));
    return localCheck.verifyTenant({ baseUrl: ENV.AGENTA_URL, adminKey: KEY, work, fetchFn, log: () => {} });
  };
  const good = fakeAgenta({ cite });
  await verify(good.fetchFn);
  assert.equal(good.db.articles.length, set.articles.length);

  // A server that hands back stored articles differently makes every article look changed.
  const lossy = fakeAgenta({ cite });
  await assert.rejects(verify(async (url, init) => {
    const response = await lossy.fetchFn(url, init);
    if (new URL(url).pathname !== '/api/admin/workspace') return response;
    const data = await response.json();
    return { ...response, json: async () => ({ ...data, articles: data.articles.map((a) => ({ ...a, tags: [] })) }) };
  }), /Repeat sync: expected 0 created, 0 updated/);

  await assert.rejects(verify(fakeAgenta().fetchFn), /First load: the sync exited with code 1/);
});

test('the throwaway server ignores inherited settings; the local check needs an Agenta checkout', async () => {
  const env = localCheck.serverEnv(
    { PATH: 'p', AGENTA_PG_CONN: 'live', AGENTA_MODE: 'production', ASPNETCORE_URLS: 'http://0.0.0.0:80' },
    { baseUrl: ENV.AGENTA_URL, dataDir: 'temp-data', adminKey: KEY },
  );
  assert.deepEqual(
    [env.PATH, env.AGENTA_PG_CONN, env.AGENTA_MODE, env.ASPNETCORE_URLS],
    ['p', undefined, undefined, undefined],
  );
  assert.equal(env.AGENTA_NEW_CASES_PER_IP_PER_HOUR, '100');
  assert.deepEqual([env.AGENTA_URL, env.AGENTA_DATA_DIR, env.AGENTA_ADMIN_KEY], [ENV.AGENTA_URL, 'temp-data', KEY]);
  assert.equal(await localCheck.main([], { env: {}, log: () => {} }), 2);
});

test('bad tenant settings, a bad article or a failing offline answer check fail the dry run', async (t) => {
  const root = fs.mkdtempSync(path.join(testTempRoot(), 'kb-sync-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', path.join('docs', 'kb')]) {
    fs.cpSync(path.join(ROOT, folder), path.join(root, folder), { recursive: true });
  }
  const edit = (file, change) => {
    const target = path.join(root, file);
    fs.writeFileSync(target, change(fs.readFileSync(target, 'utf8')));
  };
  edit('config/tenant.sulenna.json', (text) => text.replace('"automated_only"', '"staffed"'));
  // Agenta refuses to create a tenant whose accent colour is too light for white button text.
  edit('config/tenant.sulenna.json', (text) => text.replace('"#2563eb"', '"#3b82f6"'));
  edit('config/sulenna-sync.json', (text) => text.replace('"getting-started" }', '"history" }'));
  fs.writeFileSync(path.join(root, 'docs', 'kb', 'broken.md'), 'no front matter');

  const lines = [];
  assert.equal(await main([], { root, env: {}, fetchFn: noNetwork, log: (line) => lines.push(line) }), 1);
  const output = lines.join('\n');
  assert.match(output, /supportMode must be automated_only/);
  assert.match(output, /accentColor needs a contrast of at least 4\.5:1/);
  assert.match(output, /broken: missing front matter/);
  assert.match(output, /expects history, ranked first: getting-started/);
});

const SERVICE_KEY = 'synthetic-service-key-for-tests-only';
const STAGE_ENV = { AGENTA_URL: 'https://sulenna.example.com', AGENTA_SERVICE_KEY: SERVICE_KEY };
const kbStems = () => fs.readdirSync(path.join(ROOT, 'docs', 'kb'))
  .filter((name) => name.endsWith('.md') && name !== 'README.md').map((name) => name.slice(0, -3)).sort();

test('--stage sends every article with only the service key; a repeat reuses the ids', async () => {
  const agenta = fakeAgenta();
  const lines = [];
  const env = { ...STAGE_ENV, AGENTA_ADMIN_KEY: KEY };
  assert.equal(await main(['--stage'], { env, fetchFn: agenta.fetchFn, log: (line) => lines.push(line) }), 0);
  for (const call of agenta.calls) {
    assert.deepEqual([call.method, call.route, call.redirect], ['POST', '/api/lineup/tenants/minutesboss/docs', 'error']);
    assert.equal(call.headers['X-Agenta-Service-Key'], SERVICE_KEY);
    assert.equal(call.headers['X-Agenta-Admin-Key'], undefined);
  }
  const first = agenta.calls.flatMap((call) => call.body.articles.map((article) => article.id));
  assert.deepEqual([...first].sort(), kbStems().map((stem) => `minutesboss-${stem}`));
  assert.ok(lines.includes(`Staged ${first.length} articles for tenant minutesboss.`));
  assert.match(lines.at(-1), /operator must now approve the articles in the Sulenna console/);
  assert.equal(lines.join('\n').includes(SERVICE_KEY), false);

  const sentBefore = agenta.calls.length;
  assert.equal(await main(['--stage'], { env: STAGE_ENV, fetchFn: agenta.fetchFn, log: () => {} }), 0);
  const repeat = agenta.calls.slice(sentBefore).flatMap((call) => call.body.articles.map((article) => article.id));
  assert.deepEqual(repeat, first);
  assert.equal(agenta.db.articles.length, first.length);
});

test('--stage splits a large help set so each request stays under Agenta\'s body limit', async (t) => {
  const root = fs.mkdtempSync(path.join(testTempRoot(), 'kb-stage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', path.join('docs', 'kb')]) {
    fs.cpSync(path.join(ROOT, folder), path.join(root, folder), { recursive: true });
  }
  // Three bytes a character, so a split that counts characters instead of bytes goes over.
  for (const stem of kbStems().slice(0, 10)) {
    fs.appendFileSync(path.join(root, 'docs', 'kb', `${stem}.md`), `\n${'€'.repeat(4000)}\n`);
  }
  const agenta = fakeAgenta();
  const lines = [];
  const log = (line) => lines.push(line);
  assert.equal(await main(['--stage'], { root, env: STAGE_ENV, fetchFn: agenta.fetchFn, log }), 0);

  assert.ok(agenta.calls.length > 1);
  // Kestrel's MaxRequestBodySize in Agenta's Program.cs.
  for (const call of agenta.calls) assert.ok(Buffer.byteLength(JSON.stringify(call.body)) <= 100_000);
  const sent = agenta.calls.flatMap((call) => call.body.articles.map((article) => article.id));
  assert.deepEqual(sent.sort(), kbStems().map((stem) => `minutesboss-${stem}`));
  assert.ok(lines.includes(`Staged ${sent.length} articles for tenant minutesboss.`));
});

test('a rejected or unknown-tenant stage names the tenant and never shows the key', async () => {
  // The server echoes the key, to show it is not passed on.
  const answer = (status) => async () => ({ ok: false, status, json: async () => ({ error: `bad ${SERVICE_KEY}` }) });
  const failure = async (fetchFn, env = STAGE_ENV) => {
    const error = await main(['--stage'], { env, fetchFn, log: () => {} })
      .then(() => assert.fail('expected a failure'), (thrown) => thrown);
    assert.equal(error.message.includes(SERVICE_KEY), false);
    return error.message;
  };
  for (const status of [401, 403]) {
    assert.match(await failure(answer(status)), /^service key rejected for tenant minutesboss/);
  }
  assert.match(await failure(answer(404)), /tenant minutesboss was not found/);
  assert.match(await failure(answer(500)), /failed \(500\): bad \[key\]/);
  // Real fetch rejects this header value before connecting and quotes it in the error.
  const env = { AGENTA_URL: 'http://127.0.0.1:9', AGENTA_SERVICE_KEY: `${SERVICE_KEY}\nsecond-line` };
  assert.match(await failure(undefined, env), /could not be reached/);
});

test('--stage is refused without a key, with a second mode or over remote http', async () => {
  const log = () => {};
  const stage = (env) => main(['--stage'], { env, fetchFn: noNetwork, log });
  assert.equal(await stage({ AGENTA_URL: STAGE_ENV.AGENTA_URL, AGENTA_ADMIN_KEY: KEY }), 2);
  assert.equal(await main(['--stage', '--apply'], { env: STAGE_ENV, fetchFn: noNetwork, log }), 2);
  await assert.rejects(stage({ ...STAGE_ENV, AGENTA_URL: 'http://sulenna.example.com' }), /must be https/);
});

test('--verify sends no key and lists each question that cites the wrong article', async () => {
  const { answerChecks } = loadSet().manifest;
  const expected = new Map(answerChecks.map((c) => [c.question, `minutesboss-${c.expectArticle}`]));
  const lines = [];
  const log = (line) => lines.push(line);
  const good = fakeAgenta({ cite: (question) => [expected.get(question)] });
  const keys = { ...STAGE_ENV, AGENTA_ADMIN_KEY: KEY };
  assert.equal(await main(['--verify'], { env: keys, fetchFn: good.fetchFn, log }), 0);
  assert.equal(good.db.cases.length, 1);
  for (const call of good.calls) {
    assert.ok(call.route.startsWith('/api/public/minutesboss/cases'));
    assert.equal(call.headers['X-Agenta-Admin-Key'], undefined);
    assert.equal(call.headers['X-Agenta-Service-Key'], undefined);
  }

  const wrong = answerChecks[1].question;
  const bad = fakeAgenta({ cite: (q) => [q === wrong ? 'minutesboss-history' : expected.get(q)] });
  lines.length = 0;
  const env = { AGENTA_URL: STAGE_ENV.AGENTA_URL };
  assert.equal(await main(['--verify'], { env, fetchFn: bad.fetchFn, log }), 1);
  const failed = lines.filter((line) => line.startsWith('FAIL'));
  assert.equal(failed.length, 1);
  assert.ok(failed[0].includes(wrong));
});

test('answer checks past one case\'s message limit, or after a closed case, open another', async () => {
  const set = loadSet();
  const [first] = set.manifest.answerChecks;
  const answerChecks = Array.from({ length: 45 }, (_, n) => ({ ...first, question: `${first.question} ${n}` }));
  const many = { ...set, manifest: { ...set.manifest, answerChecks } };
  const run = async (agenta) => {
    const checks = await checkAnswers({ client: agenta.client, set: many, tenantId: 'meeteor', ids: {} });
    assert.equal(checks.length, answerChecks.length);
    return agenta.db.cases.map((messages) => messages.filter((m) => m.role === 'user').length);
  };
  assert.deepEqual(await run(fakeAgenta()), [20, 20, 5]);
  assert.deepEqual(await run(fakeAgenta({ closes: (text) => text.endsWith(' 2') })), [3, 20, 20, 2]);
});

test('a 429 says how long to wait: an hour for a new case, a minute otherwise', async () => {
  const env = { AGENTA_URL: STAGE_ENV.AGENTA_URL };
  const answer = (body) => async () => ({ ok: false, status: 429, json: async () => body });
  const verify = (fetchFn) => main(['--verify'], { env, fetchFn, log: () => {} });
  await assert.rejects(verify(answer(null)), /cases failed \(429\): no detail \(new-case rate limit: wait an hour/);
  await assert.rejects(verify(answer({ error: 'Daily limit.' })), /Daily limit\.$/);
  await assert.rejects(
    main(['--apply'], { env: ENV, fetchFn: answer(null), log: () => {} }),
    /workspace failed \(429\).*wait a minute/,
  );
});

function testTempRoot() {
  const root = path.join(__dirname, '..', 'data', 'test-tmp');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

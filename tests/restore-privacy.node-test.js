'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { buildAccount, download, restore } = require('./fixtures/backup');

test('restoring needs no AI key or consent, sends nothing to a provider and writes no meeting text to the log', async t => {
  const app = await server(t);
  const mine = await buildAccount(app);
  const file = await download(app, mine.cookie);
  const target = await server(t);
  const cookie = await target.register('keyless@example.invalid');   // no AI key saved, no consent given
  const r = await restore(target, cookie, file);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(target.sentToProvider().length, 0, 'nothing went to the AI provider');
  const output = target.output();
  assert.doesNotMatch(output, /release plan|Release review|Alex|hiring|Price list|Launch notes/, 'no meeting text in the log');
  const logFile = path.join(target.dataDir, 'meeteor.log');
  const logs = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  assert.doesNotMatch(logs, /release plan|Release review|Alex|hiring|Price list/);
  assert.equal((await target.request('GET', '/meetings', undefined, cookie)).body.length, 3);
});

test('a refused file does not log its contents either', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await restore(app, cookie, '{"format":"meeteor-all-my-data","version":2,"meetings":[{"title":"Secret salary talk","started_at":"nope","transcript":"classified words"}]}');
  assert.doesNotMatch(app.output(), /Secret salary talk|classified words/);
});

test('restore is refused when nobody is signed in', async t => {
  const app = await server(t);
  const file = JSON.stringify({ format: 'meeteor-all-my-data', version: 2, meeting_count: 0, meetings: [], projects: [] });
  const r = await restore(app, undefined, file);
  assert.equal(r.status, 401);
  const bad = await restore(app, 'meeteor_session=not-a-real-session', file);
  assert.equal(bad.status, 401);
});

test('the restore code makes no network calls and never reaches the provider functions', () => {
  const root = path.join(__dirname, '..');
  const own = fs.readFileSync(path.join(root, 'restore-backup.js'), 'utf8');
  assert.doesNotMatch(own, /require\('(https?|net|child_process)'\)|fetch\(/);
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const route = server.slice(server.indexOf("url === '/restore'"), server.indexOf("url === '/export/csv'"));
  assert.ok(route.length > 500);
  assert.doesNotMatch(route, /llmComplete|completeWithUserKey|proxyOpenAI|proxyAnthropic|httpsGet|fetch\(|consents\.|log\([^)]*(transcript|title|body)/);
});

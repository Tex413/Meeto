'use strict';

// The briefing routes on the real server.js, with synthetic meetings and no outbound calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

const JSON_TYPE = { 'content-type': 'application/json' };

async function account(app, email) {
  const res = await app.send('POST', '/auth/register', { headers: JSON_TYPE, body: { email, password: 'synthetic-pass' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  const call = (method, url, body) => app.send(method, url, { headers: { ...JSON_TYPE, cookie }, body });
  return { cookie, call };
}

async function seed(me, { title = 'Release review', todos = [{ id: 'a', text: 'Send release notes', done: false, owner: 'Sam', due: '2020-01-01' }] } = {}) {
  const { body: { id } } = await me.call('POST', '/meeting/start', { title });
  await me.call('POST', '/meeting/end', { id, transcript: 'Synthetic transcript.', wordCount: 2 });
  await me.call('POST', '/meeting/todos', { id, todos: JSON.stringify(todos) });
  return id;
}

const say = async (me, sessionId, text) => {
  const res = await me.call('POST', '/briefing/turn', { sessionId, text });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const begin = async (me, kind = 'daily') => {
  const res = await me.call('POST', '/briefing/start', { kind });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const storedTodos = async (me, id) => JSON.parse((await me.call('GET', '/meeting/' + id)).body.meeting.todos);

test('nothing is saved or changed until it is confirmed, and confirmed items persist across a restart', async t => {
  const dataDir = tempDataDir(t);
  let app = await startServer(t, { dataDir });
  let me = await account(app, 'one@example.invalid');
  const meetingId = await seed(me);
  const { sessionId, facts } = await begin(me);
  assert.equal(facts.open.length, 1);

  const asked = await say(me, sessionId, 'add an action item: book the room for Jamie tomorrow');
  assert.equal(asked.pending.type, 'action');
  assert.deepEqual(asked.recap.actions, []);
  const moved = await say(me, sessionId, 'what is overdue?');
  assert.match(moved.reply, /^I did not save the last request\./);
  assert.equal((await say(me, sessionId, 'yes')).reply, 'There is nothing waiting to be confirmed.');

  await say(me, sessionId, 'add an action item: book the room for Jamie tomorrow');
  assert.equal((await say(me, sessionId, 'yes')).recap.actions[0].text, 'book the room');
  await say(me, sessionId, 'decision: ship on Tuesday');
  await say(me, sessionId, 'yes');
  await say(me, sessionId, 'schedule the next briefing on 2027-01-04 at 10');
  assert.equal((await say(me, sessionId, 'yes')).recap.nextAt, '2027-01-04T10:00');

  // Marking done writes to the meeting, so it too waits for the confirmation.
  await say(me, sessionId, "what are Sam's items?");
  const done = await say(me, sessionId, 'mark it done');
  assert.equal(done.pending.type, 'done');
  assert.equal((await storedTodos(me, meetingId))[0].done, false);
  const stale = await me.call('POST', '/briefing/turn', { sessionId, confirm: 'not-the-pending-one', accept: true });
  assert.equal(stale.status, 409);
  const confirmed = await me.call('POST', '/briefing/turn', { sessionId, confirm: done.pending.id, accept: true });
  assert.equal(confirmed.body.reply, 'Marked done.');
  assert.equal((await storedTodos(me, meetingId))[0].done, true);

  const ended = await me.call('POST', '/briefing/end', { sessionId });
  assert.match(ended.body.text, /Decisions: ship on Tuesday\. Action items: book the room \(owner: Jamie, due: \d{4}-\d\d-\d\d\)\./);
  assert.match(ended.body.text, /Marked done: Send release notes\. Next briefing: 2027-01-04 at 10:00\./);
  assert.equal((await me.call('POST', '/briefing/turn', { sessionId, text: 'hello' })).status, 409);

  await app.stop();
  app = await startServer(t, { dataDir });
  const login = await app.send('POST', '/auth/login', { headers: JSON_TYPE, body: { email: 'one@example.invalid', password: 'synthetic-pass' } });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  me = { call: (method, url, body) => app.send(method, url, { headers: { ...JSON_TYPE, cookie }, body }) };
  const next = await begin(me);
  assert.match(next.lines.join(' '), /Last time, on .*, you recorded 1 decision and 1 action item\./);
  assert.ok(next.facts.open.some(item => item.text === 'book the room' && item.owner === 'Jamie'));
  assert.match((await say(me, next.sessionId, 'what did we decide?')).reply, /ship on Tuesday, from your daily briefing/);
  assert.equal((await me.call('GET', '/briefing/overview')).body.nextAt, '2027-01-04T10:00');
  assert.doesNotMatch(app.output(), /book the room|ship on Tuesday|outbound/, 'nothing logged or sent outward');
});

test('one account cannot read, speak in, export or delete another\'s briefing', async t => {
  const app = await startServer(t, { dataDir: tempDataDir(t) });
  const owner = await account(app, 'owner@example.invalid');
  const other = await account(app, 'other@example.invalid');
  await seed(owner, { title: 'Private synthetic meeting' });
  const { sessionId } = await begin(owner);
  const mine = await begin(other);
  assert.deepEqual([mine.facts.meetings, mine.facts.open], [[], []]);
  for (const [url, body] of [['/briefing/turn', { sessionId, text: 'open items' }], ['/briefing/end', { sessionId }],
    ['/briefing/delete', { sessionId }], ['/briefing/consent', { sessionId, confirmer: 'X', everyoneAgreed: true }]]) {
    assert.equal((await other.call('POST', url, body)).status, 404, url);
  }
  assert.doesNotMatch(JSON.stringify((await other.call('GET', '/briefing/export')).body), /Private synthetic/);
  assert.match(JSON.stringify((await owner.call('GET', '/briefing/export')).body), /Private synthetic/);
  await other.call('POST', '/briefing/delete', { all: true });
  assert.equal((await owner.call('GET', '/briefing/overview')).body.history.length, 1);

  assert.equal((await app.send('GET', '/briefing')).status, 302);
  assert.equal((await app.send('GET', '/briefing/overview')).status, 401);
  const forged = await app.send('POST', '/briefing/delete', { headers: { cookie: owner.cookie, 'content-type': 'text/plain' }, body: '{"all":true}' });
  assert.equal(forged.status, 415);
  assert.equal((await owner.call('POST', '/briefing/start', { kind: 'hourly' })).status, 400);
  assert.equal((await owner.call('POST', '/briefing/start', { kind: 'daily', projectId: 999 })).status, 404);
});

test('audio is transcribed only under the briefing\'s own live consent', async t => {
  const app = await startServer(t, { dataDir: tempDataDir(t), env: { FAKE_TRANSCRIPT: 'which items are open' } });
  const me = await account(app, 'mic@example.invalid');
  const { sessionId } = await begin(me);
  const audio = Buffer.from(new Float32Array(1600).buffer).toString('base64');
  const send = consentId => me.call('POST', '/transcribe', { source: 'briefing', sessionId, consentId, audio });
  assert.equal((await send('')).status, 403);
  assert.equal((await me.call('POST', '/briefing/consent', { sessionId, confirmer: 'Host' })).status, 400);
  const { body: { consentId } } = await me.call('POST', '/briefing/consent', { sessionId, confirmer: 'Host', everyoneAgreed: true });
  assert.equal((await send('wrong')).status, 403);
  assert.equal((await send(consentId)).body.text, 'which items are open');
  await me.call('POST', '/briefing/consent/withdraw', { sessionId });
  assert.equal((await send(consentId)).status, 403);
  const second = (await me.call('POST', '/briefing/consent', { sessionId, confirmer: 'Host', everyoneAgreed: true })).body.consentId;
  await me.call('POST', '/briefing/end', { sessionId });
  assert.equal((await send(second)).status, 403);
});

test('history can be turned off, and deleting a meeting removes what was said about it', async t => {
  const app = await startServer(t, { dataDir: tempDataDir(t) });
  const me = await account(app, 'data@example.invalid');
  const meetingId = await seed(me, { title: 'Doomed synthetic meeting' });
  const { sessionId } = await begin(me);
  await say(me, sessionId, 'decision: keep this one');
  await say(me, sessionId, 'yes');
  assert.match(JSON.stringify((await me.call('GET', '/briefing/export')).body), /Doomed synthetic meeting/);
  assert.equal((await me.call('DELETE', '/meeting/' + meetingId)).status, 200);
  const exported = JSON.stringify((await me.call('GET', '/briefing/export')).body);
  assert.doesNotMatch(exported, /Doomed synthetic meeting|Send release notes/);
  assert.match(exported, /keep this one/);

  await me.call('POST', '/briefing/delete', { all: true });
  await me.call('POST', '/briefing/settings', { keepHistory: false });
  const unkept = await begin(me);
  assert.equal((await me.call('POST', '/briefing/end', { sessionId: unkept.sessionId })).body.kept, false);
  assert.deepEqual((await me.call('GET', '/briefing/export')).body.briefings, []);
});

test('withdrawing or ending while the local AI is still answering stays that way', async t => {
  let asked;
  let reply;
  const lm = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      reply = () => res.end(JSON.stringify({ choices: [{ message: { content: 'The records do not say.' } }] }));
      asked();
    });
  });
  await new Promise(resolve => lm.listen(0, '127.0.0.1', resolve));
  t.after(() => lm.close());
  const app = await startServer(t, {
    dataDir: tempDataDir(t), env: { LM_STUDIO_URL: `http://127.0.0.1:${lm.address().port}/v1` },
  });
  const me = await account(app, 'slow@example.invalid');
  await me.call('POST', '/user/settings', { provider: 'lmstudio' });
  await me.call('POST', '/briefing/settings', { useLocalAi: true });
  const { sessionId } = await begin(me);
  const { body: { consentId } } = await me.call('POST', '/briefing/consent', { sessionId, confirmer: 'Host', everyoneAgreed: true });
  const askSlowly = async () => {
    const reached = new Promise(resolve => { asked = resolve; });
    const turn = me.call('POST', '/briefing/turn', { sessionId, text: 'how should we prioritise this?' });
    await reached;
    return { turn };
  };

  const first = await askSlowly();
  await me.call('POST', '/briefing/consent/withdraw', { sessionId });
  reply();
  assert.equal((await first.turn).status, 200);
  const audio = Buffer.from(new Float32Array(1600).buffer).toString('base64');
  const heard = await me.call('POST', '/transcribe', { source: 'briefing', sessionId, consentId, audio });
  assert.equal(heard.status, 403, 'the withdrawal survives the slow answer');

  const second = await askSlowly();
  await me.call('POST', '/briefing/end', { sessionId });
  reply();
  assert.equal((await second.turn).status, 409);
  assert.ok((await me.call('GET', '/briefing/export')).body.briefings[0].ended_at, 'the briefing stays ended');
});

test('free-form questions reach only LM Studio, only when chosen, and invented figures are dropped', async t => {
  const asked = [];
  let answer = 'The release review has one open item.';
  const lm = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      asked.push(JSON.parse(body));
      res.end(JSON.stringify({ choices: [{ message: { content: answer } }] }));
    });
  });
  await new Promise(resolve => lm.listen(0, '127.0.0.1', resolve));
  t.after(() => lm.close());
  const app = await startServer(t, {
    dataDir: tempDataDir(t), env: { LM_STUDIO_URL: `http://127.0.0.1:${lm.address().port}/v1` },
  });
  const me = await account(app, 'local@example.invalid');
  await seed(me);
  const { sessionId } = await begin(me);
  const question = 'how should we prioritise this?';
  assert.match((await say(me, sessionId, question)).reply, /^I can answer about/);
  await me.call('POST', '/briefing/settings', { useLocalAi: true });
  assert.match((await say(me, sessionId, question)).reply, /^I can answer about/, 'a cloud provider is never used');
  assert.equal(asked.length, 0);

  await me.call('POST', '/user/settings', { provider: 'lmstudio' });
  assert.match((await say(me, sessionId, question)).reply, /one open item\. \(Local AI, from records as of /);
  assert.match(asked[0].messages.at(-1).content, /Send release notes[\s\S]*QUESTION: how should we prioritise this\?/);
  answer = 'You will lose 4821 dollars.';
  assert.match((await say(me, sessionId, question)).reply, /figure that is not in your records/);
  assert.doesNotMatch(app.output(), /outbound/);
});

test('only the three Avatomic files are served, and only from a folder that holds them all', async t => {
  const files = ['avatomic.js', 'avatomic.wasm', 'robot.avpack'];
  const folder = tempDataDir(t);
  for (const name of [...files, 'private.txt']) fs.writeFileSync(path.join(folder, name), name);
  const status = async (app, name) => (await app.send('GET', '/vendor/avatomic/' + name)).status;

  const without = await startServer(t, { dataDir: tempDataDir(t), env: { AVATOMIC_DIR: '' } });
  assert.equal(await status(without, 'avatomic.js'), 404);
  const me = await account(without, 'plain@example.invalid');
  assert.equal((await me.call('GET', '/briefing/overview')).body.character, false);

  const withFiles = await startServer(t, { dataDir: tempDataDir(t), env: { AVATOMIC_DIR: folder } });
  for (const name of files) assert.equal(await status(withFiles, name), 200);
  for (const name of ['private.txt', '..%2Fserver.js', '']) assert.notEqual(await status(withFiles, name), 200);
  const other = await account(withFiles, 'drawn@example.invalid');
  assert.equal((await other.call('GET', '/briefing/overview')).body.character, true);

  fs.rmSync(path.join(folder, 'robot.avpack'));
  assert.equal((await other.call('GET', '/briefing/overview')).body.character, false);
});

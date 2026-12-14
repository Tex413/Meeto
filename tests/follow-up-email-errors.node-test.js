'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

const TODOS = [{ id: 1, text: 'Send the release notes', done: false, owner: 'Alex', due: '2026-12-18' }];

async function attempt(app, cookie, id) {
  const res = await app.request('POST', `/meeting/${id}/follow-up-email`, undefined, cookie);
  assert.ok(res.body.message, 'a plain message is always given');
  assert.doesNotMatch(JSON.stringify(res.body), /sk-flow|stack|at .*\.js/i);
  assert.ok(res.body.fallback, 'a draft built without AI is still offered');
  assert.equal(res.body.fallback.ai, false);
  assert.match(res.body.fallback.body, /- Send the release notes \(owner: Alex, due: 2026-12-18\)/);
  assert.match(res.body.fallback.subject, /Release review/);
  assert.match(res.body.message, /without AI/);
  return res;
}

test('without a saved key the customer is told to add one and still gets a local draft', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: TODOS });
  const res = await attempt(app, cookie, meetingId);
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'no_ai_key');
  assert.match(res.body.message, /Settings/);
  assert.deepEqual(app.sentToProvider(), []);
});

test('a rejected key, an outage and an unusable AI reply each say what to do and offer the local draft', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { todos: TODOS });
  await useKey(app, cookie, 'openai', 'sk-flow-wrong');
  const bad = await attempt(app, cookie, meetingId);
  assert.equal(bad.body.error, 'invalid_ai_key');
  assert.match(bad.body.message, /rejected your API key.*Settings/);
  await useKey(app, cookie, 'openai', 'sk-flow-down');
  const down = await attempt(app, cookie, meetingId);
  assert.equal(down.status, 502);
  assert.match(down.body.message, /overloaded.*Try again/i);
  await useKey(app, cookie, 'openai', 'sk-flow-garbage');
  const garbage = await attempt(app, cookie, meetingId);
  assert.equal(garbage.status, 502);
  assert.equal(garbage.body.error, 'draft_unreadable');
});

test('the AI is sent only the saved recap, decisions and open to-dos', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { todos: TODOS });
  await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie);
  const before = app.sentToProvider().length;
  assert.equal((await app.request('POST', `/meeting/${meetingId}/follow-up-email`, undefined, cookie)).status, 200);
  const sent = app.sentToProvider().slice(before).join('\n');
  assert.match(sent, /Recap: The team reviewed the release plan/);
  assert.match(sent, /Send the release notes \(owner: Alex, due: 2026-12-18\)/);
  assert.doesNotMatch(sent, /Transcript|Jamie will schedule the customer review/);
});

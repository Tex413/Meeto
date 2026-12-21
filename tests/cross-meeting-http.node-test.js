'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

test('every new endpoint refuses a signed-out caller over real HTTP', async t => {
  const app = await server(t);
  const calls = [['GET', '/todos/open'], ['POST', '/todos/update'], ['POST', '/meetings/ask'], ['GET', '/meeting/1/recap.md'], ['GET', '/meeting/1/todos.ics'], ['GET', '/meeting/1/todos.txt']];
  for (const [method, url] of calls) assert.equal((await app.request(method, url, method === 'POST' ? {} : undefined)).status, 401, method + ' ' + url);
});

test('a signed-in customer can go from saved meetings to open to-dos, an answer and a recap file', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Pricing review', transcript: 'We decided on pricing: the starter plan stays at nine dollars for the whole year.', todos: [{ id: 1, text: 'Update the price page', done: false }] });
  assert.equal((await app.request('GET', '/todos/open', undefined, cookie)).body.items[0].meetingId, meetingId);
  const asked = await app.request('POST', '/meetings/ask', { question: 'what did we decide about pricing?' }, cookie);
  assert.equal(asked.status, 200);
  assert.equal(asked.body.sources[0].id, meetingId);
  const md = await app.fetch(cookie)(`/meeting/${meetingId}/recap.md`);
  assert.equal(md.status, 200);
  assert.match(await md.text(), /- \[ \] Update the price page/);
});

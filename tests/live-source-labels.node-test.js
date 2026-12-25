'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { recurring, startIn, turnMemoryOn, ask } = require('./fixtures/continuity');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const MEETINGS = [{ key: 'M1', id: 7, title: 'Sync week 1', started_at: '2026-12-01T10:00:00.000Z' }, { key: 'M2', id: 8, title: 'Sync week 2', started_at: '2026-12-08T10:00:00.000Z' }];

test('an answer that used an earlier meeting is labelled with it; the tag is removed from the text that is shown and spoken', () => {
  const { run } = browserFunctions(['sourcesFromAnswer']);
  const out = run(`sourcesFromAnswer(${JSON.stringify('We agreed to ship on Friday [M1].')}, ${JSON.stringify({ memory: { used: true, meetings: MEETINGS } })})`);
  assert.equal(out.text, 'We agreed to ship on Friday.');
  assert.deepEqual(JSON.parse(JSON.stringify(out.sources.map(s => s.id))), [7]);
  assert.equal(out.sources[0].title, 'Sync week 1');
});

test('an answer that used nothing shows no label, even when memory was offered; made-up tags are ignored', () => {
  const { run } = browserFunctions(['sourcesFromAnswer']);
  const memory = { memory: { used: true, meetings: MEETINGS } };
  assert.deepEqual(JSON.parse(JSON.stringify(run(`sourcesFromAnswer('Nothing from before.', ${JSON.stringify(memory)})`).sources)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(run(`sourcesFromAnswer('Made up [M9].', ${JSON.stringify(memory)})`).sources)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(run(`sourcesFromAnswer('Fine [M1].', null)`).sources)), [], 'no memory used, no label');
  assert.deepEqual(JSON.parse(JSON.stringify(run(`sourcesFromAnswer('Fine [M1].', ${JSON.stringify({ memory: { used: false, meetings: [] } })})`).sources)), []);
});

test('a card that drew on a meeting keeps the link, and it comes back with title and date; answers without memory carry none', async t => {
  const app = await server(t);
  const { cookie, project, second } = await recurring(app);
  await turnMemoryOn(app, cookie, project);
  const live = await startIn(app, cookie, project);
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true });
  assert.match(r.body.content[0].text, /\[M1\]/);
  const used = r.body.minutesboss.memory.meetings.find(m => m.key === 'M1');
  assert.equal(used.title, 'Sync week 2', 'the newest earlier meeting is M1');
  assert.ok(used.started_at);
  const saved = await app.request('POST', '/card/save', { meetingId: live, cards: [
    { tag: 'general', title: 'From last time', body: 'x', sources: [used.id, 999999] },
    { tag: 'general', title: 'Plain', body: 'y' }] }, cookie);
  assert.equal(saved.status, 200);
  const detail = (await app.request('GET', `/meeting/${live}`, undefined, cookie)).body;
  const labelled = detail.cards.find(c => c.title === 'From last time');
  assert.deepEqual(labelled.sources.map(s => [s.id, s.title]), [[second.meetingId, 'Sync week 2']]);
  assert.deepEqual(detail.cards.find(c => c.title === 'Plain').sources, []);
});

test('the live cards show the source with a link that opens that meeting', () => {
  assert.match(html, /class="card-source"/);
  assert.match(html, /openSourceMeeting\(/);
  assert.match(html, /From /);
});

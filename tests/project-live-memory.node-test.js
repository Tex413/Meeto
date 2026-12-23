'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');
const { recurring, startIn, turnMemoryOn, ask } = require('./fixtures/continuity');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const CARDS = 'You are a real-time meeting intelligence assistant surfacing insight cards during a live conversation.';

test('project memory is off by default: a page that asks for it still sends no earlier meeting', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  const live = await startIn(app, cookie, project);
  const state = (await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body.project.memory;
  assert.equal(state.enabled, false);
  const mark = app.sentToProvider().length;
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.minutesboss.memory.used, false);
  const sent = app.sentToProvider().slice(mark).join('\n');
  assert.doesNotMatch(sent, /EARLIER MEETINGS|Sync week 1|release plan/);
  assert.doesNotMatch(html.slice(html.indexOf('id="memoryToggle"') - 10, html.indexOf('id="memoryToggle"') + 200), /checked/, 'the toggle is not on by default');
});

test('when on, only this project\'s earlier recaps and to-dos are sent, and the answer says which meetings', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurring(app);
  // Things that must never be sent: another project, an unfiled meeting, a deleted meeting, the running meeting's own text.
  const elsewhere = (await app.request('POST', '/projects', { name: 'Elsewhere' }, cookie)).body;
  const other = await seedMeeting(app, cookie, { title: 'Secret other project', todos: [{ id: 1, text: 'OTHERPROJECTTODO', done: false }] });
  await app.request('POST', `/meeting/${other.meetingId}/project`, { projectId: elsewhere.id }, cookie);
  await app.request('POST', `/meeting/${other.meetingId}/summarize`, undefined, cookie);
  const unfiled = await seedMeeting(app, cookie, { title: 'Unfiled secret', todos: [{ id: 1, text: 'UNFILEDTODO', done: false }] });
  await app.request('POST', `/meeting/${unfiled.meetingId}/summarize`, undefined, cookie);
  const doomed = await seedMeeting(app, cookie, { title: 'Doomed meeting', todos: [{ id: 1, text: 'DELETEDTODO', done: false }] });
  await app.request('POST', `/meeting/${doomed.meetingId}/project`, { projectId: project.id }, cookie);
  await app.request('POST', `/meeting/${doomed.meetingId}/summarize`, undefined, cookie);
  assert.equal((await app.request('DELETE', `/meeting/${doomed.meetingId}`, undefined, cookie)).status, 200);
  await turnMemoryOn(app, cookie, project);
  const live = await startIn(app, cookie, project);
  await app.request('POST', '/meeting/update', { id: live, transcript: 'RUNNINGMEETINGTEXT', wordCount: 1, totalCards: 0 }, cookie);

  const before = app.sentToProvider().length;
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true });
  assert.equal(r.body.minutesboss.memory.used, true);
  const sent = app.sentToProvider().slice(before).join('\n');
  assert.match(sent, /EARLIER MEETINGS IN THIS PROJECT/);
  assert.match(sent, /Sync week 1/);
  assert.match(sent, /Send the release notes/);
  assert.doesNotMatch(sent, /OTHERPROJECTTODO|Secret other project|UNFILEDTODO|Unfiled secret|DELETEDTODO|Doomed meeting|RUNNINGMEETINGTEXT/);
  assert.ok(r.body.minutesboss.memory.meetings.every(m => m.title && m.started_at && m.key));
  assert.ok(r.body.minutesboss.memory.meetings.some(m => m.id === first.meetingId));
  assert.ok(!r.body.minutesboss.memory.meetings.some(m => [other.meetingId, unfiled.meetingId, doomed.meetingId, live].includes(m.id)));
});

test('what is sent is capped in size and in number of meetings', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  const long = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, text: 'Follow up item number ' + i + ' ' + 'word '.repeat(60), done: false }));
  for (let i = 0; i < 8; i++) {
    const m = await seedMeeting(app, cookie, { title: 'Bulk ' + i, todos: long });
    await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie);
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  await turnMemoryOn(app, cookie, project);
  const live = await startIn(app, cookie, project);
  const before = app.sentToProvider().length;
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  const sent = JSON.parse(app.sentToProvider()[before]);
  const system = sent.messages.find(m => m.role === 'system').content;
  const block = system.slice(system.indexOf('EARLIER MEETINGS'));
  assert.ok(r.body.minutesboss.memory.meetings.length <= 5);
  assert.ok(block.length < 6600, 'block was ' + block.length);
  assert.ok(!/Follow up item number 20 /.test(block), 'long to-do lists are cut');
});

test('cards use memory too, and the live screen has the toggle with an explanation and the list of meetings used', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  await turnMemoryOn(app, cookie, project);
  const live = await startIn(app, cookie, project);
  const r = await ask(app, cookie, { projectId: project.id, meetingId: live, memory: true }, CARDS);
  assert.equal(r.body.minutesboss.memory.used, true);
  assert.match(r.body.content[0].text, /"sources":\["M1"\]/);
  assert.match(html, /id="memoryToggle"/);
  assert.match(html, /Use earlier meetings in this project/);
  assert.match(html, /id="memoryUsed"/);
});

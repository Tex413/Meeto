'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');
const { recurring, startIn } = require('./fixtures/continuity');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('Last time shows the previous meeting, its recap and only the to-dos still open', async t => {
  const app = await server(t);
  const { cookie, project, first, second } = await recurring(app);
  const r = await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie);
  assert.equal(r.status, 200);
  assert.equal(r.body.meeting_count, 2);
  assert.equal(r.body.previous.id, second.meetingId, 'the most recent meeting is the previous one');
  assert.equal(r.body.previous.title, 'Sync week 2');
  assert.ok(r.body.previous.started_at);
  assert.equal(r.body.previous.recap, null, 'no recap was written for week 2');
  assert.deepEqual(r.body.open_todos.map(i => i.text).sort(), ['Book the venue', 'Review the budget', 'Send the release notes']);
  assert.ok(!r.body.open_todos.some(i => i.text === 'Old finished thing'));
  assert.equal(r.body.open_todos.find(i => i.text === 'Book the venue').meetingId, first.meetingId);
  await app.request('POST', `/meeting/${second.meetingId}/summarize`, undefined, cookie);
  const withRecap = await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie);
  assert.match(withRecap.body.previous.recap.summary, /release plan/);
});

test('the meeting being started is not "last time", and a project with no meetings says so', async t => {
  const app = await server(t);
  const { cookie, project, second } = await recurring(app);
  const live = await startIn(app, cookie, project);
  const r = await app.request('GET', `/project/${project.id}/lasttime?live=${live}`, undefined, cookie);
  assert.equal(r.body.previous.id, second.meetingId);
  const empty = (await app.request('POST', '/projects', { name: 'Brand new' }, cookie)).body;
  const none = await app.request('GET', `/project/${empty.id}/lasttime`, undefined, cookie);
  assert.equal(none.body.previous, null);
  assert.equal(none.body.meeting_count, 0);
  assert.deepEqual(none.body.open_todos, []);
  assert.match(html, /No earlier meetings in this project yet/);
});

test('never another project\'s, an unfiled meeting\'s or another account\'s data', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  const elsewhere = (await app.request('POST', '/projects', { name: 'Elsewhere' }, cookie)).body;
  const foreignMeeting = await seedMeeting(app, cookie, { title: 'Other project meeting', todos: [{ id: 1, text: 'Other project to-do', done: false }] });
  await app.request('POST', `/meeting/${foreignMeeting.meetingId}/project`, { projectId: elsewhere.id }, cookie);
  await seedMeeting(app, cookie, { title: 'Unfiled meeting', todos: [{ id: 1, text: 'Unfiled to-do', done: false }] });
  const text = JSON.stringify((await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body);
  assert.doesNotMatch(text, /Other project|Unfiled/);
  const stranger = await app.register('stranger@example.invalid');
  assert.equal((await app.request('GET', `/project/${project.id}/lasttime`, undefined, stranger)).status, 404);
  assert.equal((await app.request('GET', `/project/${project.id}/lasttime`)).status, 401);
});

test('the live page has a Last time panel with the previous meeting, recap and open to-dos', () => {
  assert.match(html, /id="lastTimePanel"/);
  assert.match(html, /id="ltPrevious"/);
  assert.match(html, /id="ltTodos"/);
});

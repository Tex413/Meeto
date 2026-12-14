'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { buildAccount, download, restore } = require('./fixtures/backup');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('whatever ids or account the file claims, everything lands in the signed-in account only', async t => {
  const app = await server(t);
  const victim = await app.register('victim@example.invalid');
  const existing = await buildAccount(app, 'owner2@example.invalid');
  const file = JSON.parse(await download(app, existing.cookie));
  file.account = 'victim@example.invalid';
  file.meetings.forEach((m, i) => { m.id = 1 + i; m.user_id = 1; m.account = 'victim@example.invalid'; });
  const me = await app.register('me@example.invalid');
  const r = await restore(app, me, file);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await app.request('GET', '/meetings', undefined, me)).body.length, 3);
  assert.equal((await app.request('GET', '/meetings', undefined, victim)).body.length, 0, 'the account named in the file got nothing');
  assert.equal((await app.request('GET', '/meetings', undefined, existing.cookie)).body.length, 3, 'the original account is unchanged');
  assert.equal((await app.request('GET', '/projects', undefined, victim)).body.projects.length, 0);
  const mine = (await app.request('GET', '/meetings', undefined, me)).body;
  assert.equal((await app.request('GET', `/meeting/${mine[0].id}`, undefined, victim)).status, 404);
});

test('titles holding HTML or script are kept as text and the page writes them as text', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const title = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const file = { format: 'meeteor-all-my-data', version: 2, meeting_count: 1, projects: [{ name: '<b>Proj</b>', note: '' }],
    meetings: [{ title, started_at: '2026-11-01T10:00:00.000Z', ended_at: '2026-11-01T10:30:00.000Z', project: '<b>Proj</b>', transcript: 'A meeting about the quarterly plan.', recap: null, todos: [], cards: [] }] };
  assert.equal((await restore(app, cookie, file)).status, 200);
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  assert.equal(list[0].title, title);
  assert.match(html, /hist-item-title">\$\{esc\(m\.title \|\| 'Untitled'\)\}/);
  assert.match(html, /esc\(m\.project_name\)/);
});

test('restored meetings are finished, not interrupted, even when the file had no end time', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const file = { format: 'meeteor-all-my-data', version: 2, meeting_count: 1, projects: [],
    meetings: [{ title: 'Never ended', started_at: '2026-01-02T10:00:00.000Z', ended_at: null, transcript: 'This one was cut short when the app closed.', recap: null, todos: [], cards: [] }] };
  assert.equal((await restore(app, cookie, file)).status, 200);
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  assert.equal(list[0].interrupted, false);
  assert.ok(list[0].ended_at);
  const detail = (await app.request('GET', `/meeting/${list[0].id}`, undefined, cookie)).body;
  assert.equal(detail.meeting.interrupted, false);
  assert.deepEqual((await app.request('GET', '/meetings/live', undefined, cookie)).body, { meeting: null });
});

test('restored meetings can be searched, filed, asked about, exported, renamed and deleted', async t => {
  const app = await server(t);
  const mine = await buildAccount(app);
  const file = await download(app, mine.cookie);
  const target = await server(t);
  const cookie = await target.register('new@example.invalid');
  assert.equal((await restore(target, cookie, file)).status, 200);
  const list = (await target.request('GET', '/meetings', undefined, cookie)).body;
  const hiring = list.find(m => m.title === 'Second meeting');
  const review = list.find(m => m.title === 'Release review');

  assert.equal((await target.request('GET', '/meetings/search?q=hiring', undefined, cookie)).body.results.length, 1);
  const project = (await target.request('GET', '/projects', undefined, cookie)).body.projects.find(p => p.name === 'Empty project');
  assert.equal((await target.request('POST', `/meeting/${hiring.id}/project`, { projectId: project.id }, cookie)).status, 200);
  assert.equal((await target.request('GET', `/meetings?project=${project.id}`, undefined, cookie)).body.length, 1);

  await target.request('POST', '/user/settings', { provider: 'openai', openaiKey: 'sk-flow-valid' }, cookie);
  const asked = await target.request('POST', '/meetings/ask', { question: 'What did we decide about the release plan?' }, cookie);
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.ok(asked.body.sources.some(s => s.title === 'Release review'));

  for (const name of ['transcript.txt', 'recap.md', 'todos.txt']) assert.equal((await target.fetch(cookie)(`/meeting/${review.id}/${name}`)).status, 200, name);
  assert.match(await (await target.fetch(cookie)(`/meeting/${review.id}/transcript.txt`)).text(), /Dana|Alex|Client/, 'speaker names reach the transcript');
  const csv = await (await target.fetch(cookie)('/export/csv')).text();
  assert.match(csv, /Release review/);

  assert.equal((await target.request('POST', `/meeting/${review.id}/rename`, { title: 'Renamed after restore' }, cookie)).status, 200);
  assert.equal((await target.request('DELETE', `/meeting/${review.id}`, undefined, cookie)).status, 200);
  assert.equal((await target.request('GET', '/meetings', undefined, cookie)).body.length, 2);
});

test('to-dos carried between restored meetings point at the restored copies, not at ids from the file', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const todo = (carried, carriedTo) => ({ id: 1, text: 'Carry me', done: false, ...(carried ? { carried } : {}), ...(carriedTo ? { carried_to: carriedTo } : {}) });
  const file = { format: 'meeteor-all-my-data', version: 2, meeting_count: 2, projects: [{ name: 'P', note: '' }], meetings: [
    { id: 7, title: 'Later', started_at: '2026-03-02T10:00:00.000Z', ended_at: '2026-03-02T11:00:00.000Z', project: 'P', transcript: 'The later meeting talked about the budget.', todos: [todo({ meetingId: 5, todoId: 1, index: 0, title: 'Earlier' })], cards: [] },
    { id: 5, title: 'Earlier', started_at: '2026-03-01T10:00:00.000Z', ended_at: '2026-03-01T11:00:00.000Z', project: 'P', transcript: 'The earlier meeting talked about the plan.', todos: [todo(null, { meetingId: 7 })], cards: [{ title: 'c', body: 'b', earlier_meeting_ids: [7, 99] }] },
  ] };
  assert.equal((await restore(app, cookie, file)).status, 200);
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  const later = list.find(m => m.title === 'Later'), earlier = list.find(m => m.title === 'Earlier');
  const get = async m => (await app.request('GET', `/meeting/${m.id}`, undefined, cookie)).body;
  assert.equal(JSON.parse((await get(later)).meeting.todos)[0].carried.meetingId, earlier.id);
  assert.equal(JSON.parse((await get(earlier)).meeting.todos)[0].carried_to.meetingId, later.id);
  assert.deepEqual((await get(earlier)).cards[0].sources.map(s => s.id), [later.id]);
});

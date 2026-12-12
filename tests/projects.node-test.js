'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

test('a project can be created, a meeting filed in it, moved and removed, and the meeting shows its project', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Kickoff' });
  const alpha = await app.request('POST', '/projects', { name: '  Alpha  launch ' }, cookie);
  assert.equal(alpha.status, 200);
  assert.equal(alpha.body.name, 'Alpha launch');
  const beta = await app.request('POST', '/projects', { name: 'Beta' }, cookie);

  const filed = await app.request('POST', `/meeting/${meetingId}/project`, { projectId: alpha.body.id }, cookie);
  assert.equal(filed.status, 200);
  assert.equal(filed.body.project_name, 'Alpha launch');
  const detail = await app.request('GET', `/meeting/${meetingId}`, undefined, cookie);
  assert.equal(detail.body.meeting.project_name, 'Alpha launch');
  assert.deepEqual(detail.body.projects.map(p => p.name), ['Alpha launch', 'Beta']);
  assert.equal((await app.request('GET', '/meetings', undefined, cookie)).body[0].project_name, 'Alpha launch');

  await app.request('POST', `/meeting/${meetingId}/project`, { projectId: beta.body.id }, cookie);
  assert.equal((await app.request('GET', '/meetings', undefined, cookie)).body[0].project_name, 'Beta');
  const counts = (await app.request('GET', '/projects', undefined, cookie)).body;
  assert.deepEqual(counts.projects.map(p => [p.name, p.meeting_count]), [['Alpha launch', 0], ['Beta', 1]]);

  await app.request('POST', `/meeting/${meetingId}/project`, { projectId: null }, cookie);
  const out = (await app.request('GET', '/meetings', undefined, cookie)).body[0];
  assert.equal(out.project_id, null);
  assert.equal(out.project_name, null);
});

test('names are unique per account regardless of case, empty or long names are refused, and accounts are separate', async t => {
  const app = await server(t);
  const one = await app.register('one@example.invalid');
  const two = await app.register('two@example.invalid');
  assert.equal((await app.request('POST', '/projects', { name: 'Pricing' }, one)).status, 200);
  const clash = await app.request('POST', '/projects', { name: 'pricing' }, one);
  assert.equal(clash.status, 409);
  assert.match(clash.body.message, /already have a project called/);
  assert.equal((await app.request('POST', '/projects', { name: 'Pricing' }, two)).status, 200, 'another account may use the same name');
  assert.equal((await app.request('POST', '/projects', { name: '  ' }, one)).status, 400);
  const long = await app.request('POST', '/projects', { name: 'z'.repeat(61) }, one);
  assert.equal(long.status, 400);
  assert.match(long.body.message, /too long/);
  assert.equal((await app.request('GET', '/projects', undefined, one)).body.projects.length, 1);
  assert.equal((await app.request('POST', '/projects', { name: 'x' })).status, 401);
});

test('an account cannot see, use, rename or delete another account\'s project', async t => {
  const app = await server(t);
  const owner = await app.register('owner@example.invalid');
  const other = await app.register('other@example.invalid');
  const project = (await app.request('POST', '/projects', { name: 'Secret' }, owner)).body;
  const mine = await seedMeeting(app, other, { title: 'Other meeting' });
  assert.equal((await app.request('POST', `/meeting/${mine.meetingId}/project`, { projectId: project.id }, other)).status, 404);
  assert.equal((await app.request('POST', `/project/${project.id}/rename`, { name: 'Taken' }, other)).status, 404);
  assert.equal((await app.request('DELETE', `/project/${project.id}`, undefined, other)).status, 404);
  assert.deepEqual((await app.request('GET', '/projects', undefined, other)).body.projects, []);
  assert.equal((await app.request('GET', '/meetings?project=' + project.id, undefined, other)).status, 404);
  assert.equal((await app.request('GET', '/projects', undefined, owner)).body.projects[0].name, 'Secret');
});

test('deleting a project keeps its meetings, which become unfiled', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const a = await seedMeeting(app, cookie, { title: 'Keep A' });
  const b = await seedMeeting(app, cookie, { title: 'Keep B' });
  const project = (await app.request('POST', '/projects', { name: 'Temporary' }, cookie)).body;
  await app.request('POST', `/meeting/${a.meetingId}/project`, { projectId: project.id }, cookie);
  await app.request('POST', `/meeting/${b.meetingId}/project`, { projectId: project.id }, cookie);
  assert.equal((await app.request('DELETE', `/project/${project.id}`, undefined, cookie)).status, 200);
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  assert.deepEqual(list.map(m => m.title).sort(), ['Keep A', 'Keep B']);
  assert.ok(list.every(m => m.project_id === null && m.project_name === null));
  assert.equal((await app.request('GET', '/projects', undefined, cookie)).body.unfiled_count, 2);
  assert.equal((await app.request('POST', `/project/${project.id}/rename`, { name: 'Gone' }, cookie)).status, 404);
});

test('projects and filing survive a restart; renaming a project keeps its meetings', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Persisted' });
  const project = (await app.request('POST', '/projects', { name: 'Before' }, cookie)).body;
  await app.request('POST', `/meeting/${meetingId}/project`, { projectId: project.id }, cookie);
  assert.equal((await app.request('POST', `/project/${project.id}/rename`, { name: 'After' }, cookie)).status, 200);
  await app.restart();
  const login = await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' });
  const again = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await app.request('GET', '/meetings', undefined, again)).body[0].project_name, 'After');
});

test('History has labelled controls: New project, a Project box on the list and on each meeting, and an explaining empty state', async () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="histNewProjectBtn"[^>]*>\s*<i[^>]*><\/i> New project/);
  assert.match(html, /<label for="histProjectFilter">Project<\/label>/);
  assert.match(html, /<label class="hist-field-label" for="histMeetingProject">Project<\/label>/);
  assert.match(html, /id="histProjectHint"[^>]*>[\s\S]*Group meetings into projects/);
});

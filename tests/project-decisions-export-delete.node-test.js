'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

const TURNS = [
  { who: 'me', text: 'We reviewed the release plan today.', time: '10:00:01' },
  { who: 'others', text: 'Alex will send the release notes by Friday and Jamie will book the customer review.', time: '10:00:20' },
];

async function setup(t) {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const project = (await app.request('POST', '/projects', { name: 'Launch' }, cookie)).body;
  const keep = await seedMeeting(app, cookie, { title: 'Keep me', turns: TURNS });
  const drop = await seedMeeting(app, cookie, { title: 'Delete me', turns: TURNS });
  for (const m of [keep, drop]) {
    await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie);
    await app.request('POST', `/meeting/${m.meetingId}/speakers`, { me: 'Dana', others: m === drop ? 'Secret Client' : 'Client', lines: {} }, cookie);
    assert.equal((await app.request('POST', `/meeting/${m.meetingId}/summarize`, undefined, cookie)).status, 200);
  }
  return { app, cookie, project, keep, drop };
}

test('All my data holds the speaker names and lines, and each project holds its decision list', async t => {
  const { app, cookie, project, keep } = await setup(t);
  const all = (await app.request('GET', '/export/all.json', undefined, cookie)).body;
  const meeting = all.meetings.find(m => m.id === keep.meetingId);
  assert.deepEqual(meeting.speaker_names, { me: 'Dana', others: 'Client', lines: {} });
  assert.equal(meeting.speaker_lines.length, 2);
  const proj = all.projects.find(p => p.id === project.id);
  assert.equal(proj.decisions.length, 2);
  assert.ok(proj.decisions.every(d => d.meeting_title && d.meeting_id && d.started_at && d.text));
});

test('the project decision download lists the decisions of its meetings', async t => {
  const { app, cookie, project } = await setup(t);
  const text = await app.fetch(cookie)(`/project/${project.id}/decisions.txt`).then(r => r.text());
  assert.match(text, /Keep me/);
  assert.match(text, /Delete me/);
});

test('deleting a meeting removes its decisions and its speaker names from the project and from every export', async t => {
  const { app, cookie, project, drop } = await setup(t);
  assert.equal((await app.request('DELETE', `/meeting/${drop.meetingId}`, undefined, cookie)).status, 200);
  const decisions = (await app.request('GET', `/project/${project.id}/decisions`, undefined, cookie)).body;
  assert.deepEqual(decisions.decisions.map(d => d.meeting_title), ['Keep me']);
  const allText = JSON.stringify((await app.request('GET', '/export/all.json', undefined, cookie)).body);
  assert.doesNotMatch(allText, /Secret Client|Delete me/);
  const text = await app.fetch(cookie)(`/project/${project.id}/decisions.txt`).then(r => r.text());
  assert.doesNotMatch(text, /Delete me/);
});

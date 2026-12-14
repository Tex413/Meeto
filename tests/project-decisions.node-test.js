'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

async function projectWithMeetings(t) {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const project = (await app.request('POST', '/projects', { name: 'Launch' }, cookie)).body;
  const first = await seedMeeting(app, cookie, { title: 'Kickoff' });
  await new Promise(r => setTimeout(r, 30));
  const second = await seedMeeting(app, cookie, { title: 'Review' });
  await new Promise(r => setTimeout(r, 30));
  const third = await seedMeeting(app, cookie, { title: 'Not summarized yet' });
  for (const m of [first, second, third]) assert.equal((await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie)).status, 200);
  for (const m of [first, second]) assert.equal((await app.request('POST', `/meeting/${m.meetingId}/summarize`, undefined, cookie)).status, 200);
  return { app, cookie, project, first, second, third };
}

test('the project lists every decision, newest meeting first, each with its meeting and date', async t => {
  const { app, cookie, project, first, second } = await projectWithMeetings(t);
  const res = await app.request('GET', `/project/${project.id}/decisions`, undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.decisions.length, 2);
  assert.deepEqual(res.body.decisions.map(d => d.meeting_id), [second.meetingId, first.meetingId]);
  assert.deepEqual(res.body.decisions.map(d => d.meeting_title), ['Review', 'Kickoff']);
  assert.match(res.body.decisions[0].text, /Alex will send the release notes by Friday/);
  assert.ok(!isNaN(new Date(res.body.decisions[0].started_at)));
});

test('a meeting with no recap is named as having none, and writing the missing recap adds its decisions', async t => {
  const { app, cookie, project, third } = await projectWithMeetings(t);
  const before = (await app.request('GET', `/project/${project.id}/decisions`, undefined, cookie)).body;
  assert.deepEqual(before.no_recap.map(m => [m.meeting_id, m.meeting_title, m.reason]), [[third.meetingId, 'Not summarized yet', 'no_recap']]);
  assert.equal((await app.request('POST', `/meeting/${third.meetingId}/summarize`, undefined, cookie)).status, 200);
  const after = (await app.request('GET', `/project/${project.id}/decisions`, undefined, cookie)).body;
  assert.equal(after.decisions.length, 3);
  assert.deepEqual(after.no_recap, []);
});

test('a meeting still open is reported as not ended rather than as missing a recap', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'Live' }, cookie)).body;
  await app.request('POST', '/meeting/start', { title: 'Still going', projectId: project.id }, cookie);
  const res = (await app.request('GET', `/project/${project.id}/decisions`, undefined, cookie)).body;
  assert.equal(res.no_recap[0].reason, 'not_ended');
  assert.deepEqual(res.decisions, []);
});

test("another account cannot read a project's decisions, and the text download lists them", async t => {
  const { app, cookie, project } = await projectWithMeetings(t);
  const other = await app.register('other@example.invalid');
  assert.equal((await app.request('GET', `/project/${project.id}/decisions`, undefined, other)).status, 404);
  const text = await app.fetch(cookie)(`/project/${project.id}/decisions.txt`).then(r => r.text());
  assert.match(text, /DECISIONS: Launch/);
  assert.match(text, /Review \(\d{4}-\d{2}-\d{2}\)\r\n  - Alex will send the release notes by Friday/);
  assert.match(text, /No recap yet: Not summarized yet/);
});

test('History has a Decisions button on the project row, a panel with a download, and a button that writes the missing recaps', () => {
  assert.match(html, /id="histProjDecisionsBtn"[^>]*onclick="toggleDecisions\(\)"/);
  assert.match(html, /id="projDecBox"/);
  assert.match(html, /id="projDecDownload"/);
  assert.match(html, /async function writeMissingRecaps\(\)/);
  assert.match(html, /\/meeting\/' \+ ids\[n\] \+ '\/summarize/);
  assert.match(html, /No recap yet/);
  assert.match(html, /sends that meeting's transcript to your AI provider/);
});

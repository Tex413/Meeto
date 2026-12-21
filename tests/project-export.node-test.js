'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

async function seeded(t) {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'Pricing: Q1/Q2' }, cookie)).body;
  const a = await seedMeeting(app, cookie, { title: 'Kickoff', todos: [{ text: 'Send price sheet', done: false }, { text: 'Already finished', done: true }] });
  const b = await seedMeeting(app, cookie, { title: 'Follow-up', todos: ['Email the discount terms'] });
  const c = await seedMeeting(app, cookie, { title: 'Unrelated', todos: [{ text: 'Book the van', done: false }] });
  for (const m of [a, b]) await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie);
  return { app, cookie, project, a, b, c };
}

test('the recap download shows the project name and the corrected title, in the file name too', async t => {
  const { app, cookie, a } = await seeded(t);
  await app.request('POST', `/meeting/${a.meetingId}/rename`, { title: 'Pricing kickoff (corrected)' }, cookie);
  const response = await app.fetch(cookie)(`/meeting/${a.meetingId}/recap.md`);
  const text = await response.text();
  assert.match(text, /^# Pricing kickoff \(corrected\)/);
  assert.match(text, /\*\*Project:\*\* Pricing: Q1\/Q2/);
  assert.match(response.headers.get('content-disposition'), /Pricing kickoff \(corrected\) - recap\.md/);
});

test('a meeting in no project has no Project line in its recap', async t => {
  const { app, cookie, c } = await seeded(t);
  const text = await (await app.fetch(cookie)(`/meeting/${c.meetingId}/recap.md`)).text();
  assert.doesNotMatch(text, /Project:/);
});

test('a project\'s open to-dos download as one text file grouped by meeting, without ticked or other projects\' items', async t => {
  const { app, cookie, project } = await seeded(t);
  const response = await app.fetch(cookie)(`/project/${project.id}/todos.txt`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/plain/);
  assert.match(response.headers.get('content-disposition'), /Pricing Q1 Q2 - open to-dos\.txt/);
  const text = await response.text();
  assert.match(text, /OPEN TO-DOS: Pricing: Q1\/Q2/);
  assert.match(text, /Kickoff[^\r\n]*\r\n  \[ \] Send price sheet/);
  assert.match(text, /Follow-up[^\r\n]*\r\n  \[ \] Email the discount terms/);
  assert.doesNotMatch(text, /Already finished|Book the van/);
});

test('an empty project downloads a file that says so; another account gets nothing', async t => {
  const { app, cookie } = await seeded(t);
  const empty = (await app.request('POST', '/projects', { name: 'Empty' }, cookie)).body;
  assert.match(await (await app.fetch(cookie)(`/project/${empty.id}/todos.txt`)).text(), /No open to-dos in this project/);
  const stranger = await app.register('stranger@example.invalid');
  assert.equal((await app.fetch(stranger)(`/project/${empty.id}/todos.txt`)).status, 404);
});

test('the History screen offers Download project to-dos only for a chosen project', async () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /onclick="downloadProjectTodos\(\)"[^>]*>\s*<i[^>]*><\/i> Download project to-dos/);
  assert.match(html, /id="histProjectActions" style="display:none;"/);
});

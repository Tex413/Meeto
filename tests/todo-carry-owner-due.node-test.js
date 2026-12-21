'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { startIn } = require('./fixtures/continuity');
const { seedMeeting, useKey } = require('./fixtures/meetings');

async function recurringWithOwners(app) {
  const cookie = await app.register('carry@example.invalid');
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const project = (await app.request('POST', '/projects', { name: 'Weekly sync' }, cookie)).body;
  const first = await seedMeeting(app, cookie, { title: 'Sync week 1', todos: [
    { id: 11, text: 'Send the release notes', done: false, owner: 'Sam', due: '2026-12-18' },
    { id: 12, text: 'Book the venue', done: false } ] });
  assert.equal((await app.request('POST', `/meeting/${first.meetingId}/project`, { projectId: project.id }, cookie)).status, 200);
  return { cookie, project, first };
}

test('the Last time panel data lists each open to-do with its owner and due date', async t => {
  const app = await server(t);
  const { cookie, project } = await recurringWithOwners(app);
  const body = (await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body;
  const byText = Object.fromEntries(body.open_todos.map(i => [i.text, i]));
  assert.deepEqual([byText['Send the release notes'].owner, byText['Send the release notes'].due], ['Sam', '2026-12-18']);
  assert.deepEqual([byText['Book the venue'].owner, byText['Book the venue'].due], ['', '']);
});

test('carrying a to-do into the next meeting keeps its owner and due date, also when the page sends only the link', async t => {
  const app = await server(t);
  const { cookie, project, first } = await recurringWithOwners(app);
  const live = await startIn(app, cookie, project);
  const link = id => ({ meetingId: first.meetingId, todoId: id });
  const sent = [
    { id: 101, text: 'Send the release notes', done: false, owner: 'Sam', due: '2026-12-18', carried: link(11) },
    { id: 102, text: 'Book the venue', done: false, carried: link(12) },
  ];
  assert.equal((await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify(sent) }, cookie)).status, 200);
  const mine = JSON.parse((await app.request('GET', `/meeting/${live}`, undefined, cookie)).body.meeting.todos);
  assert.deepEqual([mine[0].owner, mine[0].due], ['Sam', '2026-12-18']);
  assert.equal(mine[1].owner, undefined);

  // A page that carried only the link still gets the earlier owner and date, and an owner changed here is kept as changed.
  const bare = [{ id: 101, text: 'Send the release notes', done: false, carried: link(11) }];
  const filled = (await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify(bare) }, cookie)).body.todos;
  assert.deepEqual([filled[0].owner, filled[0].due], ['Sam', '2026-12-18']);
  const edited = [{ ...bare[0], owner: 'Priya' }];
  const after = (await app.request('POST', '/meeting/todos', { id: live, todos: JSON.stringify(edited) }, cookie)).body.todos;
  assert.deepEqual([after[0].owner, after[0].due], ['Priya', '2026-12-18']);

  // The open list shows it once, in the newest meeting, with owner and date.
  const items = (await app.request('GET', `/todos/open?project=${project.id}&today=2026-12-01`, undefined, cookie)).body.items;
  const release = items.filter(i => i.text === 'Send the release notes');
  assert.equal(release.length, 1);
  assert.deepEqual([release[0].owner, release[0].due, release[0].meetingId], ['Priya', '2026-12-18', live]);
});

test('the live page copies owner and due date when carrying, and shows them with an Overdue word', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const carry = html.slice(html.indexOf('async function carryChosenTodos'), html.indexOf('function carriedLabel'));
  assert.match(carry, /owner: t\.owner/);
  assert.match(carry, /due: t\.due/);
  const ui = browserFunctions(['esc', 'renderTodos'], {
    todos: [{ id: 1, text: 'Send the release notes', done: false, time: '10:00', owner: 'Sam', due: '2026-12-18', carried: { meetingId: 5, title: 'Sync week 1', startedAt: '2026-12-01T10:00:00Z' } }],
  });
  ui.context.todayLocal = () => '2026-12-20';
  ui.context.renderTodos();
  const body = ui.document.getElementById('todoBody').innerHTML;
  assert.match(body, /value="Sam"/);
  assert.match(body, /value="2026-12-18"/);
  assert.match(body, /Overdue<\/span>/);
  assert.match(body, /carried from "Sync week 1"/);
});

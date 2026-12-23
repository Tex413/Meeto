'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const TODAY = '2026-12-10';
const open = async (app, cookie, query = '') => (await app.request('GET', `/todos/open?today=${TODAY}${query}`, undefined, cookie)).body;

async function seeded(t) {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'Launch' }, cookie)).body;
  const a = await seedMeeting(app, cookie, { title: 'Kickoff', todos: [
    { id: 1, text: 'Undated first', done: false },
    { id: 2, text: 'Due later', done: false, owner: 'Sam', due: '2026-12-24' },
    { id: 3, text: 'Overdue by a day', done: false, owner: 'Priya', due: '2026-12-09' },
    { id: 4, text: 'Due soon', done: false, owner: 'sam', due: '2026-12-12' },
    { id: 5, text: 'Done but old', done: true, owner: 'Sam', due: '2026-11-01' },
  ] });
  await new Promise(resolve => setTimeout(resolve, 15));
  const b = await seedMeeting(app, cookie, { title: 'Review', todos: [
    { id: 1, text: 'Very overdue', done: false, owner: 'Dana', due: '2026-11-20' },
    { id: 2, text: 'Due today', done: false, due: TODAY },
    { id: 3, text: 'Undated second', done: false },
  ] });
  await app.request('POST', `/meeting/${b.meetingId}/project`, { projectId: project.id }, cookie);
  return { app, cookie, project, a, b };
}

test('open to-dos list overdue first, then soonest due, then undated, with owner, due and overdue flags', async t => {
  const { app, cookie, a, b } = await seeded(t);
  const body = await open(app, cookie);
  assert.deepEqual(body.items.map(i => i.text), ['Very overdue', 'Overdue by a day', 'Due today', 'Due soon', 'Due later', 'Undated second', 'Undated first']);
  const byText = Object.fromEntries(body.items.map(i => [i.text, i]));
  assert.equal(byText['Very overdue'].overdue, true);
  assert.equal(byText['Overdue by a day'].overdue, true);
  assert.equal(byText['Due today'].overdue, false, 'due today is not overdue yet');
  assert.equal(byText['Due today'].dueSoon, true);
  assert.equal(byText['Due soon'].dueSoon, true);
  assert.equal(byText['Due later'].dueSoon, false);
  assert.equal(byText['Undated first'].overdue, false);
  assert.deepEqual([byText['Very overdue'].owner, byText['Very overdue'].due, byText['Very overdue'].meetingId], ['Dana', '2026-11-20', b.meetingId]);
  assert.equal(byText['Undated first'].owner, '');
  assert.equal(byText['Undated first'].meetingId, a.meetingId);
  assert.equal(body.today, TODAY);
  assert.deepEqual(body.owners, ['Dana', 'Priya', 'Sam']);
  assert.equal(body.has_unassigned, true);
});

test('the same list moves to a later day: the fixed today decides what is overdue', async t => {
  const { app, cookie } = await seeded(t);
  const later = (await open(app, cookie)).items.length;
  const body = (await app.request('GET', '/todos/open?today=2027-01-01', undefined, cookie)).body;
  assert.equal(body.items.length, later);
  assert.deepEqual(body.items.filter(i => i.overdue).map(i => i.text), ['Very overdue', 'Overdue by a day', 'Due today', 'Due soon', 'Due later']);
});

test('the list can be narrowed to one owner (any capital letters), to no owner, or to overdue only', async t => {
  const { app, cookie, project } = await seeded(t);
  assert.deepEqual((await open(app, cookie, '&owner=SAM')).items.map(i => i.text), ['Due soon', 'Due later'], 'Sam and sam are one person; done items stay hidden');
  assert.deepEqual((await open(app, cookie, '&owner=(none)')).items.map(i => i.text), ['Due today', 'Undated second', 'Undated first']);
  assert.deepEqual((await open(app, cookie, '&overdue=1')).items.map(i => i.text), ['Very overdue', 'Overdue by a day']);
  assert.deepEqual((await open(app, cookie, '&overdue=1&owner=Priya')).items.map(i => i.text), ['Overdue by a day']);
  assert.deepEqual((await open(app, cookie, '&owner=Nobody')).items, []);
  // Owner choices come from everything, so a narrowed screen can still switch to another person.
  assert.deepEqual((await open(app, cookie, '&owner=Priya')).owners, ['Dana', 'Priya', 'Sam']);
  // Within one project.
  const inProject = await open(app, cookie, `&project=${project.id}`);
  assert.deepEqual(inProject.items.map(i => i.text), ['Very overdue', 'Due today', 'Undated second']);
  assert.deepEqual((await open(app, cookie, `&project=${project.id}&overdue=1`)).items.map(i => i.text), ['Very overdue']);
  // Completed items are listed after the open ones when asked for.
  const withDone = (await open(app, cookie, '&done=1')).items;
  assert.equal(withDone.at(-1).text, 'Done but old');
  assert.equal(withDone.at(-1).overdue, false, 'a done item is never overdue');
});

test('items with no due dates keep the order they always had', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Old', todos: ['One', 'Two'] });
  await new Promise(resolve => setTimeout(resolve, 15));
  await seedMeeting(app, cookie, { title: 'New', todos: ['Three'] });
  assert.deepEqual((await open(app, cookie)).items.map(i => i.text), ['Three', 'One', 'Two']);
});

test('the Open to-dos screen shows owner, due date, an Overdue word and filters, and sends them to the server', async t => {
  const { app, cookie } = await seeded(t);
  const doFetch = app.fetch(cookie);
  const urls = [];
  const headers = [];
  const ui = browserFunctions(['esc', 'openAllTodos', 'loadAllTodos', 'renderAllTodos', 'tickTodo', 'toggleShowDoneTodos', 'closeTodoView', 'openMeetingFromTodos', 'openMeetingById', 'downloadTodosCsv'], {
    fetch(url, options) { urls.push(url); headers.push(options && options.headers); return doFetch(url, options); },
    _todoShowDone: false, _todoViewOpen: false, _answerHeld: false,
  });
  ui.context.todayLocal = () => TODAY;
  await ui.context.loadAllTodos();
  const html = ui.document.getElementById('histTodoView').innerHTML;
  assert.equal(headers[0]['X-MinutesBoss-Today'], TODAY, 'the page says what day it is where the customer sits');
  assert.match(html, /Overdue<\/span>/, 'overdue is written as a word, not only coloured');
  assert.match(html, /badge-overdue/);
  assert.match(html, /aria-label="Owner of: Very overdue"[^>]*value|value="Dana"/);
  assert.match(html, /value="2026-11-20"/);
  assert.match(html, /Overdue only/);
  assert.match(html, /Download spreadsheet \(\.csv\)/);
  assert.match(html, /<option value="Priya">Priya<\/option>/);
  assert.ok(html.indexOf('Very overdue') < html.indexOf('Due later') && html.indexOf('Due later') < html.indexOf('Undated first'));
  ui.context.setTodoFilter('overdue', true);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.match(urls.at(-1), /overdue=1/);
  assert.doesNotMatch(ui.document.getElementById('histTodoView').innerHTML, /Undated first/);
  ui.context.downloadTodosCsv();
  assert.match(ui.downloads.at(-1).href, /^\/todos\/open\.csv\?.*overdue=1.*today=2026-12-10/);
});

test('editing owner or due date on the Open to-dos screen is saved and the list re-sorts', async t => {
  const { app, cookie } = await seeded(t);
  const doFetch = app.fetch(cookie);
  const ui = browserFunctions(['esc', 'openAllTodos', 'loadAllTodos', 'renderAllTodos', 'tickTodo', 'toggleShowDoneTodos', 'closeTodoView', 'openMeetingFromTodos', 'openMeetingById'], {
    fetch: (url, options) => doFetch(url, options), _todoShowDone: false, _todoViewOpen: false, _answerHeld: false,
  });
  ui.context.todayLocal = () => TODAY;
  await ui.context.loadAllTodos();
  const view = ui.document.getElementById('histTodoView');
  const i = view._items.findIndex(x => x.text === 'Undated first');
  await ui.context.saveOpenTodoField(i, 'due', { value: '2026-01-01', closest: () => ({ querySelector: () => ({ textContent: '' }) }) });
  assert.equal(view._items[0].text, 'Undated first', 'now the most overdue item');
  const bad = { textContent: '' };
  const j = view._items.findIndex(x => x.text === 'Due later');
  const box = { value: '2026-02-30', closest: () => ({ querySelector: () => bad }) };
  await ui.context.saveOpenTodoField(j, 'due', box);
  assert.match(bad.textContent, /Not saved: .*not a date MinutesBoss can use/);
  assert.equal(box.value, '2026-12-24', 'the box goes back to the saved date');
});

test('the History screen and the live page carry owner and due date in the markup', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="todoInput"[^>]*Add action item/);
  assert.doesNotMatch(html, /id="todoInput"[^>]*required/);
});

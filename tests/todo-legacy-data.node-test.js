'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const legacy = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy-todos.json'), 'utf8'));
const relogin = async app => (await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' })).headers.get('set-cookie').split(';')[0];
const stored = async (app, cookie, id) => (await app.request('GET', `/meeting/${id}`, undefined, cookie)).body.meeting.todos;

// The old lists go into the database exactly as the old version wrote them (no route validates them).
async function oldData(t) {
  const app = await server(t);
  const cookie = await app.register();
  const old = await seedMeeting(app, cookie, { title: legacy.old_meeting.title });
  // Write the raw old JSON straight into the saved meeting through the same route the old live page used.
  await app.request('POST', '/meeting/todos', { id: old.meetingId, todos: JSON.stringify(legacy.old_meeting.todos) }, cookie);
  return { app, cookie, id: old.meetingId };
}

test('meetings saved before owner and due date open, list, tick and export with both blank, and no data is lost', async t => {
  const { app, id, cookie: first } = await oldData(t);
  let cookie = first;
  const original = JSON.parse(await stored(app, cookie, id));
  assert.deepEqual(original, legacy.old_meeting.todos, 'the old list is stored untouched');
  await app.restart();   // and still readable by the new server
  cookie = await relogin(app);

  const open = (await app.request('GET', '/todos/open?today=2026-12-10', undefined, cookie)).body;
  assert.deepEqual(open.items.map(i => [i.text, i.owner, i.due, i.overdue]), [
    ['A plain string from the very first version', '', '', false],
    ['Object with only text', '', '', false],
    ['Open with a time', '', '', false],
  ]);
  assert.deepEqual(open.owners, []);

  // Tick the plain string by position and an object by id.
  assert.equal((await app.request('POST', '/todos/update', { meetingId: id, index: 0, text: legacy.old_meeting.todos[0], done: true }, cookie)).status, 200);
  assert.equal((await app.request('POST', '/todos/update', { meetingId: id, id: 1700000000002, done: true }, cookie)).status, 200);
  let list = JSON.parse(await stored(app, cookie, id));
  assert.equal(list[0].done, true);
  assert.equal(list[0].text, legacy.old_meeting.todos[0]);
  assert.equal(list[3].time, '09:16', 'untouched fields of the old item are kept');
  assert.equal(list.length, 4);

  // Old items can be given an owner and a date later.
  assert.equal((await app.request('POST', '/todos/update', { meetingId: id, index: 1, text: 'Object with only text', owner: 'Sam', due: '2026-12-11' }, cookie)).status, 200);
  list = JSON.parse(await stored(app, cookie, id));
  assert.deepEqual([list[1].owner, list[1].due], ['Sam', '2026-12-11']);

  for (const [url, pattern] of [
    [`/meeting/${id}/todos.txt`, /COMPLETED:\r\n {2}\[x\] A plain string from the very first version\r\n/],
    [`/meeting/${id}/todos.ics`, /SUMMARY:Ticked long ago\r\nSTATUS:COMPLETED/],
    [`/meeting/${id}/recap.md`, /- \[x\] A plain string from the very first version\n- \[ \] Object with only text \(owner: Sam, due: 2026-12-11\)\n- \[x\] Ticked long ago\n- \[x\] Open with a time/],
  ]) {
    const res = await app.fetch(cookie)(url);
    assert.equal(res.status, 200, url);
    assert.match(await res.text(), pattern, url);
  }
  const csv = await app.fetch(cookie)('/todos/open.csv?done=1').then(r => r.text());
  assert.match(csv, /"","","Open","Old planning meeting","","Open with a time"|"","","Done","Old planning meeting","","Open with a time"/);
});

test('the History To-dos tab draws old items with empty owner and due boxes, and ticking one works', async t => {
  const { app, cookie, id } = await oldData(t);
  const doFetch = app.fetch(cookie);
  const ui = browserFunctions(['esc', 'loadMeetingDetail', 'renderRecap', 'showTab', 'setGenProgress', 'renderTranscriptTab', 'renderSpeakerLines', 'speakerLabel', 'setFollowUpButton', 'tickHistoryTodo'], {
    fetch: (url, options) => doFetch(url, options), currentHistMeetingId: null, historyTodos: [], _genBusy: false,
  });
  await ui.context.loadMeetingDetail(id, legacy.old_meeting.title);
  const html = ui.document.getElementById('histTodos').innerHTML;
  assert.match(html, /A plain string from the very first version/);
  assert.equal((html.match(/placeholder="Who\?"/g) || []).length, 4);
  assert.doesNotMatch(html, /Overdue|undefined|null/);
  assert.equal((html.match(/value=""/g) || []).length, 8, 'owner and due start empty');
  await ui.context.tickHistoryTodo(1, true);
  assert.equal(JSON.parse(await stored(app, cookie, id))[1].done, true);
});

test('a carried old item still shows where it came from and loses nothing when it is carried again', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'Old project' }, cookie)).body;
  const first = await seedMeeting(app, cookie, { title: legacy.old_meeting.title });
  await app.request('POST', '/meeting/todos', { id: first.meetingId, todos: JSON.stringify(legacy.old_meeting.todos) }, cookie);
  await new Promise(resolve => setTimeout(resolve, 15));
  const second = await seedMeeting(app, cookie, { title: legacy.newer_meeting.title });
  for (const m of [first, second]) await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: project.id }, cookie);
  const carried = JSON.parse(JSON.stringify(legacy.newer_meeting.todos));
  carried[0].carried.meetingId = first.meetingId;
  assert.equal((await app.request('POST', '/meeting/todos', { id: second.meetingId, todos: JSON.stringify(carried) }, cookie)).status, 200);
  const items = (await app.request('GET', `/todos/open?project=${project.id}`, undefined, cookie)).body.items;
  const item = items.find(i => i.text === 'Carried from last time');
  assert.equal(item.carriedFrom.title, legacy.old_meeting.title);
  assert.deepEqual([item.owner, item.due], ['', '']);
  const lastTime = (await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body;
  assert.equal(lastTime.meeting_count, 2);
});

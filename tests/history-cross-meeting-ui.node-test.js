'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const panel = page.slice(page.indexOf('id="historyPanel"'));

test('the History screen has labelled Open to-dos, ask-the-past and recap download controls, wired to functions that exist', () => {
  assert.match(panel, /id="histOpenTodosBtn" onclick="openAllTodos\(\)"[^>]*title="[^"]+"[^>]*>[^<]*<i class="ti ti-checklist"[^>]*><\/i> Open to-dos/);
  assert.match(panel, /id="histAskInput"[^>]*aria-label="Ask a question about your past meetings"/);
  assert.match(panel, /id="histAskBtn" onclick="askPastMeetings\(\)"[^>]*title="[^"]*sent to your AI provider/);
  assert.match(panel, /id="histRecapDownloadBtn" onclick="downloadRecap\(\)"[^>]*>[^<]*<i[^>]*><\/i> Download recap \(\.md\)/);
  for (const fn of ['openAllTodos', 'askPastMeetings', 'downloadRecap', 'tickTodo', 'tickHistoryTodo', 'closeTodoView', 'downloadMeetingTodosIcs']) {
    assert.match(page, new RegExp('function ' + fn + '\\('), fn + ' is defined');
  }
  assert.ok(panel.indexOf('id="histSearchInput"') < panel.indexOf('id="histAskInput"'), 'search stays above the new controls');
  assert.ok(panel.indexOf('id="histAskInput"') < panel.indexOf('id="histList"'));
  assert.match(page, /@media \(max-width: 520px\) \{ \.history-panel \{ width: 100vw; \} \}/, 'the panel fits a narrow window');
});

test('the live Ask box and its button are untouched', () => {
  assert.match(page, /id="askBtn" onclick="submitTypedQuestion\(\)"/);
  assert.match(page, /<input type="search" id="askInput"/);
});

test('the Open to-dos view lists items with their meeting, ticking saves them, and an empty list explains itself', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Budget <review>', todos: [{ id: 1, text: 'Send "figures"', done: false }, { id: 2, text: 'Old thing', done: true }] });
  const doFetch = app.fetch(cookie);
  const calls = [];
  const ui = browserFunctions(['esc', 'openAllTodos', 'loadAllTodos', 'renderAllTodos', 'tickTodo', 'toggleShowDoneTodos', 'closeTodoView'], {
    fetch(url, options) { calls.push([url, options && options.method]); return doFetch(url, options); },
    _todoViewOpen: false, _todoShowDone: false,
  });
  await ui.context.openAllTodos();
  const view = ui.document.getElementById('histTodoView');
  assert.match(view.innerHTML, /Open to-dos/);
  assert.match(view.innerHTML, /Send &quot;figures&quot;|Send "figures"/);
  assert.match(view.innerHTML, /Budget &lt;review&gt;/, 'the meeting title is escaped and shown');
  assert.doesNotMatch(view.innerHTML, /Old thing/, 'done items are hidden by default');
  assert.equal(ui.document.getElementById('histList').style.display, 'none');

  await ui.context.tickTodo(0, true);
  assert.deepEqual(calls.map(c => c[0]), ['/todos/open', '/todos/update', '/todos/open']);
  assert.match(view.innerHTML, /Nothing left to do/);

  ui.context.toggleShowDoneTodos(true);
  for (let i = 0; i < 50 && !/Old thing/.test(view.innerHTML); i++) await new Promise(r => setTimeout(r, 50));
  assert.match(view.innerHTML, /Old thing/);
  assert.match(view.innerHTML, /todo-row done/);
});

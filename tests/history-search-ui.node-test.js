'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

function historyUi(app, cookie) {
  return browserFunctions(['esc', 'loadHistoryList', 'histSearchInput', 'clearHistSearch'], { fetch: app.fetch(cookie), _histSearchTimer: null });
}
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.fail('the list did not update in time');
}

test('the History screen has a labelled search box above the meeting list', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const panel = page.slice(page.indexOf('id="historyPanel"'));
  assert.ok(panel.indexOf('id="histSearchInput"') > 0, 'search box exists');
  assert.ok(panel.indexOf('id="histSearchInput"') < panel.indexOf('id="histList"'), 'search box comes before the list');
  assert.match(panel, /aria-label="Search all saved meetings"/);
  assert.match(panel, /id="histSearchClear"[^>]*title="Clear search/);
});

test('searching narrows the list with snippets, no match says so, clearing restores every meeting', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Budget talk', transcript: 'We argued about the marmalade budget for next year.' });
  await seedMeeting(app, cookie, { title: 'Hiring', transcript: 'Interviews are scheduled.' });
  const ui = historyUi(app, cookie);
  const input = ui.document.getElementById('histSearchInput');
  const list = ui.document.getElementById('histList');

  await ui.context.loadHistoryList();
  assert.equal(list.children.length, 2, 'all meetings listed');

  input.value = 'marmalade';
  ui.context.histSearchInput();
  await until(() => list.children.length === 1);
  assert.equal(list.children.length, 1);
  assert.match(list.children[0].innerHTML, /Budget talk/);
  assert.match(list.children[0].innerHTML, /<mark>marmalade<\/mark>/);
  assert.equal(ui.document.getElementById('histSearchClear').style.display, '');

  input.value = 'zzzz-nothing';
  ui.context.histSearchInput();
  await until(() => /No meetings match/.test(list.innerHTML));
  assert.equal(list.children.length, 0);
  assert.match(list.innerHTML, /No meetings match/);
  assert.match(list.innerHTML, /clear the search/i);

  ui.context.clearHistSearch();
  await until(() => list.children.length === 2);
  assert.equal(input.value, '');
  assert.equal(list.children.length, 2, 'clearing restores the full list');
  assert.doesNotMatch(list.innerHTML, /No meetings match/);
  assert.equal(ui.document.getElementById('histSearchClear').style.display, 'none');
});

test('search text is escaped in the list and in the no-match message', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await seedMeeting(app, cookie, { title: 'Plain', transcript: 'A <b>bold</b> claim was made.' });
  const ui = historyUi(app, cookie);
  ui.document.getElementById('histSearchInput').value = '<b>bold</b>';
  await ui.context.loadHistoryList();
  const html = ui.document.getElementById('histList').children[0].innerHTML;
  assert.doesNotMatch(html, /<b>bold<\/b>/);
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
  ui.document.getElementById('histSearchInput').value = '<img src=x>';
  await ui.context.loadHistoryList();
  assert.doesNotMatch(ui.document.getElementById('histList').innerHTML, /<img/);
});

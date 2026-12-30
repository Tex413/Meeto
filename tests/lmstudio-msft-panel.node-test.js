'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');

test('with LM Studio selected the To Do panel says it is disabled, offers .ics and shows no setup form', async t => {
  const app = await server(t);
  const cookie = await app.register();
  // A saved client ID: the refusal must not be mistaken for "never set up".
  assert.equal((await app.request('POST', '/msft/save-client', { clientId: 'synthetic-client' }, cookie)).status, 200);
  assert.equal((await app.request('POST', '/user/settings', { provider: 'lmstudio' }, cookie)).status, 200);

  const ui = browserFunctions(['renderMsftPanel', 'renderMsftUnavailable', 'renderMsftSetup', 'exportTodosIcs', 'icsEscape', 'icsFold'], {
    fetch: app.fetch(cookie), todos: [{ text: 'Synthetic action', done: false }],
  });
  ui.document.getElementById('msftBtnLabel').textContent = 'Connected ✓';
  await ui.run('renderMsftPanel()');

  const panel = ui.document.getElementById('msftPanel').innerHTML;
  assert.match(panel, /Microsoft To Do is disabled with the local AI backend/);
  assert.match(panel, /onclick="exportTodosIcs\(\)"[^>]*>.*Export \.ics for Outlook/);
  assert.doesNotMatch(panel, /msftClientInput|Azure|Save & sign in/);
  assert.equal(ui.document.getElementById('msftBtnLabel').textContent, 'To Do');

  ui.run('exportTodosIcs()');
  assert.equal(ui.downloads.length, 1);
  assert.match(await ui.blobs[0].text(), /SUMMARY:Synthetic action/);
});

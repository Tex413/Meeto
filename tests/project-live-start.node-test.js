'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('a meeting started in a project is filed in it from the first save, with no later step', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'Weekly sync' }, cookie)).body;
  const started = await app.request('POST', '/meeting/start', { title: 'Standup', projectId: project.id }, cookie);
  assert.equal(started.status, 200);
  assert.equal(started.body.project_id, project.id);
  // Still running (never ended, one autosave): the list already shows the project.
  await app.request('POST', '/meeting/update', { id: started.body.id, transcript: 'hello there', wordCount: 2, totalCards: 0 }, cookie);
  const list = (await app.request('GET', '/meetings', undefined, cookie)).body;
  assert.equal(list[0].project_id, project.id);
  assert.equal(list[0].project_name, 'Weekly sync');
  assert.equal((await app.request('GET', `/meetings?project=${project.id}`, undefined, cookie)).body.length, 1);
});

test('no project leaves the meeting unfiled; a project that is not the account\'s is refused with a fix-it message', async t => {
  const app = await server(t);
  const cookie = await app.register('a@example.invalid');
  const other = await app.register('b@example.invalid');
  const foreign = (await app.request('POST', '/projects', { name: 'Theirs' }, other)).body;
  const plain = await app.request('POST', '/meeting/start', { title: 'No project' }, cookie);
  assert.equal(plain.body.project_id, null);
  const empty = await app.request('POST', '/meeting/start', { title: 'Blank', projectId: null }, cookie);
  assert.equal(empty.body.project_id, null);
  const refused = await app.request('POST', '/meeting/start', { title: 'Sneaky', projectId: foreign.id }, cookie);
  assert.equal(refused.status, 404);
  assert.match(refused.body.message, /Pick another project/);
  assert.equal((await app.request('GET', '/meetings', undefined, cookie)).body.length, 2, 'the refused start created nothing');
});

test('the live page has a labelled project picker before Record, and Record sends the choice', () => {
  assert.match(html, /<select id="liveProject"[^>]*aria-label="Project for this meeting"/);
  assert.match(html, /<option value="">No project<\/option>/);
  assert.match(html, /onclick="newLiveProject\(\)"/);
  const start = html.slice(html.indexOf('async function startMeeting()'), html.indexOf('async function autoSave()'));
  assert.match(start, /projectId/);
  assert.ok(html.indexOf('id="liveProject"') < html.indexOf('id="startMeetingBtn"'), 'the picker comes before the Record button');
});

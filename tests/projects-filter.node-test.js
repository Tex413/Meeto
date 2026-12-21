'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

async function seeded(t) {
  const app = await server(t);
  const cookie = await app.register();
  const alpha = (await app.request('POST', '/projects', { name: 'Alpha' }, cookie)).body;
  const beta = (await app.request('POST', '/projects', { name: 'Beta' }, cookie)).body;
  const inAlpha = await seedMeeting(app, cookie, { title: 'Alpha budget talk', transcript: 'The budget for the launch was discussed at length by everybody present in the room today.' });
  const inBeta = await seedMeeting(app, cookie, { title: 'Beta budget talk', transcript: 'The budget for the migration was set by the finance lead and nobody objected to the number.' });
  const loose = await seedMeeting(app, cookie, { title: 'Loose ends', transcript: 'A meeting about nothing in particular, although the budget came up briefly near the very end.' });
  await app.request('POST', `/meeting/${inAlpha.meetingId}/project`, { projectId: alpha.id }, cookie);
  await app.request('POST', `/meeting/${inBeta.meetingId}/project`, { projectId: beta.id }, cookie);
  return { app, cookie, alpha, beta, ids: { alpha: inAlpha.meetingId, beta: inBeta.meetingId, loose: loose.meetingId } };
}
const titles = body => (Array.isArray(body) ? body : body.results).map(m => m.title).sort();

test('the list can be limited to one project, to meetings in no project, or shown in full', async t => {
  const { app, cookie, alpha } = await seeded(t);
  assert.deepEqual(titles((await app.request('GET', '/meetings', undefined, cookie)).body), ['Alpha budget talk', 'Beta budget talk', 'Loose ends']);
  assert.deepEqual(titles((await app.request('GET', '/meetings?project=' + alpha.id, undefined, cookie)).body), ['Alpha budget talk']);
  assert.deepEqual(titles((await app.request('GET', '/meetings?project=none', undefined, cookie)).body), ['Loose ends']);
  assert.deepEqual(titles((await app.request('GET', '/meetings?project=all', undefined, cookie)).body).length, 3);
  assert.equal((await app.request('GET', '/meetings?project=99999', undefined, cookie)).status, 404);
});

test('search works inside the filter and still searches everything without one', async t => {
  const { app, cookie, alpha, beta } = await seeded(t);
  assert.deepEqual(titles((await app.request('GET', '/meetings/search?q=budget', undefined, cookie)).body), ['Alpha budget talk', 'Beta budget talk', 'Loose ends']);
  assert.deepEqual(titles((await app.request('GET', `/meetings/search?q=budget&project=${alpha.id}`, undefined, cookie)).body), ['Alpha budget talk']);
  assert.deepEqual(titles((await app.request('GET', '/meetings/search?q=budget&project=none', undefined, cookie)).body), ['Loose ends']);
  assert.deepEqual(titles((await app.request('GET', `/meetings/search?q=migration&project=${alpha.id}`, undefined, cookie)).body), [], 'a word only in another project finds nothing here');
  assert.deepEqual(titles((await app.request('GET', `/meetings/search?q=migration&project=${beta.id}`, undefined, cookie)).body), ['Beta budget talk']);
  const hit = (await app.request('GET', `/meetings/search?q=launch&project=${alpha.id}`, undefined, cookie)).body.results[0];
  assert.equal(hit.project_name, 'Alpha');
});

test('the History screen sends the chosen project with the list and with a search', async () => {
  const { browserFunctions } = require('./fixtures/flow-harness');
  const sent = [];
  const ui = browserFunctions(['esc', 'loadHistoryList'], {
    fetch(url) { sent.push(url); return Promise.resolve({ ok: true, status: 200, json: async () => (url.includes('/search') ? { results: [] } : []) }); },
    _projectFilter: '7', _histSearchTimer: null,
  });
  await ui.context.loadHistoryList();
  ui.document.getElementById('histSearchInput').value = 'budget plan';
  await ui.context.loadHistoryList();
  ui.run("_projectFilter = 'none'");
  await ui.context.loadHistoryList();
  assert.deepEqual(sent, ['/meetings?project=7', '/meetings/search?q=budget%20plan&project=7', '/meetings/search?q=budget%20plan&project=none']);
  assert.match(ui.document.getElementById('histList').innerHTML, /No meetings outside any project match/);
});

test('an empty project says how to fill it, and the Project box lists "All meetings", "No project" and each project', async () => {
  const { browserFunctions } = require('./fixtures/flow-harness');
  const ui = browserFunctions(['esc', 'loadHistoryList'], {
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => [] }), _projectFilter: '3', _histSearchTimer: null,
  });
  await ui.context.loadHistoryList();
  assert.match(ui.document.getElementById('histList').innerHTML, /No meetings in this project yet/);
  ui.run("_projects = [{ id: 3, name: 'Alpha', meeting_count: 0 }]; _unfiledCount = 2; renderProjectControls();");
  const select = ui.document.getElementById('histProjectFilter').innerHTML;
  assert.match(select, /All meetings/);
  assert.match(select, /No project \(2\)/);
  assert.match(select, /Alpha \(0\)/);
});

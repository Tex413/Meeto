'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { buildAccount, download, withoutIdentity, restore } = require('./fixtures/backup');

test('export, restore into an empty account, export again: same meetings, projects, notes and decisions', async t => {
  const first = await server(t);
  const mine = await buildAccount(first);
  const original = await download(first, mine.cookie);

  const second = await server(t);
  const cookie = await second.register('other@example.invalid');
  assert.equal((await restore(second, cookie, original)).status, 200);
  const again = await download(second, cookie);

  const a = withoutIdentity(original), b = withoutIdentity(again);
  assert.equal(a.meetings.length, 3);
  assert.ok(a.projects.find(p => p.name === 'Launch').decisions.length >= 1, 'the sample really has decisions');
  assert.equal(a.projects.find(p => p.name === 'Launch').note, 'Launch notes for Alex.');
  assert.deepEqual(b, a);
  assert.equal(JSON.parse(again).account, 'other@example.invalid');
});

test('an older version 1 file (no speaker lines, no decisions) restores too', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const file = { format: 'meeteor-all-my-data', version: 1, exported_at: '2026-12-13T21:40:46.236Z', account: 'old@example.invalid', meeting_count: 1, projects: [],
    meetings: [{ id: 1, title: 'Old call', started_at: '2026-12-13T21:40:32.333Z', ended_at: '2026-12-13T21:41:32.333Z', word_count: 5, project: null, context: '', transcript: 'An old call about the plan for the quarter.', recap: null, todos: ['Plain string item'], cards: [] }] };
  const r = await restore(app, cookie, file);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = (await app.request('GET', '/meetings', undefined, cookie)).body[0].id;
  const detail = (await app.request('GET', `/meeting/${id}`, undefined, cookie)).body;
  assert.deepEqual(JSON.parse(detail.meeting.todos).map(x => x.text), ['Plain string item']);
});

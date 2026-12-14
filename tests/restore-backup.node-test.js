'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { buildAccount, download, restore } = require('./fixtures/backup');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('a backup file brings its meetings back with transcript, recap, to-dos, cards and speaker names', async t => {
  const first = await server(t);
  const mine = await buildAccount(first);
  const file = await download(first, mine.cookie);

  const second = await server(t);
  const cookie = await second.register('new@example.invalid');
  const result = await restore(second, cookie, file);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.added, 3);
  assert.equal(result.body.skipped, 0);
  assert.match(result.body.message, /Added 3 meetings/);

  const list = (await second.request('GET', '/meetings', undefined, cookie)).body;
  assert.deepEqual(list.map(m => m.title).sort(), ['Release review', 'Second meeting', 'Third meeting']);
  const review = list.find(m => m.title === 'Release review');
  assert.ok(review.started_at && review.ended_at);
  assert.equal(review.project_name, 'Launch');

  const detail = (await second.request('GET', `/meeting/${review.id}`, undefined, cookie)).body;
  assert.match(detail.meeting.transcript, /release plan/);
  assert.match(JSON.parse(detail.meeting.summary).summary, /reviewed the release plan/);
  const todos = JSON.parse(detail.meeting.todos);
  assert.deepEqual(todos.map(x => [x.text, x.done, x.owner || '', x.due || '']), [['Send the release notes', false, 'Alex', '2026-12-18'], ['Book the review', true, '', '']]);
  assert.equal(detail.cards.length, 2);
  const fee = detail.cards.find(c => c.title === 'Fee');
  assert.equal(!!fee.pinned, true);
  assert.deepEqual(fee.doc_sources.map(d => d.name), ['Price list.txt']);
  assert.equal(detail.cards.find(c => c.title === 'Other').pinned ? 1 : 0, 0);
  assert.deepEqual(detail.meeting.speakers, { me: 'Dana', others: 'Client', lines: { 1: 'Alex' } });
  assert.equal(detail.meeting.turn_list.length, 2);
  const projects = (await second.request('GET', '/projects', undefined, cookie)).body.projects;
  assert.deepEqual(projects.map(p => p.name).sort(), ['Empty project', 'Launch']);
});

test('History has a labelled Restore from backup control next to All my data that reports counts beside it', () => {
  assert.match(html, /id="histAllDataBtn"[\s\S]{0,900}id="histRestoreBtn"[^>]*><i class="ti [^"]+" aria-hidden="true"><\/i> Restore from backup/);
  assert.match(html, /<input type="file" id="histRestoreFile" accept="[^"]*\.json[^"]*"/);
  assert.match(html, /id="histRestoreNote" role="status" aria-live="polite"/);
  const code = html.match(/async function restoreFromBackup[\s\S]*?\n\}\n/)[0];
  assert.match(code, /fetch\('\/restore'/);
  assert.doesNotMatch(code, /alert\(/);
});

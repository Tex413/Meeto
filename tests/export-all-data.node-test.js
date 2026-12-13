'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const download = async (app, cookie) => {
  const response = await app.fetch(cookie)('/export/all.json');
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, data: response.status === 200 ? JSON.parse(text) : null };
};

test('the file holds every meeting with transcript, cards, to-dos, recap, project and notes', async t => {
  const app = await server(t);
  const cookie = await app.register('me@example.invalid');
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const project = (await app.request('POST', '/projects', { name: 'Weekly sync' }, cookie)).body;
  assert.equal((await app.request('POST', `/project/${project.id}/note`, { note: 'Pricing sync with Alex.' }, cookie)).status, 200);
  const docs = await app.request('POST', '/documents/upload', { name: 'Price list.txt', data: Buffer.from('The licence fee is forty thousand dollars per site every year.').toString('base64') }, cookie);
  const a = await seedMeeting(app, cookie, { title: 'Release review', cards: [
    { tag: 'general', title: 'Fee', body: 'Forty thousand.', docs: [docs.body.id] }, { tag: 'general', title: 'Other', body: 'Second card.' }],
    todos: [{ id: 1, text: 'Send the release notes', done: false, owner: 'Alex', due: '2026-12-18' }] });
  const b = await seedMeeting(app, cookie, { title: 'Second meeting' });
  assert.equal((await app.request('POST', `/meeting/${a.meetingId}/summarize`, undefined, cookie)).status, 200);
  assert.equal((await app.request('POST', `/meeting/${a.meetingId}/project`, { projectId: project.id }, cookie)).status, 200);

  const file = await download(app, cookie);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-type'), /application\/json/);
  assert.match(file.headers.get('content-disposition'), /attachment; filename="meeteor-all-my-data-\d{4}-\d{2}-\d{2}\.json"/);
  assert.equal(file.data.meeting_count, 2);
  assert.equal(file.data.account, 'me@example.invalid');
  const first = file.data.meetings.find(m => m.title === 'Release review');
  assert.match(first.transcript, /release plan/);
  assert.equal(first.project, 'Weekly sync');
  assert.match(first.recap.summary, /reviewed the release plan/);
  assert.deepEqual(first.todos.map(x => [x.text, x.owner, x.due]), [['Send the release notes', 'Alex', '2026-12-18']]);
  assert.deepEqual(first.cards.map(c => c.title).sort(), ['Fee', 'Other']);
  assert.deepEqual(first.cards.find(c => c.title === 'Fee').documents, ['Price list.txt']);
  assert.deepEqual(file.data.projects.map(p => [p.name, p.note]), [['Weekly sync', 'Pricing sync with Alex.']]);
  assert.ok(file.data.meetings.find(m => m.title === 'Second meeting'));
});

test('deleted meetings and deleted cards are not in the file', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const keep = await seedMeeting(app, cookie, { title: 'Keep me', cards: [{ tag: 'general', title: 'Kept card', body: 'a' }, { tag: 'general', title: 'Removed card', body: 'b' }] });
  const gone = await seedMeeting(app, cookie, { title: 'Delete me', cards: [{ tag: 'general', title: 'Ghost card', body: 'c' }] });
  assert.equal((await app.request('POST', '/card/update', { id: keep.cardIds[1], deleted: true }, cookie)).status, 200);
  assert.equal((await app.request('DELETE', `/meeting/${gone.meetingId}`, undefined, cookie)).status, 200);
  const file = await download(app, cookie);
  assert.deepEqual(file.data.meetings.map(m => m.title), ['Keep me']);
  assert.doesNotMatch(file.text, /Removed card|Ghost card|Delete me/);
  assert.deepEqual(file.data.meetings[0].cards.map(c => c.title), ['Kept card']);
});

test('the file never holds API keys, password hashes or license secrets', async t => {
  const app = await server(t);
  const cookie = await app.register('secret@example.invalid');
  await app.request('POST', '/user/settings', { provider: 'openai', openaiKey: 'sk-flow-valid', anthropicKey: 'sk-ant-flow-valid', eiaApiKey: 'eia-secret-value' }, cookie);
  await seedMeeting(app, cookie, { title: 'Normal' });
  const file = await download(app, cookie);
  assert.doesNotMatch(file.text, /sk-flow-valid|sk-ant-flow-valid|eia-secret-value|flow-password/);
  assert.doesNotMatch(file.text, /pwd_hash|openai_key|anthropic_key|license_key|reset_token|msft_tokens/i);
  assert.deepEqual(Object.keys(file.data).sort(), ['account', 'exported_at', 'format', 'meeting_count', 'meetings', 'projects', 'version']);
});

test('the History screen has a labelled All my data download', () => {
  assert.match(html, /id="histAllDataBtn" href="\/export\/all\.json" download[^>]*><i class="ti ti-database-export" aria-hidden="true"><\/i> All my data<\/a>/);
});

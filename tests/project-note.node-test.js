'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { recurring, startIn, ask } = require('./fixtures/continuity');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('a project note is saved, edited, cleared and shown in Last time; it has a size limit and belongs to the account', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  assert.equal((await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body.project.note, '');
  const saved = await app.request('POST', `/project/${project.id}/note`, { note: '  Purpose: weekly sync. People: Alex, Jamie. "TTM" means time to market.  ' }, cookie);
  assert.equal(saved.status, 200);
  assert.equal((await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body.project.note, 'Purpose: weekly sync. People: Alex, Jamie. "TTM" means time to market.');
  await app.request('POST', `/project/${project.id}/note`, { note: 'Edited' }, cookie);
  assert.equal((await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body.project.note, 'Edited');
  const long = await app.request('POST', `/project/${project.id}/note`, { note: 'x'.repeat(1001) }, cookie);
  assert.equal(long.status, 400);
  assert.match(long.body.message, /too long/);
  await app.request('POST', `/project/${project.id}/note`, { note: '' }, cookie);
  assert.equal((await app.request('GET', `/project/${project.id}/lasttime`, undefined, cookie)).body.project.note, '');
  const stranger = await app.register('stranger@example.invalid');
  assert.equal((await app.request('POST', `/project/${project.id}/note`, { note: 'mine now' }, stranger)).status, 404);
});

test('the note goes to the AI provider with live cards and answers like the Context box, and only for its own project', async t => {
  const app = await server(t);
  const { cookie, project } = await recurring(app);
  const other = (await app.request('POST', '/projects', { name: 'Other' }, cookie)).body;
  await app.request('POST', `/project/${project.id}/note`, { note: 'TTM means time to market.' }, cookie);
  const live = await startIn(app, cookie, project);
  const mark = app.sentToProvider().length;
  assert.equal((await ask(app, cookie, { projectId: project.id, meetingId: live })).status, 200);
  const sent = app.sentToProvider().slice(mark).join('\n');
  assert.match(sent, /PROJECT NOTE/);
  assert.match(sent, /TTM means time to market/);
  assert.doesNotMatch(sent, /Send the release notes|Sync week 1/, 'the note alone sends no earlier meeting');
  await ask(app, cookie, { projectId: other.id });
  assert.equal(app.sentToProvider().slice(mark + 1).join('\n').includes('TTM'), false);
  const bare = await app.request('POST', '/proxy', { max_tokens: 50, system: 'plain', messages: [{ role: 'user', content: 'hi' }] }, cookie);
  assert.equal(bare.body.minutesboss, undefined, 'a call that names no project is unchanged');
});

test('the live page lets the customer write and save the note', () => {
  assert.match(html, /<textarea id="projectNote"[^>]*maxlength="1000"/);
  assert.match(html, /onclick="saveProjectNote\(\)"/);
});

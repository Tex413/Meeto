'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { buildAccount, download, restore } = require('./fixtures/backup');

async function setup(t) {
  const app = await server(t);
  const mine = await buildAccount(app);
  const text = await download(app, mine.cookie);
  const target = await server(t);
  const cookie = await target.register('fresh@example.invalid');
  await target.request('POST', '/projects', { name: 'Keep' }, cookie);
  const snapshot = async () => JSON.stringify([(await target.request('GET', '/meetings', undefined, cookie)).body, (await target.request('GET', '/projects', undefined, cookie)).body]);
  return { text, target, cookie, snapshot };
}

test('files that are not a usable backup are refused with plain advice and change nothing', async t => {
  const { text, target, cookie, snapshot } = await setup(t);
  const before = await snapshot();
  const data = JSON.parse(text);
  const cases = {
    'not JSON': ['This is not json at all', /not a complete Meeteor backup/],
    'empty': ['   ', /empty/],
    'another product': [JSON.stringify({ format: 'other-tool-export', version: 1, meetings: [] }), /not a Meeteor "All my data" backup/],
    'a JSON list': ['[1,2,3]', /not a Meeteor "All my data" backup/],
    'newer version': [JSON.stringify({ ...data, version: 3 }), /newer Meeteor/],
    'no version': [JSON.stringify({ ...data, version: undefined }), /does not say which version/],
    'truncated text': [text.slice(0, Math.floor(text.length / 2)), /cut off/],
    'count mismatch': [JSON.stringify({ ...data, meetings: data.meetings.slice(0, 1) }), /says it holds 3 meetings but only 1/],
    'no meeting list': [JSON.stringify({ ...data, meetings: undefined, meeting_count: undefined }), /incomplete/],
  };
  for (const [name, [body, message]] of Object.entries(cases)) {
    const r = await restore(target, cookie, body);
    assert.equal(r.status, 400, name + ': ' + JSON.stringify(r.body));
    assert.match(r.body.message, message, name);
    assert.match(r.body.message, /Download|Choose|Update|Nothing was changed/, name + ' says what to do');
    assert.equal(await snapshot(), before, name + ' changed History');
  }
});

test('a half-valid file leaves no half a restore', async t => {
  const { text, target, cookie, snapshot } = await setup(t);
  const before = await snapshot();
  const data = JSON.parse(text);
  data.meetings[2].started_at = 'not a date';
  const r = await restore(target, cookie, data);
  assert.equal(r.status, 400);
  assert.match(r.body.message, /Meeting 3/);
  assert.match(r.body.message, /nothing was changed/);
  assert.equal(await snapshot(), before);
  data.meetings[2].started_at = '2026-01-01T00:00:00.000Z';
  data.meetings[1].cards = [{ title: 5 }];
  assert.equal((await restore(target, cookie, data)).status, 400);
  data.meetings[1].cards = [];
  data.meetings[0].transcript = 42;
  assert.equal((await restore(target, cookie, data)).status, 400);
  assert.equal(await snapshot(), before);
});

test('a file over the size limit is refused before it is read', async t => {
  const { target, cookie, snapshot } = await setup(t);
  const before = await snapshot();
  const big = '{"format":"meeteor-all-my-data","pad":"' + 'x'.repeat(51 * 1024 * 1024) + '"}';
  const r = await restore(target, cookie, big);
  assert.equal(r.status, 413);
  assert.match(r.body.message, /larger than 50 MB/);
  assert.match(r.body.message, /Nothing was changed/);
  assert.equal(await snapshot(), before);
});

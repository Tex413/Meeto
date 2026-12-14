'use strict';
// An account with two projects, three meetings (recap, to-dos with owner and due date, pinned cards with document
// names, speaker names) and the "All my data" file it downloads. Built only through the product's own routes.
const assert = require('node:assert/strict');
const { seedMeeting, useKey } = require('./meetings');

const TURNS = [
  { who: 'me', text: 'We reviewed the release plan today.', time: '10:00:01' },
  { who: 'others', text: 'Alex will send the release notes by Friday and Jamie will book the customer review.', time: '10:00:20' },
];

async function buildAccount(app, email = 'owner@example.invalid') {
  const cookie = await app.register(email);
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const launch = (await app.request('POST', '/projects', { name: 'Launch' }, cookie)).body;
  await app.request('POST', '/projects', { name: 'Empty project' }, cookie);
  assert.equal((await app.request('POST', `/project/${launch.id}/note`, { note: 'Launch notes for Alex.' }, cookie)).status, 200);
  const doc = await app.request('POST', '/documents/upload', { name: 'Price list.txt', data: Buffer.from('The licence fee is forty thousand dollars per site every year.').toString('base64') }, cookie);
  const a = await seedMeeting(app, cookie, { title: 'Release review', turns: TURNS,
    cards: [{ tag: 'general', title: 'Fee', body: 'Forty thousand.', docs: [doc.body.id] }, { tag: 'general', title: 'Other', body: 'Second card.' }],
    todos: [{ id: 1, text: 'Send the release notes', done: false, owner: 'Alex', due: '2026-12-18' }, { id: 2, text: 'Book the review', done: true }] });
  const b = await seedMeeting(app, cookie, { title: 'Second meeting', transcript: 'The second meeting covered hiring and the budget for next quarter. Nothing was decided about hiring yet at all.' });
  const c = await seedMeeting(app, cookie, { title: 'Third meeting', transcript: 'A third meeting about the office move and the new lease terms, to be signed in January by the whole board.' });
  await app.request('POST', '/card/update', { id: a.cardIds[0], pinned: true }, cookie);
  for (const m of [a, b]) await app.request('POST', `/meeting/${m.meetingId}/project`, { projectId: launch.id }, cookie);
  await app.request('POST', `/meeting/${a.meetingId}/speakers`, { me: 'Dana', others: 'Client', lines: { 1: 'Alex' } }, cookie);
  assert.equal((await app.request('POST', `/meeting/${a.meetingId}/summarize`, undefined, cookie)).status, 200);
  return { cookie, launch, a, b, c };
}

async function download(app, cookie) {
  const response = await app.fetch(cookie)('/export/all.json');
  assert.equal(response.status, 200);
  return response.text();
}

// A file the way the next account sees it: no export time, account or ids.
function withoutIdentity(file) {
  const data = typeof file === 'string' ? JSON.parse(file) : file;
  const strip = v => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) if (!['id', 'meeting_id', 'exported_at', 'account', 'earlier_meeting_ids'].includes(k)) out[k] = strip(x);
      return out;
    }
    return v;
  };
  return strip(data);
}

const restore = (app, cookie, body) => app.request('POST', '/restore', typeof body === 'string' ? body : JSON.stringify(body), cookie);

module.exports = { buildAccount, download, withoutIdentity, restore, TURNS };

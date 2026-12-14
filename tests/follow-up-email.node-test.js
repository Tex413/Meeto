'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const TODOS = [
  { id: 1, text: 'Send the release notes', done: false, owner: 'Alex', due: '2026-12-18' },
  { id: 2, text: 'Schedule the customer review', done: false, owner: 'Jamie' },
  { id: 3, text: 'Book the venue', done: false, due: '2026-12-20' }];

async function summarized(app, cookie, todos = TODOS) {
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Release review', todos });
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);
  return meetingId;
}

test('History shows a Draft follow-up email button beside Copy recap, with a tooltip that names the AI provider', () => {
  const copy = html.indexOf('id="histCopyRecapBtn"');
  const draft = html.indexOf('id="histFollowUpBtn"');
  assert.ok(draft > 0 && Math.abs(draft - copy) < 1200, 'the button sits next to Copy recap');
  const tag = html.slice(html.lastIndexOf('<button', draft), html.indexOf('</button>', draft));
  assert.match(tag, /Draft follow-up email/);
  assert.match(tag, /title="[^"]*AI writes[^"]*saved recap[^"]*sent to your AI provider/i);
});

test('the draft has a subject and a body naming the meeting, the decision and each open to-do with owner and due date', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await summarized(app, cookie);
  const res = await app.request('POST', `/meeting/${id}/follow-up-email`, undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ai, true);
  assert.match(res.body.subject, /Release review/);
  const body = res.body.body;
  assert.match(body, /^Hi all,/);
  assert.match(body, /Thank you all for your time/, 'the opening was written by the AI');
  assert.match(body, /Decisions:\n- Alex will send the release notes by Friday\./);
  assert.match(body, /- Send the release notes \(owner: Alex, due: 2026-12-18\)/);
  assert.match(body, /- Schedule the customer review \(owner: Jamie\)/);
  assert.match(body, /- Book the venue \(due: 2026-12-20\)/);
  assert.match(body, /Best regards,\n$/);
  assert.doesNotMatch(body, /[{}]|"subject"/, 'no JSON-like text');
});

test('a meeting with only to-dos (no recap) still drafts, and one with nothing is told so', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const one = await seedMeeting(app, cookie, { title: 'Hallway chat', todos: [{ id: 1, text: 'Call the printer', done: false }] });
  const ok = await app.request('POST', `/meeting/${one.meetingId}/follow-up-email`, undefined, cookie);
  assert.equal(ok.status, 200);
  assert.match(ok.body.body, /- Call the printer\n/);
  const empty = await seedMeeting(app, cookie, { title: 'Empty' });
  const none = await app.request('POST', `/meeting/${empty.meetingId}/follow-up-email`, undefined, cookie);
  assert.equal(none.status, 409);
  assert.equal(none.body.error, 'nothing_to_email');
  assert.match(none.body.message, /nothing to put in an email/);
});

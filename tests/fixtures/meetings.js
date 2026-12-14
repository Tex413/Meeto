'use strict';

const assert = require('node:assert/strict');

const LONG_TRANSCRIPT = 'We reviewed the release plan today. Alex will send the release notes by Friday. '
  + 'Jamie will schedule the customer review next week and bring the updated delivery schedule. Nothing else was settled.';

// A saved meeting with transcript, cards and to-dos, created through the product's own routes.
async function seedMeeting(app, cookie, { title = 'Release review', transcript = LONG_TRANSCRIPT, cards = [], todos, turns } = {}) {
  const started = await app.request('POST', '/meeting/start', { title }, cookie);
  assert.equal(started.status, 200);
  const meetingId = started.body.id;
  const words = transcript.split(/\s+/).filter(Boolean).length;
  assert.equal((await app.request('POST', '/meeting/end', { id: meetingId, transcript, wordCount: words, totalCards: cards.length, ...(turns ? { turns } : {}) }, cookie)).status, 200);
  let ids = [];
  if (cards.length) {
    const saved = await app.request('POST', '/card/save', { meetingId, cards }, cookie);
    assert.equal(saved.status, 200);
    ids = saved.body.ids;
  }
  if (todos) {
    assert.equal((await app.request('POST', '/meeting/todos', { id: meetingId, todos: JSON.stringify(todos) }, cookie)).status, 200);
  }
  return { meetingId, cardIds: ids };
}

async function useKey(app, cookie, provider, key) {
  const body = provider === 'anthropic' ? { provider, anthropicKey: key } : { provider, openaiKey: key };
  assert.equal((await app.request('POST', '/user/settings', body, cookie)).status, 200);
}

module.exports = { LONG_TRANSCRIPT, seedMeeting, useKey };

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const search = (app, cookie, q) => app.request('GET', '/meetings/search?q=' + encodeURIComponent(q), undefined, cookie);

test('search finds meetings by title, transcript, cards and to-dos with a snippet of the match', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const byTitle = await seedMeeting(app, cookie, { title: 'Zebra budget review', transcript: 'Nothing relevant here at all.' });
  const byTranscript = await seedMeeting(app, cookie, { title: 'Weekly sync', transcript: 'The team discussed the quarterly forecast and the hiring plan for the autumn.' });
  const byCard = await seedMeeting(app, cookie, { title: 'Standup', transcript: 'Short.', cards: [{ tag: 'idea', title: 'Migrate to Postgres', body: 'Consider it.' }] });
  const byTodo = await seedMeeting(app, cookie, { title: 'Retro', transcript: 'Short.', todos: [{ text: 'Renew the domain registration', done: false }] });
  await seedMeeting(app, cookie, { title: 'Unrelated', transcript: 'Nothing here.' });

  const title = await search(app, cookie, 'zebra');
  assert.equal(title.status, 200);
  assert.deepEqual(title.body.results.map(r => r.id), [byTitle.meetingId]);
  assert.equal(title.body.results[0].snippet.field, 'Title');
  assert.equal(title.body.results[0].snippet.match, 'Zebra');

  const transcript = (await search(app, cookie, 'QUARTERLY forecast')).body.results;
  assert.deepEqual(transcript.map(r => r.id), [byTranscript.meetingId]);
  const snippet = transcript[0].snippet;
  assert.equal(snippet.field, 'Transcript');
  assert.equal(snippet.match, 'quarterly forecast');
  assert.match(snippet.before, /team discussed the $/);
  assert.match(snippet.after, /^ and the hiring plan/);
  assert.ok(transcript[0].title && transcript[0].started_at, 'result carries what the list shows');

  assert.deepEqual((await search(app, cookie, 'postgres')).body.results.map(r => [r.id, r.snippet.field]), [[byCard.meetingId, 'Card']]);
  assert.deepEqual((await search(app, cookie, 'domain registration')).body.results.map(r => [r.id, r.snippet.field]), [[byTodo.meetingId, 'To-do']]);
  assert.deepEqual((await search(app, cookie, 'no such phrase anywhere')).body.results, []);
  assert.equal((await search(app, cookie, '   ')).status, 400);
});

test('search never shows another account\'s meetings, deleted cards or deleted meetings', async t => {
  const app = await server(t);
  const owner = await app.register('owner@example.invalid');
  const other = await app.register('other@example.invalid');
  const mine = await seedMeeting(app, owner, { title: 'Mine', transcript: 'Short.', cards: [
    { tag: 'idea', title: 'Keep the pineapple plan', body: 'x' }, { tag: 'idea', title: 'Discard the walrus idea', body: 'y' }] });
  const theirs = await seedMeeting(app, other, { title: 'Theirs', transcript: 'The confidential pineapple strategy.' });

  assert.deepEqual((await search(app, owner, 'pineapple')).body.results.map(r => r.id), [mine.meetingId]);
  assert.deepEqual((await search(app, other, 'pineapple')).body.results.map(r => r.id), [theirs.meetingId]);

  assert.equal((await app.request('POST', '/card/update', { id: mine.cardIds[1], deleted: true }, owner)).status, 200);
  assert.deepEqual((await search(app, owner, 'walrus')).body.results, [], 'a deleted card is not searchable');

  assert.equal((await app.request('DELETE', '/meeting/' + mine.meetingId, undefined, owner)).status, 200);
  assert.deepEqual((await search(app, owner, 'pineapple')).body.results, [], 'a deleted meeting leaves no search hits');
  assert.equal((await app.request('GET', '/meetings/search?q=x')).status, 401, 'search needs a signed-in account');
});

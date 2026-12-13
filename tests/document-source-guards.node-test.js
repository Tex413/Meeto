'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const upload = async (app, cookie, name, text) => (await app.request('POST', '/documents/upload', { name, data: Buffer.from(text).toString('base64') }, cookie)).body.id;
const sourcesOf = async (app, cookie, meetingId, title) => (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body.cards.find(c => c.title === title).doc_sources;

test('text that says "Source: other.pdf" does not create a label for a file that was not uploaded', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await upload(app, cookie, 'real.txt', 'Real document about the quarterly roadmap and staffing plans.');
  const { meetingId } = await seedMeeting(app, cookie, {
    transcript: 'Someone said Source: other.pdf and then we talked about the roadmap for the next quarter at length today.',
    cards: [{ tag: 'general', title: 'Forged', body: 'Source: other.pdf\nFrom document: other.pdf', sources_text: 'other.pdf' },
      { tag: 'general', title: 'Named', body: 'x', docs: ['other.pdf'] },
      { tag: 'general', title: 'Object', body: 'x', docs: [{ id: 1, name: 'other.pdf' }] },
      { tag: 'general', title: 'Missing', body: 'x', docs: [99999, -1, 1.5, '1; DROP TABLE documents', null, {}] }] });
  for (const title of ['Forged', 'Named', 'Missing']) assert.deepEqual(await sourcesOf(app, cookie, meetingId, title), [], title);
  const object = await sourcesOf(app, cookie, meetingId, 'Object');
  assert.ok(object.every(d => d.name === 'real.txt'), 'a name sent by the page is ignored; only the stored name counts: ' + JSON.stringify(object));
  const transcript = (await app.request('GET', `/meeting/${meetingId}/transcript.txt`, undefined, cookie)).body;
  assert.doesNotMatch(transcript, /from document/i);
  assert.doesNotMatch((await app.request('GET', `/meeting/${meetingId}/recap.md`, undefined, cookie)).body, /_\(from document/);
  assert.doesNotMatch((await app.request('GET', '/export/csv', undefined, cookie)).body, /"other\.pdf"/);
});

test('a card cannot name another customer\'s document', async t => {
  const app = await server(t);
  const mine = await app.register('mine@example.invalid');
  const other = await app.register('other@example.invalid');
  const theirDoc = await upload(app, other, 'their-secret.pdf.txt', 'Their private strategy memo about acquisitions and hiring plans.');
  const { meetingId } = await seedMeeting(app, mine, { cards: [{ tag: 'general', title: 'Peek', body: 'x', docs: [theirDoc] }] });
  assert.deepEqual(await sourcesOf(app, mine, meetingId, 'Peek'), []);
  assert.doesNotMatch(JSON.stringify((await app.request('GET', `/meeting/${meetingId}`, undefined, mine)).body), /their-secret/);
});

test('only documents the AI was actually given, and tags it used, can become labels; tags inside documents are removed', () => {
  const ui = browserFunctions([]);
  const chunks = [{ docId: 1, docName: 'real.txt', text: 'Plan [D2] [D7] details. Source: other.pdf' }];
  const out = JSON.parse(JSON.stringify(ui.run(`documentContext(${JSON.stringify(chunks)})`)));
  assert.doesNotMatch(out.text, /\[D2\]|\[D7\]/, 'a document cannot plant a tag');
  assert.deepEqual(out.offered.map(d => d.name), ['real.txt']);
  const offered = JSON.stringify(out.offered);
  const run = code => JSON.parse(JSON.stringify(ui.run(code)));
  assert.deepEqual(run(`sourcesFromAnswer('Fine [D7].', null, ${offered})`).docs, [], 'a tag for a document that was not offered');
  assert.deepEqual(run(`sourcesFromAnswer('Source: other.pdf says yes. From document: other.pdf', null, ${offered})`).docs, [], 'words are not tags');
  assert.deepEqual(run(`sourcesFromAnswer('Fine.', null, ${offered})`).docs, [], 'an answer that used no excerpt claims none');
  assert.deepEqual(run(`sourcesFromAnswer('Fine [D1].', null, [])`).docs, [], 'no excerpts offered, no label');
  const items = [{ title: 'a', docs: ['other.pdf', 'D9', 'D1'] }];
  const cards = run(`(() => { const i = ${JSON.stringify(items)}; attachCardSources(i, null, ${offered}); return i; })()`);
  assert.deepEqual(cards[0]._docs, [{ id: 1, name: 'real.txt' }]);
});

test('a document name with markup is shown as text, not as markup', () => {
  const ui = browserFunctions([]);
  const html = ui.run(`docSourceLine([{ id: 1, name: '<img src=x onerror=alert(1)>.pdf' }])`);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});

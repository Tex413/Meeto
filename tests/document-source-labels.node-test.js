'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting, useKey } = require('./fixtures/meetings');

const upload = async (app, cookie, name, text) => {
  const r = await app.request('POST', '/documents/upload', { name, data: Buffer.from(text).toString('base64') }, cookie);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
};
const PRICE = 'The enterprise price list sets the annual licence fee at forty thousand dollars per site.';

test('document search tells the page which document each passage came from', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await upload(app, cookie, 'Price list.txt', PRICE);
  const found = await app.request('POST', '/documents/search', { query: 'enterprise licence fee' }, cookie);
  assert.equal(found.body.chunks[0].docId, id);
  assert.equal(found.body.chunks[0].docName, 'Price list.txt');
});

test('the page tags each offered document and turns the tags the AI used into file names', () => {
  const ui = browserFunctions([]);
  const chunks = [{ docId: 4, docName: 'Price list.txt', text: 'Fee is 40k.' }, { docId: 9, docName: 'Contract.docx', text: 'Term is 3 years.' }, { docId: 4, docName: 'Price list.txt', text: 'Per site.' }];
  const out = JSON.parse(JSON.stringify(ui.run(`documentContext(${JSON.stringify(chunks)})`)));
  assert.deepEqual(out.offered.map(d => [d.key, d.id, d.name]), [['D1', 4, 'Price list.txt'], ['D2', 9, 'Contract.docx']]);
  assert.match(out.text, /\[D1\] \[Price list\.txt\]\nFee is 40k\./);
  assert.match(out.text, /\[D2\] \[Contract\.docx\]\nTerm is 3 years\./);
  const offered = JSON.stringify(out.offered);
  const answer = JSON.parse(JSON.stringify(ui.run(`sourcesFromAnswer('The fee is forty thousand [D1].', null, ${offered})`)));
  assert.equal(answer.text, 'The fee is forty thousand.');
  assert.deepEqual(answer.docs, [{ id: 4, name: 'Price list.txt' }]);
  const items = [{ tag: 'general', title: 'Fee', body: 'x', docs: ['D2'] }, { tag: 'general', title: 'Plain', body: 'y' }];
  ui.run(`attachCardSources(${JSON.stringify(items)}, null, ${offered})`);
  const cards = JSON.parse(JSON.stringify(ui.run(`(() => { const i = ${JSON.stringify(items)}; attachCardSources(i, null, ${offered}); return i; })()`)));
  assert.deepEqual(cards[0]._docs, [{ id: 9, name: 'Contract.docx' }]);
  assert.deepEqual(cards[0].docs, [9]);
  assert.deepEqual(cards[1]._docs, [], 'a card that used no document claims none');
  assert.match(ui.run(`docSourceLine(${JSON.stringify(cards[0]._docs)})`), /From document: <strong[^>]*>Contract\.docx<\/strong>/);
  assert.equal(ui.run('docSourceLine([])'), '');
});

test('the source name is saved with the card and survives History, CSV, recap and transcript exports', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await useKey(app, cookie, 'openai', 'sk-flow-valid');
  const docId = await upload(app, cookie, 'Price list.txt', PRICE);
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Pricing call', cards: [
    { tag: 'general', title: 'Licence fee', body: 'Forty thousand per site.', docs: [docId] },
    { tag: 'general', title: 'Unrelated', body: 'Coffee break.' }] });
  assert.equal((await app.request('POST', `/meeting/${meetingId}/summarize`, undefined, cookie)).status, 200);

  const detail = (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body;
  assert.deepEqual(detail.cards.find(c => c.title === 'Licence fee').doc_sources, [{ id: docId, name: 'Price list.txt' }]);
  assert.deepEqual(detail.cards.find(c => c.title === 'Unrelated').doc_sources, [], 'cards not drawn from a document claim no source');

  const csv = (await app.request('GET', '/export/csv', undefined, cookie)).body;
  assert.match(csv, /document_source\n/);
  assert.match(csv, /"Licence fee","Forty thousand per site\.","Price list\.txt"\n/);
  assert.match(csv, /"Unrelated","Coffee break\.",""\n/);

  const recap = (await app.request('GET', `/meeting/${meetingId}/recap.md`, undefined, cookie)).body;
  assert.match(recap, /\*\*Licence fee\*\*: Forty thousand per site\. _\(from document: Price list\.txt\)_/);
  assert.match(recap, /\*\*Unrelated\*\*: Coffee break\.\n/);

  const transcript = (await app.request('GET', `/meeting/${meetingId}/transcript.txt`, undefined, cookie)).body;
  assert.match(transcript, /Licence fee \(from document: Price list\.txt\)/);
  assert.doesNotMatch(transcript, /Unrelated \(from/);

  // The name was saved with the card, so deleting the upload later does not erase where the card came from.
  assert.equal((await app.request('DELETE', `/documents/${docId}`, undefined, cookie)).status, 200);
  const after = (await app.request('GET', `/meeting/${meetingId}`, undefined, cookie)).body;
  assert.equal(after.cards.find(c => c.title === 'Licence fee').doc_sources[0].name, 'Price list.txt');
});

test('a meeting with no document cards exports exactly as before', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Plain', cards: [{ tag: 'general', title: 'Idea', body: 'Ship it.' }] });
  const transcript = (await app.request('GET', `/meeting/${meetingId}/transcript.txt`, undefined, cookie)).body;
  assert.doesNotMatch(transcript, /DOCUMENTS|from document/);
  const recap = (await app.request('GET', `/meeting/${meetingId}/recap.md`, undefined, cookie)).body;
  assert.doesNotMatch(recap, /from document/);
});

test('the live and History screens show the document name on the card', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /\$\{sourceLine\(c\._src, c\._docs\)\}/);
  assert.match(html, /c\.doc_sources \|\| \[\]\)\.length/);
});

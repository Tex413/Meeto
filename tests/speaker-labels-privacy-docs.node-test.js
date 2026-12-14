'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const limits = read('docs/kb/known-limitations.md');
const privacy = read('docs/kb/data-privacy.md');
const inventory = read('docs/feature-inventory.md');
const article = read('docs/kb/name-speakers.md');
const manual = read('docs/user-manual/README.md');

test('known limitations say speaker names are typed by the customer and voices are not recognised', () => {
  assert.match(limits, /Speaker names are typed by you\. Meeteor does not recognise voices/);
  assert.match(limits, /only inside a transcript that \*\*Summarize\*\* already sends/);
});

test('the privacy article says what leaves the machine for speaker names, decisions and restore', () => {
  assert.match(privacy, /never leave your computer when saved/);
  assert.match(privacy, /only inside a transcript that \*\*Summarize\*\* already sends/);
  assert.match(privacy, /does not recognise voices/);
  assert.match(privacy, /Restoring the live screen after a reload sends nothing/);
  assert.match(privacy, /\*\*Write the missing recap\*\* sends those meetings' transcripts/);
});

test('the feature inventory lists the new controls with their data flow', () => {
  assert.match(inventory, /never voice recognition/);
  assert.match(inventory, /restoreLiveMeeting/);
  assert.match(inventory, /names stay local/);
});

test('no document claims automatic speaker or voice recognition', () => {
  for (const [name, text] of [['article', article], ['manual', manual], ['limits', limits], ['privacy', privacy], ['inventory', inventory]]) {
    assert.doesNotMatch(text, /(automatically|auto-?matic(ally)?) (identif|recogni)/i, name);
    assert.doesNotMatch(text, /(recogni[sz]es? (who|each|every) (is )?speak)/i, name);
  }
  assert.match(article, /does not recognise voices/);
  assert.match(manual, /Meeteor cannot recognise voices/);
});

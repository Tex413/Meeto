'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('the restore help article exists, is indexed and is linked from the related pages', () => {
  const article = read('docs', 'kb', 'restore-backup.md');
  assert.match(article, /^title: How do I restore my meetings from a backup\?$/m);
  assert.match(read('docs', 'kb', 'README.md'), /\]\(restore-backup\.md\)/);
  for (const page of ['download-all-data.md', 'data-privacy.md', 'known-limitations.md']) assert.match(read('docs', 'kb', page), /restore-backup\.md/, page);
  assert.match(read('docs', 'feature-inventory.md'), /restore-backup/);
  assert.match(read('README.md'), /Restore from backup/);
});

test('the article gives the first-run steps in order and states its limits', () => {
  const article = read('docs', 'kb', 'restore-backup.md');
  const at = word => article.indexOf(word);
  assert.ok(at('Create account') > 0 && at('Create account') < at('Select **History**. Beside'), 'sign-up comes before History');
  assert.match(article, /do \*\*not\*\* need to save an AI key/);
  for (const limit of ['Recordings', 'uploaded documents', 'Consent records', 'AI keys', 'license', '50 MB', 'memory']) assert.match(article, new RegExp(limit, 'i'), limit);
  assert.match(article, /nothing is sent to an AI provider/i);
});

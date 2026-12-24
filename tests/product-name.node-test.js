'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// Names found conflicted on 2026-12-23. license.js still accepts the earlier license id; customers never read it.
const CONFLICTED = /verbatimely|meeteor|meetingboss/i;
// What a customer can read: the app's pages, the help articles, the manual and the legal notices.
const PAGES = [
  ...fs.readdirSync(ROOT).filter(name => name.endsWith('.html')),
  ...['docs/kb', 'docs/user-manual'].flatMap(dir => fs.readdirSync(path.join(ROOT, dir))
    .filter(name => name.endsWith('.md')).map(name => `${dir}/${name}`)),
  'LICENSE',
  'NOTICE.md',
  'THIRD_PARTY_NOTICES.md',
];

test('no customer-visible page uses a conflicted product name', () => {
  assert.ok(PAGES.includes('index.html') && PAGES.includes('docs/kb/getting-started.md'));
  const found = PAGES.filter(page => CONFLICTED.test(fs.readFileSync(path.join(ROOT, page), 'utf8')));
  assert.deepEqual(found, []);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// Edge's AI autofill sent the meeting title and notes to Microsoft when a type="text" box was focused
// (docs/decisions/local-ai-backend-pre-sale.md). scripts/lmstudio-capture.js checks the effect in a real browser.
test('no box on the meeting page is a plain text input, which an input with no type also is', () => {
  const inputs = page.match(/<input\b[^>]*>/g);
  assert.ok(inputs.length > 10, 'the page inputs were found');
  assert.deepEqual(inputs.filter(input => !/\stype="(?!text")[a-z-]+"/.test(input)), []);
});

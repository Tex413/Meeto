'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');

for (const file of fs.readdirSync(ROOT).filter(name => name.endsWith('.html'))) {
  test(`${file}: every inline JavaScript block parses`, () => {
    const page = fs.readFileSync(path.join(ROOT, file), 'utf8');
    let count = 0;
    for (const match of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const [, attrs, code] = match;
      if (/\bsrc\s*=/i.test(attrs)) continue;
      const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.toLowerCase();
      if (type === 'importmap' || type === 'application/ld+json' || type === 'application/json') {
        JSON.parse(code); // Data blocks must also remain valid, but are not JS.
        continue;
      }
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) continue;
      count++;
      const name = `${file}:inline-${count}`;
      if (type === 'module') {
        const checked = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: code, encoding: 'utf8' });
        assert.equal(checked.status, 0, `${name}: ${checked.stderr}`);
      } else {
        new vm.Script(code, { filename: name });
      }
    }
    if (file === 'index.html') assert.ok(count > 0, 'main app must contain its executable inline script');
  });
}

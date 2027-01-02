'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { minifyFile } = require('../scripts/minify-release');
const { ROOT, startServer, tempDataDir } = require('./fixtures/server-harness');

const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');

test('minifying keeps the placeholders the server fills in, and writes no source map', () => {
  const source = "// a private note\nfunction isDesktop() { return '__DESKTOP__' === '1'; }\n";
  const out = minifyFile('sample.js', source);
  assert.ok(out.includes("'__DESKTOP__'"), out);
  assert.doesNotMatch(out, /private note|sourceMappingURL/);
});

test('every inline script of the minified pages still parses and keeps its top-level names', () => {
  for (const name of fs.readdirSync(ROOT).filter(file => file.endsWith('.html'))) {
    const page = minifyFile(name, read(name));
    for (const [, attributes, code] of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (!code.trim() || /\bsrc=|type=["'](importmap|module|application\/)/.test(attributes)) continue;
      assert.doesNotThrow(() => new vm.Script(code), name);
    }
    // Inline handlers call these by name.
    if (name === 'index.html') assert.match(page, /function saveSettings\(/);
  }
});

test('every production package in the lock file is in the third-party notices at its locked version', () => {
  const notices = read('THIRD_PARTY_NOTICES.md');
  const missing = Object.entries(JSON.parse(read('package-lock.json')).packages)
    .filter(([key, entry]) => key && !entry.dev)
    .map(([key, entry]) => `| npm | ${key.split('node_modules/').pop()} | ${entry.version} |`)
    .filter(row => !notices.includes(row));
  assert.deepEqual(missing, []);
});

test('the Docker image build checks its shipped legal files and minified entry point', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY --from=build \/app\/build-min\/ \.\//);
  for (const name of ['server.js', 'LICENSE', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md',
    'EULA.md', 'TERMS.md', 'PRIVACY.md', 'DOCKER_THIRD_PARTY_PACKAGES.txt']) {
    assert.match(dockerfile, new RegExp(`test -s ${name.replace('.', '\\.')}\\b`));
  }
  assert.match(dockerfile, /dpkg-query -W .*DOCKER_THIRD_PARTY_PACKAGES\.txt/);
  assert.match(read('THIRD_PARTY_NOTICES.md'), /DOCKER_THIRD_PARTY_PACKAGES\.txt/);
  assert.match(dockerfile, /test ! -e scripts\/minify-release\.js/);
});

test('legal drafts are readable without signing in, and source maps are not served', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  for (const url of ['/eula', '/terms', '/privacy']) {
    const reply = await server.send('GET', url);
    assert.equal(reply.status, 200);
    assert.match(reply.body, /DRAFT for attorney review/);
  }
  const landing = await server.send('GET', '/landing');
  assert.match(landing.body, /MinutesBoss&trade; is a trademark of Bandera Pass Labs/);
  assert.match(landing.body, /href="\/privacy"/);
  const map = await server.send('GET', '/vendor/onnxruntime-web/ort.min.js.map');
  assert.equal(map.status, 404);
});

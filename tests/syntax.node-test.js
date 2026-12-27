'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SOURCES = [
  'server.js',
  'license.js',
  'main.js',
  'preload.js',
  'inference-worker.js',
  'mcp-server.js',
  'log-redaction.js',
  'meeting-delete.js',
  'trial-cleanup.js',
  'orphan-sweep.js',
  'local-control.js',
  'speech-mute.js',
  'briefing.js',
  'briefing-content.js',
  'briefing-client.js',
  'briefing-page.js',
  'scripts/briefing-ui-run.js',
  'consent-gate.js',
  'consent-client.js',
  'consent-prompt.js',
  'stock-ticker.js',
  'scripts/consent-ui-run.js',
  'scripts/devtools.js',
  'scripts/lmstudio-capture.js',
  'scripts/network-record-preload.js',
  'scripts/network-verdict.js',
  'scripts/marketing-capture.js',
  'scripts/marketing-capture-preload.js',
  'scripts/probe-outbound.js',
  'scripts/smoke-inference.js',
  'tools/sign-license.js',
];

for (const file of SOURCES) {
  test(`${file} parses`, () => {
    const result = spawnSync(process.execPath, ['--check', path.join(ROOT, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  });
}

// `npm run build` cannot check the page, and one syntax error there would take the consent gate with it.
test('the inline scripts in index.html parse', () => {
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  for (const [, source] of scripts) new vm.Script(source, { filename: 'index.html' });
});

test('package.json declares build, test and verify commands', () => {
  const { scripts } = require(path.join(ROOT, 'package.json'));
  assert.ok(scripts.build);
  assert.ok(scripts.test);
  assert.ok(scripts.verify.includes('build') && scripts.verify.includes('test'));
});

// Matching the whole command, so a stub `test` script cannot pass a build-only run off as verified.
test('npm run verify runs the build and then the node:test suite', () => {
  const { scripts } = require(path.join(ROOT, 'package.json'));
  assert.equal(scripts.verify, 'npm run build && npm test');
  assert.match(scripts.test, /^node --test( --test-concurrency=\d+)? tests\/\*\.node-test\.js$/);
});

// A mistyped step ("node--check") breaks `npm run build` while every file in it still parses.
test('every build step is node --check on a file that exists', () => {
  const { scripts } = require(path.join(ROOT, 'package.json'));
  for (const step of scripts.build.split('&&').map((part) => part.trim())) {
    const match = /^node --check (\S+)$/.exec(step);
    assert.ok(match, `unexpected build step: ${step}`);
    assert.ok(fs.existsSync(path.join(ROOT, match[1])), `missing file in build: ${match[1]}`);
  }
});

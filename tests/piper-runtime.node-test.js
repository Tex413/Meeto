'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, startServer, tempDataDir } = require('./fixtures/server-harness');

const PIPER_ENTRY = path.join(ROOT, 'node_modules', '@mintplex-labs', 'piper-tts-web', 'dist', 'piper-tts-web.js');

function importMap() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const match = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(match, 'index.html has no import map');
  return JSON.parse(match[1]).imports;
}

// Browsers refuse a bare specifier that no import map names, which silenced every spoken answer.
test('every bare module Piper imports is named by the import map in index.html', () => {
  const source = fs.readFileSync(PIPER_ENTRY, 'utf8');
  const bare = [...source.matchAll(/(?:import\(|from\s+)["']([^"'./][^"']*)["']/g)].map(m => m[1]);
  assert.ok(bare.includes('onnxruntime-web/wasm'), 'Piper no longer imports onnxruntime-web/wasm; revisit the map');
  const imports = importMap();
  for (const specifier of bare) assert.ok(imports[specifier], `no import map entry for ${specifier}`);
});

test('the server serves the mapped shim and the runtime files it loads', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const target = importMap()['onnxruntime-web/wasm'];
  const shim = await server.send('GET', target);
  assert.equal(shim.status, 200);
  assert.match(shim.headers['content-type'], /^application\/javascript/);
  assert.equal(shim.body, fs.readFileSync(path.join(ROOT, 'piper-ort-shim.js'), 'utf8'));

  const runtime = await server.send('GET', '/vendor/onnxruntime-web/esm/ort.wasm.min.js');
  assert.equal(runtime.status, 200);
  const wasm = await server.send('GET', '/vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm');
  assert.equal(wasm.status, 200);
  assert.equal(wasm.headers['content-type'], 'application/wasm');

  const traversal = await server.send('GET', '/vendor/onnxruntime-web/..%2F..%2Fpackage.json');
  assert.equal(traversal.status, 400);
});

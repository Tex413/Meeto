'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createStartupTimer } = require('../startup-timing');
const { ROOT, startServer, tempDataDir } = require('./fixtures/server-harness');

const FAST_TIMERS = path.join(__dirname, 'fixtures', 'fast-timers.js');

test('a started desktop server sends nothing outside, even once its delayed jobs have run', async t => {
  const env = { DESKTOP_MODE: '1', DESKTOP_DEV: '1', NODE_OPTIONS: `--require ${JSON.stringify(FAST_TIMERS)}` };
  const server = await startServer(t, { dataDir: tempDataDir(t), env });

  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal((await server.send('GET', '/version')).status, 200);
  assert.deepEqual(server.output().match(/^outbound .*$/gm), null);
});

test('the window loads its icons from the local server, not from an outside host', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t), env: { DESKTOP_MODE: '1', DESKTOP_DEV: '1' } });
  const page = (await server.send('GET', '/')).body;
  assert.doesNotMatch(page, /<(link|script)[^>]+(href|src)="(https?:)?\/\//);

  const [, href] = page.match(/<link rel="stylesheet" href="([^"]+)">/);
  const sheet = await server.send('GET', href);
  assert.equal(sheet.status, 200);
  assert.match(sheet.headers['content-type'], /^text\/css/);
  const [, font] = sheet.body.match(/url\("?\.\/([^"?)]+\.woff2)/);
  const loaded = await server.send('GET', new URL(font, `http://localhost${href}`).pathname);
  assert.equal(loaded.status, 200);
  assert.equal(loaded.headers['content-type'], 'font/woff2');
});

test('the desktop app and installer use the Meeteor icon', () => {
  const { build } = require('../package.json');
  assert.equal(build.win.icon, 'assets/icon.ico');
  const icon = fs.readFileSync(path.join(ROOT, build.win.icon));
  assert.equal(icon.readUInt16LE(2), 1, 'an .ico file');
  const sizes = Array.from({ length: icon.readUInt16LE(4) }, (_, i) => icon[6 + i * 16] || 256);
  for (const size of [16, 32, 48, 256]) assert.ok(sizes.includes(size), `${size}px`);
});

test('start-up steps are recorded with the time since the process was created', t => {
  const file = path.join(tempDataDir(t), 'data', 'meetintel.log');
  const timing = createStartupTimer({ file, startedAt: 1000, now: () => 13_500 });
  timing.mark('window created');
  assert.equal(fs.readFileSync(file, 'utf8'), '1970-01-01T00:00:13.500Z Startup: window created at 12.5s\n');
});

test('a blocked main process is recorded, ticks on time are not', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const file = path.join(tempDataDir(t), 'meetintel.log');
  let time = 0;
  const stop = createStartupTimer({ file, startedAt: 0, now: () => time }).watchStalls();

  time = 1000;
  t.mock.timers.tick(1000);
  assert.equal(fs.existsSync(file), false);
  time = 201_000;
  t.mock.timers.tick(1000);
  stop();
  assert.match(fs.readFileSync(file, 'utf8'), /main process was blocked for 200\.0s, seen at 201\.0s/);
});

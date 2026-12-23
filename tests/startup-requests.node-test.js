'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('the server asks eia.gov for prices in the background only when the operator set an EIA key', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const listen = server.slice(server.indexOf('server.listen(PORT, HOST'));
  const timers = listen.match(/set(?:Timeout|Interval)\(\(\) => refreshMarketPrices\([^\n]*/g) || [];
  assert.equal(timers.length, 2);
  for (const timer of timers) assert.doesNotMatch(timer, /DEMO_KEY/, 'no request with the shared demo key at start');
  const guard = listen.indexOf("if (loadEnvVar('EIA_API_KEY')) {");
  assert.ok(guard > 0 && guard < listen.indexOf(timers[0]), 'the timers sit inside the key check');
});

test('the market and headline strip is hidden and silent unless an EIA key is saved', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(page, /id="intelStrip" style="display:none"/);
  const init = page.match(/function initIntelTicker\(\) \{[\s\S]*?\n\}/)[0];
  assert.doesNotMatch(init, /loadMarketTicker|loadEnergyNews/);
  const apply = page.match(/function applyIntelStrip\(\) \{[\s\S]*?\n\}/)[0];
  assert.ok(apply.indexOf('if (!wanted') < apply.indexOf('loadMarketTicker()'), 'the loads come after the key check');
  assert.match(apply, /const wanted = !!_userSettings\.hasEiaKey;/);
});

test('the page draws its icons from the app itself, not from an outside host', () => {
  const root = path.join(__dirname, '..');
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.doesNotMatch(page, /<link[^>]+href="https?:/);
  assert.match(page, /<link rel="stylesheet" href="\/vendor\/tabler-icons\/tabler-icons\.min\.css">/);
  const css = fs.readFileSync(path.join(root, 'vendor', 'tabler-icons', 'tabler-icons.min.css'), 'utf8');
  const fonts = [...css.matchAll(/url\("\.\/(fonts\/[^"?]+)/g)].map(m => m[1]);
  assert.ok(fonts.length > 10);
  for (const font of fonts) assert.ok(fs.existsSync(path.join(root, 'vendor', 'tabler-icons', font)), font);
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /url\.startsWith\('\/vendor\/tabler-icons\/'\)/);
});

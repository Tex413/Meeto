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

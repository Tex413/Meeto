'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { carryOverData } = require('../data-carry-over.js');

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minutesboss-carry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('a data folder from the earlier name is copied once, with its files renamed, and the old one is kept', t => {
  const appDataDir = scratch(t);
  const old = path.join(appDataDir, 'meetintel', 'data');
  fs.mkdirSync(path.join(old, 'documents'), { recursive: true });
  fs.mkdirSync(path.join(old, 'models'), { recursive: true });
  fs.writeFileSync(path.join(old, 'meetintel.sqlite'), 'synthetic database');
  fs.writeFileSync(path.join(old, 'license.key'), 'synthetic key');
  fs.writeFileSync(path.join(old, 'documents', 'agenda.txt'), 'synthetic agenda');
  fs.writeFileSync(path.join(old, 'models', 'big.bin'), 'model');
  const dataDir = path.join(appDataDir, 'MinutesBoss', 'data');

  assert.equal(carryOverData({ appDataDir, dataDir }), 'copied');
  assert.equal(fs.readFileSync(path.join(dataDir, 'minutesboss.sqlite'), 'utf8'), 'synthetic database');
  assert.equal(fs.readFileSync(path.join(dataDir, 'license.key'), 'utf8'), 'synthetic key');
  assert.equal(fs.readFileSync(path.join(dataDir, 'documents', 'agenda.txt'), 'utf8'), 'synthetic agenda');
  assert.ok(!fs.existsSync(path.join(dataDir, 'meetintel.sqlite')));
  assert.ok(!fs.existsSync(path.join(dataDir, 'models', 'big.bin')), 'models are downloaded again, not copied');
  assert.ok(fs.existsSync(path.join(old, 'meetintel.sqlite')), 'the old folder is left as it was');

  // A second start must not overwrite what the customer has done since.
  fs.writeFileSync(path.join(dataDir, 'minutesboss.sqlite'), 'newer database');
  assert.equal(carryOverData({ appDataDir, dataDir }), 'kept');
  assert.equal(fs.readFileSync(path.join(dataDir, 'minutesboss.sqlite'), 'utf8'), 'newer database');
});

test('a new install with no earlier folder carries nothing over and creates nothing', t => {
  const appDataDir = scratch(t);
  const dataDir = path.join(appDataDir, 'MinutesBoss', 'data');
  assert.equal(carryOverData({ appDataDir, dataDir }), 'none');
  assert.ok(!fs.existsSync(dataDir));
});

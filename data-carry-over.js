'use strict';

// The desktop app kept its data under %APPDATA%\meetintel before the product was named MinutesBoss
// (2026-12-23). On the first start under the new name an existing folder is copied across once, so a
// tester keeps meetings, settings and the license key. The old folder is left untouched.
const fs = require('fs');
const path = require('path');

const RENAMED_FILES = [['meetintel.sqlite', 'minutesboss.sqlite'], ['meetintel.log', 'minutesboss.log']];

// Returns 'copied', 'none' (nothing to carry over) or 'kept' (the new folder already has data).
function carryOverData({ appDataDir, dataDir, earlierNames = ['meetintel'] }) {
  if (fs.existsSync(dataDir)) return 'kept';
  for (const name of earlierNames) {
    const old = path.join(appDataDir, name, 'data');
    if (!fs.existsSync(old) || path.resolve(old) === path.resolve(dataDir)) continue;
    const staging = dataDir + '.carrying';
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    // Downloaded speech models are fetched again when needed; they can be gigabytes.
    fs.cpSync(old, staging, { recursive: true, filter: source => path.resolve(source) !== path.resolve(old, 'models') });
    for (const [from, to] of RENAMED_FILES) {
      if (fs.existsSync(path.join(staging, from))) fs.renameSync(path.join(staging, from), path.join(staging, to));
    }
    // Renamed into place last: an interrupted copy never looks like a finished one.
    fs.renameSync(staging, dataDir);
    return 'copied';
  }
  return 'none';
}

module.exports = { carryOverData };

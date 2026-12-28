'use strict';
const fs = require('node:fs');
const readline = require('node:readline');

(async () => {
  let types = {};
  const timeline = [];
  const wanted = new Set();
  const bytes = new Map();
  const lines = readline.createInterface({ input: fs.createReadStream(__dirname + '/netlog.tmp.json') });
  for await (let line of lines) {
    if (line.startsWith('{"constants":')) {
      const c = JSON.parse(line.replace(/,\s*$/, '') + '}').constants;
      types = Object.fromEntries(Object.entries(c.logEventTypes).map(([n, i]) => [i, n]));
      continue;
    }
    if (!line.startsWith('{')) continue;
    let e;
    try { e = JSON.parse(line.replace(/,\s*$/, '').replace(/\]$/, '')); } catch (_) { continue; }
    const p = e.params || {};
    if (p.url && p.method) {
      timeline.push([Number(e.time), e.source.id, p.method + ' ' + p.url.slice(0, 110)]);
      if (/aiSuggestions/.test(p.url)) wanted.add(e.source.id);
    }
    if (wanted.has(e.source.id) && p.bytes) {
      const key = e.source.id + ' ' + types[e.type];
      if (!bytes.has(key)) bytes.set(key, []);
      bytes.get(key).push(Buffer.from(p.bytes, 'base64'));
    }
  }
  const first = timeline.length ? timeline[0][0] : 0;
  for (const [t, id, what] of timeline) console.log(((t - first) / 1000).toFixed(1), id, what);
  for (const [key, chunks] of bytes) console.log('\n' + key + '\n' + Buffer.concat(chunks).toString('utf8').slice(0, 2500));
})();

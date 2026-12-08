'use strict';
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { startBrowser, createDriver } = require('./devtools');
const { startServer, tempDataDir } = require('../tests/fixtures/server-harness');

(async () => {
  const cleanups = [];
  const harness = { after: c => cleanups.push(c) };
  try {
    const server = await startServer(harness, { dataDir: tempDataDir(harness), env: { DESKTOP_MODE: '1', DESKTOP_DEV: '1' } });
    for (const extra of [[], ['--enable-features=SharedArrayBuffer']]) {
      const devtools = await startBrowser(cleanups, extra, { replyTimeoutMs: 240_000 });
      cleanups.push(async () => devtools.close());
      const page = createDriver(devtools);
      await devtools.send('Page.enable');
      await devtools.send('Page.navigate', { url: `http://127.0.0.1:${server.port}/` });
      await page.waitFor("document.readyState === 'complete' && typeof getPiper === 'function'");
      console.log(await page.evaluate(`(async () => {
        const piper = await getPiper();
        let t = Date.now(); while (!(await piper.stored()).includes(PIPER_VOICE)) await new Promise(r => setTimeout(r, 500));
        await new Promise(r => setTimeout(r, 4000));
        const out = { cores: navigator.hardwareConcurrency, sab: typeof SharedArrayBuffer, download: Date.now() - t };
        for (const text of ['OK.', 'The launch budget for the cargo bike is forty two thousand dollars.']) {
          t = Date.now(); await piper.predict({ text, voiceId: PIPER_VOICE }); out[text.length] = Date.now() - t;
        }
        return JSON.stringify(out);
      })()`));
    }
  } finally {
    for (const c of cleanups.reverse()) await c();
  }
})();

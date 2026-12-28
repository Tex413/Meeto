'use strict';
// Throwaway: which page change stops Edge's aiSuggestions POST on the real page. Deleted before submitting.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { until, startBrowser, createDriver } = require('../scripts/devtools');
const { freePort } = require('../scripts/marketing-capture');

const ROOT = path.join(__dirname, '..');
const EACH = "document.querySelectorAll('input,textarea').forEach(el => ";
const VARIANTS = {
  baseline: '',
  autocompleteUnknown: EACH + "el.setAttribute('autocomplete', 'meeteor-none'))",
  autofillOff: EACH + "el.setAttribute('autofill', 'off'))",
  searchType: EACH + "{ if (el.type === 'text') el.type = 'search'; })",
  readonlyUntilFocus: EACH + "{ el.readOnly = true; el.addEventListener('focus', () => { el.readOnly = false; }); "
    + "el.addEventListener('blur', () => { el.readOnly = true; }); })",
};

async function probe(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeteor-probe-'));
  const netLog = path.join(dir, 'netlog.json');
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, DATA_DIR: dir, PORT: String(port), DESKTOP_MODE: '1', DESKTOP_DEV: '1', ROOM_CAMERA_DEV: '0' },
  });
  let out = '';
  server.stdout.on('data', c => { out += c; });
  const cleanups = [];
  try {
    await until(() => out.includes('running at http://'), 'server', 30000);
    const devtools = await startBrowser(cleanups, ['--no-sandbox', '--window-size=1280,900', `--log-net-log=${netLog}`,
      '--net-log-capture-mode=Default','--disable-component-update', '--disable-sync',
      '--disable-features=OptimizationHints,AutofillServerCommunication']);
    const page = createDriver(devtools);
    await devtools.send('Page.enable');
    await devtools.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `addEventListener('DOMContentLoaded', () => { ${VARIANTS[name]} });`,
    });
    await devtools.send('Page.navigate', { url: `http://127.0.0.1:${port}` });
    await page.waitFor("document.readyState === 'complete' && typeof consent !== 'undefined'", 'page');
    await sleep(3000);
    await page.evaluate("openSettings(); document.getElementById('settingsProvider').value = 'lmstudio'; updateModelOptions()");
    await page.click('saveSettingsBtn');
    await sleep(3000);
    await page.evaluate('closeSettings()');
    const type = async (id, text) => { await page.click(id); await devtools.send('Input.insertText', { text }); };
    await type('ctx', 'harborline launch context notes');
    await type('meetingTitle', 'harborline review title');
    await page.click('listenBtn');
    await sleep(4000);
    await type('consentConfirmer', 'Dana Reyes');
    await sleep(8000);
    await page.evaluate("document.getElementById('consentStatus') && document.querySelector('#consentConfirmer').blur()");
    await page.evaluate("document.querySelectorAll('#consentReadAloud,#consentEveryone').forEach(e => e.click())");
    await sleep(30000);
    devtools.send('Browser.close').catch(() => {});
    const log = await until(() => { try { return JSON.parse(fs.readFileSync(netLog, 'utf8')); } catch (_) { return null; } },
      'netlog', 60000).catch(e => { console.log(fs.existsSync(netLog) ? fs.readFileSync(netLog, 'utf8').slice(-200) : 'no file'); throw e; });
    const hits = log.events.filter(e => /autofillservice/.test(e.params?.url || '') && e.params.method);
    console.log(name, 'autofill requests:', hits.length, [...new Set(hits.map(e => e.params.method + ' ' + e.params.url))]);
  } catch (error) {
    console.log(name, 'ERROR', error.message);
  } finally {
    server.kill();
    for (const c of cleanups.reverse()) await c().catch(e => console.log(e.message));
  }
}

(async () => {
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VARIANTS)) await probe(name);
})();

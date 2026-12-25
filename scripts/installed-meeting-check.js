'use strict';

// Runs one short meeting in an INSTALLED copy of the app that is already running, over its DevTools port.
// Start the app with a played file as its microphone, then point this at the port:
//   MinutesBoss.exe --remote-debugging-port=9333 --use-fake-device-for-media-stream
//                   --use-file-for-fake-audio-capture=C:\path\talk.wav
//   node scripts/installed-meeting-check.js http://127.0.0.1:9333 [screenshot.png]
// Synthetic speech only. No AI key is needed: it checks the parts that run on the PC (consent, transcript,
// a typed to-do, ending the meeting, History). It prints how long each step took.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { setTimeout: sleep } = require('node:timers/promises');

const { until, connect, createDriver } = require('./devtools');

const DEBUG_URL = (process.argv[2] || 'http://127.0.0.1:9333').replace(/\/+$/, '');
const SCREENSHOT = process.argv[3] || '';
const TODO = 'Book the harbor photo shoot';

async function main() {
  const targets = await (await fetch(DEBUG_URL + '/json/list')).json();
  const target = targets.find(t => t.type === 'page' && /^http:\/\/(localhost|127\.0\.0\.1):/.test(t.url));
  assert.ok(target, 'the app window was not found on ' + DEBUG_URL);
  // The address the page reports is the app's own; the socket goes through the port this was pointed at.
  const socket = target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, DEBUG_URL.replace(/^http/, 'ws'));
  const devtools = await connect(socket, 240_000);
  const page = createDriver(devtools);
  const dialogs = [];
  devtools.on('Page.javascriptDialogOpening', ({ message }) => {
    dialogs.push(message);
    devtools.send('Page.handleJavaScriptDialog', { accept: true }).catch(error => console.error(error.message));
  });
  await devtools.send('Page.enable');
  try {
    await page.waitFor("document.readyState === 'complete' && typeof consent !== 'undefined'", 'the meeting screen', 60_000);
    console.log('window title: ' + await page.evaluate('document.title'));
    console.log('outside hosts loaded by the page: ' + await page.evaluate(
      "JSON.stringify([...new Set(performance.getEntriesByType('resource').map(r => new URL(r.name).host).filter(h => !/^(localhost|127\\.0\\.0\\.1)(:|$)/.test(h)))])"));

    // With no AI key saved, the first start opens Settings. Close it as a person would.
    await sleep(1500);
    if (await page.evaluate("getComputedStyle(document.getElementById('settingsOverlay')).display !== 'none'")) {
      console.log('first start opened Settings (no AI key saved); closing it');
      await page.clickSelector('#settingsOverlay .overlay-close');
    }
    const pressed = Date.now();
    await page.click('listenBtn');
    await page.waitFor("document.querySelector('.overlay-card') && getComputedStyle(document.getElementById('consentAgreeBtn')).display !== 'none'",
      'the consent step', 60_000);
    const readAloud = "document.getElementById('consentReadRow').style.display !== 'none'";
    await page.waitFor(`_speaking || ${readAloud}`, 'the announcement', 240_000);
    await page.waitFor('!_speaking', 'the announcement to finish', 240_000);
    console.log(`consent step and announcement: ${((Date.now() - pressed) / 1000).toFixed(1)} s (`
      + (await page.evaluate(readAloud) ? 'read aloud by the host' : 'spoken by the app') + ')');
    if (await page.evaluate(readAloud)) await page.click('consentReadAloud');
    await page.click('consentEveryone');
    await page.click('consentConfirmer');
    await devtools.send('Input.insertText', { text: 'Dana Reyes' });
    const agreed = Date.now();
    await page.click('consentAgreeBtn');
    await page.waitFor('listening === true', 'listening to start', 60_000);
    console.log(`agree to listening: ${((Date.now() - agreed) / 1000).toFixed(1)} s`);
    await page.waitFor('wordCount(transcript_final) >= 3', 'the first transcript words', 180_000);
    console.log(`agree to first transcript words: ${((Date.now() - agreed) / 1000).toFixed(1)} s`);
    await page.waitFor('wordCount(transcript_final) >= 12', 'more of the transcript', 180_000);
    console.log('transcript: ' + await page.evaluate('transcript_final'));

    await page.click('todoInput');
    await devtools.send('Input.insertText', { text: TODO });
    await page.clickSelector('.todo-add-btn');
    await page.waitFor("document.querySelectorAll('.todo-item').length === 1", 'the typed to-do');
    if (SCREENSHOT) {
      await page.evaluate('document.activeElement.blur()');
      const { data } = await devtools.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(SCREENSHOT, Buffer.from(data, 'base64'));
    }

    await page.click('endMeetingBtn');
    await page.waitFor('_meetingEnded === true && !listening', 'the meeting to end', 60_000);
    await sleep(1500);
    await page.click('openHistoryBtn');
    await page.clickSelector('#histList .hist-item');
    await page.waitFor("getComputedStyle(document.getElementById('histSummarizeBtn')).display !== 'none'", 'the saved meeting');
    const saved = await page.evaluate("document.getElementById('historyPanel').innerText");
    assert.match(saved, /Download transcript/);
    console.log('PASS  consent, live transcript, a typed to-do, ending the meeting and History work in the installed app');
    console.log('alerts: ' + JSON.stringify(dialogs));
  } finally {
    devtools.close();
  }
}

main().catch(error => {
  console.error('FAIL  ' + error.stack);
  process.exitCode = 1;
});

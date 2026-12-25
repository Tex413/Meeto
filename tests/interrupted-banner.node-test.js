'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startAndAutosave(app, cookie, title) {
  const id = (await app.request('POST', '/meeting/start', { title }, cookie)).body.id;
  await app.request('POST', '/meeting/update', { id, transcript: 'Some words that were saved before the crash', wordCount: 8, totalCards: 0 }, cookie);
  return id;
}

test('after a crash the server lists the interrupted meeting once, and not again after it was shown', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await startAndAutosave(app, cookie, 'Cut short');
  await pause(6500);
  const first = await app.request('GET', '/meetings/interrupted', undefined, cookie);
  assert.deepEqual(first.body.meetings.map(m => m.id), [id]);
  assert.equal((await app.request('POST', '/meetings/interrupted/seen', { ids: [id] }, cookie)).status, 200);
  assert.deepEqual((await app.request('GET', '/meetings/interrupted', undefined, cookie)).body.meetings, []);
  assert.equal((await app.request('GET', '/meetings', undefined, cookie)).body[0].interrupted, true, 'History still marks it');
});

test('a meeting still running in another tab, or in this tab, is not announced', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const running = await startAndAutosave(app, cookie, 'Running elsewhere');
  assert.deepEqual((await app.request('GET', '/meetings/interrupted', undefined, cookie)).body.meetings, [], 'saved a moment ago: still running');
  await pause(6500);
  assert.deepEqual((await app.request('GET', `/meetings/interrupted?live=${running}`, undefined, cookie)).body.meetings, [], 'this tab says it is the live meeting');
  assert.equal((await app.request('GET', '/meetings/interrupted', undefined, cookie)).body.meetings.length, 1);
});

test('other accounts are not told about it, and a finished meeting is never announced', async t => {
  const app = await server(t);
  const owner = await app.register('owner@example.invalid');
  const other = await app.register('other@example.invalid');
  const id = await startAndAutosave(app, owner, 'Mine');
  await pause(6500);
  assert.deepEqual((await app.request('GET', '/meetings/interrupted', undefined, other)).body.meetings, []);
  await app.request('POST', `/meeting/${id}/finish`, {}, owner);
  assert.deepEqual((await app.request('GET', '/meetings/interrupted', undefined, owner)).body.meetings, []);
});

test('the main screen shows the banner with an Open in History button, and tells the server it was shown', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const id = await startAndAutosave(app, cookie, 'Cut <short>');
  await pause(6500);
  const doFetch = app.fetch(cookie);
  const sent = [];
  const opened = [];
  const ui = browserFunctions(['esc', 'checkInterruptedMeetings', 'dismissInterruptedBanner', 'openInterruptedInHistory'], {
    async fetch(url, options) {
      sent.push(url);
      // A slow "seen" request: the check must not finish before the server has been told.
      if (url === '/meetings/interrupted/seen') await pause(200);
      return doFetch(url, options);
    },
    currentMeetingId: null, _interruptedFound: [],
    openHistory: async () => { opened.push('history'); }, loadMeetingDetail: (mid, title) => opened.push([mid, title]),
  });
  await ui.context.checkInterruptedMeetings();
  const banner = ui.document.getElementById('interruptedBanner');
  assert.deepEqual(sent, ['/meetings/interrupted?live=0', '/meetings/interrupted/seen']);
  assert.match(ui.document.getElementById('interruptedBannerText').innerHTML, /A meeting was cut short/);
  assert.match(ui.document.getElementById('interruptedBannerText').innerHTML, /Cut &lt;short&gt;/, 'title is escaped');
  await ui.context.openInterruptedInHistory();
  assert.deepEqual(opened, ['history', [id, 'Cut <short>']]);
  // a second load of the main screen: nothing to announce
  const again = browserFunctions(['esc', 'checkInterruptedMeetings'], { fetch: doFetch, currentMeetingId: null });
  await again.context.checkInterruptedMeetings();
  assert.equal(again.document.getElementById('interruptedBannerText').innerHTML, '');
  assert.ok(banner);
});

test('the page checks for interrupted meetings on start-up and has a labelled banner', async () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /async function init\(\) \{[\s\S]*?checkInterruptedMeetings\(\);/);
  assert.match(html, /id="interruptedBanner"[\s\S]*Open in History[\s\S]*Dismiss/);
});

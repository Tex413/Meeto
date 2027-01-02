'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { buildSystemPrompt } = require('../prompts');

const TRANSCRIPT = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review.';
const ASK_CONSENT_NOTICE = 'Typed questions go to your AI provider, so they work only after the consent announcement is recorded.';

async function typedUi(app, cookie, overrides = {}) {
  const doFetch = app.fetch(cookie);
  const sent = [], cards = [], spoken = [];
  const ui = browserFunctions([
    'answerDirectQuestion', 'showAskNotice', 'askKeydown', 'submitTypedQuestion', 'showApiError', 'friendlyApiError',
  ], {
    fetch(url, options) { sent.push({ url, body: options?.body ? JSON.parse(options.body) : null }); return doFetch(url, options); },
    transcript_final: TRANSCRIPT, listening: true, mayShareMeetingText: () => true, ASK_CONSENT_NOTICE,
    wakeWordName: () => 'Craig', setPresenceState() {}, meetingCompetitors: async () => [],
    addCards: items => cards.push(...items), speakAnswer: async text => { spoken.push(text); },
    ...overrides,
  });
  return { ui, sent, cards, spoken };
}

test('the live screen has a question box with an Ask button', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(page, /<input type="search" id="askInput"[^>]*onkeydown="askKeydown\(event\)"/);
  assert.match(page, /id="askBtn" onclick="submitTypedQuestion\(\)"/);
});

test('typing a question and pressing Enter shows a board member card, like a spoken question', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'anthropic', anthropicKey: 'sk-ant-flow-valid' }, cookie);
  const { ui, cards, spoken } = await typedUi(app, cookie);
  const input = ui.document.getElementById('askInput');
  input.value = '  What did we agree about the release notes?  ';
  let prevented = false;
  ui.context.askKeydown({ key: 'Enter', isComposing: false, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  await new Promise(resolve => setTimeout(resolve, 50));
  for (let i = 0; i < 100 && !cards.length; i++) await new Promise(resolve => setTimeout(resolve, 50));

  assert.equal(cards.length, 1);
  assert.equal(cards[0].tag, 'board-member');
  assert.equal(cards[0].title, 'What did we agree about the release notes?');
  assert.equal(cards[0].body, 'We agreed to send the release notes by Friday.');
  assert.deepEqual(spoken, [cards[0].body], 'the answer is also spoken, as a spoken question is');
  assert.equal(input.value, '', 'the box is cleared once the question is sent');
});

test('other keys do nothing and an empty box sends nothing', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { ui, sent } = await typedUi(app, cookie);
  ui.document.getElementById('askInput').value = 'half a thought';
  ui.context.askKeydown({ key: 'a', preventDefault() { assert.fail('only Enter is handled'); } });
  ui.document.getElementById('askInput').value = '   ';
  await ui.context.submitTypedQuestion();
  assert.deepEqual(sent, []);
});

test('the answer uses the live transcript and uploaded documents as context', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'anthropic', anthropicKey: 'sk-ant-flow-valid' }, cookie);
  const doc = 'Pilot plan. The northern pilot ships in March and covers twelve sites.';
  const uploaded = await app.request('POST', '/documents/upload', { name: 'pilot.txt', data: Buffer.from(doc).toString('base64') }, cookie);
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));

  const { ui, sent, cards } = await typedUi(app, cookie);
  ui.document.getElementById('askInput').value = 'When does the pilot ship?';
  await ui.context.submitTypedQuestion();
  const proxied = sent.find(call => call.url === '/proxy');
  assert.ok(proxied, 'the question went to the AI through the user\'s configured key');
  // The page sends the meeting data only; the server builds the instructions from it with this function.
  assert.equal(proxied.body.system, undefined);
  const system = buildSystemPrompt(proxied.body.prompt);
  assert.match(system, /RELEVANT DOCUMENT EXCERPTS[\s\S]*northern pilot ships in March/);
  assert.match(system, /Alex will send the release notes by Friday\./);
  assert.equal(proxied.body.messages[0].content, 'When does the pilot ship?');
  assert.equal(cards.length, 1);
});

test('a failed answer tells the customer what to do and adds no card', async t => {
  const app = await server(t);
  const cookie = await app.register();   // no AI key saved
  const { ui, cards, spoken } = await typedUi(app, cookie);
  ui.document.getElementById('askInput').value = 'Anything?';
  await ui.context.submitTypedQuestion();
  const notice = ui.document.getElementById('askNotice');
  assert.match(notice.textContent, /API key.*Settings/i);
  const [errorCard] = ui.document.getElementById('cards').children;
  assert.match(errorCard.innerHTML, /Open Settings/, 'the error card offers the way to fix it');
  assert.deepEqual([cards, spoken], [[], []]);
});

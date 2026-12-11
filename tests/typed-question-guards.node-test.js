'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { createSpokenAudio } = require('../speech-mute');

const ASK_CONSENT_NOTICE = 'Typed questions go to your AI provider, so they work only after the consent announcement is recorded.';

function build(app, cookie, overrides = {}) {
  const doFetch = app.fetch(cookie);
  const sent = [], cards = [];
  const ui = browserFunctions(['answerDirectQuestion', 'showAskNotice', 'submitTypedQuestion'], {
    fetch(url, options) { sent.push(url); return doFetch(url, options); },
    transcript_final: 'Alex will send the release notes by Friday.', listening: true, ASK_CONSENT_NOTICE,
    mayShareMeetingText: () => true, wakeWordName: () => 'Craig', setPresenceState() {},
    meetingCompetitorContext: async () => '', addCards: items => cards.push(...items),
    speakAnswer: async () => {},
    ...overrides,
  });
  return { ui, sent, cards };
}

test('before consent is recorded a typed question is refused: nothing is sent, the text stays, the reason is shown', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'anthropic', anthropicKey: 'sk-ant-flow-valid' }, cookie);
  const { ui, sent, cards } = build(app, cookie, { mayShareMeetingText: () => false });
  const input = ui.document.getElementById('askInput');
  input.value = 'What did we decide?';
  await ui.context.submitTypedQuestion();
  assert.deepEqual(sent, [], 'no request of any kind leaves the page, not even the document lookup');
  assert.deepEqual(cards, []);
  assert.equal(input.value, 'What did we decide?', 'the customer does not lose what they typed');
  const notice = ui.document.getElementById('askNotice');
  assert.match(notice.textContent, /only after the consent announcement is recorded/);
});

test('sharing blocked while the answer is being prepared stops the text before it reaches the AI', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'anthropic', anthropicKey: 'sk-ant-flow-valid' }, cookie);
  const doFetch = app.fetch(cookie);
  let shareable = true;
  const { ui, sent, cards } = build(app, cookie, {
    mayShareMeetingText: () => shareable,
    fetch(url, options) { sent.push(url); if (url === '/documents/search') shareable = false; return doFetch(url, options); },
  });
  ui.document.getElementById('askInput').value = 'What did we decide?';
  await ui.context.submitTypedQuestion();
  assert.ok(!sent.includes('/proxy'), 'consent withdrawn mid-way: the AI is never called');
  assert.deepEqual(cards, []);
});

test('a spoken (wake word) question is also refused before consent, before anything is sent', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const { ui, sent } = build(app, cookie, { mayShareMeetingText: () => false });
  await ui.context.answerDirectQuestion('What did we decide?');
  assert.deepEqual(sent, []);
});

test('with Mute voice on the typed answer appears as a card but is not spoken; unmuted it is', async t => {
  const app = await server(t);
  const cookie = await app.register();
  await app.request('POST', '/user/settings', { provider: 'anthropic', anthropicKey: 'sk-ant-flow-valid' }, cookie);

  for (const muted of [true, false]) {
    const synthesized = [];
    const values = new Map(muted ? [['voiceMuted', '1']] : []);
    const spokenAudio = createSpokenAudio({
      synthesize: async text => { synthesized.push(text); return text; },
      createAudio: () => ({ play: async () => {}, pause() {} }), createUrl: wav => 'blob:' + wav, revokeUrl() {},
      storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
      onPlaying() {}, onIdle() {}, log() {},
    });
    const { ui, cards } = build(app, cookie, {
      transcript_final: 'We reviewed the release plan today. Alex will send the release notes by Friday.',
      speakAnswer: text => spokenAudio.speak(text),
    });
    ui.document.getElementById('askInput').value = 'What did we agree?';
    await ui.context.submitTypedQuestion();
    assert.equal(cards.length, 1, 'the card appears either way');
    assert.deepEqual(synthesized, muted ? [] : [cards[0].body], muted ? 'muted: nothing is synthesized or played' : 'unmuted: the answer is spoken');
  }
});

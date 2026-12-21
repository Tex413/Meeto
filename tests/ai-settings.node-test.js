'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');

for (const provider of ['openai', 'anthropic']) {
  test(`saved ${provider} settings drive Test AI; rejected keys produce a plain error card`, async t => {
    const app = await server(t);
    const cookie = await app.register();
    const keyField = provider === 'openai' ? 'openaiKey' : 'anthropicKey';
    const model = provider === 'openai' ? 'gpt-4o-mini' : 'claude-haiku-4-5-20251001';
    const validKey = provider === 'openai' ? 'sk-flow-valid' : 'sk-ant-flow-valid';
    const save = body => app.request('POST', '/user/settings', body, cookie);
    const consentChanges = [];
    const ui = browserFunctions(['esc', 'friendlyApiError', 'showApiError', 'testAI', 'saveSettings', 'loadUserSettings'], {
      fetch: app.fetch(cookie), _userSettings: { provider: 'openai', stockSymbol: '' },
      BOARD_MEMBER_NAME: 'craig', INJECTION_MODE: 'ask-only', localStorage: { setItem() {} },
      renderWakeBadge() {}, updateTrialBadge() {}, loadStockBadge() {}, closeSettings() {},
      async reaskConsent(reason, store) { consentChanges.push(reason); await store(); },
    });
    ui.document.getElementById('settingsProvider').value = provider;
    ui.document.getElementById('settingsModel').value = model;
    ui.document.getElementById(provider === 'openai' ? 'settingsOpenaiKey' : 'settingsAnthropicKey').value = validKey;
    ui.document.getElementById('settingsInjectionMode').value = 'ask-only';
    let setupRemoved = false;
    ui.document.getElementById('setupCard').remove = () => { setupRemoved = true; };
    await ui.context.saveSettings();
    assert.equal(setupRemoved, true, 'saving the selected provider key removes the stale setup prompt');
    assert.deepEqual(consentChanges, ['destination_changed']);
    assert.equal(ui.document.getElementById('saveSettingsBtn').disabled, false);
    const settings = await app.request('GET', '/user/settings', undefined, cookie);
    assert.equal(settings.body.provider, provider);
    assert.equal(settings.body.model, model);
    assert.equal(settings.body[provider === 'openai' ? 'hasOpenaiKey' : 'hasAnthropicKey'], true);
    assert.ok(!JSON.stringify(settings.body).includes(validKey), 'saved keys are never returned by settings');
    await ui.context.testAI();
    assert.ok(ui.logs.some(line => /AI test passed/.test(line)), ui.logs.join('\n'));
    assert.equal(ui.document.getElementById('testAIBtn').disabled, false);
    assert.equal((await save({ [keyField]: 'sk-invalid-for-flow-test' })).status, 200);
    await ui.context.testAI();
    assert.equal(ui.document.getElementById('testAIBtn').disabled, false);
    const card = ui.document.getElementById('cards').children[0];
    assert.ok(card, 'Test AI adds an error card for a rejected key');
    assert.match(card.innerHTML, /API key rejected/);
    assert.match(card.innerHTML, /Open Settings/);
    assert.doesNotMatch(card.innerHTML, /sk-invalid-for-flow-test/);
    const stranger = await app.register('stranger@example.invalid');
    assert.equal((await app.request('GET', '/user/settings', undefined, stranger)).body.hasOpenaiKey, false);
    assert.equal((await app.request('GET', '/user/settings', undefined, stranger)).body.hasAnthropicKey, false);
  });
}

test('Test AI reports a missing key without invoking a provider', async t => {
  const app = await server(t);
  const cookie = await app.register();
  const ui = browserFunctions(['esc', 'friendlyApiError', 'showApiError', 'testAI'], { fetch: app.fetch(cookie) });
  await ui.context.testAI();
  assert.match(ui.document.getElementById('cards').children[0].innerHTML, /API key not configured/);
});

test('a failed settings save keeps Settings open and allows a retry', async () => {
  for (const offline of [false, true]) {
    let closed = false;
    const ui = browserFunctions(['saveSettings'], {
      _userSettings: { provider: 'openai', stockSymbol: '' },
      BOARD_MEMBER_NAME: 'craig', INJECTION_MODE: 'ask-only', localStorage: { setItem() {} },
      renderWakeBadge() {}, loadStockBadge() {}, closeSettings() { closed = true; },
      async fetch() {
        if (offline) throw new Error('Connection lost');
        return { ok: false, status: 500, async json() { return { error: 'Storage unavailable' }; } };
      },
    });
    ui.document.getElementById('settingsProvider').value = 'openai';
    await ui.context.saveSettings();
    assert.equal(closed, false);
    assert.equal(ui.document.getElementById('saveSettingsBtn').disabled, false);
    assert.match(ui.logs[0], /Settings were not saved: (Connection lost|Storage unavailable)/);
  }
});

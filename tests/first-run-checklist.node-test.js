'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { browserFunctions } = require('./fixtures/flow-harness');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function render(status, mic) {
  const ui = browserFunctions(['setupSteps', 'renderSetupChecklist']);
  ui.run(`renderSetupChecklist(${JSON.stringify(status)}, ${JSON.stringify(mic)})`);
  return { box: ui.document.getElementById('setupChecklist'), steps: ui.document.getElementById('scSteps').innerHTML, count: ui.document.getElementById('scCount').textContent };
}

test('the main screen carries a checklist with the three steps, each with a button', () => {
  assert.match(html, /id="setupChecklist"/);
  const { box, steps, count } = render({ keySaved: false, aiTested: false }, 'prompt');
  assert.equal(box.style.display, '');
  assert.equal(count, '0 of 3 done');
  for (const title of ['Save your AI key', 'Test the AI connection', 'Allow the microphone']) assert.ok(steps.includes(title), title);
  assert.match(steps, /openSettings\(\)/, 'the key step opens Settings');
  assert.match(steps, /runSetupTest\(\)/);
  assert.match(steps, /startListeningFromChecklist\(\)/, 'the microphone step goes through the consent step');
  assert.match(steps, /title="Save your AI key first"/);
  assert.match(steps, /runSetupTest\(\)" disabled/, 'Test AI waits for a saved key');
});

test('finished steps show done, and what is left stays', () => {
  const { steps, count } = render({ keySaved: true, aiTested: false }, 'prompt');
  assert.equal(count, '1 of 3 done');
  assert.match(steps, /sc-step done" data-step="key"/);
  assert.doesNotMatch(steps, /runSetupTest\(\)" disabled/, 'Test AI is usable once a key is saved');
  assert.match(steps, /data-step="mic"/);
});

test('a blocked microphone tells the customer how to fix it', () => {
  const { steps } = render({ keySaved: true, aiTested: true }, 'denied');
  assert.match(steps, /Blocked\. Click the padlock/);
  assert.match(steps, /Try again/);
});

test('the checklist hides once every step is done', () => {
  const { box } = render({ keySaved: true, aiTested: true }, 'granted');
  assert.equal(box.style.display, 'none');
});

test('the checklist is refreshed after settings load and after Test AI', () => {
  assert.match(html, /refreshSetup\(\);/);
  assert.match(html, /async function runSetupTest\(\) \{ await testAI\(\); await refreshSetup\(\); \}/);
  assert.match(html, /setupTest: true/);
});

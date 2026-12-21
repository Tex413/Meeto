'use strict';

// softBoss license format 1 (Ed25519, checked offline). Keys are issued by the Bandera Pass Labs
// store at purchase; this app only verifies them. Spec: softBoss-next docs/LICENSING_SPEC.md.
const path = require('path');
const { pathToFileURL } = require('url');

const PRODUCT = 'verbatimely';
// Public keyring: configuration, never a private key. kid -> 64 hex digits of the Ed25519 public key.
const KEYRING = {
  k2026: '05201544544187f72927019901cdad567ffdf85a33984bd2254464b1c63261b2',
};

let verifierModule;
// The verifier is an ES module; load it once from CommonJS.
function loadVerifier() {
  if (!verifierModule) {
    verifierModule = import(pathToFileURL(path.join(__dirname, 'vendor', 'softboss-license', 'softboss-license.mjs')).href);
  }
  return verifierModule;
}

// buildDate is the day this build was made; a license whose updates ended before it is refused.
function createLicensing({ keys = KEYRING, product = PRODUCT, buildDate } = {}) {
  // Never throws for a bad key: read reason/message. A passing result carries the payload
  // (edition, addons, expires...) that unlocks what the buyer paid for.
  async function verify(text, { today } = {}) {
    const { verify: check } = await loadVerifier();
    return check(String(text || ''), { product, keys, today, buildDate });
  }
  return { verify };
}

module.exports = { createLicensing, PRODUCT, KEYRING };

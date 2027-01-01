'use strict';

// softBoss license format 1 (Ed25519, checked offline). Keys are issued by the Bandera Pass Labs
// store at purchase; this app only verifies them. Spec: softBoss-next docs/LICENSING_SPEC.md.
const path = require('path');
const { pathToFileURL } = require('url');

// The store issues keys for 'minutesboss'. 'verbatimely' was this product's license id until the
// product was named on 2026-12-23; keys issued under it are still honoured.
const PRODUCT = 'minutesboss';
const EARLIER_PRODUCTS = ['verbatimely'];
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
function createLicensing({ keys = KEYRING, product = PRODUCT, earlierProducts = EARLIER_PRODUCTS, buildDate } = {}) {
  // Never throws for a bad key: read reason/message. A passing result carries the payload
  // (edition, addons, expires...) that unlocks what the buyer paid for.
  async function verify(text, { today } = {}) {
    const { verify: check } = await loadVerifier();
    const first = await check(String(text || ''), { product, keys, today, buildDate });
    if (first.valid || first.reason !== 'wrong_product') return first;
    // Only a key that is sound in every other way but names an earlier id of this product is tried again.
    for (const earlier of earlierProducts) {
      const again = await check(String(text || ''), { product: earlier, keys, today, buildDate });
      if (again.reason !== 'wrong_product') return again;
    }
    return first;
  }
  return { verify };
}

module.exports = { createLicensing, PRODUCT, EARLIER_PRODUCTS, KEYRING };

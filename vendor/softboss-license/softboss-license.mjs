// Verify softBoss licenses (format 1) offline. One file, no dependencies.
// Uses WebCrypto Ed25519: modern browsers, Node 20+, Deno, Bun. Spec: docs/LICENSING_SPEC.md.
//
//   import { verify } from './softboss-license.mjs';
//   const KEYS = { k2026: '<64 hex digits from `softboss license keygen`>' };
//   const r = await verify(pastedText, { product: 'knight-errand', keys: KEYS });
//   if (r.valid) unlock(r.payload.addons); else show(r.message);

export const FORMAT = 1;
export const REVOCATION_PREFIX = 'SBREV';
const enc = new TextEncoder();
const LICENSE_CONTEXT = enc.encode('softboss-license-v1\0');
const REVOCATION_CONTEXT = enc.encode('softboss-revocations-v1\0');
const HOLDER_CONTEXT = enc.encode('softboss-holder-v1\0');

export const REASONS = {
  valid: 'The license is valid.',
  typo: 'The key has a typing mistake; check it against the original.',
  malformed: 'This is not a complete license key.',
  unsupported_version: 'This license needs a newer version of the program.',
  unknown_key: 'This license was signed with a key this program does not know.',
  bad_signature: 'This license key is not genuine.',
  wrong_product: 'This license is for a different product.',
  revoked: 'This license has been revoked.',
  expired: 'This license has expired.',
  updates_ended: 'This license does not cover this version (its updates have ended).',
};

class LicenseError extends Error {
  constructor(reason, detail) { super(detail || REASONS[reason] || reason); this.reason = reason; }
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const VALUE = Object.fromEntries([...ALPHABET].map((c, i) => [c, i]));
Object.assign(VALUE, { O: 0, I: 1, L: 1 });

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));

/** The key inside a key string or .license file (drops # notes and whitespace). */
export function keyText(text) {
  return String(text).split(/\r?\n/).filter((l) => !l.trim().startsWith('#')).join('')
    .replace(/\s+/g, '');
}

/** [prefix, signed bytes]; throws LicenseError('typo') on a typing mistake. */
export function unarmor(text) {
  const key = keyText(text).toUpperCase();
  const dash = key.indexOf('-');
  const prefix = dash > 0 ? key.slice(0, dash) : '';
  if (!/^[A-Z0-9]{1,8}$/.test(prefix)) throw new LicenseError('typo', 'missing product code');
  const symbols = key.slice(dash + 1).replace(/-/g, '');
  const nbytes = Math.floor((symbols.length * 5) / 8);
  const extra = (symbols.length * 5) % 8;
  if (extra >= 5) throw new LicenseError('typo', 'wrong length');
  const raw = new Uint8Array(nbytes);
  let acc = 0, bits = 0, j = 0;
  for (const ch of symbols) {
    const v = VALUE[ch];
    if (v === undefined) throw new LicenseError('typo', `${ch} is not a key symbol`);
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) { bits -= 8; raw[j++] = (acc >> bits) & 0xff; }
  }
  if (acc & ((1 << bits) - 1)) throw new LicenseError('typo', 'bad padding');
  if (raw.length < 5) throw new LicenseError('typo', 'too short');
  const data = raw.slice(0, -4);
  const crc = new DataView(raw.buffer).getUint32(raw.length - 4);
  if (crc32(concat(enc.encode(prefix), data)) !== crc) throw new LicenseError('typo', 'check digits');
  return [prefix, data];
}

const EPOCH_DAY = 86400000;
const dayText = (n) => (n ? new Date(n * EPOCH_DAY).toISOString().slice(0, 10) : null);
function dayNumber(d) {
  if (d instanceof Date) return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / EPOCH_DAY);
  const [y, m, day] = String(d).split('-').map(Number);
  return Date.UTC(y, m - 1, day) / EPOCH_DAY;
}

class Reader {
  constructor(b) { this.b = b; this.p = 0; }
  take(n) {
    if (this.p + n > this.b.length) throw new LicenseError('malformed', 'ends early');
    const out = this.b.slice(this.p, this.p + n); this.p += n; return out;
  }
  u8() { return this.take(1)[0]; }
  u16() { const b = this.take(2); return (b[0] << 8) | b[1]; }
  u32() { const b = this.take(4); return ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]; }
  str8() {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(this.take(this.u8())); }
    catch (e) { if (e instanceof LicenseError) throw e; throw new LicenseError('malformed', 'not UTF-8'); }
  }
  end() { if (this.p !== this.b.length) throw new LicenseError('malformed', 'extra bytes'); }
}

const ID = /^[a-z0-9][a-z0-9-]*$/;
function id(s, what, limit = 32) {
  if (s.length < 1 || s.length > limit || !ID.test(s)) throw new LicenseError('malformed', `${what} ${s}`);
  return s;
}

function version(r) {
  const v = r.u8();
  if (v !== FORMAT) throw new LicenseError('unsupported_version', `format ${v}`);
  return v;
}

/** Decode payload bytes into the shared payload shape (no signature check). */
export function parsePayload(bytes) {
  const r = new Reader(bytes);
  const out = { version: version(r), kid: id(r.str8(), 'kid', 16), license_id: hex(r.take(8)),
    product: id(r.str8(), 'product'), edition: id(r.str8(), 'edition') };
  out.addons = Array.from({ length: r.u8() }, () => id(r.str8(), 'add-on'));
  const holder = r.take(16);
  out.holder = holder.some((b) => b) ? hex(holder) : null;
  out.seats = r.u16();
  const issued = r.u16();
  if (!issued) throw new LicenseError('malformed', 'no issue date');
  out.issued = dayText(issued);
  out.updates_until = dayText(r.u16());
  out.expires = dayText(r.u16());
  out.features = {};
  let last = '';
  for (let n = r.u8(); n > 0; n--) {
    const key = r.str8();
    if (!/^[a-z0-9_.-]{1,32}$/.test(key) || key <= last) throw new LicenseError('malformed', `feature ${key}`);
    last = key;
    out.features[key] = r.str8();
  }
  r.end();
  return out;
}

async function edVerify(publicKey, message, signature) {
  try {
    const key = await crypto.subtle.importKey('raw', publicKey, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, signature, message);
  } catch {
    return false;
  }
}

function publicKey(keys, kid) {
  const v = keys && Object.prototype.hasOwnProperty.call(keys, kid) ? keys[kid] : undefined;
  if (v === undefined) throw new LicenseError('unknown_key', `key id ${kid}`);
  return typeof v === 'string' ? fromHex(v) : Uint8Array.from(v);
}

/** Signature-checked payload; throws LicenseError with the reason otherwise. */
export async function openLicense(text, keys) {
  const [, data] = unarmor(text);
  if (data.length < 64 + 30) throw new LicenseError('malformed', 'too short');
  const payload = data.slice(0, -64), sig = data.slice(-64);
  const r = new Reader(payload);
  version(r);
  const kid = id(r.str8(), 'kid', 16);
  if (!(await edVerify(publicKey(keys, kid), concat(LICENSE_CONTEXT, payload), sig))) {
    throw new LicenseError('bad_signature');
  }
  return parsePayload(payload);
}

/** The payload WITHOUT checking the signature: for showing a key, never for trusting it. */
export function decode(text) {
  const [, data] = unarmor(text);
  if (data.length < 64 + 30) throw new LicenseError('malformed', 'too short');
  return parsePayload(data.slice(0, -64));
}

/** {kid, sequence, issued, ids:Set} of a signed list; throws reason 'bad_revocations'. */
export async function parseRevocations(text, keys) {
  try {
    const [prefix, data] = unarmor(text);
    if (prefix !== REVOCATION_PREFIX || data.length < 64 + 12) throw new Error('not a list');
    const body = data.slice(0, -64), sig = data.slice(-64);
    const r = new Reader(body);
    version(r);
    const kid = id(r.str8(), 'kid', 16);
    if (!(await edVerify(publicKey(keys, kid), concat(REVOCATION_CONTEXT, body), sig))) {
      throw new Error('not genuine');
    }
    const sequence = r.u32(), issued = dayText(r.u16()), count = r.u32();
    const ids = [];
    for (let i = 0; i < count; i++) ids.push(hex(r.take(8)));
    r.end();
    for (let i = 1; i < ids.length; i++) if (ids[i - 1] >= ids[i]) throw new Error('order');
    return { kid, sequence, issued, ids: new Set(ids) };
  } catch (e) {
    throw new LicenseError('bad_revocations', e.message);
  }
}

/**
 * Check a key or .license file. Never throws for a bad key: read result.reason.
 * @returns {Promise<{valid:boolean, reason:string, message:string, payload:object|null, revocations:null|'ok'|'bad_revocations'}>}
 */
export async function verify(text, { product, keys, today, buildDate, revocations } = {}) {
  const result = (valid, reason, payload = null, revs = null) =>
    ({ valid, reason, message: REASONS[reason] || reason, payload, revocations: revs });
  let payload;
  try {
    payload = await openLicense(text, keys);
  } catch (e) {
    return result(false, e instanceof LicenseError ? e.reason : 'malformed');
  }
  let revoked = new Set(), status = null;
  if (revocations != null) {
    try {
      const list = typeof revocations === 'string' ? await parseRevocations(revocations, keys) : revocations;
      revoked = list.ids; status = 'ok';
    } catch {
      status = 'bad_revocations';
    }
  }
  const now = dayNumber(today ?? new Date());
  const fail = (reason) => result(false, reason, payload, status);
  if (payload.product !== product) return fail('wrong_product');
  if (revoked.has(payload.license_id)) return fail('revoked');
  if (payload.expires && now > dayNumber(payload.expires)) return fail('expired');
  if (buildDate != null && payload.updates_until && dayNumber(buildDate) > dayNumber(payload.updates_until)) {
    return fail('updates_ended');
  }
  return result(true, 'valid', payload, status);
}

/** The holder hash for an email (or customer id) on a license, as hex. */
export async function holderHash(licenseId, holder) {
  const digest = await crypto.subtle.digest('SHA-256',
    concat(HOLDER_CONTEXT, fromHex(licenseId), enc.encode(holder.trim().toLowerCase())));
  return hex(new Uint8Array(digest).slice(0, 16));
}

/** True when the email (or customer id) is the one this license was issued to. */
export async function holderMatches(payload, email) {
  return !!payload.holder && (await holderHash(payload.license_id, email)) === payload.holder;
}

/** Add-ons unlocked by all the valid licenses a user has installed. */
export function unlockedAddons(results) {
  return new Set(results.filter((r) => r.valid && r.payload).flatMap((r) => r.payload.addons));
}

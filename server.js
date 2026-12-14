const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { Worker } = require('worker_threads');
const { createLicensing, CHECKOUT_PRODUCT } = require('./license');
const { describeError, redactLogFile } = require('./log-redaction');
const { createMeetingDeleter } = require('./meeting-delete');
const { createTrialCleanup } = require('./trial-cleanup');
const { createOrphanSweep } = require('./orphan-sweep');
const { createLocalControlGuard, resolveLocalControlSettings } = require('./local-control');
const consentGate = require('./consent-gate');
const { createStockTicker, normalizeSymbol } = require('./stock-ticker');
const { extractText, rankDocumentChunks } = require('./document-context');
const meetingTools = require('./meeting-tools');
const restoreBackup = require('./restore-backup');
const followUp = require('./follow-up-email');
const projectMemoryLib = require('./project-memory');

// ── Version / build ──────────────────────────────────────────
// Bump BUILD on every deploy so you can confirm in the UI that fresh code
// is actually being served (visible in the debug log and at /version).
const VERSION = '2.1.0';
const BUILD = 17;
const STARTED = new Date().toISOString();

const PORT = parseInt(process.env.PORT || '7432');
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.APP_URL || loadEnvVar('PUBLIC_URL') || loadEnvVar('APP_URL') || `http://localhost:${PORT}`).replace(/\/$/, '');
const IS_HTTPS = PUBLIC_URL.startsWith('https://');
// Desktop (Electron) mode: single local user, no login/registration. Set by main.js.
// When off (hosted/web demo), all the multi-user/auth behavior is unchanged.
const DESKTOP_MODE = process.env.DESKTOP_MODE === '1';
// Desktop mode has no login, so only this machine may connect. Hosted and Docker installs must stay reachable.
const HOST = DESKTOP_MODE ? '127.0.0.1' : '0.0.0.0';
// Unpackaged dev build (set by main.js): bypass license gates for local testing.
const DESKTOP_DEV = process.env.DESKTOP_DEV === '1';
// Off in every sold build until counsel answers (docs/decisions/consent-legal-review.md).
const ROOM_CAMERA_ENABLED = consentGate.roomCameraEnabled(
  { env: process.env, desktop: DESKTOP_MODE, desktopDev: DESKTOP_DEV });
const CONSENT_SCRIPTS = new Set(['/consent-client.js', '/consent-prompt.js']);
let LOCAL_USER_ID = 1; // resolved during initDb when DESKTOP_MODE is on
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'meetintel.sqlite');
const DOCS_DIR = path.join(DATA_DIR, 'documents');
const MODELS_DIR = path.join(DATA_DIR, 'models');
const RECORDINGS_DIR = path.join(DATA_DIR, 'recordings');
const LOG_FILE = path.join(DATA_DIR, 'meetintel.log');
const ENV_FILE = path.join(DATA_DIR, '.env');

const TRIAL_SECONDS = 20 * 60;
const TRIAL_MAX_DOCS = 2;
const TRIAL_DELETE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DOCS_DIR)) fs.mkdirSync(DOCS_DIR, { recursive: true });
if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR, { recursive: true });
if (!fs.existsSync(RECORDINGS_DIR)) fs.mkdirSync(RECORDINGS_DIR, { recursive: true });

function log(...args) {
  const line = new Date().toISOString() + ' ' + args.join(' ');
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch(e) {}
}
process.on('uncaughtException', e => log('UNCAUGHT', describeError(e)));
process.on('unhandledRejection', e => log('UNHANDLED', describeError(e)));
// Earlier builds logged transcript text. Redact it before this run adds anything.
try {
  const redactedCount = redactLogFile(LOG_FILE);
  if (redactedCount) log(`Redacted transcript text from ${redactedCount} existing log lines`);
} catch (e) {
  log('WARNING: could not redact transcript text from the existing log:', e.code || e.message);
}

// ── sqlite ─────────────────────────────────────────────────────
const initSqlJs = require('sql.js');
let db = null;

async function initDb() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_FILE)) {
    db = new SQL.Database(fs.readFileSync(DB_FILE));
  } else {
    db = new SQL.Database();
  }

  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    pwd_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT 'trial',
    trial_seconds_used INTEGER NOT NULL DEFAULT 0,
    trial_docs_uploaded INTEGER NOT NULL DEFAULT 0,
    trial_expired_at TEXT,
    data_deleted_at TEXT,
    license_key TEXT,
    license_type TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS user_settings (
    user_id INTEGER PRIMARY KEY,
    ai_provider TEXT NOT NULL DEFAULT 'openai',
    ai_model TEXT NOT NULL DEFAULT 'gpt-4o',
    anthropic_key TEXT,
    openai_key TEXT,
    msft_client_id TEXT,
    msft_tokens TEXT,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL DEFAULT 1,
    title TEXT,
    started_at TEXT,
    ended_at TEXT,
    transcript TEXT,
    word_count INTEGER,
    total_cards INTEGER,
    context_used TEXT,
    todos TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER,
    captured_at TEXT,
    tag TEXT,
    title TEXT,
    body TEXT,
    transcript_snapshot TEXT,
    FOREIGN KEY(meeting_id) REFERENCES meetings(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL DEFAULT 1,
    name TEXT,
    file_type TEXT,
    size INTEGER,
    char_count INTEGER,
    chunk_count INTEGER,
    uploaded_at TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS document_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id INTEGER,
    chunk_index INTEGER,
    text TEXT,
    embedding TEXT,
    FOREIGN KEY(doc_id) REFERENCES documents(id)
  )`);

  // Shared cache for researched/fetched info (EIA commodity prices, energy news,
  // stock quotes now; later the meeting-scoped competitor-research agent reuses
  // this with scope='meeting' instead of its own table).
  db.run(`CREATE TABLE IF NOT EXISTS intel_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    meeting_id INTEGER,
    category TEXT NOT NULL,
    key TEXT NOT NULL,
    payload TEXT NOT NULL,
    source TEXT,
    fetched_at TEXT NOT NULL,
    expires_at TEXT
  )`);

  // Projects: named groups of meetings, private to one account. A name is unique per account (ignoring case).
  db.run(`CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT,
    UNIQUE(user_id, name)
  )`);

  consents.migrate();

  // migrations for existing DBs
  const migrate = sql => { try { db.run(sql); } catch(e) {} };
  migrate('ALTER TABLE meetings ADD COLUMN user_id INTEGER DEFAULT 1');
  migrate('ALTER TABLE documents ADD COLUMN user_id INTEGER DEFAULT 1');
  migrate('ALTER TABLE meetings ADD COLUMN todos TEXT');
  migrate('ALTER TABLE cards ADD COLUMN pinned INTEGER DEFAULT 0');
  migrate('ALTER TABLE cards ADD COLUMN deleted INTEGER DEFAULT 0');
  migrate('ALTER TABLE users ADD COLUMN reset_token TEXT');
  migrate('ALTER TABLE users ADD COLUMN reset_expires TEXT');
  // Desktop A/V recording: local file under DATA_DIR/recordings, referenced by name.
  migrate('ALTER TABLE meetings ADD COLUMN recording_path TEXT');
  // The saved recap (JSON: summary, decisions, open_questions, created_at). NULL until the user asks for one.
  migrate('ALTER TABLE meetings ADD COLUMN summary TEXT');
  // BYOK key for EIA.gov Open Data API (market prices) — same shape as the openai/anthropic keys.
  // Which project a meeting is filed in (NULL: none), when the live page last saved it (tells a crashed meeting from a
  // running one), and whether the customer has already been told it was interrupted.
  migrate('ALTER TABLE meetings ADD COLUMN project_id INTEGER');
  migrate('ALTER TABLE meetings ADD COLUMN last_saved_at TEXT');
  migrate('ALTER TABLE meetings ADD COLUMN interrupted_notified INTEGER DEFAULT 0');
  // A project's standing note, its 'use earlier meetings' setting (off unless the customer confirmed it for this
  // provider), and the earlier meetings an AI card or answer drew on (ids; titles are looked up when shown).
  migrate('ALTER TABLE projects ADD COLUMN note TEXT');
  migrate('ALTER TABLE projects ADD COLUMN memory_enabled INTEGER DEFAULT 0');
  migrate('ALTER TABLE projects ADD COLUMN memory_consent_at TEXT');
  migrate('ALTER TABLE projects ADD COLUMN memory_consent_provider TEXT');
  migrate('ALTER TABLE cards ADD COLUMN sources TEXT');
  // Uploaded documents a card drew on: [{id,name}] checked against the account's own documents when the card was saved.
  migrate('ALTER TABLE cards ADD COLUMN doc_sources TEXT');
  // Speaker turns ([{who,text,time}]) and the names the customer typed for them ({me,others,lines}). NULL for meetings saved earlier.
  migrate('ALTER TABLE meetings ADD COLUMN turns TEXT');
  migrate('ALTER TABLE meetings ADD COLUMN speaker_names TEXT');
  // When the provider last answered a Test AI call for the saved key; cleared when the key, provider or model changes.
  migrate('ALTER TABLE user_settings ADD COLUMN ai_tested_at TEXT');
  migrate('ALTER TABLE user_settings ADD COLUMN eia_api_key TEXT');
  // The stock badge's symbol. No default: NULL means no badge, no quote requests and no stock in prompts.
  migrate('ALTER TABLE user_settings ADD COLUMN stock_symbol TEXT');

  // Data fix: an Anthropic key (sk-ant-) saved in the OpenAI slot breaks
  // Whisper transcription and confuses provider routing. Normalize it.
  migrate(`UPDATE user_settings SET anthropic_key = openai_key WHERE (anthropic_key IS NULL OR anthropic_key = '') AND openai_key LIKE 'sk-ant-%'`);
  migrate(`UPDATE user_settings SET ai_provider = 'anthropic' WHERE ai_provider = 'openai' AND anthropic_key LIKE 'sk-ant-%'`);
  migrate(`UPDATE user_settings SET ai_model = 'claude-sonnet-4-6' WHERE ai_provider = 'anthropic' AND (ai_model IS NULL OR ai_model LIKE 'gpt%' OR ai_model LIKE 'o1%' OR ai_model LIKE 'o3%')`);
  migrate(`UPDATE user_settings SET openai_key = NULL WHERE openai_key LIKE 'sk-ant-%'`);

  // Desktop mode: ensure a single local user exists and is fully unlocked.
  // (Phase 2 will gate this behind an Ed25519 license; for now it's open so the
  // app is usable while the desktop build comes together.)
  if (DESKTOP_MODE) {
    let u = dbGet(`SELECT id FROM users WHERE email = 'local@desktop'`);
    if (!u) {
      db.run(`INSERT INTO users (email, pwd_hash, created_at, tier) VALUES ('local@desktop', '-', '${new Date().toISOString()}', 'paid')`);
      u = dbGet(`SELECT id FROM users WHERE email = 'local@desktop'`);
    }
    LOCAL_USER_ID = u.id;
    loadLicense();
    log('Desktop mode: single local user id', LOCAL_USER_ID, '— licensed:', !!_license);
  }

  saveDb();
  log('Database ready:', DB_FILE);
}

// A meeting that was never ended counts as interrupted once the live page has not saved for this long
// (it saves every 15 seconds; a hidden browser tab can be slowed to once a minute).
const LIVE_WINDOW_MS = (Number(process.env.MEETEOR_LIVE_WINDOW_SECONDS) > 0 ? Number(process.env.MEETEOR_LIVE_WINDOW_SECONDS) : 180) * 1000;
// A meeting never ended is brought back on the live screen after a reload for this long after its last save.
const LIVE_RESUME_MS = 24 * 60 * 60 * 1000;

function saveDb() {
  fs.writeFileSync(DB_FILE, Buffer.from(db.export()));
}

function dbGet(sql, params = []) {
  const r = db.exec(sql.replace(/\?/g, () => {
    const v = params.shift();
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number') return v;
    return "'" + String(v).replace(/'/g, "''") + "'";
  }));
  if (!r.length || !r[0].values.length) return null;
  const row = {}; r[0].columns.forEach((c, i) => row[c] = r[0].values[0][i]);
  return row;
}

// Documents a card says it drew on. Only ids that are this account's own documents survive, and the file name is
// read from the document row, so text in a meeting or a document can never name a file that was not uploaded.
function documentSources(userId, ids) {
  const seen = new Set(), out = [];
  for (const raw of (Array.isArray(ids) ? ids : []).slice(0, 20)) {
    const id = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : NaN);
    if (!Number.isInteger(id) || seen.has(id)) continue;
    seen.add(id);
    const doc = dbGet('SELECT id, name FROM documents WHERE id=? AND user_id=?', [id, userId]);
    if (doc) out.push({ id: doc.id, name: String(doc.name) });
  }
  return out;
}
function parseDocSources(stored) {
  try { const list = JSON.parse(stored || '[]'); return Array.isArray(list) ? list.filter(d => d && typeof d.name === 'string').map(d => ({ id: d.id, name: d.name })) : []; } catch (_) { return []; }
}

// ── meeting consent gate (consent-gate.js) ─────────────────────
const consents = consentGate.createConsentStore({ getDb: () => db, save: saveDb });

function consentDestination(userId) {
  const settings = dbGet(
    'SELECT ai_provider, anthropic_key, openai_key, msft_tokens FROM user_settings WHERE user_id = ?', [userId]);
  return consentGate.destinationFor({ settings, desktop: DESKTOP_MODE });
}

const handleConsent = consentGate.createConsentRouter({
  store: consents,
  sendJson: json,
  readBody,
  ownsMeeting: (meetingId, userId) =>
    !!dbGet('SELECT id FROM meetings WHERE id = ? AND user_id = ?', [meetingId, userId]),
  getDestination: consentDestination,
  cameraEnabled: ROOM_CAMERA_ENABLED,
});

// ── session auth ───────────────────────────────────────────────
const sessions = new Map(); // token → { userId, expiry }
const SESSION_MS = 8 * 60 * 60 * 1000;

// ── local-only recording control (Stream Deck / MCP) ─────────────
// No session cookie: this only lets a process on the SAME machine tell an already-open,
// already-logged-in browser tab to start/stop listening. local-control.js is the trust boundary.
const localEventClients = new Set();
function readLocalControlEnvFile() {
  try {
    return fs.readFileSync(ENV_FILE, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') log('WARNING: could not read local control settings from DATA_DIR/.env:', e.code);
    return '';
  }
}
const localControl = createLocalControlGuard(resolveLocalControlSettings({
  env: process.env, envFileText: readLocalControlEnvFile(), desktopMode: DESKTOP_MODE,
}));
function broadcastLocalEvent(eventName) {
  const payload = `event: ${eventName}\ndata: {}\n\n`;
  for (const clientRes of localEventClients) {
    try { clientRes.write(payload); } catch (e) { localEventClients.delete(clientRes); }
  }
}

function hashPwd(pwd) {
  return crypto.createHash('sha256').update('meeto-v1:' + pwd).digest('hex');
}
function makeToken(userId) {
  const t = crypto.randomBytes(32).toString('hex');
  sessions.set(t, { userId, expiry: Date.now() + SESSION_MS });
  return t;
}
function revokeUserSessions(userId) {
  for (const [token, session] of sessions) if (session.userId === userId) sessions.delete(token);
}
function checkToken(req) {
  if (DESKTOP_MODE) return LOCAL_USER_ID;  // single local user — no auth in the desktop app
  const m = (req.headers.cookie || '').match(/meetintel_sid=([a-f0-9]{64})/);
  const token = m ? m[1] : (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) return null;
  const s = sessions.get(token);
  if (!s || Date.now() > s.expiry) { sessions.delete(token); return null; }
  s.expiry = Date.now() + SESSION_MS;
  return s.userId;
}
// Secure flag must follow the ACTUAL request protocol, not PUBLIC_URL.
// Behind Cloudflare the request arrives with X-Forwarded-Proto: https; a
// direct http://localhost hit has none. Marking the cookie Secure on a plain
// HTTP request makes the browser silently drop it → login bounces forever.
function reqIsHttps(req) {
  const xfp = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfp) return xfp === 'https';
  return !!(req.connection && req.connection.encrypted);
}
function setSessionCookie(res, token, req) {
  const secure = reqIsHttps(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `meetintel_sid=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${8 * 3600}${secure}`);
}
function clearSessionCookie(res, req) {
  const secure = reqIsHttps(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `meetintel_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}

// ── trial helpers ──────────────────────────────────────────────
function trialStatus(user) {
  if (user.tier === 'paid') return { ok: true, tier: 'paid' };
  const secondsLeft = Math.max(0, TRIAL_SECONDS - (user.trial_seconds_used || 0));
  const expired = secondsLeft === 0;
  return { ok: !expired, tier: 'trial', secondsLeft, secondsUsed: user.trial_seconds_used || 0, secondsTotal: TRIAL_SECONDS };
}

function markTrialExpired(userId) {
  const u = dbGet(`SELECT trial_expired_at FROM users WHERE id = ${userId}`);
  if (!u || u.trial_expired_at) return;
  db.run(`UPDATE users SET trial_expired_at = '${new Date().toISOString()}' WHERE id = ${userId}`);
  saveDb();
}

// ── env helpers ────────────────────────────────────────────────
function loadEnvVar(varName) {
  // Also usable before DATA_DIR is initialized, for PUBLIC_URL at startup.
  const file = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), '.env');
  try {
    const c = fs.readFileSync(file, 'utf8');
    const m = c.match(new RegExp('^\\s*' + varName + '[ \\t]*=[ \\t]*(.*)$', 'm'));
    return m ? m[1].trim().replace(/^(["'])(.*)\1$/, '$2') : '';
  } catch { return ''; }
}
function writeEnvVar(varName, value) {
  let c = ''; try { c = fs.readFileSync(ENV_FILE, 'utf8'); } catch(e) {}
  const re = new RegExp('^[ \\t]*' + varName + '[ \\t]*=.*$', 'm');
  c = re.test(c) ? c.replace(re, varName + '=' + value) : c.trimEnd() + '\n' + varName + '=' + value + '\n';
  fs.writeFileSync(ENV_FILE, c, 'utf8');
}

// ── email / password reset ─────────────────────────────────────
async function sendResetEmail(toEmail, token) {
  const url = `${PUBLIC_URL}/reset?token=${token}`;
  const smtpHost = loadEnvVar('SMTP_HOST');
  if (smtpHost) {
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: parseInt(loadEnvVar('SMTP_PORT') || '587'),
      secure: loadEnvVar('SMTP_PORT') === '465',
      auth: { user: loadEnvVar('SMTP_USER'), pass: loadEnvVar('SMTP_PASS') }
    });
    await transporter.sendMail({
      from: loadEnvVar('SMTP_FROM') || 'noreply@meetintel.io',
      to: toEmail,
      subject: 'Reset your Meetintel password',
      text: `Click this link to reset your password (expires in 1 hour):\n\n${url}\n\nIf you didn't request this, ignore this email.`,
      html: `<p>Click below to reset your Meetintel password (expires in 1 hour):</p><p><a href="${url}">${url}</a></p><p style="color:#888;font-size:12px">If you didn't request this, ignore this email.</p>`
    });
    return { emailed: true };
  }
  log('RESET LINK (no SMTP):', url);
  return { emailed: false, url };
}

const projectMemory = projectMemoryLib.createProjectMemory({ getDb: () => db, dbGet, saveDb });
const deleteMeeting = createMeetingDeleter({
  getDb: () => db, dbGet, saveDb, recordingsDir: RECORDINGS_DIR, log, consents,
  onDeleted: (meetingId, userId) => projectMemory.meetingDeleted(userId, meetingId),
});

const cleanupExpiredTrials = createTrialCleanup({
  getDb: () => db, saveDb, deleteMeeting, log, trialSeconds: TRIAL_SECONDS, deleteAfterMs: TRIAL_DELETE_AFTER_MS,
});
setInterval(cleanupExpiredTrials, 60 * 60 * 1000);

const orphanSweep = createOrphanSweep({ getDb: () => db, saveDb, recordingsDir: RECORDINGS_DIR, log });
// Also run once at startup, from the listen callback: before that the database is not open.
function runOrphanSweep() {
  try {
    orphanSweep.sweep();
  } catch (e) {
    log('Orphan sweep failed:', describeError(e));
  }
}
setInterval(runOrphanSweep, 60 * 60 * 1000);

// ── request helpers ────────────────────────────────────────────
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => resolve(b)); req.on('error', reject);
  });
}
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; req.on('data', d => chunks.push(d)); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}

// ── OpenAI Whisper STT ─────────────────────────────────────────
function float32ToWav(samples, sampleRate) {
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    int16[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
  }
  const pcm = Buffer.from(int16.buffer);
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVE', 8);
  hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(1, 22); hdr.writeUInt32LE(sampleRate, 24);
  hdr.writeUInt32LE(sampleRate * 2, 28); hdr.writeUInt16LE(2, 32); hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([hdr, pcm]);
}

function openaiWhisper(wavBuffer, openaiKey) {
  return new Promise((resolve, reject) => {
    const boundary = 'meetintel-' + Date.now();
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      wavBuffer,
      Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nwhisper-1\r\n--${boundary}--\r\n`)
    ]);
    const opts = {
      hostname: 'api.openai.com', path: '/v1/audio/transcriptions', method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + openaiKey,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length
      }
    };
    const req = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          if (parsed.error) return reject(new Error(parsed.error.message || JSON.stringify(parsed.error)));
          resolve(parsed.text || '');
        } catch(e) { reject(new Error(d.substring(0, 200))); }
      });
    });
    req.on('error', reject); req.write(body); req.end();
  });
}

// True only for a usable OpenAI key (not an Anthropic key parked in the slot)
function isRealOpenAIKey(key) {
  return !!key && key.startsWith('sk-') && !key.startsWith('sk-ant-');
}

// ── AI proxy (Anthropic + OpenAI, unified Anthropic response format) ──
function proxyAnthropic(body, apiKey) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'x-api-key': apiKey,
        'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(body)
      }
    };
    const req = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject); req.write(body); req.end();
  });
}

function proxyOpenAI(anthropicBody, openaiKey, model) {
  return new Promise((resolve, reject) => {
    const req = JSON.parse(anthropicBody);
    const messages = [];
    if (req.system) messages.push({ role: 'system', content: req.system });
    (req.messages || []).forEach(m => messages.push(m));
    const payload = JSON.stringify({ model, messages, max_tokens: req.max_tokens || 1024 });
    const opts = {
      hostname: 'api.openai.com', path: '/v1/chat/completions', method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + openaiKey, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };
    const r = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const oai = JSON.parse(d);
          if (oai.error) {
            resolve({ status: 400, body: JSON.stringify({ error: oai.error.message || JSON.stringify(oai.error) }) });
            return;
          }
          const text = oai.choices?.[0]?.message?.content || '';
          const anthropicRes = {
            id: oai.id || 'openai', type: 'message', role: 'assistant',
            content: [{ type: 'text', text }], model: oai.model || model,
            usage: { input_tokens: oai.usage?.prompt_tokens || 0, output_tokens: oai.usage?.completion_tokens || 0 }
          };
          resolve({ status: 200, body: JSON.stringify(anthropicRes) });
        } catch(e) { reject(e); }
      });
    });
    r.on('error', reject); r.write(payload); r.end();
  });
}

// Run one LLM completion through the user's configured provider/key.
// Returns assistant text, or null on any failure (caller falls back gracefully).
// Forces a cheap model for cost control unless the user already runs a cheap one.
async function llmComplete(userId, { system, messages, max_tokens = 512 }) {
  const s = dbGet(`SELECT ai_provider, ai_model, anthropic_key, openai_key FROM user_settings WHERE user_id = ${userId}`);
  if (!s) return null;
  const provider = s.ai_provider || 'openai';
  const body = JSON.stringify({ system, messages, max_tokens });
  const CHEAP_ANTHROPIC = 'claude-haiku-4-5-20251001', CHEAP_OPENAI = 'gpt-4o-mini';
  try {
    const useAnthropic = provider === 'anthropic' || (s.openai_key || '').startsWith('sk-ant-');
    if (useAnthropic) {
      const key = provider === 'anthropic' ? s.anthropic_key : s.openai_key;
      if (!key) return null;
      const parsed = JSON.parse(body); parsed.model = CHEAP_ANTHROPIC;
      const r = await proxyAnthropic(JSON.stringify(parsed), key);
      if (r.status !== 200) return null;
      return JSON.parse(r.body)?.content?.[0]?.text || null;
    } else {
      if (!s.openai_key) return null;
      const r = await proxyOpenAI(body, s.openai_key, CHEAP_OPENAI);
      if (r.status !== 200) return null;
      return JSON.parse(r.body)?.content?.[0]?.text || null;
    }
  } catch { return null; }
}


// One completion with the user's own key and chosen model, with a reason when it fails.
// Returns { ok: true, text } or { ok: false, status, error, message }.
// A follow-up email draft: written by the customer's own AI from saved facts only. If the AI cannot be used,
// the answer says what to fix and still carries a draft built here from the same facts with no AI.
async function followUpDraft(userId, facts) {
  if (!followUp.hasContent(facts)) {
    return { status: 409, body: { error: 'nothing_to_email', message: 'There is nothing to put in an email yet. Press Summarize, or add a to-do, then try again.' } };
  }
  const local = followUp.buildDraft(facts, null);
  const answer = await completeWithUserKey(userId, { system: followUp.FOLLOW_UP_SYSTEM, max_tokens: 500,
    messages: [{ role: 'user', content: followUp.aiInput(facts) }] });
  if (!answer.ok) {
    return { status: answer.status, body: { error: answer.error, message: answer.message + ' A draft built from your saved recap and to-dos without AI is shown below.', fallback: { ...local, ai: false } } };
  }
  const ai = followUp.parseAiReply(answer.text);
  if (!ai) {
    return { status: 502, body: { error: 'draft_unreadable', message: 'The AI answered, but not in a form that could be used. Try again. A draft built without AI is shown below.', fallback: { ...local, ai: false } } };
  }
  return { status: 200, body: { ...followUp.buildDraft(facts, ai), ai: true } };
}

async function completeWithUserKey(userId, { system, messages, max_tokens }) {
  ensureUserSettings(userId);
  const s = dbGet(`SELECT ai_provider, ai_model, anthropic_key, openai_key FROM user_settings WHERE user_id = ${userId}`);
  const provider = s?.ai_provider || 'openai';
  const rawModel = s?.ai_model || '';
  const isClaudeModel = rawModel.startsWith('claude');
  const isOpenAIModel = rawModel.startsWith('gpt') || rawModel.startsWith('o1') || rawModel.startsWith('o3');
  const key = provider === 'anthropic' ? s?.anthropic_key : s?.openai_key;
  if (!key) {
    const name = provider === 'anthropic' ? 'Anthropic' : 'OpenAI';
    return { ok: false, status: 400, error: 'no_ai_key', message: `No ${name} API key is saved. Open Settings, add your ${name} key, then try again.` };
  }
  const body = JSON.stringify({ system, messages, max_tokens });
  let result;
  try {
    if (provider === 'anthropic' || key.startsWith('sk-ant-')) {
      const model = isClaudeModel ? rawModel : 'claude-sonnet-4-6';
      result = await proxyAnthropic(JSON.stringify({ ...JSON.parse(body), model }), key);
    } else {
      result = await proxyOpenAI(body, key, isOpenAIModel ? rawModel : 'gpt-4o');
    }
  } catch (e) {
    log('AI provider request failed:', e.code || 'network');
    return { ok: false, status: 502, error: 'provider_error', message: 'Could not reach the AI provider. Check your internet connection and try again.' };
  }
  let data = null;
  try { data = JSON.parse(result.body); } catch (_) { /* not JSON */ }
  if (result.status !== 200) {
    const detail = typeof data?.error === 'string' ? data.error : (data?.error?.message || '');
    if (result.status === 401 || result.status === 403 || /api[ _-]?key|authentication|unauthori[sz]ed/i.test(detail)) {
      return { ok: false, status: 400, error: 'invalid_ai_key', message: 'The AI provider rejected your API key. Open Settings, paste a valid key, then try again.' };
    }
    log('AI provider returned status', result.status);
    return { ok: false, status: 502, error: 'provider_error', message: 'The AI provider could not complete the request'
      + (detail ? ': ' + String(detail).slice(0, 200) : '') + '. Try again in a minute, or check your provider account and quota.' };
  }
  const text = (data?.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
  if (!text) return { ok: false, status: 502, error: 'provider_error', message: 'The AI provider returned an empty answer. Try again.' };
  return { ok: true, text };
}

// ── Local AI models (Transformers.js, fully offline after first download) ──
// Whisper transcription and MiniLM embedding both run in a dedicated worker
// thread (inference-worker.js) instead of inline here — that CPU-bound work
// used to block this main thread for the duration of every call, stalling
// every other route (including the "Meeteor" answer path) behind whatever
// transcription happened to be in flight. Models are cached in the persistent
// ./data volume so they download once.
let _inferenceWorker = null;
const _inferenceJobs = new Map(); // jobId -> { resolve, reject, timeout }
let _inferenceJobId = 0;

function spawnInferenceWorker() {
  const worker = new Worker(path.join(__dirname, 'inference-worker.js'), {
    workerData: { modelsDir: MODELS_DIR }
  });
  worker.on('message', msg => {
    if (msg.type === 'ready') { log('Inference worker ready (Whisper base.en quantized + embedder warm).'); return; }
    if (msg.type === 'ready-error') { log('Inference worker failed to warm models:', msg.error); return; }
    const job = _inferenceJobs.get(msg.id);
    if (!job) return;
    _inferenceJobs.delete(msg.id);
    clearTimeout(job.timeout);
    if (msg.error) job.reject(new Error(msg.error)); else job.resolve(msg.result);
  });
  worker.on('error', e => {
    log('Inference worker error:', e.message);
    for (const job of _inferenceJobs.values()) { clearTimeout(job.timeout); job.reject(e); }
    _inferenceJobs.clear();
  });
  worker.on('exit', code => {
    if (code !== 0) log('Inference worker exited unexpectedly (code ' + code + ') — respawning.');
    for (const job of _inferenceJobs.values()) { clearTimeout(job.timeout); job.reject(new Error('Inference worker exited')); }
    _inferenceJobs.clear();
    _inferenceWorker = spawnInferenceWorker();
  });
  return worker;
}

function runInWorker(type, payload, transferList) {
  if (!_inferenceWorker) _inferenceWorker = spawnInferenceWorker();
  return new Promise((resolve, reject) => {
    const id = ++_inferenceJobId;
    const timeout = setTimeout(() => {
      _inferenceJobs.delete(id);
      reject(new Error('Inference worker timed out'));
    }, 30_000);
    _inferenceJobs.set(id, { resolve, reject, timeout });
    _inferenceWorker.postMessage({ id, type, payload }, transferList || []);
  });
}

// ── domain vocabulary correction ("grammar file" for Whisper) ──
// Whisper base.en mishears proper nouns/jargon (e.g. "Palantir" -> "palamis").
// We derive a lexicon from the user's context + docs and fuzzy-correct the
// transcript toward it. Local, free, high-precision (conservative thresholds);
// the LLM refine pass handles the rest. See client: context sent to /transcribe.
const STT_COMMON_WORDS = new Set(('the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me when make can like time no just him know take people into year your good some could them see other than then now look only come its over think also back after use two how our work first well way even new want because any these give day most us is are was were been has had did going got me my your our their here say said go do done very really kind sort thing things lot okay yeah yes no maybe gonna wanna got let going need').split(' '));

function sttSoundex(s) {
  s = s.toUpperCase().replace(/[^A-Z]/g, '');
  if (!s) return '';
  const codes = { B:1,F:1,P:1,V:1, C:2,G:2,J:2,K:2,Q:2,S:2,X:2,Z:2, D:3,T:3, L:4, M:5,N:5, R:6 };
  let out = s[0], prev = codes[s[0]] || 0;
  for (let i = 1; i < s.length && out.length < 4; i++) {
    const c = codes[s[i]] || 0;
    if (c && c !== prev) out += c;
    if (s[i] !== 'H' && s[i] !== 'W') prev = c;
  }
  return (out + '000').slice(0, 4);
}
function sttLeven(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  return d[m][n];
}
// Build a lexicon of {disp, lc, sx} from context text.
function buildSttLexicon(context) {
  if (!context || typeof context !== 'string') return [];
  const tokens = context.match(/[A-Za-z][A-Za-z'&./-]*[A-Za-z]|[A-Z]{2,}/g) || [];
  const byLc = new Map();
  for (const w of tokens) {
    const lc = w.toLowerCase();
    const isAcronym = w.length >= 2 && w.length <= 6 && w === w.toUpperCase() && /[A-Z]/.test(w);
    if (!isAcronym && (lc.length < 4 || STT_COMMON_WORDS.has(lc))) continue;
    // prefer a capitalized/acronym display form if we see one
    const existing = byLc.get(lc);
    const better = !existing || (w[0] === w[0].toUpperCase() && existing.disp[0] !== existing.disp[0].toUpperCase());
    if (better) byLc.set(lc, { disp: w, lc, sx: sttSoundex(lc) });
  }
  return [...byLc.values()];
}
// Correct a transcript word-by-word against the lexicon. Conservative.
function correctTranscript(text, context) {
  if (!text || !context) return text;
  const lex = buildSttLexicon(context);
  if (!lex.length) return text;
  return text.replace(/[A-Za-z][A-Za-z'-]*/g, (tok) => {
    const lc = tok.toLowerCase();
    if (lc.length < 4 || STT_COMMON_WORDS.has(lc)) return tok;
    const sx = sttSoundex(lc);
    let best = null, bestD = Infinity;
    for (const v of lex) {
      if (v.lc === lc) return v.disp;                     // exact -> normalize casing
      if (lc[0] !== v.lc[0]) continue;                    // anchor on first letter
      if (Math.abs(v.lc.length - lc.length) > 3) continue;
      const d = sttLeven(lc, v.lc);
      const phonetic = v.sx.slice(0, 3) === sx.slice(0, 3); // strong phonetic anchor
      // phonetic match -> tolerate more edits; otherwise only fix 1-char typos
      const thr = phonetic ? Math.max(2, Math.round(v.lc.length * 0.45)) : 1;
      if (d <= thr && d < bestD) { best = v; bestD = d; }
    }
    return best ? best.disp : tok;
  });
}

// ── RAG / embeddings ─────────────────────────────────────────
// computeEmbedding now runs in the inference worker — see runInWorker('embed', ...).
function cosineSim(a, b) {
  let dot = 0, ma = 0, mb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]*b[i]; ma += a[i]*a[i]; mb += b[i]*b[i]; }
  return (ma && mb) ? dot / (Math.sqrt(ma) * Math.sqrt(mb)) : 0;
}
function chunkText(text, size = 400, overlap = 50) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks = [];
  for (let i = 0; i < words.length; i += size - overlap) {
    const chunk = words.slice(i, i + size).join(' ');
    if (chunk.trim()) chunks.push(chunk);
    if (i + size >= words.length) break;
  }
  return chunks;
}

// ── Microsoft Graph helpers ────────────────────────────────────
function msftFormPost(apiPath, params) {
  return new Promise((resolve, reject) => {
    const body = Object.entries(params).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
    const opts = {
      hostname: 'login.microsoftonline.com', path: apiPath, method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }
    };
    const req = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { reject(e); } });
    });
    req.on('error', reject); req.write(body); req.end();
  });
}
function graphRequest(tokens, method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: 'graph.microsoft.com', path: '/v1.0' + apiPath, method,
      headers: { 'Authorization': 'Bearer ' + tokens.access_token, 'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}) }
    };
    const req = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { resolve(d); } });
    });
    req.on('error', reject); if (payload) req.write(payload); req.end();
  });
}
const graphGet = (t, p) => graphRequest(t, 'GET', p, null);
const graphPost = (t, p, b) => graphRequest(t, 'POST', p, b);

async function getValidMsftTokens(userId) {
  const s = dbGet(`SELECT msft_tokens, msft_client_id FROM user_settings WHERE user_id = ${userId}`);
  if (!s || !s.msft_tokens) return null;
  let tokens; try { tokens = JSON.parse(s.msft_tokens); } catch(e) { return null; }
  const expiresAt = (tokens.acquired_at || 0) + ((tokens.expires_in || 3600) - 300) * 1000;
  if (Date.now() > expiresAt && tokens.refresh_token) {
    try {
      const refreshed = await msftFormPost('/common/oauth2/v2.0/token', {
        grant_type: 'refresh_token', client_id: s.msft_client_id,
        refresh_token: tokens.refresh_token, scope: 'Tasks.ReadWrite offline_access'
      });
      if (refreshed.access_token) {
        tokens = { ...refreshed, acquired_at: Date.now() };
        saveMsftTokens(userId, tokens);
      }
    } catch(e) { log('MSFT refresh error:', e.message); }
  }
  return tokens;
}
function saveMsftTokens(userId, tokens) {
  ensureUserSettings(userId);
  db.run(`UPDATE user_settings SET msft_tokens = '${JSON.stringify(tokens).replace(/'/g, "''")}' WHERE user_id = ${userId}`);
  saveDb();
}
function ensureUserSettings(userId) {
  const s = dbGet(`SELECT user_id FROM user_settings WHERE user_id = ${userId}`);
  if (!s) db.run(`INSERT INTO user_settings (user_id) VALUES (${userId})`);
}

// ── Ed25519 desktop license (offline-verifiable; unforgeable) ──────
// Keys are signed with the PRIVATE key (fulfilment server, or tools/sign-license.js);
// the app verifies with this embedded PUBLIC key. Format and signing: license.js.
const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAx2WzvIFxDl4HTErb8FJTlzLnP0cbB2KMd5K5S3N4IOM=
-----END PUBLIC KEY-----`;
const LICENSE_FILE = path.join(DATA_DIR, 'license.key');
let _license = null; // cached verified payload (desktop only)

const licensing = createLicensing({ publicKey: LICENSE_PUBLIC_KEY });
const verifyLicenseV2 = licensing.verify;
function loadLicense() {
  try { if (fs.existsSync(LICENSE_FILE)) _license = verifyLicenseV2(fs.readFileSync(LICENSE_FILE, 'utf8')); }
  catch(e) { _license = null; }
  return _license;
}
// Hosted/web mode is never license-gated (it uses the trial system). Desktop is,
// except in an unpackaged dev build (DESKTOP_DEV) so the app is testable locally.
function isLicensed() { return (DESKTOP_MODE && !DESKTOP_DEV) ? !!(_license || loadLicense()) : true; }

// ── Intel ticker: EIA market prices, energy news, stock quotes ──
// All results land in intel_cache (scope='global' for the standing boardroom
// ticker; the later meeting-scoped research agent will use scope='meeting').
function httpsGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = { hostname: u.hostname, path: u.pathname + u.search, method: 'GET', headers };
    const req = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject); req.end();
  });
}
function cacheGet(scope, category, key, meetingId) {
  const params = [scope, category, key];
  let sql = `SELECT payload, expires_at FROM intel_cache WHERE scope=? AND category=? AND key=?`;
  if (meetingId != null) { sql += ` AND meeting_id=?`; params.push(meetingId); }
  sql += ` ORDER BY fetched_at DESC LIMIT 1`;
  const row = dbGet(sql, params);
  if (!row) return null;
  if (row.expires_at && new Date(row.expires_at) < new Date()) return null;
  try { return JSON.parse(row.payload); } catch(e) { return null; }
}
function cacheGetAll(scope, category) {
  // Latest row per key (rows come back newest-first, so the first hit per key wins).
  const r = db.exec(`SELECT key, payload, fetched_at FROM intel_cache WHERE scope='${scope}' AND category='${category}' ORDER BY fetched_at DESC`);
  const out = {};
  if (!r.length) return out;
  for (const [key, payload, fetched_at] of r[0].values) {
    if (out[key]) continue;
    try { out[key] = { ...JSON.parse(payload), fetchedAt: fetched_at }; } catch(e) {}
  }
  return out;
}
// Same latest-per-key dedup as cacheGetAll, but filtered to one meeting — used
// for scope='meeting' data (competitor research etc.), where the same `key`
// (e.g. a company name) can legitimately exist across different meetings.
function cacheGetAllForMeeting(meetingId, category) {
  const r = db.exec(`SELECT key, payload, fetched_at FROM intel_cache WHERE scope='meeting' AND meeting_id=${parseInt(meetingId)} AND category='${category.replace(/'/g, "''")}' ORDER BY fetched_at DESC`);
  const out = {};
  if (!r.length) return out;
  for (const [key, payload, fetched_at] of r[0].values) {
    if (out[key]) continue;
    try { out[key] = { ...JSON.parse(payload), fetchedAt: fetched_at }; } catch(e) {}
  }
  return out;
}
function cacheSet(scope, category, key, payload, source, ttlMs, meetingId) {
  const now = new Date();
  const expires = ttlMs ? new Date(now.getTime() + ttlMs).toISOString() : null;
  const stmt = db.prepare('INSERT INTO intel_cache (scope, meeting_id, category, key, payload, source, fetched_at, expires_at) VALUES (?,?,?,?,?,?,?,?)');
  stmt.run([scope, meetingId ?? null, category, key, JSON.stringify(payload), source || null, now.toISOString(), expires]);
  stmt.free();
  saveDb();
}
function getEiaApiKey(userId) {
  const s = dbGet(`SELECT eia_api_key FROM user_settings WHERE user_id = ${userId}`);
  return (s && s.eia_api_key) ? s.eia_api_key : (loadEnvVar('EIA_API_KEY') || 'DEMO_KEY');
}

// Direct-from-EIA markets (endpoint/series), plus differential-estimate markets computed
// from them. Ported from a sibling app's CommodityPriceService.cs/CommodityMarkets.cs —
// same offsets/multipliers, since those were themselves tuned estimates, not derived here.
const EIA_MARKETS = {
  WTI:         { name: 'WTI Crude',            category: 'Oil', unit: '$/bbl', eiaEndpoint: 'petroleum/pri/spt',    eiaSeries: 'RWTC' },
  BRENT:       { name: 'Brent Crude',          category: 'Oil', unit: '$/bbl', eiaEndpoint: 'petroleum/pri/spt',    eiaSeries: 'RBRTE' },
  HENRY_HUB:   { name: 'Henry Hub',            category: 'Gas', unit: '$/MCF', eiaEndpoint: 'natural-gas/pri/fut',  eiaSeries: 'RNGC1' },
  WTI_MIDLAND: { name: 'WTI Midland',          category: 'Oil', unit: '$/bbl', estimate: b => b.wti   != null ? b.wti - 1.50 : null },
  LLS:         { name: 'Louisiana Light Sweet',category: 'Oil', unit: '$/bbl', estimate: b => b.brent != null ? b.brent - 0.50 : (b.wti != null ? b.wti + 1.00 : null) },
  ANS:         { name: 'ANS (Alaska)',         category: 'Oil', unit: '$/bbl', estimate: b => b.wti   != null ? b.wti + 2.00 : null },
  MARS:        { name: 'Mars Blend',           category: 'Oil', unit: '$/bbl', estimate: b => b.wti   != null ? b.wti - 4.00 : null },
  WAHA:        { name: 'Waha Hub',             category: 'Gas', unit: '$/MCF', estimate: b => b.hh    != null ? b.hh * 0.72 : null },
  PERMIAN_GAS: { name: 'Permian/El Paso',      category: 'Gas', unit: '$/MCF', estimate: b => b.hh    != null ? b.hh * 0.78 : null },
  SOCAL:       { name: 'SoCal Gas',            category: 'Gas', unit: '$/MCF', estimate: b => b.hh    != null ? b.hh * 0.88 : null },
  CHICAGO:     { name: 'Chicago Citygate',     category: 'Gas', unit: '$/MCF', estimate: b => b.hh    != null ? b.hh * 1.03 : null },
  DOMINION:    { name: 'Dominion South',       category: 'Gas', unit: '$/MCF', estimate: b => b.hh    != null ? b.hh * 0.62 : null },
  NGL_CONWAY:  { name: 'NGL Conway',           category: 'NGL', unit: '$/gal', estimate: b => b.wti   != null ? b.wti * 0.45 / 42 : null },
  NGL_MB:      { name: 'NGL Mont Belvieu',     category: 'NGL', unit: '$/gal', estimate: b => b.wti   != null ? b.wti * 0.52 / 42 : null },
};
const EIA_TICKER_DEFAULTS = ['WTI', 'BRENT', 'HENRY_HUB', 'NGL_CONWAY'];

async function fetchEiaSeries(apiKey, endpoint, series) {
  const url = `https://api.eia.gov/v2/${endpoint}/data/?api_key=${encodeURIComponent(apiKey)}`
    + `&frequency=daily&data[]=value&facets[series][]=${series}`
    + `&sort[0][column]=period&sort[0][direction]=desc&offset=0&length=10`;
  const { status, body } = await httpsGet(url);
  if (status !== 200) throw new Error('EIA HTTP ' + status);
  const rows = JSON.parse(body)?.response?.data || [];
  for (const row of rows) {
    if (row.value === null || row.value === undefined) continue;
    const n = typeof row.value === 'number' ? row.value : parseFloat(row.value);
    if (!isNaN(n)) return n;
  }
  return null;
}

async function refreshMarketPrices(force, apiKey) {
  const last = dbGet(`SELECT fetched_at FROM intel_cache WHERE scope='global' AND category='commodity_price' ORDER BY fetched_at DESC LIMIT 1`);
  if (!force && last && (Date.now() - new Date(last.fetched_at).getTime()) < 4 * 60 * 60 * 1000) return;

  let wti = null, brent = null, hh = null;
  try { wti = await fetchEiaSeries(apiKey, 'petroleum/pri/spt', 'RWTC'); } catch(e) { log('EIA WTI fetch failed:', e.message); }
  try { brent = await fetchEiaSeries(apiKey, 'petroleum/pri/spt', 'RBRTE'); } catch(e) { log('EIA Brent fetch failed:', e.message); }
  try { const raw = await fetchEiaSeries(apiKey, 'natural-gas/pri/fut', 'RNGC1'); hh = raw != null ? raw * 1.02 : null; } catch(e) { log('EIA Henry Hub fetch failed:', e.message); }
  if (wti == null && brent == null && hh == null) { log('EIA: no prices retrieved, skipping refresh'); return; }

  const base = { wti, brent, hh };
  const direct = { WTI: wti, BRENT: brent, HENRY_HUB: hh };
  for (const code of Object.keys(EIA_MARKETS)) {
    const def = EIA_MARKETS[code];
    const price = (code in direct) ? direct[code] : (def.estimate ? def.estimate(base) : null);
    if (price == null) continue;
    const source = (code in direct) ? 'eia_api' : 'estimate';
    cacheSet('global', 'commodity_price', code, {
      code, name: def.name, category: def.category, unit: def.unit,
      price: Math.round(price * 10000) / 10000, source
    }, source, null);
  }
  log(`EIA market prices refreshed: WTI=${wti} Brent=${brent} HH=${hh}`);
}

// Energy news: merge a few RSS feeds (regex-based item extraction — simple enough
// XML that a real parser dependency isn't worth adding for three feeds).
const ENERGY_NEWS_FEEDS = [
  'https://www.eia.gov/rss/todayinenergy.xml',
  'https://oilprice.com/rss/main',
  'https://www.rigzone.com/news/rss/rigzone_latest.aspx'
];
function parseRssItems(xml) {
  const items = [];
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const block of blocks) {
    const grab = tag => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/, '$1').trim() : '';
    };
    const title = grab('title');
    if (title) items.push({ title, link: grab('link'), date: grab('pubDate') });
  }
  return items;
}
async function fetchEnergyNews() {
  const items = [];
  for (const url of ENERGY_NEWS_FEEDS) {
    if (items.length >= 10) break;
    try {
      const { status, body } = await httpsGet(url, { 'User-Agent': 'Meetintel/1.0 (board-member energy ticker)' });
      if (status !== 200) continue;
      items.push(...parseRssItems(body).slice(0, 6));
    } catch(e) { log('Energy news feed failed:', url, e.message); }
  }
  return items.slice(0, 10);
}

const stockTicker = createStockTicker({ getDb: () => db, save: saveDb, cacheGet, cacheSet, httpsGet, log });

// ── server ─────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  const skipLog = ['/auth/status', '/'].includes(url) || url.startsWith('/static');
  if (!skipLog) log(`${req.method} ${url}`);
  if (req.method === 'GET' && url === '/landing') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'landing.html'), 'utf8'));
  }

  // Serves a static file from a vendored npm package's dist directory —
  // client-side libraries we host ourselves rather than depending on a CDN
  // for our own JS (Piper TTS, MediaPipe vision). Blocks path traversal.
  function serveVendorFile(rel, baseDir) {
    if (rel.includes('..')) { res.writeHead(400); return res.end('bad path'); }
    const filePath = path.join(baseDir, rel);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = (ext === '.js' || ext === '.mjs' || ext === '.cjs') ? 'application/javascript; charset=utf-8'
      : ext === '.json' ? 'application/json; charset=utf-8'
      : ext === '.wasm' ? 'application/wasm'
      : 'application/octet-stream';
    try {
      const data = fs.readFileSync(filePath);
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=86400' });
      return res.end(data);
    } catch(e) { res.writeHead(404); return res.end('not found'); }
  }

  // Spoken-answer playback and mute, loaded by index.html. Not cached, so it always matches the page.
  if (req.method === 'GET' && url === '/speech-mute.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(fs.readFileSync(path.join(__dirname, 'speech-mute.js')));
  }

  if (req.method === 'GET' && CONSENT_SCRIPTS.has(url)) {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(fs.readFileSync(path.join(__dirname, url.slice(1))));
  }

  // Local Piper TTS (client-side WASM) — the library itself still fetches the
  // ONNX Runtime Web WASM binaries from cdnjs and voice model weights from
  // HuggingFace at runtime — same "needs internet once, then cached" shape
  // Whisper already has.
  if (req.method === 'GET' && url.startsWith('/vendor/piper/')) {
    return serveVendorFile(decodeURIComponent(url.slice('/vendor/piper/'.length)),
      path.join(__dirname, 'node_modules', '@mintplex-labs', 'piper-tts-web', 'dist'));
  }
  // Piper imports the ONNX module by name; index.html maps it to this locked local runtime.
  if (req.method === 'GET' && url.startsWith('/vendor/onnx/')) {
    return serveVendorFile(decodeURIComponent(url.slice('/vendor/onnx/'.length)),
      path.join(__dirname, 'node_modules', 'onnxruntime-web', 'dist'));
  }

  // Local MediaPipe vision runtime (presence/hand-raise detection — see
  // initRoomCamera() in index.html). The JS bundle and WASM binaries are both
  // served from here; only the small detection models themselves are fetched
  // from storage.googleapis.com at runtime.
  if (req.method === 'GET' && url.startsWith('/vendor/mediapipe/')) {
    return serveVendorFile(decodeURIComponent(url.slice('/vendor/mediapipe/'.length)),
      path.join(__dirname, 'node_modules', '@mediapipe', 'tasks-vision'));
  }

  if (req.method === 'GET' && url === '/auth/status') {
    const userId = checkToken(req);
    return json(res, 200, { authenticated: !!userId });
  }

  if (req.method === 'GET' && url === '/version') {
    return json(res, 200, { version: VERSION, build: BUILD, started: STARTED });
  }

  // License status (public so the activation page can read it). Web mode is
  // always "licensed" (trial system handles access there).
  if (req.method === 'GET' && url === '/license/status') {
    if (!DESKTOP_MODE) return json(res, 200, { licensed: true, mode: 'web' });
    const lic = _license || loadLicense();
    return json(res, 200, lic
      ? { licensed: true, plan: lic.plan, email: lic.email || null, updatesUntil: lic.updatesUntil || null }
      : { licensed: false });
  }

  // Activate a desktop license (public in desktop mode; verifies Ed25519, stores it).
  if (req.method === 'POST' && url === '/license/activate' && DESKTOP_MODE) {
    const body = JSON.parse(await readBody(req));
    const lic = verifyLicenseV2(body.key || '');
    if (!lic) return json(res, 400, { error: 'Invalid or unrecognized license key.' });
    try { fs.writeFileSync(LICENSE_FILE, (body.key || '').trim()); } catch(e) { return json(res, 500, { error: 'Could not save license.' }); }
    _license = lic;
    log('Desktop license activated:', lic.plan, lic.email || '');
    return json(res, 200, { ok: true, plan: lic.plan });
  }

  if (req.method === 'POST' && url === '/auth/register') {
    const body = JSON.parse(await readBody(req));
    const { email, password } = body;
    if (!email || !email.includes('@')) return json(res, 400, { error: 'Valid email required' });
    if (!password || password.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
    const existing = dbGet(`SELECT id FROM users WHERE email = '${email.replace(/'/g, "''").toLowerCase()}'`);
    if (existing) return json(res, 409, { error: 'Email already registered' });
    const hash = hashPwd(password);
    const emailSafe = email.toLowerCase().replace(/'/g, "''");
    db.run(`INSERT INTO users (email, pwd_hash, created_at) VALUES ('${emailSafe}', '${hash}', '${new Date().toISOString()}')`);
    saveDb();
    const user = dbGet(`SELECT id FROM users WHERE email = '${emailSafe}'`);
    const token = makeToken(user.id);
    setSessionCookie(res, token, req);
    log('New user registered:', email);
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/auth/login') {
    const body = JSON.parse(await readBody(req));
    const emailSafe = (body.email || '').toLowerCase().replace(/'/g, "''");
    const user = dbGet(`SELECT id, pwd_hash FROM users WHERE email = '${emailSafe}'`);
    if (!user || hashPwd(body.password || '') !== user.pwd_hash) {
      return json(res, 401, { error: 'Incorrect email or password' });
    }
    const token = makeToken(user.id);
    setSessionCookie(res, token, req);
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/auth/forgot') {
    const body = JSON.parse(await readBody(req));
    const emailSafe = (body.email || '').toLowerCase().replace(/'/g, "''");
    const user = dbGet(`SELECT id FROM users WHERE email = '${emailSafe}'`);
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      db.run(`UPDATE users SET reset_token='${token}', reset_expires='${expires}' WHERE id=${user.id}`);
      saveDb();
      try { await sendResetEmail(emailSafe, token); } catch(e) { log('Reset email error:', e.message); }
    }
    return json(res, 200, { ok: true }); // always 200 to prevent email enumeration
  }

  if (req.method === 'GET' && url === '/reset') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'reset.html'), 'utf8'));
  }

  if (req.method === 'POST' && url === '/auth/reset-password') {
    const body = JSON.parse(await readBody(req));
    const { token, password } = body;
    if (!token || !password || password.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
    const tokenSafe = token.replace(/'/g, "''");
    const user = dbGet(`SELECT id, reset_expires FROM users WHERE reset_token='${tokenSafe}'`);
    if (!user || !user.reset_expires || new Date(user.reset_expires) < new Date()) {
      return json(res, 400, { error: 'Reset link is invalid or has expired' });
    }
    db.run(`UPDATE users SET pwd_hash='${hashPwd(password)}', reset_token=NULL, reset_expires=NULL WHERE id=${user.id}`);
    revokeUserSessions(user.id);
    saveDb();
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/auth/logout') {
    const m = (req.headers.cookie || '').match(/meetintel_sid=([a-f0-9]{64})/);
    if (m) sessions.delete(m[1]);
    clearSessionCookie(res, req);
    return json(res, 200, { ok: true });
  }

  // ── Checkout + Stripe webhook (public) ───────────────────────
  if (req.method === 'POST' && url === '/checkout/create') {
    const body = JSON.parse(await readBody(req));
    const stripeKey = loadEnvVar('STRIPE_SECRET_KEY');
    if (!stripeKey) return json(res, 500, { error: 'Stripe not configured' });
    // Never take a payment that cannot be fulfilled.
    if (!licensing.signingReady()) return json(res, 503, { error: 'Checkout is not available yet' });
    try {
      const Stripe = require('stripe');
      const stripe = Stripe(stripeKey);
      const isAnnual = body.plan === 'annual';
      const session = await stripe.checkout.sessions.create({
        mode: isAnnual ? 'subscription' : 'payment',
        metadata: { product: CHECKOUT_PRODUCT },
        line_items: [{ price_data: {
          currency: 'usd',
          product_data: { name: isAnnual ? 'Meetintel Annual License' : 'Meetintel Lifetime License' },
          unit_amount: isAnnual ? 2995 : 11900,
          ...(isAnnual ? { recurring: { interval: 'year' } } : {})
        }, quantity: 1 }],
        success_url: `${PUBLIC_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${PUBLIC_URL}/checkout/cancel`
      });
      return json(res, 200, { url: session.url });
    } catch(e) { return json(res, 500, { error: e.message }); }
  }

  if (req.method === 'GET' && url.startsWith('/checkout/success')) {
    const params = new URLSearchParams(req.url.split('?')[1] || '');
    const sessionId = params.get('session_id') || '';
    const stripeKey = loadEnvVar('STRIPE_SECRET_KEY');
    let licenseKey = '', planType = 'lifetime';
    if (stripeKey && sessionId) {
      try {
        const Stripe = require('stripe');
        const session = await Stripe(stripeKey).checkout.sessions.retrieve(sessionId);
        const issued = licensing.issueForCheckout(session);
        if (issued) ({ key: licenseKey, plan: planType } = issued);
      } catch(e) { log('Stripe success error:', e.message); }
    }
    const html = fs.readFileSync(path.join(__dirname, 'success.html'), 'utf8')
      .replace('{{LICENSE_KEY}}', licenseKey)
      .replace('{{PLAN_TYPE}}', planType === 'annual' ? 'Annual' : 'Lifetime');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (req.method === 'GET' && url === '/checkout/cancel') {
    res.writeHead(302, { 'Location': '/landing#pricing' }); return res.end();
  }

  if (req.method === 'POST' && url === '/stripe/webhook') {
    const rawBody = await readRawBody(req);
    const webhookSecret = loadEnvVar('STRIPE_WEBHOOK_SECRET');
    const stripeKey = loadEnvVar('STRIPE_SECRET_KEY');
    if (stripeKey && webhookSecret) {
      try {
        const Stripe = require('stripe');
        const event = Stripe(stripeKey).webhooks.constructEvent(rawBody, req.headers['stripe-signature'], webhookSecret);
        log('Stripe webhook:', event.type);
      } catch(e) { return json(res, 400, { error: e.message }); }
    }
    return json(res, 200, { received: true });
  }

  // ── local-only recording control (Stream Deck / MCP) - no session, same machine only ──
  if (url === '/api/local/events' && req.method === 'GET') {
    // No token here: the tab's EventSource cannot send headers, and the stream carries only start/stop signals.
    if (!localControl.isDirectLocalRequest(req)) { res.writeHead(403); return res.end('forbidden'); }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    res.write(': connected\n\n');
    localEventClients.add(res);
    req.on('close', () => localEventClients.delete(res));
    return;
  }

  if (url === '/api/local/start-recording' && req.method === 'POST') {
    const refusal = localControl.refuseCommand(req);
    if (refusal) return json(res, refusal.status, { error: refusal.error });
    broadcastLocalEvent('start-recording');
    // listeners tells the caller whether any open tab actually received this - the broadcast
    // is fire-and-forget, so `ok: true` alone can't distinguish "a tab is listening" from
    // "the server is up but nothing is open to hear it".
    return json(res, 200, { ok: true, listeners: localEventClients.size });
  }

  if (url === '/api/local/stop-recording' && req.method === 'POST') {
    const refusal = localControl.refuseCommand(req);
    if (refusal) return json(res, refusal.status, { error: refusal.error });
    broadcastLocalEvent('stop-recording');
    return json(res, 200, { ok: true, listeners: localEventClients.size });
  }

  // ── main app ─────────────────────────────────────────────────
  if (req.method === 'GET' && url === '/') {
    const htmlHdr = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, must-revalidate' };
    // Desktop, unlicensed → activation page (the free trial lives on the web demo).
    if (DESKTOP_MODE && !isLicensed()) {
      res.writeHead(200, htmlHdr);
      return res.end(fs.readFileSync(path.join(__dirname, 'activate.html'), 'utf8').replace(/__BUILD__/g, BUILD));
    }
    if (!checkToken(req)) {
      res.writeHead(200, htmlHdr);
      return res.end(fs.readFileSync(path.join(__dirname, 'login.html'), 'utf8').replace(/__BUILD__/g, BUILD));
    }
    res.writeHead(200, htmlHdr);
    return res.end(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
      .replace(/__BUILD__/g, `${VERSION} build ${BUILD}`)
      .replace(/__DESKTOP__/g, DESKTOP_MODE ? '1' : '0')
      .replace(/__ROOM_CAMERA__/g, ROOM_CAMERA_ENABLED ? '1' : '0'));
  }

  // ── all routes below require auth ────────────────────────────
  const userId = checkToken(req);
  if (!userId) return json(res, 401, { error: 'Unauthorized' });

  const user = dbGet(`SELECT * FROM users WHERE id = ${userId}`);
  if (!user) return json(res, 401, { error: 'User not found' });

  if (await handleConsent(req, res, userId)) return;

  // ── admin ────────────────────────────────────────────────────
  // These routes mint licences and take over accounts: only the configured admin account may use
  // them. Unset means nobody.
  if (url === '/admin' || url.startsWith('/admin/')) {
    const adminEmail = (process.env.MEETEOR_ADMIN_EMAIL || loadEnvVar('MEETEOR_ADMIN_EMAIL')).trim().toLowerCase();
    if (!adminEmail || user.email !== adminEmail) return json(res, 403, { error: 'Administrator access required' });
  }

  if (req.method === 'GET' && url === '/admin') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8'));
  }

  if (req.method === 'GET' && url === '/admin/reset-links') {
    const r = db.exec(`SELECT email, reset_token, reset_expires FROM users WHERE reset_token IS NOT NULL AND reset_expires > '${new Date().toISOString()}'`);
    const links = r.length ? r[0].values.map(v => ({
      email: v[0],
      url: `${PUBLIC_URL}/reset?token=${v[1]}`,
      expires: v[2]
    })) : [];
    return json(res, 200, links);
  }

  if (req.method === 'GET' && url === '/admin/stats') {
    const mtg = db.exec('SELECT COUNT(*) FROM meetings')[0]?.values[0][0] || 0;
    const crd = db.exec('SELECT COUNT(*) FROM cards')[0]?.values[0][0] || 0;
    const doc = db.exec('SELECT COUNT(*) FROM documents')[0]?.values[0][0] || 0;
    const usr = db.exec('SELECT COUNT(*) FROM users')[0]?.values[0][0] || 0;
    const paid = db.exec("SELECT COUNT(*) FROM users WHERE tier='paid'")[0]?.values[0][0] || 0;
    let dbSize = 0; try { dbSize = fs.statSync(DB_FILE).size; } catch(e) {}
    return json(res, 200, { meetings: mtg, cards: crd, docs: doc, users: usr, paidUsers: paid, dbSize,
      stripeConfigured: !!loadEnvVar('STRIPE_SECRET_KEY'), licenseSigningReady: licensing.signingReady(),
      uptime: Math.round(process.uptime()) });
  }

  if (req.method === 'GET' && url === '/admin/users') {
    const r = db.exec('SELECT id, email, tier, trial_seconds_used, created_at, license_type, data_deleted_at FROM users ORDER BY created_at DESC');
    const users = r.length ? r[0].values.map(v => ({
      id: v[0], email: v[1], tier: v[2], trialSecondsUsed: v[3], createdAt: v[4], licenseType: v[5], dataDeleted: !!v[6]
    })) : [];
    return json(res, 200, users);
  }

  if (req.method === 'POST' && url === '/admin/reset-password') {
    const body = JSON.parse(await readBody(req));
    const { targetUserId, newPassword } = body;
    if (!newPassword || newPassword.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
    db.run(`UPDATE users SET pwd_hash='${hashPwd(newPassword)}' WHERE id = ${parseInt(targetUserId)}`);
    revokeUserSessions(parseInt(targetUserId));
    saveDb();
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/admin/grant-license') {
    const body = JSON.parse(await readBody(req));
    const plan = body.licenseType === 'annual' ? 'annual' : 'lifetime';
    const target = dbGet('SELECT id, email FROM users WHERE id = ?', [parseInt(body.targetUserId, 10) || 0]);
    if (!target) return json(res, 404, { error: 'User not found' });
    let key;
    try { key = licensing.issue({ plan, email: target.email }); }
    catch(e) { return json(res, 503, { error: e.message }); }
    db.run('UPDATE users SET tier=\'paid\', license_key=?, license_type=? WHERE id=?', [key, plan, target.id]);
    saveDb();
    return json(res, 200, { ok: true, key });
  }

  if (req.method === 'GET' && url === '/admin/config') {
    const sk = loadEnvVar('STRIPE_SECRET_KEY');
    const wh = loadEnvVar('STRIPE_WEBHOOK_SECRET');
    return json(res, 200, {
      stripeKey: sk ? sk.substring(0, 7) + '...' + sk.slice(-4) : '',
      webhookSecret: wh ? wh.substring(0, 6) + '...' : '',
      licenseSigningReady: licensing.signingReady()
    });
  }

  if (req.method === 'POST' && url === '/admin/save-config') {
    const body = JSON.parse(await readBody(req));
    if (body.stripeKey) writeEnvVar('STRIPE_SECRET_KEY', body.stripeKey.trim());
    if (body.webhookSecret) writeEnvVar('STRIPE_WEBHOOK_SECRET', body.webhookSecret.trim());
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/admin/generate-key') {
    const body = JSON.parse(await readBody(req));
    try { return json(res, 200, { key: licensing.issue({ plan: body.type === 'annual' ? 'annual' : 'lifetime' }) }); }
    catch(e) { return json(res, 503, { error: e.message }); }
  }

  if (req.method === 'POST' && url === '/admin/verify-key') {
    const body = JSON.parse(await readBody(req));
    const info = verifyLicenseV2(body.key || '');
    return json(res, 200, info ? { valid: true, ...info } : { valid: false });
  }

  // ── user settings ────────────────────────────────────────────
  // What the first-run checklist shows. Says whether a key is saved and whether Test AI passed; never the key.
  if (req.method === 'GET' && url === '/setup/status') {
    ensureUserSettings(userId);
    const s = dbGet(`SELECT ai_provider, anthropic_key, openai_key, ai_tested_at FROM user_settings WHERE user_id = ${userId}`) || {};
    const provider = s.ai_provider === 'anthropic' ? 'anthropic' : 'openai';
    const keySaved = provider === 'anthropic' ? (!!s.anthropic_key || String(s.openai_key || '').startsWith('sk-ant-')) : isRealOpenAIKey(s.openai_key);
    return json(res, 200, { keySaved, provider, aiTested: keySaved && !!s.ai_tested_at, aiTestedAt: keySaved ? s.ai_tested_at || null : null });
  }

  if (req.method === 'GET' && url === '/user/settings') {
    ensureUserSettings(userId);
    const s = dbGet(`SELECT ai_provider, ai_model, anthropic_key, openai_key, eia_api_key FROM user_settings WHERE user_id = ${userId}`);
    const ts = trialStatus(user);
    return json(res, 200, {
      provider: s?.ai_provider || 'openai',
      model: s?.ai_model || 'gpt-4o',
      hasAnthropicKey: !!(s?.anthropic_key) || (s?.openai_key || '').startsWith('sk-ant-'),
      hasOpenaiKey: isRealOpenAIKey(s?.openai_key),
      hasEiaKey: !!(s?.eia_api_key),
      stockSymbol: stockTicker.symbolFor(userId),
      tier: user.tier,
      trialSecondsUsed: user.trial_seconds_used || 0,
      trialSecondsTotal: TRIAL_SECONDS,
      trialSecondsLeft: ts.secondsLeft ?? null
    });
  }

  if (req.method === 'POST' && url === '/user/settings') {
    const body = JSON.parse(await readBody(req));
    ensureUserSettings(userId);
    // An omitted symbol keeps the saved one; an empty one removes it.
    const stockSymbol = body.stockSymbol === undefined ? undefined : normalizeSymbol(body.stockSymbol);
    if (stockSymbol === null) {
      return json(res, 400, { error: 'Stock symbol must be up to 15 letters, numbers, or . - = ^' });
    }
    const updates = [];
    const before = dbGet(`SELECT ai_provider, ai_model FROM user_settings WHERE user_id = ${userId}`) || {};
    const wanted = { provider: body.provider ? (body.provider === 'anthropic' ? 'anthropic' : 'openai') : before.ai_provider, model: body.model || before.ai_model };
    if (body.anthropicKey || body.openaiKey || wanted.provider !== before.ai_provider || wanted.model !== before.ai_model) updates.push('ai_tested_at = NULL');
    if (body.provider) updates.push(`ai_provider = '${body.provider === 'anthropic' ? 'anthropic' : 'openai'}'`);
    if (body.model) updates.push(`ai_model = '${body.model.replace(/'/g, "''")}'`);
    if (body.anthropicKey) updates.push(`anthropic_key = '${body.anthropicKey.trim().replace(/'/g, "''")}'`);
    if (body.openaiKey) updates.push(`openai_key = '${body.openaiKey.trim().replace(/'/g, "''")}'`);
    if (body.eiaApiKey) updates.push(`eia_api_key = '${body.eiaApiKey.trim().replace(/'/g, "''")}'`);
    if (updates.length) { db.run(`UPDATE user_settings SET ${updates.join(', ')} WHERE user_id = ${userId}`); saveDb(); }
    if (stockSymbol !== undefined) stockTicker.setSymbol(userId, stockSymbol);
    return json(res, 200, { ok: true });
  }

  // ── Intel ticker: EIA market prices, energy news, stock quotes ─
  if (req.method === 'GET' && url === '/api/market-prices') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const latest = cacheGetAll('global', 'commodity_price');
    const markets = EIA_TICKER_DEFAULTS.map(code => latest[code] || {
      code, name: EIA_MARKETS[code].name, unit: EIA_MARKETS[code].unit, price: null
    });
    return json(res, 200, { markets });
  }

  if (req.method === 'POST' && url === '/api/market-prices/refresh') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    try { await refreshMarketPrices(true, getEiaApiKey(userId)); return json(res, 200, { ok: true }); }
    catch(e) { return json(res, 500, { error: e.message }); }
  }

  if (req.method === 'GET' && url === '/api/energy-news') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    let cached = cacheGet('global', 'news', 'energy_headlines');
    if (!cached) {
      cached = { items: await fetchEnergyNews() };
      cacheSet('global', 'news', 'energy_headlines', cached, 'rss', 15 * 60 * 1000);
    }
    return json(res, 200, cached);
  }

  // Compact, cache-only snapshot for the insight-card LLM prompt — no network
  // call here, just formats whatever's already in intel_cache, so it's cheap
  // to call on every analysis cycle. This is what lets the board member give a
  // real, current-as-of stock/commodity numbers instead of guessing.
  if (req.method === 'GET' && url === '/api/intel-snapshot') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const markets = cacheGetAll('global', 'commodity_price');
    const parts = [];
    const stockLine = stockTicker.snapshotLine(userId);
    if (stockLine) parts.push(stockLine);
    for (const code of EIA_TICKER_DEFAULTS) {
      const m = markets[code];
      if (!m || m.price == null) continue;
      parts.push(`${m.name} $${Number(m.price).toFixed(2)}${m.unit ? '/' + m.unit.replace('$/', '') : ''}`);
    }
    return json(res, 200, { text: parts.join(' · '), asOf: new Date().toISOString() });
  }

  if (req.method === 'GET' && url === '/api/stock-price') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    try { return json(res, 200, await stockTicker.quoteFor(userId)); }
    catch(e) { return json(res, 500, { error: e.message }); }
  }

  // ── Meeting-scoped research cache — generic read/write over intel_cache with
  // scope='meeting'. No LLM calls happen here; the client does those itself via
  // the existing /proxy route (same pattern maybeAnalyze/answerDirectQuestion
  // already use) and just persists results here. Currently used for the
  // competitor-research orchestrator (category='competitor'), but generic by
  // design — this table was built in Phase 1 to hold whatever gets researched.
  if (req.method === 'GET' && url === '/api/meeting-cache') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const q = new URL(req.url, 'http://x').searchParams;
    const meetingId = parseInt(q.get('meetingId') || '0');
    const category = q.get('category') || '';
    const key = q.get('key') || '';
    if (!meetingId || !category || !key) return json(res, 400, { error: 'meetingId, category, and key are required' });
    const cached = cacheGet('meeting', category, key, meetingId);
    return json(res, 200, cached ? { cached: true, ...cached } : { cached: false });
  }

  if (req.method === 'GET' && url === '/api/meeting-cache/all') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const q = new URL(req.url, 'http://x').searchParams;
    const meetingId = parseInt(q.get('meetingId') || '0');
    const category = q.get('category') || '';
    if (!meetingId || !category) return json(res, 400, { error: 'meetingId and category are required' });
    return json(res, 200, { entries: cacheGetAllForMeeting(meetingId, category) });
  }

  if (req.method === 'POST' && url === '/api/meeting-cache') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const body = JSON.parse(await readBody(req));
    const { meetingId, category, key, payload, ttlMs } = body;
    if (!meetingId || !category || !key || payload === undefined) return json(res, 400, { error: 'meetingId, category, key, and payload are required' });
    cacheSet('meeting', category, key, payload, 'web_search', ttlMs || null, parseInt(meetingId));
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/license/activate') {
    const body = JSON.parse(await readBody(req));
    const info = verifyLicenseV2(body.key || '');
    if (!info) return json(res, 400, { error: 'Invalid license key' });
    db.run('UPDATE users SET tier=\'paid\', license_key=?, license_type=? WHERE id=?', [body.key.trim(), info.plan, userId]);
    saveDb();
    return json(res, 200, { ok: true, type: info.plan });
  }

  if (req.method === 'GET' && url === '/trial/status') {
    const ts = trialStatus(user);
    return json(res, 200, ts);
  }

  // ── meeting CRUD ─────────────────────────────────────────────
  if (req.method === 'POST' && url === '/meeting/start') {
    const ts = trialStatus(user);
    if (!ts.ok) return json(res, 402, { error: 'trial_expired', message: 'Your free trial has ended. Please upgrade to continue.' });
    const body = JSON.parse(await readBody(req));
    // A meeting can start already filed in one of the account's projects, so nothing is left to do in History.
    let startProject = null;
    if (body.projectId !== undefined && body.projectId !== null && body.projectId !== '') {
      startProject = Number(body.projectId);
      if (!Number.isInteger(startProject) || !dbGet('SELECT id FROM projects WHERE id=? AND user_id=?', [startProject, userId])) {
        return json(res, 404, { error: 'project_not_found', message: 'That project no longer exists. Pick another project, or choose no project, then press Record again.' });
      }
    }
    const stmt = db.prepare(`INSERT INTO meetings (user_id, title, started_at, last_saved_at, transcript, word_count, total_cards, context_used, project_id) VALUES (?, ?, ?, ?, '', 0, 0, ?, ?)`);
    const startedAt = new Date().toISOString();
    stmt.run([userId, body.title || 'Meeting ' + new Date().toLocaleDateString(), startedAt, startedAt, body.context || '', startProject]);
    stmt.free();
    const id = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    saveDb();
    return json(res, 200, { id, project_id: startProject });
  }

  if (req.method === 'POST' && url === '/meeting/update') {
    const body = JSON.parse(await readBody(req));
    const turnsJson = Array.isArray(body.turns) ? JSON.stringify(meetingTools.sanitizeTurns(body.turns)) : null;
    db.run(`UPDATE meetings SET transcript=?, word_count=?, total_cards=?, last_saved_at=?, turns=COALESCE(?, turns) WHERE id=? AND user_id=${userId} AND ended_at IS NULL`,
      [body.transcript || '', body.wordCount || 0, body.totalCards || 0, new Date().toISOString(), turnsJson, body.id]);
    saveDb(); return json(res, 200, { ok: true });
  }

  // Replace just the transcript (used when generating it from a recording —
  // does NOT touch total_cards/ended_at so it won't clobber existing meeting data).
  if (req.method === 'POST' && url === '/meeting/transcript') {
    const body = JSON.parse(await readBody(req));
    db.run(`UPDATE meetings SET transcript=?, word_count=?, summary=NULL, turns=NULL, speaker_names=NULL WHERE id=? AND user_id=${userId}`,
      [body.transcript || '', body.wordCount || 0, body.id]);
    saveDb(); return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/meeting/end') {
    const body = JSON.parse(await readBody(req));
    const endTurns = Array.isArray(body.turns) ? JSON.stringify(meetingTools.sanitizeTurns(body.turns)) : null;
    db.run(`UPDATE meetings SET transcript=?, word_count=?, total_cards=?, ended_at=?, turns=COALESCE(?, turns) WHERE id=? AND user_id=${userId}`,
      [body.transcript || '', body.wordCount || 0, body.totalCards || 0, new Date().toISOString(), endTurns, body.id]);
    consents.close(Number(body.id) || 0, userId, 'meeting_ended');   // consent never outlives its meeting
    saveDb(); return json(res, 200, { ok: true });
  }

  // ── A/V recording (desktop only: large files stored on local disk) ──
  // Upload: streamed straight to disk so a long meeting never buffers in RAM.
  if (req.method === 'POST' && url === '/recording/upload') {
    if (!DESKTOP_MODE) return json(res, 404, { error: 'not_found' });
    if (!isLicensed()) return json(res, 402, { error: 'license_required' });
    const meetingId = parseInt(new URL(req.url, 'http://x').searchParams.get('meetingId') || '0');
    if (!meetingId) return json(res, 400, { error: 'missing meetingId' });
    const own = dbGet(`SELECT id FROM meetings WHERE id=${meetingId} AND user_id=${userId}`);
    if (!own) return json(res, 404, { error: 'meeting not found' });
    const consentId = new URL(req.url, 'http://x').searchParams.get('consentId') || '';
    const consent = consents.uploadable(meetingId, userId, consentId);
    if (!consent) {
      return json(res, 403, { error: 'consent_required', message: 'No consent record covers this recording.' });
    }
    // One file per consent record: a re-announcement must not overwrite the earlier part.
    const filename = `meeting-${meetingId}-${consent.id}.webm`;
    const dest = path.join(RECORDINGS_DIR, filename);
    const uploadDone = orphanSweep.trackUpload(filename);
    const ws = fs.createWriteStream(dest);
    ws.once('close', uploadDone);   // after 'finish' has saved the reference, or after a failure
    req.pipe(ws);
    ws.on('finish', () => {
      db.run(`UPDATE meetings SET recording_path=? WHERE id=${meetingId}`, [filename]);
      consents.saveRecording(consent.id, filename);   // also saves the database
      let size = 0; try { size = fs.statSync(dest).size; } catch(e) {}
      log(`Recording saved: ${dest} (${Math.round(size/1024/1024*10)/10} MB)`);
      return json(res, 200, { ok: true, path: filename, bytes: size });
    });
    ws.on('error', e => { log('Recording write error:', e.message); try { json(res, 500, { error: e.message }); } catch(_) {} });
    req.on('error', e => { log('Recording upload req error:', e.message); ws.destroy(); });
    return;
  }

  // Stream a saved recording back to the player, with HTTP Range support so
  // the <video> element can seek without downloading the whole file.
  if (req.method === 'GET' && url.startsWith('/recording/')) {
    if (!DESKTOP_MODE) return json(res, 404, { error: 'not_found' });
    const id = parseInt(url.split('/')[2]);
    const part = new URL(req.url, 'http://x').searchParams.get('part');
    const row = part
      ? consents.find(id || 0, userId, part)
      : dbGet(`SELECT recording_path FROM meetings WHERE id=${id} AND user_id=${userId}`);
    if (!row || !row.recording_path) return json(res, 404, { error: 'no recording' });
    const file = path.join(RECORDINGS_DIR, row.recording_path);
    if (!fs.existsSync(file)) return json(res, 404, { error: 'file missing' });
    const stat = fs.statSync(file);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
      let start = m[1] ? parseInt(m[1]) : 0;
      let end = m[2] ? parseInt(m[2]) : stat.size - 1;
      if (isNaN(start) || start < 0) start = 0;
      if (isNaN(end) || end >= stat.size) end = stat.size - 1;
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      res.writeHead(206, {
        'Content-Type': 'video/webm',
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1
      });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
    return fs.createReadStream(file).pipe(res);
  }

  if (req.method === 'POST' && url === '/card/save') {
    const body = JSON.parse(await readBody(req));
    if (!dbGet('SELECT id FROM meetings WHERE id=? AND user_id=?', [Number(body.meetingId) || 0, userId])) {
      return json(res, 404, { error: 'Meeting not found' });
    }
    const ids = [];
    // A card that drew on earlier meetings keeps their ids, but only for meetings of this project in this account.
    const filedIn = dbGet('SELECT project_id FROM meetings WHERE id=? AND user_id=?', [Number(body.meetingId), userId]);
    const sameProject = new Set(filedIn && filedIn.project_id !== null ? projectMemory.projectMeetings(userId, filedIn.project_id).map(m => m.id) : []);
    const stmt = db.prepare(`INSERT INTO cards (meeting_id, captured_at, tag, title, body, transcript_snapshot, sources, doc_sources) VALUES (?,?,?,?,?,?,?,?)`);
    body.cards.forEach(c => {
      // Only ids of this account's own documents count; the name is read from the document, never taken from the page or the text.
      const docs = documentSources(userId, c.docs);
      const sources = (Array.isArray(c.sources) ? c.sources : []).map(Number).filter(id => sameProject.has(id) && id !== Number(body.meetingId));
      stmt.run([body.meetingId, new Date().toISOString(), c.tag, c.title, c.body, body.transcriptSnapshot || '', sources.length ? JSON.stringify(sources) : null, docs.length ? JSON.stringify(docs) : null]);
      ids.push(db.exec('SELECT last_insert_rowid()')[0].values[0][0]); // map each card to its db id
    });
    stmt.free(); saveDb(); return json(res, 200, { ok: true, ids });
  }

  // Persist a card's pinned/deleted state, or a merged body (scoped to the user's own meetings).
  if (req.method === 'POST' && url === '/card/update') {
    const { id, pinned, deleted, body: cardBody } = JSON.parse(await readBody(req));
    const cid = parseInt(id);
    if (!cid) return json(res, 400, { error: 'bad id' });
    const own = dbGet(`SELECT c.id FROM cards c JOIN meetings m ON m.id = c.meeting_id WHERE c.id = ${cid} AND m.user_id = ${userId}`);
    if (!own) return json(res, 404, { error: 'not found' });
    const sets = [], params = [];
    if (pinned !== undefined) sets.push(`pinned = ${pinned ? 1 : 0}`);
    if (deleted !== undefined) sets.push(`deleted = ${deleted ? 1 : 0}`);
    if (cardBody !== undefined) { sets.push(`body = ?`); params.push(String(cardBody)); }
    if (sets.length) { db.run(`UPDATE cards SET ${sets.join(', ')} WHERE id = ${cid}`, params); saveDb(); }
    return json(res, 200, { ok: true });
  }

  // Every saved meeting of this account (never another's), with its non-deleted cards. `filter` limits it to one
  // project ({ projectId: n }) or to meetings in no project ({ projectId: null }); undefined means all.
  function accountMeetings(ownerId, filter) {
    let where = `m.user_id=${Number(ownerId)}`;
    if (filter && filter.projectId === null) where += ' AND m.project_id IS NULL';
    else if (filter && Number.isInteger(filter.projectId)) where += ` AND m.project_id=${filter.projectId}`;
    const m = db.exec(`SELECT m.id, m.title, m.started_at, m.ended_at, m.word_count, m.transcript, m.todos, m.summary, m.project_id, p.name, m.last_saved_at
      FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE ${where} ORDER BY m.started_at DESC`);
    const c = db.exec(`SELECT meeting_id, title, body FROM cards WHERE COALESCE(deleted,0)=0 AND meeting_id IN (SELECT id FROM meetings WHERE user_id=${Number(ownerId)})`);
    const cardsByMeeting = {};
    if (c.length) c[0].values.forEach(r => { (cardsByMeeting[r[0]] = cardsByMeeting[r[0]] || []).push({ title: r[1], body: r[2] }); });
    return m.length ? m[0].values.map(r => ({
      id: r[0], title: r[1], started_at: r[2], ended_at: r[3], word_count: r[4], transcript: r[5], todos: r[6], summary: r[7],
      project_id: r[8], project_name: r[9], interrupted: meetingTools.isInterrupted({ ended_at: r[3], started_at: r[2], last_saved_at: r[10] }, LIVE_WINDOW_MS),
      cards: cardsByMeeting[r[0]] || [],
    })) : [];
  }

  // ?project=<id> limits a view to one of the account's projects, ?project=none to meetings in no project.
  // Returns { filter } (filter undefined when not asked) or { error: <response> }.
  function projectFilterFrom(value) {
    if (value === null || value === undefined || value === '' || value === 'all') return { filter: undefined };
    if (value === 'none') return { filter: { projectId: null } };
    const id = Number(value);
    if (Number.isInteger(id) && dbGet('SELECT id FROM projects WHERE id=? AND user_id=?', [id, userId])) return { filter: { projectId: id } };
    return { error: { status: 404, body: { error: 'project_not_found', message: 'That project no longer exists. Pick another project, or show all meetings.' } } };
  }
  const queryParams = new URLSearchParams(req.url.split('?')[1] || '');

  // ── projects: named groups of the account's meetings ──────────
  if (req.method === 'GET' && url === '/projects') {
    const r = db.exec(`SELECT p.id, p.name, p.created_at, COUNT(m.id), p.note, p.memory_enabled FROM projects p LEFT JOIN meetings m ON m.project_id = p.id AND m.user_id = p.user_id
      WHERE p.user_id=${userId} GROUP BY p.id ORDER BY p.name COLLATE NOCASE`);
    const none = db.exec(`SELECT COUNT(*) FROM meetings WHERE user_id=${userId} AND project_id IS NULL`);
    return json(res, 200, {
      projects: r.length ? r[0].values.map(v => ({ id: v[0], name: v[1], created_at: v[2], meeting_count: v[3], has_note: !!v[4], memory_enabled: !!v[5] })) : [],
      unfiled_count: none.length ? none[0].values[0][0] : 0,
    });
  }
  if (req.method === 'POST' && url === '/projects') {
    let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
    const name = meetingTools.checkName(body && body.name, 'project name', meetingTools.MAX_PROJECT_NAME);
    if (name.error) return json(res, 400, name);
    if (dbGet('SELECT id FROM projects WHERE user_id=? AND name=? COLLATE NOCASE', [userId, name.value])) {
      return json(res, 409, { error: 'project_exists', message: 'You already have a project called "' + name.value + '". Pick a different name, or use that project.' });
    }
    db.run('INSERT INTO projects (user_id, name, created_at) VALUES (?, ?, ?)', [userId, name.value, new Date().toISOString()]);
    const id = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    saveDb();
    return json(res, 200, { id, name: name.value, meeting_count: 0 });
  }
  const projectRoute = url.match(/^\/project\/(\d+)(?:\/(todos\.txt|decisions\.txt|decisions|rename|note|memory|lasttime|follow-up-email))?$/);
  if (projectRoute) {
    const projectId = Number(projectRoute[1]);
    const project = dbGet('SELECT id, name FROM projects WHERE id=? AND user_id=?', [projectId, userId]);
    if (!project) return json(res, 404, { error: 'project_not_found', message: 'That project no longer exists.' });
    if (req.method === 'DELETE' && !projectRoute[2]) {
      // Meetings are kept: they simply become "no project".
      db.run('UPDATE meetings SET project_id=NULL WHERE project_id=? AND user_id=?', [projectId, userId]);
      db.run('DELETE FROM projects WHERE id=? AND user_id=?', [projectId, userId]);
      saveDb();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && projectRoute[2] === 'rename') {
      let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
      const name = meetingTools.checkName(body && body.name, 'project name', meetingTools.MAX_PROJECT_NAME);
      if (name.error) return json(res, 400, name);
      const clash = dbGet('SELECT id FROM projects WHERE user_id=? AND name=? COLLATE NOCASE', [userId, name.value]);
      if (clash && clash.id !== projectId) return json(res, 409, { error: 'project_exists', message: 'You already have a project called "' + name.value + '". Pick a different name.' });
      db.run('UPDATE projects SET name=? WHERE id=? AND user_id=?', [name.value, projectId, userId]);
      saveDb();
      return json(res, 200, { id: projectId, name: name.value });
    }
    // ── recurring meetings: standing note, 'Last time', and the project-memory switch ──
    const providerNow = consentDestination(userId).ai;
    const providerLabel = { openai: 'OpenAI', anthropic: 'Anthropic' }[providerNow] || null;
    const projectInfo = () => {
      const row = projectMemory.projectRow(userId, projectId);
      return { id: row.id, name: row.name, note: row.note || '', memory: { ...projectMemory.memoryState(row, providerNow), provider_label: providerLabel } };
    };
    if (req.method === 'GET' && projectRoute[2] === 'lasttime') {
      const live = Number(queryParams.get('live')) || 0;
      return json(res, 200, { project: projectInfo(), ...projectMemory.lastTime(userId, projectId, { liveMeetingId: live, collectTodos: meetings => meetingTools.collectTodos(meetings) }) });
    }
    if (req.method === 'POST' && projectRoute[2] === 'note') {
      let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
      const note = String(body && body.note !== undefined && body.note !== null ? body.note : '').trim();
      if (note.length > projectMemoryLib.MAX_NOTE) return json(res, 400, { error: 'note_too_long', message: `The note is too long (${note.length} characters). Keep it under ${projectMemoryLib.MAX_NOTE}: purpose, people and any jargon.` });
      db.run('UPDATE projects SET note=? WHERE id=? AND user_id=?', [note || null, projectId, userId]);
      saveDb();
      return json(res, 200, { note });
    }
    if (req.method === 'POST' && projectRoute[2] === 'memory') {
      let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
      if (!body || typeof body.enabled !== 'boolean') return json(res, 400, { error: 'bad_request', message: 'Say whether project memory should be on or off.' });
      if (!body.enabled) {
        db.run('UPDATE projects SET memory_enabled=0 WHERE id=? AND user_id=?', [projectId, userId]);
        saveDb();
        return json(res, 200, { project: projectInfo() });
      }
      const row = projectMemory.projectRow(userId, projectId);
      const already = projectMemory.memoryState(row, providerNow).consented;
      if (!providerLabel) return json(res, 400, { error: 'no_ai_key', message: 'No AI key is saved yet, so there is nothing to send earlier meetings to. Open Settings, add your key, then turn this on.' });
      if (!already && body.confirm !== true) {
        return json(res, 409, { error: 'consent_required', message: `Turning this on sends text from this project's earlier meetings (recaps and to-dos) to ${providerLabel} with each live card and spoken answer. Confirm to continue.`, provider_label: providerLabel });
      }
      db.run('UPDATE projects SET memory_enabled=1, memory_consent_at=?, memory_consent_provider=? WHERE id=? AND user_id=?',
        [already ? row.memory_consent_at : new Date().toISOString(), providerNow, projectId, userId]);
      saveDb();
      return json(res, 200, { project: projectInfo() });
    }
    if (req.method === 'POST' && projectRoute[2] === 'follow-up-email') {
      if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
      const out = await followUpDraft(userId, followUp.projectFacts(project.name, accountMeetings(userId, { projectId })));
      return json(res, out.status, out.body);
    }
    if (req.method === 'GET' && projectRoute[2] === 'decisions') {
      return json(res, 200, { project: { id: project.id, name: project.name }, ...meetingTools.projectDecisions(accountMeetings(userId, { projectId })) });
    }
    if (req.method === 'GET' && projectRoute[2] === 'decisions.txt') {
      const out = meetingTools.projectDecisions(accountMeetings(userId, { projectId }));
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition(meetingTools.fileNameFor(project.name, '.txt', ' - decisions')) });
      return res.end(meetingTools.projectDecisionsText(project.name, out));
    }
    if (req.method === 'GET' && projectRoute[2] === 'todos.txt') {
      const meetings = accountMeetings(userId, { projectId });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition(meetingTools.fileNameFor(project.name, '.txt', ' - open to-dos')) });
      return res.end(meetingTools.projectTodosText(project.name, meetings));
    }
  }

  // ── rename, file in a project, finish an interrupted meeting ──
  const meetingEdit = url.match(/^\/meeting\/(\d+)\/(rename|project|finish)$/);
  if (meetingEdit && req.method === 'POST') {
    const meetingId = Number(meetingEdit[1]);
    const meeting = dbGet('SELECT id, title, started_at, ended_at, last_saved_at FROM meetings WHERE id=? AND user_id=?', [meetingId, userId]);
    if (!meeting) return json(res, 404, { error: 'not_found', message: 'That meeting was not found in your account.' });
    let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
    if (meetingEdit[2] === 'rename') {
      const title = meetingTools.checkName(body && body.title, 'title', meetingTools.MAX_TITLE);
      if (title.error) return json(res, 400, title);
      db.run('UPDATE meetings SET title=? WHERE id=? AND user_id=?', [title.value, meetingId, userId]);
      saveDb();
      return json(res, 200, { id: meetingId, title: title.value });
    }
    if (meetingEdit[2] === 'project') {
      const raw = body ? body.projectId : undefined;
      let projectId = null;
      if (raw !== null && raw !== undefined) {
        projectId = Number(raw);
        if (!Number.isInteger(projectId) || !dbGet('SELECT id FROM projects WHERE id=? AND user_id=?', [projectId, userId])) {
          return json(res, 404, { error: 'project_not_found', message: 'That project no longer exists. Reload History and pick another.' });
        }
      }
      db.run('UPDATE meetings SET project_id=? WHERE id=? AND user_id=?', [projectId, meetingId, userId]);
      saveDb();
      const project = projectId === null ? null : dbGet('SELECT id, name FROM projects WHERE id=?', [projectId]);
      return json(res, 200, { id: meetingId, project_id: projectId, project_name: project ? project.name : null });
    }
    // finish
    if (meeting.ended_at) return json(res, 200, { id: meetingId, ended_at: meeting.ended_at, already_ended: true });
    if (!meetingTools.isInterrupted(meeting, LIVE_WINDOW_MS)) {
      return json(res, 409, { error: 'still_running', message: 'This meeting still looks like it is running in another window. End it there, or wait a few minutes and try again.' });
    }
    // The end time is the last moment the live page saved, not "now": that is when the text stops.
    const endedAt = meeting.last_saved_at || meeting.started_at || new Date().toISOString();
    db.run('UPDATE meetings SET ended_at=?, interrupted_notified=1 WHERE id=? AND user_id=?', [endedAt, meetingId, userId]);
    consents.close(meetingId, userId, 'meeting_interrupted');
    saveDb();
    return json(res, 200, { id: meetingId, ended_at: endedAt });
  }

  // Interrupted meetings the customer has not been told about yet (the main screen shows them once).
  if (req.method === 'GET' && url === '/meetings/interrupted') {
    const live = Number(queryParams.get('live')) || 0;   // the meeting running in this very tab is never interrupted
    const told = new Set((db.exec(`SELECT id FROM meetings WHERE user_id=${userId} AND COALESCE(interrupted_notified,0)=1`)[0] || { values: [] }).values.map(v => v[0]));
    const rows = accountMeetings(userId).filter(m => m.interrupted && m.id !== live && !told.has(m.id))
      .map(m => ({ id: m.id, title: m.title, started_at: m.started_at, word_count: m.word_count }));
    return json(res, 200, { meetings: rows });
  }
  if (req.method === 'POST' && url === '/meetings/interrupted/seen') {
    let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
    const ids = (body && Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger);
    ids.forEach(id => db.run('UPDATE meetings SET interrupted_notified=1 WHERE id=? AND user_id=?', [id, userId]));
    saveDb();
    return json(res, 200, { ok: true });
  }

  // ── search, recap and download for saved meetings ─────────────
  if (req.method === 'GET' && url === '/meetings/search') {
    const q = (new URLSearchParams(req.url.split('?')[1] || '').get('q') || '').trim();
    if (!q) return json(res, 400, { error: 'query_required', message: 'Type a word or phrase to search for.' });
    const scope = projectFilterFrom(queryParams.get('project'));
    if (scope.error) return json(res, scope.error.status, scope.error.body);
    const meetings = accountMeetings(userId, scope.filter);
    return json(res, 200, { query: q, results: meetingTools.searchMeetings(meetings, q) });
  }

  // ── action items across all of the account's saved meetings ───
  if (req.method === 'GET' && url === '/todos/open') {
    const includeDone = queryParams.get('done') === '1';
    const scope = projectFilterFrom(queryParams.get('project'));
    if (scope.error) return json(res, scope.error.status, scope.error.body);
    const all = meetingTools.collectTodos(accountMeetings(userId, scope.filter), { includeDone });
    const today = meetingTools.todayFrom(queryParams.get('today') || req.headers['x-meeteor-today']);
    const items = meetingTools.arrangeTodos(all, { today, owner: queryParams.get('owner') || '', overdueOnly: queryParams.get('overdue') === '1' });
    return json(res, 200, { items, today, owners: meetingTools.ownersOf(all), has_unassigned: all.some(i => !i.owner) });
  }

  // The same list as a spreadsheet file (opens in Excel, Numbers, Sheets). Same filters as the screen.
  if (req.method === 'GET' && url === '/todos/open.csv') {
    const scope = projectFilterFrom(queryParams.get('project'));
    if (scope.error) return json(res, scope.error.status, scope.error.body);
    const all = meetingTools.collectTodos(accountMeetings(userId, scope.filter), { includeDone: queryParams.get('done') === '1' });
    const items = meetingTools.arrangeTodos(all, { today: queryParams.get('today'), owner: queryParams.get('owner') || '', overdueOnly: queryParams.get('overdue') === '1' });
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition('open-to-dos.csv') });
    return res.end(meetingTools.todosCsv(items));
  }

  if (req.method === 'POST' && url === '/todos/update') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
    const meetingId = Number(body && body.meetingId);
    const changes = {};
    if (body && body.done !== undefined) changes.done = body.done;
    if (body && body.owner !== undefined) changes.owner = body.owner;
    if (body && body.due !== undefined) changes.due = body.due;
    if (!body || !Number.isInteger(meetingId) || !Object.keys(changes).length || (changes.done !== undefined && typeof changes.done !== 'boolean')) {
      return json(res, 400, { error: 'bad_request', message: 'Say which to-do to change and what to change: done, owner or due date.' });
    }
    const meeting = dbGet('SELECT todos FROM meetings WHERE id=? AND user_id=?', [meetingId, userId]);
    const result = meeting && meetingTools.updateTodo(meeting.todos, { id: body.id, index: body.index, text: body.text }, changes);
    if (result && result.error) return json(res, 400, result.error);
    if (!result) return json(res, 404, { error: 'todo_not_found', message: 'That to-do is no longer in the meeting. Reload the list and try again.' });
    const updated = result.json;
    db.run('UPDATE meetings SET todos=? WHERE id=? AND user_id=?', [updated, meetingId, userId]);
    projectMemory.mirrorDone(userId, meetingId, updated);   // a carried item closes (or reopens) the earlier one too
    saveDb();
    const saved = JSON.parse(updated).find(t => t && (body.id !== undefined && body.id !== null ? t.id === body.id : false)) || JSON.parse(updated)[body.index] || {};
    return json(res, 200, { ok: true, done: !!saved.done, owner: saved.owner || '', due: saved.due || '' });
  }

  // ── a plain question answered from the account's saved meetings ───
  if (req.method === 'POST' && url === '/meetings/ask') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
    const question = String(body && body.question || '').trim().slice(0, 500);
    if (!question) return json(res, 400, { error: 'question_required', message: 'Type a question about your past meetings first.' });
    const scope = projectFilterFrom(body && body.projectId !== undefined && body.projectId !== null ? String(body.projectId) : null);
    if (scope.error) return json(res, scope.error.status, scope.error.body);
    const sources = meetingTools.pickSources(accountMeetings(userId, scope.filter), question);
    if (!sources.length) {
      return json(res, 200, { answer: null, sources: [], message: (scope.filter ? 'None of the meetings in that selection mention that, so there is nothing to answer from. Try other words, or ask across all meetings.' : 'None of your saved meetings mention that, so there is nothing to answer from. Try other words from the meeting, or check the meeting was saved with a transcript.') });
    }
    const answer = await completeWithUserKey(userId, {
      system: meetingTools.ASK_SYSTEM, max_tokens: 700,
      messages: [{ role: 'user', content: meetingTools.askPrompt(question, sources) }],
    });
    if (!answer.ok) return json(res, answer.status, { error: answer.error, message: answer.message });
    const used = meetingTools.citedSources(answer.text, sources);
    return json(res, 200, {
      answer: answer.text.trim(),
      sources: used.map(entry => ({ id: entry.meeting.id, title: entry.meeting.title || 'Untitled meeting', started_at: entry.meeting.started_at })),
    });
  }

  const meetingAction = req.url.split('?')[0].match(/^\/meeting\/(\d+)\/(summarize|follow-up-email|transcript\.txt|recap\.md|recap\.txt|todos\.ics|todos\.txt)$/);
  if (meetingAction) {
    const meetingId = parseInt(meetingAction[1]);
    const meeting = dbGet('SELECT m.id, m.title, m.started_at, m.ended_at, m.transcript, m.summary, m.todos, m.turns, m.speaker_names, p.name AS project_name FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.id=? AND m.user_id=?', [meetingId, userId]);
    if (!meeting) return json(res, 404, { error: 'Not found' });

    if (req.method === 'GET' && meetingAction[2] === 'recap.md') {
      const c = db.exec('SELECT title, body, tag, doc_sources FROM cards WHERE meeting_id=? AND COALESCE(deleted,0)=0 ORDER BY COALESCE(pinned,0) DESC, captured_at ASC', [meetingId]);
      const cards = c.length ? c[0].values.map(r => ({ title: r[0], body: r[1], tag: r[2], doc_sources: parseDocSources(r[3]) })) : [];
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition(meetingTools.fileNameFor(meeting.title, '.md', ' - recap')) });
      meeting.interrupted = !meeting.ended_at;
      return res.end(meetingTools.recapMarkdown(meeting, cards));
    }
    if (req.method === 'GET' && meetingAction[2] === 'recap.txt') {
      const text = meetingTools.recapEmailText(meeting);
      if (!text) return json(res, 409, { error: 'no_recap', message: 'This meeting has no recap to copy yet. Press Summarize first, then try Copy recap again.' });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(text);
    }
    if (req.method === 'GET' && meetingAction[2] === 'todos.ics') {
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition(meetingTools.fileNameFor(meeting.title, '.ics', ' - to-dos')) });
      return res.end(meetingTools.todosIcs(meeting));
    }
    if (req.method === 'GET' && meetingAction[2] === 'todos.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition(meetingTools.fileNameFor(meeting.title, '.txt', ' - to-dos')) });
      return res.end(meetingTools.todosText(meeting));
    }

    if (req.method === 'GET' && meetingAction[2] === 'transcript.txt') {
      const fileName = meetingTools.fileNameFor(meeting.title);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition(fileName) });
      const tc = db.exec('SELECT title, doc_sources FROM cards WHERE meeting_id=? AND COALESCE(deleted,0)=0 ORDER BY captured_at ASC', [meetingId]);
      const cardSources = tc.length ? tc[0].values.map(r => ({ title: r[0], doc_sources: parseDocSources(r[1]) })) : [];
      return res.end(meetingTools.transcriptExport(meeting, cardSources));
    }

    if (req.method === 'POST' && meetingAction[2] === 'follow-up-email') {
      if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
      const out = await followUpDraft(userId, followUp.meetingFacts(meeting));
      return json(res, out.status, out.body);
    }

    if (req.method === 'POST' && meetingAction[2] === 'summarize') {
      if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
      const problem = meetingTools.transcriptProblem(meeting.transcript);
      if (problem) return json(res, 400, problem);
      const { text: transcript, truncated } = meetingTools.summaryTranscript(meetingTools.namedTranscript(meeting));
      const answer = await completeWithUserKey(userId, {
        system: meetingTools.SUMMARY_SYSTEM, max_tokens: 1200,
        messages: [{ role: 'user', content: 'Meeting title: ' + (meeting.title || 'Untitled') + '\n\nTranscript:\n\n' + transcript }],
      });
      if (!answer.ok) return json(res, answer.status, { error: answer.error, message: answer.message });
      const recap = meetingTools.parseSummary(answer.text);
      if (!recap) {
        return json(res, 502, { error: 'summary_unreadable', message: 'The AI answered, but not in a form that can be shown as a recap. Nothing was saved. Try again.' });
      }
      const saved = { ...recap, truncated, created_at: new Date().toISOString() };
      db.run('UPDATE meetings SET summary=? WHERE id=? AND user_id=?', [JSON.stringify(saved), meetingId, userId]);
      saveDb();
      return json(res, 200, { summary: saved });
    }
  }

  // Names for the speakers of a saved transcript, typed by the customer. Nothing here recognises a voice.
  const speakerRoute = url.match(/^\/meeting\/(\d+)\/speakers$/);
  if (speakerRoute && req.method === 'POST') {
    const meetingId = Number(speakerRoute[1]);
    const row = dbGet('SELECT id, turns FROM meetings WHERE id=? AND user_id=?', [meetingId, userId]);
    if (!row) return json(res, 404, { error: 'not_found', message: 'That meeting was not found in your account.' });
    let body; try { body = JSON.parse(await readBody(req)); } catch (_) { body = null; }
    const turns = meetingTools.parseTurns(row.turns);
    if (!turns.length) return json(res, 409, { error: 'no_speaker_lines', message: 'This meeting was saved without separate speaker lines, so there is nobody to name. Meetings recorded from now on keep them.' });
    const checked = meetingTools.checkSpeakerNames(body, turns.length);
    if (checked.error) return json(res, 400, checked);
    const names = checked.value;
    const stored = meetingTools.hasSpeakerNames(names) ? JSON.stringify(names) : null;
    db.run('UPDATE meetings SET speaker_names=? WHERE id=? AND user_id=?', [stored, meetingId, userId]);
    saveDb();
    return json(res, 200, { speakers: names });
  }

  // The meeting still open on this account (never ended), with its saved cards, so a reload can bring the live screen back.
  if (req.method === 'GET' && url === '/meetings/live') {
    const since = new Date(Date.now() - LIVE_RESUME_MS).toISOString();
    const row = dbGet('SELECT id, title, started_at, transcript, turns, project_id, context_used FROM meetings WHERE user_id=? AND ended_at IS NULL AND COALESCE(last_saved_at, started_at) >= ? ORDER BY started_at DESC, id DESC LIMIT 1', [userId, since]);
    if (!row) return json(res, 200, { meeting: null });
    const c = db.exec('SELECT id, tag, title, body, pinned, sources, doc_sources FROM cards WHERE meeting_id=? AND COALESCE(deleted,0)=0 ORDER BY captured_at ASC, id ASC', [row.id]);
    const cards = c.length ? c[0].values.map(r => {
      let earlier = []; try { earlier = JSON.parse(r[5] || '[]'); } catch (_) { /* none */ }
      const sources = earlier.map(sid => dbGet('SELECT id, title, started_at FROM meetings WHERE id=? AND user_id=?', [Number(sid), userId])).filter(Boolean)
        .map(m => ({ id: m.id, title: m.title || 'Untitled meeting', started_at: m.started_at }));
      return { id: r[0], tag: r[1], title: r[2], body: r[3], pinned: !!r[4], sources, doc_sources: parseDocSources(r[6]) };
    }) : [];
    return json(res, 200, { meeting: { id: row.id, title: row.title, started_at: row.started_at, transcript: row.transcript || '', turns: meetingTools.parseTurns(row.turns), project_id: row.project_id, context: row.context_used || '' }, cards });
  }

  if (req.method === 'GET' && url === '/meetings') {
    const scope = projectFilterFrom(queryParams.get('project'));
    if (scope.error) return json(res, scope.error.status, scope.error.body);
    const filterSql = scope.filter ? (scope.filter.projectId === null ? ' AND m.project_id IS NULL' : ` AND m.project_id=${scope.filter.projectId}`) : '';
    const r = db.exec(`SELECT m.id, m.title, m.started_at, m.ended_at, m.word_count, m.total_cards, COUNT(c.id) as card_count, m.project_id, p.name, m.last_saved_at
      FROM meetings m LEFT JOIN cards c ON c.meeting_id = m.id LEFT JOIN projects p ON p.id = m.project_id
      WHERE m.user_id=${userId}${filterSql} GROUP BY m.id ORDER BY m.started_at DESC`);
    const rows = r.length ? r[0].values.map(r => ({ id:r[0], title:r[1], started_at:r[2], ended_at:r[3], word_count:r[4], total_cards:r[5], card_count:r[6],
      project_id:r[7], project_name:r[8], interrupted: meetingTools.isInterrupted({ ended_at:r[3], started_at:r[2], last_saved_at:r[9] }, LIVE_WINDOW_MS) })) : [];
    return json(res, 200, rows);
  }

  if (req.method === 'GET' && url.startsWith('/meeting/')) {
    const id = parseInt(url.split('/')[2]);
    const m = db.exec(`SELECT * FROM meetings WHERE id=${id} AND user_id=${userId}`);
    const c = db.exec(`SELECT * FROM cards WHERE meeting_id=${id} AND COALESCE(deleted,0)=0 ORDER BY COALESCE(pinned,0) DESC, captured_at ASC`);
    if (!m.length || !m[0].values.length) return json(res, 404, { error: 'Not found' });
    const meeting = {}; m[0].columns.forEach((col, i) => meeting[col] = m[0].values[0][i]);
    const filedIn = meeting.project_id ? dbGet('SELECT name FROM projects WHERE id=? AND user_id=?', [meeting.project_id, userId]) : null;
    meeting.project_name = filedIn ? filedIn.name : null;
    meeting.interrupted = meetingTools.isInterrupted(meeting, LIVE_WINDOW_MS);
    meeting.turn_list = meetingTools.parseTurns(meeting.turns);
    meeting.speakers = meetingTools.parseSpeakerNames(meeting.speaker_names);
    delete meeting.turns; delete meeting.speaker_names;
    const cardCols = c.length ? c[0].columns : [];
    const cards = c.length ? c[0].values.map(r => { const card = {}; cardCols.forEach((col, i) => card[col] = r[i]); return card; }) : [];
    // Which earlier meetings a card drew on, by title and date; a meeting that was deleted since is simply gone.
    cards.forEach(card => {
      let ids = []; try { ids = JSON.parse(card.sources || '[]'); } catch (_) { /* none */ }
      card.sources = ids.map(sid => dbGet('SELECT id, title, started_at FROM meetings WHERE id=? AND user_id=?', [Number(sid), userId])).filter(Boolean)
        .map(m => ({ id: m.id, title: m.title || 'Untitled meeting', started_at: m.started_at }));
    });
    cards.forEach(card => { card.doc_sources = parseDocSources(card.doc_sources); });
    const allProjects = db.exec(`SELECT id, name FROM projects WHERE user_id=${userId} ORDER BY name COLLATE NOCASE`);
    const projects = allProjects.length ? allProjects[0].values.map(v => ({ id: v[0], name: v[1] })) : [];
    return json(res, 200, { meeting, cards, projects, consents: consents.list(id, userId) });
  }

  if (req.method === 'DELETE' && url.startsWith('/meeting/')) {
    const result = deleteMeeting(parseInt(url.split('/')[2]), userId);
    return json(res, result.status, result.body);
  }

  // Everything this account holds about its meetings, as one file. Never keys, password hashes or license data.
  if (req.method === 'GET' && url === '/export/all.json') {
    const m = db.exec(`SELECT m.id, m.title, m.started_at, m.ended_at, m.transcript, m.summary, m.todos, m.context_used, m.project_id, m.word_count, m.turns, m.speaker_names FROM meetings m WHERE m.user_id=${userId} ORDER BY m.started_at DESC, m.id DESC`);
    const c = db.exec(`SELECT c.meeting_id, c.captured_at, c.tag, c.title, c.body, c.pinned, c.doc_sources, c.sources FROM cards c WHERE COALESCE(c.deleted,0)=0 AND c.meeting_id IN (SELECT id FROM meetings WHERE user_id=${userId}) ORDER BY c.meeting_id, c.captured_at, c.id`);
    const p = db.exec(`SELECT id, name, note, created_at FROM projects WHERE user_id=${userId} ORDER BY name COLLATE NOCASE`);
    const projects = p.length ? p[0].values.map(r => ({ id: r[0], name: r[1], note: r[2] || '', created_at: r[3] })) : [];
    const projectName = new Map(projects.map(x => [x.id, x.name]));
    const cardsBy = new Map();
    if (c.length) c[0].values.forEach(r => {
      let earlier = []; try { earlier = JSON.parse(r[7] || '[]'); } catch (_) { /* none */ }
      if (!cardsBy.has(r[0])) cardsBy.set(r[0], []);
      cardsBy.get(r[0]).push({ captured_at: r[1], tag: r[2], title: r[3], body: r[4], pinned: !!r[5], documents: parseDocSources(r[6]).map(d => d.name), earlier_meeting_ids: Array.isArray(earlier) ? earlier : [] });
    });
    const meetings = m.length ? m[0].values.map(r => {
      let todos = []; try { todos = meetingTools.parseTodos(r[6]); } catch (_) { /* none */ }
      return { id: r[0], title: r[1] || '', started_at: r[2], ended_at: r[3], word_count: r[9] || 0, project: r[8] != null ? (projectName.get(r[8]) || null) : null, context: r[7] || '',
        transcript: r[4] || '', recap: meetingTools.parseStoredSummary(r[5]), todos, cards: cardsBy.get(r[0]) || [],
        speaker_lines: meetingTools.parseTurns(r[10]), speaker_names: meetingTools.parseSpeakerNames(r[11]) };
    }) : [];
    // Each project lists the decisions from its meetings' recaps, newest first.
    projects.forEach(pr => { pr.decisions = meetingTools.projectDecisions(meetings.filter(mm => mm.project === pr.name).map(mm => ({ id: mm.id, title: mm.title, started_at: mm.started_at, ended_at: mm.ended_at, summary: mm.recap ? JSON.stringify(mm.recap) : null }))).decisions; });
    const file = { format: 'meeteor-all-my-data', version: 2, exported_at: new Date().toISOString(), account: user.email, meeting_count: meetings.length, projects, meetings };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': meetingTools.contentDisposition('meeteor-all-my-data-' + file.exported_at.slice(0, 10) + '.json') });
    return res.end(JSON.stringify(file, null, 2));
  }

  // Load an "All my data" file back in. It goes only to this server: no AI provider, no outside address, no key or consent
  // step, and nothing from it is logged. Everything lands in the signed-in account whatever the file says, in one
  // transaction, so a file that fails halfway leaves History as it was.
  if (req.method === 'POST' && url === '/restore') {
    const declared = Number(req.headers['content-length'] || 0);
    const tooBig = { error: 'file_too_large', message: 'That file is larger than ' + restoreBackup.SIZE_TEXT + ', which is more than Meeteor restores at once. Choose a meeteor-all-my-data file, or download a fresh one. Nothing was changed.' };
    if (declared > restoreBackup.MAX_BYTES) { req.resume(); return json(res, 413, tooBig); }
    const chunks = []; let size = 0, over = false;
    await new Promise((resolve, reject) => {
      req.on('data', d => { size += d.length; if (size > restoreBackup.MAX_BYTES) over = true; else chunks.push(d); });
      req.on('end', resolve); req.on('error', reject);
    });
    if (over) return json(res, 413, tooBig);
    const checked = restoreBackup.check(Buffer.concat(chunks).toString('utf8').replace(/^﻿/, ''));
    if (checked.error) return json(res, 400, { error: checked.error.code, message: checked.error.message });
    const plan = checked.plan;
    const keyOf = (started, transcript) => started + '\n' + String(transcript || '').trim();
    const known = new Set();
    const have = db.exec(`SELECT id, started_at, transcript FROM meetings WHERE user_id=${userId}`);
    const existingId = new Map();
    if (have.length) have[0].values.forEach(r => { known.add(keyOf(r[1], r[2])); existingId.set(keyOf(r[1], r[2]), r[0]); });
    let added = 0, skipped = 0, projectsAdded = 0;
    try {
      db.run('BEGIN');
      const projectId = new Map();
      for (const p of plan.projects) {
        let row = dbGet('SELECT id, note FROM projects WHERE user_id=? AND name=? COLLATE NOCASE', [userId, p.name]);
        if (!row) {
          db.run('INSERT INTO projects (user_id, name, created_at, note) VALUES (?,?,?,?)', [userId, p.name, p.created_at || new Date().toISOString(), p.note || null]);
          projectsAdded++;
          row = dbGet('SELECT id FROM projects WHERE user_id=? AND name=? COLLATE NOCASE', [userId, p.name]);
        } else if (p.note && !row.note) {
          db.run('UPDATE projects SET note=? WHERE id=? AND user_id=?', [p.note, row.id, userId]);
        }
        projectId.set(p.name.toLowerCase(), row.id);
      }
      const newId = new Map();    // id in the file -> id here (added or already there)
      const created = [];
      for (const m of plan.meetings) {
        const key = keyOf(m.started_at, m.transcript);
        if (known.has(key)) { skipped++; if (m.fileId !== null && existingId.has(key)) newId.set(m.fileId, existingId.get(key)); continue; }
        const ended = m.ended_at || m.started_at;
        db.run(`INSERT INTO meetings (user_id, title, started_at, ended_at, transcript, word_count, total_cards, context_used, todos, summary, project_id, last_saved_at, turns, speaker_names)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [userId, m.title, m.started_at, ended, m.transcript, meetingTools.countWords(m.transcript), m.cards.length, m.context || null, null,
            m.recap ? JSON.stringify(m.recap) : null, m.project ? (projectId.get(m.project.toLowerCase()) || null) : null, ended,
            m.turns.length ? JSON.stringify(m.turns) : null, m.names ? JSON.stringify(m.names) : null]);
        const id = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
        known.add(key); existingId.set(key, id);
        if (m.fileId !== null) newId.set(m.fileId, id);
        created.push({ id, m });
        added++;
      }
      // Cards and to-dos come last so that links between meetings can point at the new ids.
      const stmt = db.prepare('INSERT INTO cards (meeting_id, captured_at, tag, title, body, transcript_snapshot, pinned, sources, doc_sources) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const { id, m } of created) {
        for (const c of m.cards) {
          const earlier = c.earlier.map(n => newId.get(n)).filter(n => n && n !== id);
          stmt.run([id, c.captured_at, c.tag, c.title, c.body, '', c.pinned ? 1 : 0, earlier.length ? JSON.stringify(earlier) : null,
            c.documents.length ? JSON.stringify(c.documents.map(name => ({ name }))) : null]);
        }
        const todos = m.todos.map(t => {
          const out = { ...t };
          if (out.carried && typeof out.carried === 'object') {
            const to = out.carried.meetingId ? newId.get(out.carried.meetingId) : null;
            out.carried = to ? { ...out.carried, meetingId: to } : { deleted: true };
          }
          if (out.carried_to && typeof out.carried_to === 'object') {
            const to = out.carried_to.meetingId ? newId.get(out.carried_to.meetingId) : null;
            if (to) out.carried_to = { meetingId: to }; else delete out.carried_to;
          }
          return out;
        });
        db.run('UPDATE meetings SET todos=? WHERE id=? AND user_id=?', [todos.length ? JSON.stringify(todos) : null, id, userId]);
      }
      stmt.free();
      db.run('COMMIT');
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) { /* no open transaction */ }
      log('Restore failed:', describeError(e));
      return json(res, 500, { error: 'restore_failed', message: 'Meeteor could not finish restoring that file, so nothing was added. Try again, or download a fresh All my data file.' });
    }
    saveDb();
    const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    const message = added === 0 && skipped > 0
      ? 'Nothing new to add: all ' + plural(skipped, 'meeting') + ' in this file ' + (skipped === 1 ? 'is' : 'are') + ' already in History.'
      : 'Added ' + plural(added, 'meeting') + (skipped ? '; ' + skipped + (skipped === 1 ? ' was' : ' were') + ' already in History and left as they are.' : '.')
        + (projectsAdded ? ' ' + plural(projectsAdded, 'project') + ' added.' : '');
    return json(res, 200, { ok: true, added, skipped, projects_added: projectsAdded, message });
  }

  if (req.method === 'GET' && url === '/export/csv') {
    const m = db.exec(`SELECT id, title, started_at, ended_at, word_count, total_cards FROM meetings WHERE user_id=${userId} ORDER BY started_at DESC`);
    const c = db.exec(`SELECT meeting_id, captured_at, tag, title, body, doc_sources FROM cards WHERE COALESCE(deleted,0)=0 AND meeting_id IN (SELECT id FROM meetings WHERE user_id=${userId}) ORDER BY meeting_id, captured_at`);
    let csv = 'meeting_id,meeting_title,started_at,ended_at,word_count,card_tag,card_title,card_body,document_source\n';
    const meetings = {};
    if (m.length) m[0].values.forEach(r => meetings[r[0]] = { title: r[1], started: r[2], ended: r[3], words: r[4] });
    if (c.length) c[0].values.forEach(r => {
      const mt = meetings[r[0]] || {};
      const esc = v => '"' + (v||'').toString().replace(/"/g, '""') + '"';
      csv += `${r[0]},${esc(mt.title)},${esc(mt.started)},${esc(mt.ended)},${mt.words||0},${esc(r[2])},${esc(r[3])},${esc(r[4])},${esc(parseDocSources(r[5]).map(d => d.name).join('; '))}\n`;
    });
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="meetings.csv"' });
    return res.end(csv);
  }

  if (req.method === 'POST' && url === '/meeting/todos') {
    const body = JSON.parse(await readBody(req));
    let stored = body.todos || '[]';
    let list = null;
    try { list = JSON.parse(stored); } catch (_) { /* stored as sent */ }
    // Carried-forward items are checked against the earlier meeting and keep it in step (project-memory.js).
    if (Array.isArray(list) && Number.isInteger(Number(body.id))) {
      list = projectMemory.syncCarried(userId, Number(body.id), meetingTools.sanitizeTodoList(list));
      stored = JSON.stringify(list);
    }
    db.run(`UPDATE meetings SET todos=? WHERE id=? AND user_id=${userId}`, [stored, body.id]);
    saveDb(); return json(res, 200, { ok: true, todos: list });
  }

  // ── AI proxy ─────────────────────────────────────────────────
  if (req.method === 'POST' && url === '/proxy') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    ensureUserSettings(userId);
    const s = dbGet(`SELECT ai_provider, ai_model, anthropic_key, openai_key FROM user_settings WHERE user_id = ${userId}`);
    const provider = s?.ai_provider || 'openai';
    const rawModel = s?.ai_model || '';
    const isClaudeModel = rawModel.startsWith('claude');
    const isOpenAIModel = rawModel.startsWith('gpt') || rawModel.startsWith('o1') || rawModel.startsWith('o3');
    const model = provider === 'anthropic'
      ? (isClaudeModel ? rawModel : 'claude-sonnet-4-6')
      : (isOpenAIModel ? rawModel : 'gpt-4o');
    let body = await readBody(req);
    // The live page may say which project this call belongs to. The standing note always goes along (it is the
    // customer's own text, like the Context box). Earlier meetings go only when the customer turned project
    // memory on and confirmed it for this provider, whatever the page asks for.
    let meta = null;
    let setupTest = false;
    try {
      const parsed = JSON.parse(body);
      if (parsed && parsed.meeteor !== undefined) {
        const ask = parsed.meeteor && typeof parsed.meeteor === 'object' ? parsed.meeteor : {};
        delete parsed.meeteor;
        if (ask.setupTest === true) setupTest = true;
        const project = Number.isInteger(ask.projectId) ? projectMemory.projectRow(userId, ask.projectId) : null;
        if (project) {
          const extra = [];
          if (project.note) extra.push('PROJECT NOTE (standing background the customer wrote for this project):\n' + project.note);
          meta = { memory: { used: false, meetings: [] } };
          if (ask.memory === true) {
            const state = projectMemory.memoryState(project, consentDestination(userId).ai);
            if (!state.enabled) meta.memory.reason = 'not_enabled';
            else {
              const memory = projectMemory.buildMemory(userId, project.id, { liveMeetingId: Number(ask.meetingId) || 0 });
              if (memory.used.length) { extra.push(memory.text); meta.memory = { used: true, meetings: memory.used }; }
              else meta.memory.reason = 'nothing_to_use';
            }
          }
          if (extra.length) parsed.system = (typeof parsed.system === 'string' && parsed.system ? parsed.system + '\n\n' : '') + extra.join('\n\n');
        }
        body = JSON.stringify(parsed);
      }
    } catch (_) { /* not JSON: the provider call below reports it as before */ }
    const reply = result => {
      // Test AI counts as passed only when the provider itself answered it.
      if (setupTest) { db.run('UPDATE user_settings SET ai_tested_at=? WHERE user_id=?', [result.status === 200 ? new Date().toISOString() : null, userId]); saveDb(); }
      let out = result.body;
      if (meta && result.status === 200) {
        try { out = JSON.stringify({ ...JSON.parse(out), meeteor: meta }); } catch (_) { /* unchanged */ }
      }
      res.writeHead(result.status, { 'Content-Type': 'application/json' });
      return res.end(out);
    };
    try {
      if (provider === 'anthropic') {
        const apiKey = s?.anthropic_key;
        if (!apiKey) return json(res, 400, { error: 'No Anthropic API key saved. Go to Settings to add your key.' });
        const parsedBody = JSON.parse(body);
        parsedBody.model = model;
        log('proxy: Anthropic provider, model=' + model);
        const result = await proxyAnthropic(JSON.stringify(parsedBody), apiKey);
        log('proxy: Anthropic response', result.status);
        return reply(result);
      } else {
        let apiKey = s?.openai_key;
        if (!apiKey) return json(res, 400, { error: 'No OpenAI API key saved. Go to Settings to add your key.' });
        // Auto-route: if an Anthropic key was saved as the OpenAI key, use the Anthropic proxy
        if (apiKey.startsWith('sk-ant-')) {
          log('proxy: auto-routing Anthropic key → Anthropic API');
          const claudeModel = isClaudeModel ? rawModel : 'claude-sonnet-4-6';
          const parsedBody = JSON.parse(body);
          parsedBody.model = claudeModel;
          const result = await proxyAnthropic(JSON.stringify(parsedBody), apiKey);
          log('proxy: Anthropic response', result.status);
          return reply(result);
        }
        const result = await proxyOpenAI(body, apiKey, model);
        return reply(result);
      }
    } catch(e) {
      log('proxy error:', e instanceof SyntaxError ? describeError(e) : e.message);
      return json(res, 500, { error: e.message });
    }
  }

  // ── Transcription (local Whisper — offline, no API key, no per-use cost) ──
  if (req.method === 'POST' && url === '/transcribe') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const ts = trialStatus(user);
    if (!ts.ok) return json(res, 402, { error: 'trial_expired' });
    let body;
    // Not logged: a JSON parse error quotes its input.
    try { body = JSON.parse(await readBody(req)); } catch (_) { return json(res, 400, { error: 'invalid_json' }); }
    const { audio, sampleRate = 16000, context = '', consentId = '', source = 'live' } = body || {};
    const consentRefusal = inFlight => consents.transcriptionRefusal({
      meetingId: Number(body?.meetingId) || 0, userId, consentId: String(consentId), source,
      destinationKey: consentDestination(userId).key, inFlight,
    });
    const refused = consentRefusal(false);
    if (refused) return json(res, 403, { error: 'consent_required', message: refused });
    if (!audio || !audio.length) return json(res, 200, { text: '' });
    try {
      const buf = Buffer.from(audio, 'base64');
      // slice() copies bytes into a new ArrayBuffer at offset 0 — avoids Float32Array alignment error
      const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const audioData = new Float32Array(aligned);
      const sampleCount = audioData.length;         // audioData.buffer is transferred below — save this first
      const audioSeconds = sampleCount / sampleRate;
      // Runs in the inference worker (not this thread) — see runInWorker above.
      // The buffer is transferred (zero-copy), not cloned; audioData itself is
      // detached and unusable on this thread after this call.
      const { text: whisperText } = await runInWorker('transcribe', { audioData, sampleRate }, [audioData.buffer]);
      // Consent withdrawn while this was transcribing: return nothing.
      const withdrawn = consentRefusal(true);
      if (withdrawn) return json(res, 403, { error: 'consent_required', message: withdrawn });
      const raw = whisperText || '';
      // local "grammar file": fuzzy-correct toward the user's domain vocabulary
      const text = correctTranscript(raw, context);
      // Never log transcript text. sampleRate is client input, so only its numeric value is logged.
      log(`Transcribe: ${sampleCount} samples @ ${Number(sampleRate)} Hz`);
      // track trial usage
      if (user.tier === 'trial') {
        const newUsed = Math.min((user.trial_seconds_used || 0) + Math.ceil(audioSeconds), TRIAL_SECONDS + 60);
        db.run(`UPDATE users SET trial_seconds_used = ${newUsed} WHERE id = ${userId}`);
        if (newUsed >= TRIAL_SECONDS) markTrialExpired(userId);
        saveDb();
      }
      return json(res, 200, { text });
    } catch(e) {
      log('Transcription error:', e.message);
      return json(res, 500, { error: 'transcription_failed', message: e.message });
    }
  }

  // LLM refine pass: clean up ASR errors using the context as a glossary.
  // Layered on top of the local vocabulary correction; uses a cheap model.
  if (req.method === 'POST' && url === '/transcribe/refine') {
    if (DESKTOP_MODE && !isLicensed()) return json(res, 402, { error: 'license_required' });
    const ts = trialStatus(user);
    if (!ts.ok) return json(res, 402, { error: 'trial_expired' });
    ensureUserSettings(userId);
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (_) { return json(res, 400, { error: 'invalid_json' }); }
    const { text = '', context = '' } = body || {};
    const wc = text.trim().split(/\s+/).filter(Boolean).length;
    if (wc < 4) return json(res, 200, { text });               // not worth a call
    const system = 'You fix speech-to-text transcription errors. Return ONLY the corrected transcript text, nothing else. '
      + 'Use the provided context as a glossary to fix misheard names, jargon, and acronyms. Preserve the speaker\'s exact '
      + 'wording, meaning, fillers and punctuation — do NOT summarize, rephrase, translate, answer, or add anything. '
      + 'If unsure about a word, leave it unchanged.';
    const userMsg = (context ? 'Context/glossary:\n' + context.slice(0, 4000) + '\n\n' : '')
      + 'Transcript to correct:\n' + text;
    const corrected = await llmComplete(userId, {
      system, messages: [{ role: 'user', content: userMsg }],
      max_tokens: Math.min(1024, Math.ceil(text.length / 2) + 64)
    });
    const out = (corrected && corrected.trim()) ? corrected.trim() : text;
    return json(res, 200, { text: out });
  }

  // ── documents ────────────────────────────────────────────────
  if (req.method === 'GET' && url === '/documents') {
    const r = db.exec(`SELECT id, name, file_type, size, chunk_count, uploaded_at FROM documents WHERE user_id=${userId} ORDER BY uploaded_at DESC`);
    const docs = r.length ? r[0].values.map(v => ({ id:v[0], name:v[1], file_type:v[2], size:v[3], chunk_count:v[4], uploaded_at:v[5] })) : [];
    return json(res, 200, docs);
  }

  if (req.method === 'POST' && url === '/documents/upload') {
    const ts = trialStatus(user);
    if (!ts.ok) return json(res, 402, { error: 'trial_expired' });
    if (user.tier === 'trial' && (user.trial_docs_uploaded || 0) >= TRIAL_MAX_DOCS) {
      return json(res, 402, { error: 'trial_doc_limit', message: `Free trial allows ${TRIAL_MAX_DOCS} documents. Please upgrade.` });
    }
    const body = JSON.parse(await readBody(req));
    const { name, data } = body;
    const ext = (name || '').split('.').pop().toLowerCase();
    if (!['txt','md','pdf','docx','html','htm'].includes(ext)) return json(res, 400, { error: 'Unsupported file type' });
    const buf = Buffer.from(data, 'base64');
    let text; try { text = await extractText(buf, ext); } catch(e) { return json(res, 400, { error: 'Could not read this document. Use a readable PDF, Word (.docx), or text file; scanned PDFs need a text layer.' }); }
    if (!text || text.trim().length < 20) return json(res, 400, { error: 'No text content found. Supply at least 20 characters of readable text; scanned PDFs need a text layer.' });
    const chunks = chunkText(text);
    const ds = db.prepare('INSERT INTO documents (user_id, name, file_type, size, char_count, chunk_count, uploaded_at) VALUES (?,?,?,?,?,?,?)');
    ds.run([userId, name, ext, buf.length, text.length, chunks.length, new Date().toISOString()]);
    ds.free();
    const docId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    for (let i = 0; i < chunks.length; i++) {
      let emb = []; try { emb = (await runInWorker('embed', { text: chunks[i] })).embedding; } catch(e) {}
      const cs = db.prepare('INSERT INTO document_chunks (doc_id, chunk_index, text, embedding) VALUES (?,?,?,?)');
      cs.run([docId, i, chunks[i], JSON.stringify(emb)]); cs.free();
    }
    if (user.tier === 'trial') {
      db.run(`UPDATE users SET trial_docs_uploaded = trial_docs_uploaded + 1 WHERE id = ${userId}`);
    }
    saveDb();
    return json(res, 200, { id: docId, name, chunks: chunks.length });
  }

  if (req.method === 'POST' && url === '/documents/search') {
    const body = JSON.parse(await readBody(req));
    const { query, topK = 4 } = body;
    if (!query) return json(res, 200, { chunks: [] });
    const cr = db.exec(`SELECT COUNT(*) FROM document_chunks dc JOIN documents d ON d.id=dc.doc_id WHERE d.user_id=${userId}`);
    if (!cr.length || !cr[0].values[0][0]) return json(res, 200, { chunks: [] });
    let qEmb; try { qEmb = (await runInWorker('embed', { text: query })).embedding; } catch(e) { qEmb = []; }
    const rows = db.exec(`SELECT dc.text, dc.embedding, d.name, d.id FROM document_chunks dc JOIN documents d ON d.id=dc.doc_id WHERE d.user_id=${userId}`);
    if (!rows.length) return json(res, 200, { chunks: [] });
    return json(res, 200, { chunks: rankDocumentChunks(rows[0].values, query, qEmb, topK) });
  }

  if (req.method === 'DELETE' && url.startsWith('/documents/')) {
    const id = parseInt(url.split('/')[2]);
    if (!isNaN(id)) {
      if (!dbGet('SELECT id FROM documents WHERE id=? AND user_id=?', [id, userId])) return json(res, 404, { error: 'Document not found' });
      db.run(`DELETE FROM document_chunks WHERE doc_id=${id}`);
      db.run(`DELETE FROM documents WHERE id=${id} AND user_id=${userId}`);
      saveDb(); return json(res, 200, { ok: true });
    }
  }

  // ── open external URL (Electron compat shim) ─────────────────
  if (req.method === 'POST' && url === '/open-url') {
    const body = JSON.parse(await readBody(req));
    try { const { shell } = require('electron'); await shell.openExternal(body.url || ''); return json(res, 200, { ok: true }); }
    catch(e) { return json(res, 200, { ok: false }); }
  }

  // ── Microsoft To Do ──────────────────────────────────────────
  if (req.method === 'GET' && url === '/msft/status') {
    ensureUserSettings(userId);
    const s = dbGet(`SELECT msft_client_id, msft_tokens FROM user_settings WHERE user_id = ${userId}`);
    return json(res, 200, { hasClientId: !!(s?.msft_client_id), authenticated: !!(s?.msft_tokens) });
  }

  if (req.method === 'POST' && url === '/msft/save-client') {
    const body = JSON.parse(await readBody(req));
    ensureUserSettings(userId);
    if (body.clientId) db.run(`UPDATE user_settings SET msft_client_id = '${body.clientId.trim().replace(/'/g, "''")}' WHERE user_id = ${userId}`);
    saveDb(); return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url === '/msft/start-auth') {
    ensureUserSettings(userId);
    const s = dbGet(`SELECT msft_client_id FROM user_settings WHERE user_id = ${userId}`);
    if (!s?.msft_client_id) return json(res, 400, { error: 'No client ID saved' });
    try {
      const result = await msftFormPost('/common/oauth2/v2.0/devicecode', { client_id: s.msft_client_id, scope: 'Tasks.ReadWrite offline_access' });
      return json(res, 200, result);
    } catch(e) { return json(res, 500, { error: e.message }); }
  }

  if (req.method === 'POST' && url === '/msft/poll-auth') {
    const body = JSON.parse(await readBody(req));
    ensureUserSettings(userId);
    const s = dbGet(`SELECT msft_client_id FROM user_settings WHERE user_id = ${userId}`);
    try {
      const result = await msftFormPost('/common/oauth2/v2.0/token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: s.msft_client_id, device_code: body.device_code
      });
      if (result.access_token) {
        saveMsftTokens(userId, { ...result, acquired_at: Date.now() });
        return json(res, 200, { status: 'authenticated' });
      }
      if (result.error === 'authorization_pending') return json(res, 200, { status: 'pending' });
      return json(res, 200, { status: 'error', error: result.error_description || result.error });
    } catch(e) { return json(res, 500, { error: e.message }); }
  }

  if (req.method === 'POST' && url === '/msft/disconnect') {
    ensureUserSettings(userId);
    db.run(`UPDATE user_settings SET msft_tokens = NULL WHERE user_id = ${userId}`);
    saveDb(); return json(res, 200, { ok: true });
  }

  if (req.method === 'GET' && url === '/msft/lists') {
    try {
      const tokens = await getValidMsftTokens(userId);
      if (!tokens) return json(res, 401, { error: 'Not authenticated' });
      const r = await graphGet(tokens, '/me/todo/lists');
      return json(res, 200, { lists: r.value || [] });
    } catch(e) { return json(res, 500, { error: e.message }); }
  }

  if (req.method === 'POST' && url === '/msft/create-tasks') {
    const body = JSON.parse(await readBody(req));
    try {
      const tokens = await getValidMsftTokens(userId);
      if (!tokens) return json(res, 401, { error: 'Not authenticated' });
      let created = 0;
      for (const text of (body.tasks || [])) {
        await graphPost(tokens, `/me/todo/lists/${body.listId}/tasks`, { title: text });
        created++;
      }
      return json(res, 200, { created });
    } catch(e) { return json(res, 500, { error: e.message }); }
  }

  res.writeHead(404); res.end('not found');
});

// Keep idle connections longer than a client pause (a loaded machine or a reverse proxy otherwise resets reused connections).
server.keepAliveTimeout = 65000;

const serverReady = new Promise((resolve, reject) => {
  initDb().then(() => {
    // A busy port must reach the caller, not just the log.
    server.once('error', reject);
    server.listen(PORT, HOST, () => {
      server.off('error', reject);
      const localControlNotice = localControl.startupNotice();
      if (localControlNotice) log(localControlNotice);
      runOrphanSweep();   // only once the port is ours, so a second copy never sweeps
      log(`Meetintel v${VERSION} build ${BUILD} running at http://${HOST}:${PORT}`);
      resolve();
      // Spawn the inference worker now so Whisper/embedder are warm (it logs
      // 'Inference worker ready' itself) before the first real request needs them.
      _inferenceWorker = spawnInferenceWorker();
      // Board-room ticker: EIA prices refresh every 4h, saved stock symbols every 5min.
      // Background jobs use the env-var/DEMO_KEY default (not tied to a request's user).
      setTimeout(() => refreshMarketPrices(false, loadEnvVar('EIA_API_KEY') || 'DEMO_KEY').catch(e => log('EIA prewarm failed:', e.message)), 30_000);
      setInterval(() => refreshMarketPrices(false, loadEnvVar('EIA_API_KEY') || 'DEMO_KEY').catch(e => log('EIA refresh failed:', e.message)), 4 * 60 * 60 * 1000);
      setTimeout(() => stockTicker.refreshConfigured(), 35_000);
      setInterval(() => stockTicker.refreshConfigured(), 5 * 60 * 1000);
    });
  }, reject);
});

// Run directly, a server that cannot start must exit: the log-only error handlers and timers would keep it alive.
if (require.main === module) {
  serverReady.catch(error => {
    log('Server could not start:', describeError(error));
    process.exit(1);
  });
}

module.exports = { serverReady };

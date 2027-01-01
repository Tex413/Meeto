'use strict';

// Loads docs/kb into a throwaway Sulenna (Agenta) built from a local checkout, then checks the answers, a repeat
// sync and an update. Needs git, tar, the .NET SDK and no credential:  npm run kb:check -- <Agenta checkout>
// The server listens on loopback with a random key and empty data, all deleted afterwards. This does not load the
// live tenant; that is still scripts/kb-sync.js --apply with the live server's AGENTA_URL and AGENTA_ADMIN_KEY.

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const sync = require('./kb-sync.js');

const ROOT = path.join(__dirname, '..');
const BUILD_TIMEOUT_MS = 300000;
const START_TIMEOUT_MS = 60000;
const HEALTH_TIMEOUT_MS = 2000;

// Inherited AGENTA_* and ASP.NET settings could point the throwaway server at real data or open it to the network.
function serverEnv(env, { baseUrl, dataDir, adminKey }) {
  const clean = Object.fromEntries(Object.entries(env)
    .filter(([name]) => !/^(AGENTA_|ASPNETCORE_|DOTNET_ENVIRONMENT$|KESTREL__|URLS$)/i.test(name)));
  return {
    ...clean,
    AGENTA_URL: baseUrl,
    AGENTA_DATA_DIR: dataDir,
    AGENTA_ENABLE_DEV_KEY: '1',
    AGENTA_ADMIN_KEY: adminKey,
    // Three syncs with their answer checks exceed the default 120 requests a minute.
    AGENTA_REQUESTS_PER_MINUTE: '2000',
    // Three syncs open a case each, more as answer checks are added; the default is 5 an hour.
    AGENTA_NEW_CASES_PER_IP_PER_HOUR: '100',
  };
}

function run(command, args, cwd) {
  try {
    return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout: BUILD_TIMEOUT_MS });
  } catch (error) {
    const output = `${error.stdout || ''}${error.stderr || ''}`.trim().split('\n').slice(-15).join('\n');
    throw new Error(`${command} ${args[0]} failed: ${output || error.message}`);
  }
}

// Builds the committed source only, so nothing is written into the Agenta checkout.
function buildAgenta(source, work) {
  run('git', ['-C', path.resolve(source), 'archive', '--format=tar', `--output=${path.join(work, 'agenta.tar')}`,
    'HEAD', 'src/Agenta'], work);
  // A relative name: some tar builds read "C:" in a path as a remote host.
  run('tar', ['-xf', 'agenta.tar'], work);
  run('dotnet', ['publish', 'src/Agenta/Agenta.csproj', '-c', 'Release', '-o', 'out', '--disable-build-servers'], work);
  return {
    commit: run('git', ['-C', path.resolve(source), 'rev-parse', '--short', 'HEAD'], work).trim(),
    directory: path.join(work, 'out'),
  };
}

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

async function startAgenta(directory, work) {
  const baseUrl = `http://127.0.0.1:${await freePort()}`;
  const adminKey = crypto.randomBytes(32).toString('hex');
  const child = spawn('dotnet', ['Agenta.dll'], {
    cwd: directory,
    env: serverEnv(process.env, { baseUrl, adminKey, dataDir: path.join(work, 'data') }),
    stdio: 'ignore',
  });
  let failure = null;
  const exited = new Promise((resolve) => {
    child.once('exit', (code) => { failure = `exited with code ${code}`; resolve(); });
    child.once('error', (error) => { failure = error.message; resolve(); });
  });
  const stop = async () => { child.kill(); await exited; };
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!failure && Date.now() < deadline) {
    try {
      const health = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
      if (health.ok) return { baseUrl, adminKey, stop };
    } catch (_) {
      // Not listening yet; the deadline below reports a server that never does.
    }
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
  await stop();
  throw new Error(`the local Agenta did not become healthy: ${failure || 'timed out'}`);
}

// A copy of the sync inputs with one article changed, to exercise the server's update route.
function editedCopy(work, set) {
  const root = path.join(work, 'edited');
  for (const directory of ['config', set.manifest.articleDir]) {
    fs.cpSync(path.join(ROOT, directory), path.join(root, directory), { recursive: true });
  }
  fs.appendFileSync(path.join(root, set.manifest.articleDir, `${set.articles[0].stem}.md`), '\nEdited for the check.\n');
  return root;
}

// Runs the sync the way the owner would, three times: first load, unchanged repeat, one edited article.
async function verifyTenant({ baseUrl, adminKey, work, log = console.log, fetchFn = fetch }) {
  const set = sync.loadSet(ROOT);
  const total = set.articles.length;
  const client = sync.createClient({ baseUrl, adminKey, fetchFn });
  const publishedIds = async () => {
    const workspace = await client.request('/api/admin/workspace', { admin: true });
    const tenant = workspace.tenants.map((entry) => entry.tenant)
      .find((item) => item.id === set.tenant.id || item.name === set.tenant.name);
    return workspace.articles.filter((item) => item.tenantId === tenant?.id && item.published)
      .map((item) => item.id).sort().join();
  };
  let firstIds = '';
  const passes = [
    { name: 'First load', expect: `${total} created, 0 updated, 0 unchanged` },
    { name: 'Repeat sync', expect: `0 created, 0 updated, ${total} unchanged` },
    { name: 'Edited article', expect: `0 created, 1 updated, ${total - 1} unchanged`, root: editedCopy(work, set) },
  ];
  for (const { name, expect, root = ROOT } of passes) {
    log(`--- ${name} ---`);
    const lines = [];
    const code = await sync.main(['--apply'], {
      env: { AGENTA_URL: baseUrl, AGENTA_ADMIN_KEY: adminKey },
      fetchFn,
      root,
      log: (line) => { lines.push(line); log(line); },
    });
    if (code !== 0) throw new Error(`${name}: the sync exited with code ${code}`);
    if (!lines.some((line) => line.endsWith(`: ${expect}.`))) throw new Error(`${name}: expected ${expect}`);
    const ids = await publishedIds();
    const count = ids ? ids.split(',').length : 0;
    if (count !== total) throw new Error(`${name}: ${count} published tenant articles, expected ${total}`);
    if (firstIds && ids !== firstIds) throw new Error(`${name}: the published article ids changed`);
    firstIds = ids;
    log(`${name}: ${count} published articles in the tenant.`);
  }
}

async function main(argv = process.argv.slice(2), { env = process.env, log = console.log } = {}) {
  const source = argv[0] || env.AGENTA_SOURCE;
  if (!source || argv.length > 1) {
    log('ERROR: name one local checkout of the Agenta repository (argument or AGENTA_SOURCE)');
    return 2;
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-check-'));
  try {
    log('Building Agenta from the committed source...');
    const built = buildAgenta(source, work);
    const server = await startAgenta(built.directory, work);
    try {
      log(`Throwaway Agenta ${built.commit} is running on ${server.baseUrl}.`);
      await verifyTenant({ ...server, work, log });
    } finally {
      await server.stop();
    }
    log('Local check passed. The live tenant was not contacted.');
    return 0;
  } finally {
    // Retries because Windows can hold the server's files briefly after it exits.
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

if (require.main === module) {
  main().then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(`ERROR: ${error.message}`);
      process.exitCode = 1;
    },
  );
}

module.exports = { serverEnv, verifyTenant, main };

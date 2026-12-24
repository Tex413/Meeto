'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, startServer, tempDataDir } = require('./fixtures/server-harness');

// What a browser on this machine sends for a web page's request; a rebound host name shows up as Host.
const WEB_PAGE_REQUESTS = {
  'public Host (DNS rebinding)': { host: 'evil.example.com' },
  'look-alike Host': { host: 'localhost.example.com:7433' },
  'public Origin': { origin: 'https://evil.example.com' },
  'opaque Origin': { origin: 'null' },
  'cross-site fetch': { 'sec-fetch-site': 'cross-site' },
};

// Sign-in-free and session routes, JSON and not, plus a preflight and an unknown path.
const ROUTES = [
  ['GET', '/'], ['GET', '/version'], ['GET', '/auth/status'], ['POST', '/auth/register'], ['GET', '/license/status'],
  ['POST', '/license/activate'], ['GET', '/landing'], ['GET', '/reset'], ['GET', '/speech-mute.js'],
  ['GET', '/vendor/tabler-icons/tabler-icons.min.css'], ['GET', '/api/local/events'],
  ['POST', '/api/local/start-recording'], ['POST', '/api/local/stop-recording'], ['GET', '/meetings'],
  ['GET', '/meetings/export.csv'], ['GET', '/settings'], ['GET', '/documents'], ['POST', '/documents/upload'],
  ['POST', '/transcribe'], ['GET', '/admin/users'], ['OPTIONS', '/meetings'], ['GET', '/no-such-route'],
];

function startDesktop(t) {
  return startServer(t, { dataDir: tempDataDir(t), env: { DESKTOP_MODE: '1', DESKTOP_DEV: '1' } });
}

test('desktop mode refuses every route to a request that came from a web page', async t => {
  const server = await startDesktop(t);

  for (const [name, headers] of Object.entries(WEB_PAGE_REQUESTS)) {
    for (const [method, url] of ROUTES) {
      const res = await server.send(method, url, { headers });
      assert.equal(res.status, 403, `${name}: ${method} ${url}`);
      assert.equal(res.headers['access-control-allow-origin'], undefined, `${name}: ${method} ${url}`);
    }
  }
});

test('a refused upload leaves nothing behind', async t => {
  const server = await startDesktop(t);
  const body = { name: 'planted.txt', data: Buffer.from('text planted by a web page in the browser').toString('base64') };

  const refused = await server.send('POST', '/documents/upload', {
    headers: { origin: 'https://evil.example.com', 'content-type': 'text/plain' }, body,
  });

  assert.equal(refused.status, 403);
  assert.deepEqual((await server.send('GET', '/documents')).body, []);
});

// The window loads http://localhost:<port>; these are the headers Chromium sends from that page.
test('desktop mode still serves the app window', async t => {
  const server = await startDesktop(t);
  const host = `localhost:${server.port}`;
  const navigation = { host, 'sec-fetch-site': 'none' };
  const sameOrigin = { host, 'sec-fetch-site': 'same-origin' };

  const page = await server.send('GET', '/', { headers: navigation });
  assert.equal(page.status, 200);
  assert.match(page.body, /<html/i);
  for (const url of ['/speech-mute.js', '/vendor/tabler-icons/tabler-icons.min.css', '/meetings', '/documents']) {
    assert.equal((await server.send('GET', url, { headers: sameOrigin })).status, 200, url);
  }
  const posted = await server.send('POST', '/documents/search', {
    headers: { ...sameOrigin, origin: `http://${host}` }, body: { query: 'plan' },
  });
  assert.deepEqual([posted.status, posted.body], [200, { chunks: [] }]);
});

test('the MCP tools still work against a desktop server', async t => {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
  const server = await startDesktop(t);
  const client = new Client({ name: 'minutesboss-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'mcp-server.js')],
    env: { MINUTESBOSS_BASE_URL: `http://127.0.0.1:${server.port}` },
  }));
  t.after(() => client.close());

  for (const name of ['start_meeting_recording', 'stop_meeting_recording']) {
    const result = await client.callTool({ name, arguments: {} });
    assert.ok(!result.isError, result.content[0].text);
  }
});

// Hosted and Docker installs are reached by their public name and have sign-in of their own.
test('hosted mode still serves a public Host', async t => {
  const server = await startServer(t, { dataDir: tempDataDir(t) });
  const headers = { host: 'meet.example.com', origin: 'https://meet.example.com' };

  assert.equal((await server.send('GET', '/version', { headers })).status, 200);
});

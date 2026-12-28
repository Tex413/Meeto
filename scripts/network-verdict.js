'use strict';

// Judges a captured session: lists every destination the server and the browser reached for, and says what would
// break the local claim. Outside the private network only body-less reads that carry no meeting text pass.

const fs = require('node:fs');
const net = require('node:net');
const readline = require('node:readline');

const { isPrivateAddress } = require('../lm-studio');

const READ_METHODS = new Set(['GET', 'HEAD']);
const NETWORK_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:']);

const isLoopback = host => host === 'localhost' || host.endsWith('.localhost') || host === '::1'
  || (net.isIPv4(host) && host.startsWith('127.'));

// A name that was never resolved to an address counts as outside.
function scopeOf(host) {
  if (isLoopback(host)) return 'this computer';
  return isPrivateAddress(host) ? 'private network' : 'internet';
}

function plainText(text) {
  return text.replace(/\+/g, ' ').replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .toLowerCase();
}

const found = (text, canaries) => canaries.filter(canary => plainText(text).includes(canary.toLowerCase()));

function addDestination(destinations, from, host, port, method) {
  const name = `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;
  const key = `${from} ${name}`;
  if (!destinations.has(key)) {
    destinations.set(key, { from, destination: name, scope: scopeOf(host), methods: [], count: 0 });
  }
  const entry = destinations.get(key);
  entry.count += 1;
  if (method && !entry.methods.includes(method)) entry.methods.push(method);
  return entry;
}

// `events` are the lines written by network-record-preload.js.
function judgeServer(events, canaries, lmStudio, destinations, problems) {
  const connections = new Map();
  for (const event of events) {
    if (event.type === 'connect') connections.set(event.id, { ...event, chunks: [] });
    else if (event.type === 'connected') connections.get(event.id).address = event.address;
    else if (event.type === 'write') connections.get(event.id).chunks.push(Buffer.from(event.data, 'base64'));
    else if (event.type === 'udp') problems.push(`server: UDP ${event.method} to ${event.target} cannot be inspected`);
    else if (event.type === 'lookup' && found(event.host, canaries).length) {
      problems.push(`server: meeting text in a name lookup (${event.host})`);
    }
  }
  let lmStudioGotMeetingText = false;
  for (const { host, port, address, chunks } of connections.values()) {
    const text = Buffer.concat(chunks).toString('utf8');
    const scope = scopeOf(address || host);
    const entry = addDestination(destinations, 'server', host, port);
    entry.scope = scope;
    if (port === lmStudio.port && host === lmStudio.host && found(text, canaries).length) lmStudioGotMeetingText = true;
    if (scope !== 'internet' || !text) continue;
    const where = `server: ${host}:${port}`;
    const leaked = found(text, canaries);
    if (leaked.length) problems.push(`${where} was sent meeting text (${leaked.join(', ')})`);
    if (!/^(GET|HEAD) /.test(text) || /^(POST|PUT|PATCH|DELETE|CONNECT) /m.test(text)
      || /^content-length:\s*[1-9]/im.test(text)) {
      problems.push(`${where} was sent data, not only a read request`);
    }
  }
  return lmStudioGotMeetingText;
}

// A request body is logged only as the bytes its socket sent (capture mode Everything), so it is read there. A
// socket with no logged address counts as outside. A compressed body is not readable this way.
function judgeSentBytes(sockets, canaries, problems) {
  const sentOutside = [];
  for (const { address, plain, raw } of sockets.values()) {
    // On a TLS socket the raw bytes are ciphertext; the plaintext is logged separately.
    const chunks = plain.length ? plain : raw;
    if (!chunks.length || (address && scopeOf(address.host) !== 'internet')) continue;
    const to = address ? address.name : 'an unknown address';
    const text = Buffer.concat(chunks).toString('utf8');
    const meetingText = found(text, canaries);
    if (meetingText.length) {
      problems.push(`browser: bytes sent to ${to} carried meeting text (${meetingText.join(', ')})`);
    }
    sentOutside.push({ to, meetingText, text: text.replace(/[^\x20-\x7e\r\n]+/g, '.') });
  }
  return sentOutside;
}

// `netLog` is Chromium's --log-net-log file: every request of the browser, its workers and its own services.
function judgeBrowser(netLog, canaries, destinations, problems) {
  const names = new Map(Object.entries(netLog.constants.logEventTypes).map(([name, id]) => [id, name]));
  const bySource = new Map();
  const sockets = new Map();
  const socket = id => {
    if (!sockets.has(id)) sockets.set(id, { address: null, plain: [], raw: [] });
    return sockets.get(id);
  };
  for (const event of netLog.events) {
    if (!bySource.has(event.source.id)) bySource.set(event.source.id, []);
    bySource.get(event.source.id).push(event);
    // Name lookups and connections are listed too, so one made without a request is not missed.
    const type = names.get(event.type) || '';
    const { host, address, bytes } = event.params || {};
    if (bytes && type === 'SSL_SOCKET_BYTES_SENT') socket(event.source.id).plain.push(Buffer.from(bytes, 'base64'));
    if (bytes && type === 'SOCKET_BYTES_SENT') socket(event.source.id).raw.push(Buffer.from(bytes, 'base64'));
    if (type.startsWith('HOST_RESOLVER') && typeof host === 'string') {
      const url = new URL(host.includes('://') ? host : `http://${host}`);
      addDestination(destinations, 'browser (name lookup)', url.hostname.replace(/^\[|\]$/g, ''),
        url.port || (url.protocol === 'https:' ? 443 : 80));
    } else if (type === 'TCP_CONNECT_ATTEMPT' && typeof address === 'string') {
      const at = address.lastIndexOf(':');
      const connected = address.slice(0, at).replace(/^\[|\]$/g, '');
      socket(event.source.id).address = { host: connected, name: address };
      addDestination(destinations, 'browser (connection)', connected, address.slice(at + 1));
    }
  }
  let requests = 0;
  for (const events of bySource.values()) {
    for (const { params } of events) {
      if (!params?.url || !params.method) continue;
      const url = new URL(params.url);
      if (!NETWORK_SCHEMES.has(url.protocol)) continue;
      requests += 1;
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const port = url.port || (['https:', 'wss:'].includes(url.protocol) ? 443 : 80);
      const { scope } = addDestination(destinations, 'browser', host, port, params.method);
      if (scope !== 'internet') continue;
      const where = `browser: ${params.method} ${url.origin}${url.pathname}`;
      // Sizes, times and base64 bytes can spell a number such as 42000 by chance; meeting text is in the strings.
      const leaked = found(JSON.stringify(events.map(event => event.params),
        (key, value) => (key === 'bytes' || typeof value === 'number' ? undefined : value)), canaries);
      if (leaked.length) problems.push(`${where} carried meeting text (${leaked.join(', ')})`);
      if (!READ_METHODS.has(params.method) || url.protocol.startsWith('ws')) {
        problems.push(`${where} can carry data out`);
      }
    }
  }
  return { requests, sentOutside: judgeSentBytes(sockets, canaries, problems) };
}

// Reads Chromium's net log, which has one event per line, and returns null while it is still being written.
// Capture mode Everything also logs all that was received, which makes the file longer than the longest string
// Node can hold, so it is read line by line and only the bytes sent are kept.
async function readNetLogFile(file) {
  const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  let constants;
  let sent;
  const events = [];
  try {
    for await (const line of lines) {
      if (!constants) {
        ({ constants } = JSON.parse(line.replace(/,$/, '') + '}'));
        const types = constants.logEventTypes;
        sent = new Set([types.SOCKET_BYTES_SENT, types.SSL_SOCKET_BYTES_SENT]);
      } else if (line.startsWith('{')) {
        const event = JSON.parse(line.replace(/\]?,$/, ''));
        if (event.params?.bytes && !sent.has(event.type)) delete event.params.bytes;
        events.push(event);
        if (line.endsWith('],')) return { constants, events };   // the last event closes the list
      }
    }
  } catch (error) {
    if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
  } finally {
    lines.close();
  }
  return null;
}

// `canaries` are strings that occur only in the session's meeting and organisational data.
function judgeCapture({ serverEvents, netLog, canaries, lmStudio }) {
  const destinations = new Map();
  const problems = [];
  const lmStudioGotMeetingText = judgeServer(serverEvents, canaries, lmStudio, destinations, problems);
  const { requests: browserRequests, sentOutside } = judgeBrowser(netLog, canaries, destinations, problems);
  // A capture that missed the traffic it must contain proves nothing by being quiet elsewhere.
  if (!lmStudioGotMeetingText) problems.push('the capture did not see meeting text go to LM Studio');
  if (!browserRequests) problems.push('the capture holds no browser requests');
  return {
    destinations: [...destinations.values()].sort((a, b) => a.from.localeCompare(b.from)
      || a.destination.localeCompare(b.destination)),
    problems: [...new Set(problems)],
    sentOutside,
  };
}

module.exports = { judgeCapture, readNetLogFile };

'use strict';

// Judges a captured session: lists every destination the server and the browser reached for, and says what would
// break the local claim. Outside the private network only body-less reads that carry no meeting text pass.

const net = require('node:net');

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

// The text values of a log entry. Its numbers are the browser's own counts and times, which can equal a figure
// from the meeting by chance.
function textsIn(value) {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];
}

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

// `netLog` is Chromium's --log-net-log file: every request of the browser, its workers and its own services.
function judgeBrowser(netLog, canaries, destinations, problems) {
  const names = new Map(Object.entries(netLog.constants.logEventTypes).map(([name, id]) => [id, name]));
  const bySource = new Map();
  for (const event of netLog.events) {
    if (!bySource.has(event.source.id)) bySource.set(event.source.id, []);
    bySource.get(event.source.id).push(event);
    // Name lookups and connections are listed too, so one made without a request is not missed.
    const type = names.get(event.type) || '';
    const { host, address } = event.params || {};
    if (type.startsWith('HOST_RESOLVER') && typeof host === 'string') {
      const url = new URL(host.includes('://') ? host : `http://${host}`);
      addDestination(destinations, 'browser (name lookup)', url.hostname.replace(/^\[|\]$/g, ''),
        url.port || (url.protocol === 'https:' ? 443 : 80));
    } else if (type === 'TCP_CONNECT_ATTEMPT' && typeof address === 'string') {
      const at = address.lastIndexOf(':');
      addDestination(destinations, 'browser (connection)', address.slice(0, at).replace(/^\[|\]$/g, ''),
        address.slice(at + 1));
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
      const leaked = found(textsIn(events.map(event => event.params)).join('\n'), canaries);
      if (leaked.length) problems.push(`${where} carried meeting text (${leaked.join(', ')})`);
      if (!READ_METHODS.has(params.method) || url.protocol.startsWith('ws')) {
        problems.push(`${where} can carry data out`);
      }
    }
  }
  return requests;
}

// `canaries` are strings that occur only in the session's meeting and organisational data.
function judgeCapture({ serverEvents, netLog, canaries, lmStudio }) {
  const destinations = new Map();
  const problems = [];
  const lmStudioGotMeetingText = judgeServer(serverEvents, canaries, lmStudio, destinations, problems);
  const browserRequests = judgeBrowser(netLog, canaries, destinations, problems);
  // A capture that missed the traffic it must contain proves nothing by being quiet elsewhere.
  if (!lmStudioGotMeetingText) problems.push('the capture did not see meeting text go to LM Studio');
  if (!browserRequests) problems.push('the capture holds no browser requests');
  return {
    destinations: [...destinations.values()].sort((a, b) => a.from.localeCompare(b.from)
      || a.destination.localeCompare(b.destination)),
    problems: [...new Set(problems)],
  };
}

module.exports = { judgeCapture };

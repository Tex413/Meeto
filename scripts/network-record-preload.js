'use strict';

// Preloaded into server.js with --require, and inherited by its worker threads. Records, and never blocks,
// every TCP connection, name lookup and UDP send Node makes, as JSON lines in MEETEOR_NETWORK_LOG, with what
// is written on each connection: for HTTPS that is the text before encryption. The log therefore holds meeting
// text, so use it with invented data only. Native add-ons that open their own sockets and child processes are
// not seen.

const dgram = require('node:dgram');
const dns = require('node:dns');
const fs = require('node:fs');
const net = require('node:net');
const { threadId } = require('node:worker_threads');

const LOG = process.env.MEETEOR_NETWORK_LOG;

function record(entry) {
  fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
}

function install() {
  let nextId = 0;
  const connections = new WeakMap();
  // Shows which threads were recorded: a capture without the inference worker missed its model downloads.
  record({ type: 'thread', id: threadId });

  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    // net.connect passes its arguments already normalized, as one array.
    const [first, second] = Array.isArray(args[0]) ? args[0] : args;
    const options = typeof first === 'object' ? first : { port: first, host: second };
    if (!options.path) {
      const id = `${process.pid}.${threadId}.${++nextId}`;
      connections.set(this, id);
      record({ type: 'connect', id, host: options.host || 'localhost', port: Number(options.port) });
      this.once('connect', () => record({ type: 'connected', id, address: this.remoteAddress }));
    }
    return realConnect.apply(this, args);
  };

  const realWrite = net.Socket.prototype.write;
  net.Socket.prototype.write = function (chunk, encoding, callback) {
    const id = connections.get(this);
    if (id && chunk) {
      const data = Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined);
      record({ type: 'write', id, data: data.toString('base64') });
    }
    return realWrite.call(this, chunk, encoding, callback);
  };

  const realLookup = dns.lookup;
  dns.lookup = function (hostname, ...rest) {
    record({ type: 'lookup', host: hostname });
    return realLookup.call(this, hostname, ...rest);
  };

  for (const method of ['connect', 'send']) {
    const real = dgram.Socket.prototype[method];
    dgram.Socket.prototype[method] = function (...args) {
      record({ type: 'udp', method, target: args.filter(a => ['string', 'number'].includes(typeof a)).join(' ') });
      return real.apply(this, args);
    };
  }
}

// Electron's worker threads do not inherit its -r preload, as Node's do, so each one is given it.
function preloadWorkers() {
  const workerThreads = require('node:worker_threads');
  workerThreads.Worker = class extends workerThreads.Worker {
    constructor(file, options = {}) {
      super(file, { ...options, execArgv: [...(options.execArgv || process.execArgv), '--require', __filename] });
    }
  };
}

if (LOG) {
  install();
  if (process.versions.electron) preloadWorkers();
}

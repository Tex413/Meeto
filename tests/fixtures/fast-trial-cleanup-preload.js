'use strict';

// Preloaded into a real server.js child process: runs the hourly trial cleanup job as soon as the
// server is listening (the database is ready by then) instead of an hour later.
const http = require('node:http');

const realSetInterval = global.setInterval;
const realListen = http.Server.prototype.listen;
let cleanup = null;

global.setInterval = (callback, delay, ...args) => {
  if (callback.name === 'cleanupExpiredTrials') cleanup = callback;
  return realSetInterval(callback, delay, ...args);
};

http.Server.prototype.listen = function listen(...args) {
  this.once('listening', () => setImmediate(() => {
    if (!cleanup) return;
    cleanup();
    console.log('test: trial cleanup ran');
  }));
  return realListen.apply(this, args);
};

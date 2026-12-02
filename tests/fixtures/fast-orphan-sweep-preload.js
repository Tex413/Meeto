'use strict';

// Preloaded into a real server.js child process: runs the hourly orphan sweep every few milliseconds,
// so a test can watch it work while requests are in flight.
const realSetInterval = global.setInterval;

global.setInterval = (callback, delay, ...args) => {
  if (callback.name !== 'runOrphanSweep') return realSetInterval(callback, delay, ...args);
  return realSetInterval(() => {
    callback();
    console.log('test: orphan sweep ran');
  }, 25);
};

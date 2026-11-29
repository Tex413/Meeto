'use strict';

// Preloaded into a real server.js child process: runs the hourly trial cleanup job shortly after
// start instead of an hour later. Every other timer keeps its own delay.
const realSetInterval = global.setInterval;

global.setInterval = (callback, delay, ...args) => {
  if (callback.name !== 'cleanupExpiredTrials') return realSetInterval(callback, delay, ...args);
  return setTimeout(() => {
    callback();
    console.log('test: trial cleanup ran');
  }, 50);
};

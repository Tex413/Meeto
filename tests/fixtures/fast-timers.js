'use strict';

// Preloaded into a real server.js child process: its delayed start-up and periodic jobs run at once.
for (const name of ['setTimeout', 'setInterval']) {
  const real = global[name];
  global[name] = (fn, ms, ...args) => real(fn, ms >= 30_000 ? 50 : ms, ...args);
}

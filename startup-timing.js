'use strict';

// Records how long each start-up step of the desktop app took, so a slow start on a customer's PC can be placed:
// before the app's own code ran, while loading the server, or while Electron opened the window.

const fs = require('node:fs');
const path = require('node:path');

const TICK_MS = 1000;
const STALL_MS = 3000;
const WATCH_MS = 10 * 60 * 1000;

// startedAt is when the process was created (ms since the epoch), so the first mark includes the time to load.
function createStartupTimer({ file, startedAt, now = Date.now }) {
  function mark(step) {
    const at = now();
    const line = `${new Date(at).toISOString()} Startup: ${step} at ${((at - startedAt) / 1000).toFixed(1)}s\n`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, line);
    } catch (e) {
      console.error('Could not write the start-up timing:', e.code || e.message);
    }
  }

  // A late tick means the main process was blocked: neither the window nor the local server could answer.
  // Returns the function that stops watching.
  function watchStalls() {
    let last = now();
    const stopAt = last + WATCH_MS;
    const timer = setInterval(() => {
      const at = now();
      if (at - last >= STALL_MS) mark(`main process was blocked for ${((at - last) / 1000).toFixed(1)}s, seen`);
      last = at;
      if (at >= stopAt) clearInterval(timer);
    }, TICK_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { mark, watchStalls };
}

module.exports = { createStartupTimer };

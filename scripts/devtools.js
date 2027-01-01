'use strict';

// Drives an installed Chromium-based browser, headless, over the DevTools protocol using Node's built-in
// WebSocket. EDGE_PATH points at a browser other than the default: Edge on Windows, Chromium elsewhere.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const EDGE_PATH = process.env.EDGE_PATH || (process.platform === 'win32'
  ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  : '/usr/bin/chromium');

async function until(check, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out waiting for ' + label);
}

async function connect(url, replyTimeoutMs) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('DevTools connection failed'));
  });
  const waiting = new Map();
  const listeners = new Map();
  let nextId = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      (listeners.get(message.method) || []).forEach(listener => listener(message.params));
      return;
    }
    const { resolve, reject, method } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(new Error(`${method}: ${message.error.message}`));
    else resolve(message.result);
  };
  return {
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`DevTools timeout: ${method}`)), replyTimeoutMs);
        waiting.set(id, {
          method,
          resolve: value => { clearTimeout(timer); resolve(value); },
          reject: error => { clearTimeout(timer); reject(error); },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, listener) { listeners.set(method, [...(listeners.get(method) || []), listener]); },
    close: () => socket.close(),
  };
}

// Starts a throwaway-profile browser and connects to its first page. `args` are added to the defaults.
// A page busy on its main thread answers late, so a caller expecting that raises replyTimeoutMs.
<<<<<<< HEAD
async function startBrowser(cleanups, args, { replyTimeoutMs = 30_000 } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minutesboss-ui-profile-'));
  const browser = spawn(EDGE_PATH, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required', '--disable-background-networking', ...args, 'about:blank',
  ], { stdio: 'ignore' });
=======
// `desktop` ({ executable, args, env, url }) starts an Electron app instead and connects to the window it loads
// from `url`; none of the headless browser's switches are given to it, so it behaves as built.
async function startBrowser(cleanups, args, { replyTimeoutMs = 30_000, desktop } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meeteor-ui-profile-'));
  const media = [
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
  ];
  const browser = spawn(desktop ? desktop.executable : EDGE_PATH, desktop
    ? [...desktop.args, ...media, ...args]
    : ['--headless=new', '--no-first-run', ...media, '--disable-background-networking', ...args, 'about:blank'],
  { stdio: 'ignore', env: desktop?.env });
>>>>>>> softboss/work
  const exited = new Promise(resolve => {
    browser.on('exit', resolve);
    browser.on('error', error => { console.error('FAIL  the browser did not start: ' + error.message); resolve(); });
  });
  cleanups.push(async () => {
    browser.kill();
    await exited;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0],
    'the browser to start');
  // A desktop app opens its window some time after the port, and may open DevTools windows beside it.
  const page = await until(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return targets.find(target => target.type === 'page' && (!desktop || target.url.startsWith(desktop.url)));
  }, 'the page', desktop ? 120_000 : 20_000);
  return connect(page.webSocketDebuggerUrl, replyTimeoutMs);
}

// Evaluates in the page and clicks the way a person does.
function createDriver(devtools) {
  async function evaluate(expression) {
    const { result, exceptionDetails } = await devtools.send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  }

  const waitFor = (expression, label, timeoutMs) => until(() => evaluate(expression), label || expression, timeoutMs);

  async function clickSelector(selector) {
    const element = `document.querySelector(${JSON.stringify(selector)})`;
    const point = await waitFor(`(() => {
      const el = ${element};
      if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      return box.width && el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`, `a clickable ${selector}`).catch(async error => {
      // Say what is in the way: a covered or off-screen control is a fault a person would hit too.
      throw new Error(error.message + ' ' + await evaluate(`(() => {
        const el = ${element};
        const box = el.getBoundingClientRect();
        const over = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return JSON.stringify({ disabled: el.disabled, top: box.top, bottom: box.bottom, window: innerHeight,
          covering: over && (over.id || over.parentElement.id || over.className || over.tagName) });
      })()`));
    });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await devtools.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }

  const click = id => clickSelector('#' + id);

  return { evaluate, waitFor, click, clickSelector };
}

<<<<<<< HEAD
module.exports = { until, connect, startBrowser, createDriver };
=======
module.exports = { EDGE_PATH, until, startBrowser, createDriver };
>>>>>>> softboss/work

const { app, BrowserWindow, dialog, session, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { carryOverData } = require('./data-carry-over.js');

// Start-up trace: one line per stage with the seconds since the process began, so a slow start can be
// placed (before our code, before Electron is ready, or in the local server). Kept small: it restarts each run.
const TRACE_FILE = path.join(app.getPath('userData'), 'startup.log');
let traceStarted = false;
function trace(stage) {
  try {
    fs.mkdirSync(path.dirname(TRACE_FILE), { recursive: true });
    const line = `${new Date().toISOString()} +${process.uptime().toFixed(1)}s ${stage}\n`;
    if (traceStarted) fs.appendFileSync(TRACE_FILE, line); else fs.writeFileSync(TRACE_FILE, line);
    traceStarted = true;
  } catch (_) { /* a trace must never stop the app */ }
}
trace('main script running');

// Configure the embedded server for desktop mode BEFORE requiring it:
//  - single local user, no login (DESKTOP_MODE)
//  - data (SQLite, models, docs, logs) under the user's app-data dir so it
//    persists across updates and never writes into the install directory.
process.env.DESKTOP_MODE = '1';
// In an unpackaged dev build, relax license gates so the app is testable
// without an active license.key. Packaged (production) builds stay gated.
if (!app.isPackaged) process.env.DESKTOP_DEV = '1';
process.env.DATA_DIR = path.join(app.getPath('userData'), 'data');
// The speech and search models shipped with the installer (resources\models).
if (app.isPackaged && process.resourcesPath) process.env.MINUTESBOSS_BUNDLED_MODELS = path.join(process.resourcesPath, 'models');
try {
  trace('earlier data folder: ' + carryOverData({ appDataDir: app.getPath('appData'), dataDir: process.env.DATA_DIR }));
} catch (error) { trace('earlier data folder not copied: ' + (error.code || error.name)); }
// Use a dedicated port so the desktop app never collides with the hosted
// demo (which occupies 7432 via Docker on the dev machine).
process.env.PORT = process.env.PORT || '7433';

const PORT = parseInt(process.env.PORT);

let mainWindow;

function describeStartError(error) {
  if (error.code !== 'EADDRINUSE') return `The local server could not start (${error.code || error.name}).`;
  return `MinutesBoss could not start because port ${PORT} is already in use. `
    + 'Close the program using that port, then open MinutesBoss again.';
}

async function openMainWindow(serverStarted) {
  // Grant microphone (and camera) permission to the renderer
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['media', 'microphone', 'camera', 'audioCapture'].includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    return ['media', 'microphone', 'camera', 'audioCapture'].includes(permission);
  });

  // A/V recording: satisfy navigator.mediaDevices.getDisplayMedia() in the
  // renderer. We grab the primary screen and request 'loopback' so Windows
  // system audio (the other participants on the call) is captured too.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then(sources => {
      callback(sources.length ? { video: sources[0], audio: 'loopback' } : {});
    }).catch(() => callback({}));
  }, { useSystemPicker: false });

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'MinutesBoss',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    // MINUTESBOSS_HIDDEN=1 starts without showing the window: for automated start checks only.
    show: process.env.MINUTESBOSS_HIDDEN !== '1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged
    }
  });

  mainWindow.setMenuBarVisibility(false);
  trace('window created');
  const startError = await serverStarted;
  trace(startError ? 'local server failed: ' + (startError.code || startError.name) : 'local server answering');
  if (startError) {
    dialog.showErrorBox('MinutesBoss', describeStartError(startError));
    app.quit();
    return;
  }
  mainWindow.webContents.once('did-finish-load', () => trace('first page shown'));
  mainWindow.loadURL(`http://localhost:${PORT}`);
  if (!app.isPackaged) mainWindow.webContents.openDevTools({ mode: 'detach' });
}

function startDesktopApp() {
  // The server listens on IPv4 loopback only. Without this the window tries [::1] first, where any other
  // program could answer and be given the microphone. The origin stays localhost, so saved settings survive.
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP localhost 127.0.0.1');
  // Required only now, so a second launch never opens the database. Handled at once, before Electron is ready.
  const serverStarted = require('./server').serverReady.then(() => null, error => error);
  trace('server code loaded');

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.whenReady().then(() => { trace('Electron ready'); return openMainWindow(serverStarted); });
}

// A busy port is never cleared by killing its owner, which may be another program or this app mid-meeting.
if (app.requestSingleInstanceLock()) startDesktopApp();
else app.quit();

const { app, BrowserWindow, dialog, session, desktopCapturer } = require('electron');
const path = require('path');

// Configure the embedded server for desktop mode BEFORE requiring it:
//  - single local user, no login (DESKTOP_MODE)
//  - data (SQLite, models, docs, logs) under the user's app-data dir so it
//    persists across updates and never writes into the install directory.
process.env.DESKTOP_MODE = '1';
// In an unpackaged dev build, relax license gates so the app is testable
// without an active license.key. Packaged (production) builds stay gated.
if (!app.isPackaged) process.env.DESKTOP_DEV = '1';
process.env.DATA_DIR = path.join(app.getPath('userData'), 'data');
// Use a dedicated port so the desktop app never collides with the hosted
// demo (which occupies 7432 via Docker on the dev machine).
process.env.PORT = process.env.PORT || '7433';

const PORT = parseInt(process.env.PORT);

let mainWindow;

function describeStartError(error) {
  if (error.code !== 'EADDRINUSE') return `The local server could not start (${error.code || error.name}).`;
  return `Meeteor could not start because port ${PORT} is already in use. `
    + 'Close the program using that port, then open Meeteor again.';
}

async function openMainWindow(serverStarted, timing) {
  timing.mark('Electron ready');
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
    title: 'Meeteor',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  timing.mark('window created');
  const startError = await serverStarted;
  if (startError) {
    dialog.showErrorBox('Meeteor', describeStartError(startError));
    app.quit();
    return;
  }
  timing.mark('local server ready');
  mainWindow.webContents.once('did-finish-load', () => timing.mark('page loaded'));
  mainWindow.loadURL(`http://localhost:${PORT}`);
  if (!app.isPackaged) mainWindow.webContents.openDevTools({ mode: 'detach' });
}

function startDesktopApp() {
  // Electron knows when the process was created; plain Node, as in the tests, only how long it has run.
  const startedAt = process.getCreationTime?.() ?? Date.now() - process.uptime() * 1000;
  const timing = createStartupTimer({ file: path.join(process.env.DATA_DIR, 'meetintel.log'), startedAt });
  timing.mark('app code running');
  timing.watchStalls();
  // The server listens on IPv4 loopback only. Without this the window tries [::1] first, where any other
  // program could answer and be given the microphone. The origin stays localhost, so saved settings survive.
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP localhost 127.0.0.1');
  // Required only now, so a second launch never opens the database. Handled at once, before Electron is ready.
  const serverStarted = require('./server').serverReady.then(() => null, error => error);
  timing.mark('server code loaded');

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.whenReady().then(() => openMainWindow(serverStarted, timing));
}

// A busy port is never cleared by killing its owner, which may be another program or this app mid-meeting.
if (app.requestSingleInstanceLock()) startDesktopApp();
else app.quit();

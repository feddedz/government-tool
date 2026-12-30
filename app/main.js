import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell, utilityProcess } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKeyStore } from './keys.mjs';

const TITLE = '/government only';
const here = path.dirname(fileURLToPath(import.meta.url));
const engineDir = app.isPackaged
  ? path.join(process.resourcesPath, 'engine')
  : path.join(here, '..', 'build', 'engine');

let window, server, origin, keyStore;
let quitting = false;

/** Start the local server in its own process and learn its address. */
function startServer() {
  const dataDir = path.join(app.getPath('userData'), 'engine-data');
  mkdirSync(dataDir, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(here, 'server', 'child.mjs'), [], {
      // The engine keeps its caches below its working directory.
      cwd: dataDir,
      env: { ...process.env, ...keyStore.all(), ENGINE_DIR: engineDir, DATA_DIR: dataDir },
      serviceName: 'government only server',
    });
    server = child;
    child.once('message', ({ url, error }) => (url ? resolve(url) : reject(new Error(error))));
    child.once('exit', (code) => {
      reject(new Error(`The local server stopped (code ${code}).`));
      if (child !== server || quitting || !origin) return;
      dialog.showErrorBox(TITLE, 'The local server stopped. Close the app and open it again.');
    });
  });
}

async function openApp() {
  origin = await startServer();
  await window.loadURL(`${origin}/gov/`);
}

const isAppPage = (url) => URL.canParse(url) && new URL(url).origin === origin;

function createWindow() {
  window = new BrowserWindow({
    title: TITLE,
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#11150f',
    webPreferences: { preload: path.join(here, 'preload.cjs') },
  });
  window.on('page-title-updated', (event) => event.preventDefault());
  // Everything outside this app opens in the person's own browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (URL.canParse(url) && ['https:', 'http:'].includes(new URL(url).protocol)) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => { if (!isAppPage(event.url)) event.preventDefault(); });
}

function fromApp(event) {
  // The globe and Google Maps run in subframes and may not touch the keys.
  return event.senderFrame === window.webContents.mainFrame && isAppPage(event.senderFrame.url);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(main).catch(fail);
}

async function main() {
  Menu.setApplicationMenu(null);
  keyStore = createKeyStore(path.join(app.getPath('userData'), 'keys.bin'), safeStorage);

  const allowed = new Set(['media', 'fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'usb', 'geolocation']);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, respond, details) =>
    respond(allowed.has(permission) && isAppPage(details.requestingUrl)));

  ipcMain.handle('keys:saved', (event) => (fromApp(event) ? keyStore.saved() : {}));
  ipcMain.handle('keys:save', async (event, values) => {
    if (!fromApp(event)) throw new Error('Refused');
    keyStore.save(values);
    const old = server;
    origin = undefined;
    old.once('exit', () => openApp().catch(fail));
    old.kill();
  });

  createWindow();
  await openApp();
}

function fail(error) {
  console.error(error);
  dialog.showErrorBox(TITLE, `The app could not start.\n\n${error.message}`);
  app.exit(1);
}

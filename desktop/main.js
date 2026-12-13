'use strict';
// Linger desktop: main process. Security model, in short:
//  * The UI is bundled with the app and served from a private app:// scheme. It cannot reach the network at all (requests are blocked).
//  * The UI has no Node access (sandbox + contextIsolation). It talks to this process through a small, validated IPC surface.
//  * Every IPC message must come from the app's own main frame; payloads are validated; nothing is ever run through a shell.
//  * Your Linger cloud account opens in a SEPARATE window with no bridge and its own storage, locked to your site's origin.
const { app, BrowserWindow, ipcMain, protocol, net, session, shell, dialog, safeStorage, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const v = require('./src/validate');
const shellsMod = require('./src/shells');
const { openStore } = require('./src/store');
const { createHost } = require('./src/ptyhost');

const ORIGIN = 'app://linger';
const UI_ROOT = path.join(__dirname, 'ui');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.enableSandbox();
if (!app.requestSingleInstanceLock()) app.quit();

let win = null, cloudWin = null, host = null, store = null;
const shells = []; let bins = {};

const reply = (fn) => async (...a) => { try { return { ok: true, ...(await fn(...a)) }; } catch (e) { return { ok: false, error: e instanceof v.Invalid ? e.message : 'something went wrong' }; } };

// IPC is accepted only from the main frame of our own window, loaded from our own origin.
function trusted(e) {
  try { return !!win && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame && new URL(e.senderFrame.url).origin === ORIGIN; } catch { return false; }
}
const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => (trusted(e) ? reply(fn)(...a) : { ok: false, error: 'not allowed' }));
const on = (ch, fn) => ipcMain.on(ch, (e, ...a) => { if (!trusted(e)) return; try { fn(...a); } catch { /* invalid input from the UI is ignored */ } });
const toUi = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };

// Rate limit session creation so a misbehaving UI cannot fork-bomb the machine.
const recent = []; const allowOpen = () => { const t = Date.now(); while (recent.length && t - recent[0] > 5000) recent.shift(); if (recent.length >= 12) throw new v.Invalid('slow down: too many sessions opened at once'); recent.push(t); };

function wireIpc() {
  handle('app:info', async () => ({ platform: process.platform, version: app.getVersion(), shells: shells.map(({ id, label }) => ({ id, label })), hosts: store.list(), cloudUrl: store.settings().cloudUrl, sshFound: !!bins.ssh, keystore: safeStorage.isEncryptionAvailable() }));
  handle('session:shell', async (id, size) => { allowOpen(); return host.openShell(id, size || {}); });
  handle('session:host', async (id, size) => { allowOpen(); return host.openHost(id, size || {}); });
  on('session:write', (id, d) => host.write(id, d)); on('session:resize', (id, c, r) => host.resize(id, c, r));
  on('session:ack', (id, n) => host.ack(id, n)); on('session:kill', (id) => host.kill(id));

  // Key handling happens here. The UI says "generate" or "choose a file"; it never sends key material or a path.
  async function keyFor(mode, name) {
    mode = v.keyMode(mode);
    if (mode === 'generated') { const k = await host.generateKey(name); return { mode, ...k }; }
    if (mode === 'file') {
      const r = await dialog.showOpenDialog(win, { title: 'Choose your private key file', properties: ['openFile', 'showHiddenFiles'], defaultPath: path.join(require('node:os').homedir(), '.ssh') });
      if (r.canceled || !r.filePaths[0]) throw new v.Invalid('no key file chosen');
      const p = r.filePaths[0]; const head = fs.readFileSync(p, { encoding: 'utf8', flag: 'r' }).slice(0, 80);
      if (!/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(head)) throw new v.Invalid('that file does not look like a private key');
      return { mode, path: p };
    }
    return { mode: 'none' };
  }
  handle('hosts:add', async (profile, keyMode) => { const o = v.hostProfile(profile || {}); const key = await keyFor(keyMode, o.name); return { host: store.add(o, key) }; });
  handle('hosts:update', async (id, profile, keyMode) => { const o = v.hostProfile(profile || {}, { partial: true }); const key = keyMode && keyMode !== 'keep' ? await keyFor(keyMode, o.name || 'host') : null; return { host: store.update(v.id(id), o, key) }; });
  handle('hosts:remove', async (id) => ({ removed: store.remove(v.id(id)) }));
  handle('hosts:forget', async (id) => { const h = store.get(v.id(id)); if (!h) throw new v.Invalid('host not found'); return { removed: await host.forgetHostKey(h) }; });
  handle('cloud:set', async (url) => ({ cloudUrl: store.setCloudUrl(url) }));
  handle('cloud:open', async () => { const url = store.settings().cloudUrl; if (!url) throw new v.Invalid('set your Linger address first'); openCloud(url); return {}; });
}

// ---- windows
function lockNavigation(wc, allowOrigin) {
  wc.on('will-navigate', (e, url) => { if (new URL(url).origin !== allowOrigin) { e.preventDefault(); externalHttps(url); } });
  wc.on('will-redirect', (e, url) => { if (new URL(url).origin !== allowOrigin) e.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => { externalHttps(url); return { action: 'deny' }; });
}
function externalHttps(url) { try { const u = new URL(url); if (u.protocol === 'https:' && !u.username && !u.password) shell.openExternal(u.href); } catch { /* ignore */ } }

function createMain() {
  const ses = session.fromPartition('linger-ui'); // in-memory, separate from everything else
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['clipboard-sanitized-write', 'clipboard-read'].includes(perm) && wc === win?.webContents));
  ses.setPermissionCheckHandler((wc, perm) => ['clipboard-sanitized-write', 'clipboard-read'].includes(perm));
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(app|devtools|data|blob):/i.test(d.url) })); // the UI process has no internet access
  ses.protocol.handle('app', async (req) => {
    if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
    const u = new URL(req.url); let rel = decodeURIComponent(u.pathname); if (rel === '/' || rel === '') rel = '/desktop.html';
    const full = path.normalize(path.join(UI_ROOT, rel));
    if (!full.startsWith(UI_ROOT + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return new Response('Not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(full).href);
    return new Response(r.body, { status: 200, headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
  });
  win = new BrowserWindow({
    width: 1200, height: 780, minWidth: 560, minHeight: 360, backgroundColor: '#f3f7fd', title: 'Linger', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, webviewTag: false, spellcheck: false, allowRunningInsecureContent: false, navigateOnDragDrop: false, devTools: !app.isPackaged, safeDialogs: true },
  });
  lockNavigation(win.webContents, ORIGIN);
  win.once('ready-to-show', () => win.show());
  win.on('close', (e) => { if (host?.count() > 0 && !win.forceClose) { const n = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Keep open', 'Close and end sessions'], defaultId: 0, cancelId: 0, message: `${host.count()} terminal session${host.count() === 1 ? ' is' : 's are'} still running.`, detail: 'Closing Linger ends local shells and direct SSH sessions.' }); if (n === 0) e.preventDefault(); else win.forceClose = true; } });
  win.on('closed', () => { host?.killAll(); win = null; cloudWin?.close(); });
  win.loadURL(ORIGIN + '/');
}

function openCloud(url) {
  if (cloudWin && !cloudWin.isDestroyed()) { cloudWin.focus(); return; }
  const origin = new URL(url).origin; const ses = session.fromPartition('persist:linger-cloud');
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['clipboard-sanitized-write', 'notifications'].includes(perm)));
  ses.setPermissionCheckHandler((wc, perm) => ['clipboard-sanitized-write', 'notifications'].includes(perm));
  cloudWin = new BrowserWindow({ width: 1200, height: 780, title: 'Linger Cloud', backgroundColor: '#f3f7fd', webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, webviewTag: false, spellcheck: false, devTools: !app.isPackaged } }); // no preload: this page gets no access to the computer
  lockNavigation(cloudWin.webContents, origin);
  cloudWin.on('closed', () => { cloudWin = null; });
  cloudWin.loadURL(url);
}

// Applies to every web contents ever created, including ones we do not know about.
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.on('select-bluetooth-device', (e) => e.preventDefault());
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(process.platform === 'darwin' ? [{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }] : [{ role: 'editMenu' }, { role: 'windowMenu' }]));
  bins = shellsMod.sshBinary(); shells.push(...shellsMod.detect());
  store = openStore(path.join(app.getPath('userData'), 'data'), safeStorage);
  host = createHost({ shells, bins, store, safe: safeStorage, send: toUi, dataDir: path.join(app.getPath('userData'), 'data') });
  wireIpc(); createMain();
  app.on('activate', () => { if (!win) createMain(); });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { host?.killAll(); app.quit(); });
app.on('before-quit', () => host?.killAll());

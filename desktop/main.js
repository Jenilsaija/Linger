'use strict';
// Linger desktop: main process. Security model, in short:
//  * The UI is bundled with the app and served from a private app:// scheme. It cannot reach the network at all (requests are blocked).
//  * The UI has no Node access (sandbox + contextIsolation). It talks to this process through a small, validated IPC surface.
//  * Every IPC message must come from the app's own main frame; payloads are validated; nothing is ever run through a shell.
//  * The Linger website opens in a SEPARATE window with no bridge and its own storage, locked to your site's origin.
//  * Cloud sessions and "My computers" are handled here (src/cloud.js); the UI only gets session ids and text. New devices are approved
//    in a native dialog, never by the UI, and never by the server.
const { app, BrowserWindow, ipcMain, protocol, net, session, shell, dialog, safeStorage: systemKeystore, Menu, Tray, Notification, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const v = require('./src/validate');
const shellsMod = require('./src/shells');
const { openStore } = require('./src/store');
const { createHost } = require('./src/ptyhost');
const { createCloud } = require('./src/cloud');
const { createRdp } = require('./src/rdp');
const { createUpdates } = require('./src/updates');

const ORIGIN = 'app://linger';
const UI_ROOT = path.join(__dirname, 'ui');
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' data: ws://127.0.0.1:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.enableSandbox();
// `--self-test` checks an installed copy: the window loads and a real shell answers. It uses an empty profile and exits with 0 or 1.
const SELF_TEST = process.argv.includes('--self-test');
// The self-test stores no keys and must run unattended: asking macOS for the keychain can open a permission window and wait for an answer.
const safeStorage = SELF_TEST ? { isEncryptionAvailable: () => false } : systemKeystore;
if (SELF_TEST) app.commandLine.appendSwitch('use-mock-keychain');
if (SELF_TEST) app.setPath('userData', fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'linger-test-')));
if (!app.requestSingleInstanceLock()) app.quit();

let win = null, cloudWin = null, host = null, store = null, cloud = null, rdp = null, updates = null, tray = null, quitting = false;
const shells = []; let bins = {};

const reply = (fn) => async (...a) => { try { return { ok: true, ...(await fn(...a)) }; } catch (e) { return { ok: false, error: e instanceof v.Invalid ? e.message : 'something went wrong' }; } };

// IPC is accepted only from the main frame of our own window, loaded from our own origin.
function trusted(e) {
  try { return !!win && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame && v.originOf(e.senderFrame.url) === ORIGIN; } catch { return false; }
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
  // A session lives either on this computer (host) or somewhere else (cloud); ids never overlap.
  const far = (id) => cloud.session(v.id(id));
  on('session:write', (id, d) => (far(id) ? far(id).write(v.input(d)) : host.write(id, d))); on('session:resize', (id, c, r) => { const z = v.size(c, r); if (far(id)) far(id).resize(z.cols, z.rows); else host.resize(id, c, r); });
  on('session:ack', (id, n) => (far(id) ? far(id).ack(Math.max(0, Math.min(Number(n) || 0, 1 << 24))) : host.ack(id, n))); on('session:kill', (id) => (far(id) ? far(id).kill() : host.kill(id))); on('session:leave', (id) => far(id)?.leave());
  handle('session:list', async () => ({ sessions: host.sessions() }));
  handle('session:adopt', async (id) => host.adopt(id));

  handle('account:status', async () => ({ account: cloud.status() }));
  handle('account:login', async (f) => { await cloud.login(f || {}); return { account: cloud.status() }; });
  handle('account:logout', async () => { await cloud.logout(); return {}; });
  handle('share:set', async (enable) => { if (enable === true) { const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Turn on'], defaultId: 0, cancelId: 0, message: 'Let your other devices use the terminals on this computer?', detail: 'A device you approve can run any command as you, on this computer. You approve each device here by comparing a code. You can turn this off at any time.' }); if (r.response !== 1) return { account: cloud.status() }; } await cloud.setSharing(enable === true); updateTray(); return { account: cloud.status() }; });
  handle('share:forget', async (ref) => { cloud.forget(String(ref)); return { account: cloud.status() }; });
  handle('share:disconnect', async () => { cloud.disconnectAll(); return {}; });
  handle('cloud:list', async () => cloud.list());
  handle('cloud:host', async (id) => { allowOpen(); return cloud.openHost(id); });
  handle('cloud:pane', async (id) => { allowOpen(); return cloud.openPane(id); });
  handle('computer:info', async (id, name) => cloud.computer(id, name));
  handle('computer:open', async (id, what, ref, size) => { allowOpen(); return cloud.openRemote(id, what === 'attach' ? 'attach' : 'open', String(ref), size || {}); });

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
  handle('hosts:add', async (profile, keyMode) => { const o = v.hostProfile(profile || {}); const key = await keyFor(o.proto === 'rdp' ? 'none' : keyMode, o.name); return { host: store.add(o, key) }; });
  handle('hosts:update', async (id, profile, keyMode) => { const old = store.get(v.id(id)); if (!old) throw new v.Invalid('host not found'); const o = v.hostProfile(profile || {}, { partial: true, proto: old.proto }); const key = old.proto !== 'rdp' && keyMode && keyMode !== 'keep' ? await keyFor(keyMode, o.name || 'host') : null; return { host: store.update(v.id(id), o, key) }; });
  handle('hosts:remove', async (id) => ({ removed: store.remove(v.id(id)) }));
  handle('hosts:forget', async (id) => { const h = store.get(v.id(id)); if (!h) throw new v.Invalid('host not found'); if (h.proto === 'rdp') { store.setPin(h.id, ''); return { removed: true }; } return { removed: await host.forgetHostKey(h) }; });
  handle('rdp:connect', async (where, id, plain) => { allowOpen(); return rdp.connect(where === 'cloud' ? 'cloud' : 'here', id, plain === true); });
  handle('update:status', async () => ({ update: updates.status() }));
  handle('update:check', async () => { try { await updates.check(); } catch (e) { throw new v.Invalid(e.message); } return { update: updates.status() }; });
  handle('update:auto', async (enable) => { store.setUpdates(enable === true); return { update: updates.status() }; });
  handle('update:page', async () => { externalHttps(updates.status().page); return {}; });
  handle('update:install', async () => { try { await updates.install(async (ver) => (await dialog.showMessageBox(win, { type: 'question', buttons: ['Later', 'Restart now'], defaultId: 0, cancelId: 0, noLink: true, message: `Linger ${ver} is ready to install.`, detail: host.count() ? 'Linger has to restart. The terminals running on this computer will end; cloud sessions keep running.' : 'Linger has to restart.' })).response === 1 && (agreed = true)); } catch (e) { throw new v.Invalid(e.message); } return { update: updates.status() }; });
  handle('cloud:set', async (url) => ({ cloudUrl: store.setCloudUrl(url) }));
  handle('cloud:open', async () => { const url = store.settings().cloudUrl; if (!url) throw new v.Invalid('set your Linger address first'); openCloud(url); return {}; });
}

// ---- windows
function lockNavigation(wc, allowOrigin) {
  wc.on('will-navigate', (e, url) => { if (v.originOf(url) !== allowOrigin) { e.preventDefault(); externalHttps(url); } });
  wc.on('will-redirect', (e, url) => { if (v.originOf(url) !== allowOrigin) e.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => { externalHttps(url); return { action: 'deny' }; });
}
function externalHttps(url) { try { const u = new URL(url); if (u.protocol === 'https:' && !u.username && !u.password) shell.openExternal(u.href); } catch { /* ignore */ } }

function createMain() {
  const ses = session.fromPartition('linger-ui'); // in-memory, separate from everything else
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['clipboard-sanitized-write', 'clipboard-read'].includes(perm) && wc === win?.webContents));
  ses.setPermissionCheckHandler((wc, perm) => ['clipboard-sanitized-write', 'clipboard-read'].includes(perm));
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(app|devtools|data|blob):/i.test(d.url) && !rdp?.allows(d.url) })); // the UI process has no internet access; its only socket is our own on this computer (src/rdp.js)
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
  // Closing the window keeps terminals running in the background (tray icon). Quit from the tray or menu to end them.
  win.on('close', (e) => { if (quitting || (!host?.count() && !cloud?.status().sharing)) return; e.preventDefault(); win.hide(); updateTray(); if (!createMain.told) { createMain.told = true; notify('Linger is still running. Use its tray icon to come back or quit.'); } });
  win.on('closed', () => { win = null; cloudWin?.close(); });
  win.loadURL(ORIGIN + '/');
}

const notify = (body) => { try { if (Notification.isSupported()) new Notification({ title: 'Linger', body, silent: true }).show(); } catch { /* no notification service */ } };
function showMain() { if (!win) createMain(); else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } }
function updateTray() {
  if (!cloud) return; const s = cloud.status(), n = host.count(); const want = n > 0 || s.sharing;
  if (!want) { tray?.destroy(); tray = null; return; }
  try { tray ||= (() => { const t = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')).resize({ width: 18, height: 18 })); t.on('click', showMain); return t; })(); } catch { return; } // some Linux desktops have no tray: starting Linger again shows the window
  tray.setToolTip(s.connected.length ? `Linger: ${s.connected.map((c) => c.name).join(', ')} connected` : 'Linger');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Show Linger', click: showMain }, { type: 'separator' }, ...s.connected.map((c) => ({ label: `${c.name} is connected`, enabled: false })), ...(s.connected.length ? [{ label: 'Disconnect all devices', click: () => cloud.disconnectAll() }] : []), ...(s.sharing ? [{ label: 'Stop sharing this computer', click: () => cloud.setSharing(false).then(updateTray) }] : []), { type: 'separator' }, { label: n ? `Quit and end ${n} session${n === 1 ? '' : 's'}` : 'Quit', click: () => app.quit() }]));
}
// Native dialogs, so neither the page nor the server can answer for the person at the keyboard. "No" is always the default.
const askUser = {
  approve: async ({ name, platform, code }) => { showMain(); const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Refuse', 'Codes match: allow'], defaultId: 0, cancelId: 0, noLink: true, message: `Allow "${name}" (${platform}) to use the terminals on this computer?`, detail: `Code: ${code.slice(0, 3)} ${code.slice(3)}\n\nAllow it only if you are connecting right now and the other device shows this same code. It will be able to run any command as you.` }); return r.response === 1; },
  confirm: async ({ name, code }) => { showMain(); const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Cancel', 'Codes match'], defaultId: 0, cancelId: 0, noLink: true, message: `Connecting to "${name}" for the first time`, detail: `Code: ${code.slice(0, 3)} ${code.slice(3)}\n\nCheck that the other computer shows the same code, and allow the connection there.` }); return r.response === 1; },
};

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

async function selfTest() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let out = '', ok = false;
  try {
    const sh = shells.find((x) => x.id === 'powershell') || shells[0]; const { id } = await host.openShell(sh.id, { cols: 80, rows: 24 }, { from: 'remote' });
    await host.subscribe(id, { data: (d) => { out += d; }, exit() {} }, (p) => { out += p.d; });
    await wait(3000); host.write(id, sh.id === 'powershell' ? '40000+2024\r' : 'expr 40000 + 2024\r');
    for (let i = 0; i < 60 && !ok; i++) { await wait(500); ok = out.includes('42024') && await win.webContents.executeJavaScript("!!document.querySelector('.xterm-rows')"); }
  } catch (e) { out += String(e?.stack || e); }
  process.stdout.write(ok ? 'self-test passed\n' : 'self-test FAILED: ' + out.slice(-800) + '\n'); host?.killAll(); app.exit(ok ? 0 : 1);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(process.platform === 'darwin' ? [{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }] : [{ role: 'editMenu' }, { role: 'windowMenu' }]));
  bins = shellsMod.sshBinary(); shells.push(...shellsMod.detect());
  store = openStore(path.join(app.getPath('userData'), 'data'), safeStorage);
  host = createHost({ shells, bins, store, safe: safeStorage, send: (ch, ...a) => { toUi(ch, ...a); if (ch === 'sessions:changed') updateTray(); }, dataDir: path.join(app.getPath('userData'), 'data') });
  cloud = createCloud({ dir: path.join(app.getPath('userData'), 'data'), safe: safeStorage, host, shells, ask: askUser, notify, version: app.getVersion(), send: (ch, ...a) => { toUi(ch, ...a); if (ch === 'cloud:changed') updateTray(); }, origin: () => { const u = store.settings().cloudUrl; return u ? new URL(u).origin : ''; } });
  rdp = createRdp({ store, cloud, uiOrigin: ORIGIN }); updates = createUpdates({ meta: require('./package.json').linger || {}, version: app.getVersion(), packaged: app.isPackaged, store, changed: () => toUi('update:changed') });
  wireIpc(); createMain(); cloud.start().catch(() => {}); if (!SELF_TEST) updates.start();
  if (SELF_TEST) selfTest();
  app.on('activate', showMain);
});
app.on('second-instance', showMain);
app.on('window-all-closed', () => { if (!host?.count() && !cloud?.status().sharing) app.quit(); });
let agreed = false;
app.on('before-quit', (e) => {
  if (!agreed && host?.count() > 0) { const n = host.count(); const r = dialog.showMessageBoxSync({ type: 'question', buttons: ['Keep running', 'Quit and end sessions'], defaultId: 0, cancelId: 0, noLink: true, message: `${n} terminal session${n === 1 ? ' is' : 's are'} still running.`, detail: 'Quitting Linger ends the terminals on this computer. Cloud sessions keep running.' }); if (r === 0) { e.preventDefault(); return; } }
  agreed = quitting = true; updates?.stop(); rdp?.stop(); cloud?.stop(); cloud?.detachAll(); host?.killAll();
});

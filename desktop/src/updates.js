'use strict';
// Looks for a new version once a day (can be turned off) by reading the public release list on GitHub. Nothing about you is sent.
// The Windows installer and the AppImage can update themselves, after you agree. Other packages get a link to the download page.
const path = require('node:path');
const fs = require('node:fs');

const REPO = 'Jenilsaija/Linger', DAY = 864e5;
const parts = (s) => { const m = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(String(s)); return m ? m.slice(1).map(Number) : null; }; // versions such as 1.0.0-beta are never offered
const newer = (a, b) => { const x = parts(a), y = parts(String(b).split('-')[0]); if (!x || !y) return false; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const canInstall = ({ platform = process.platform, exe = process.execPath, env = process.env, packaged = true } = {}) => packaged && ((platform === 'win32' && fs.existsSync(path.join(path.dirname(exe), 'Uninstall Linger.exe'))) || (platform === 'linux' && !!env.APPIMAGE));

function createUpdates({ version, packaged, store, changed, fetch = globalThis.fetch, updater = () => require('electron-updater').autoUpdater }) {
  let found = null, busy = '', timer = null; const self = canInstall({ packaged });
  async function check() {
    let r; try { r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Linger' }, redirect: 'error', signal: AbortSignal.timeout(15000) }); } catch { throw new Error('could not reach GitHub to look for updates'); }
    if (!r.ok) throw new Error('could not read the list of releases'); const list = await r.json(); let best = null;
    for (const x of Array.isArray(list) ? list : []) if (!x.draft && newer(x.tag_name, best || version)) best = x.tag_name.replace(/^v/, '');
    found = best; changed(); return found;
  }
  return {
    check, status: () => ({ version, available: found, canInstall: self, busy, auto: store.settings().updates !== false, page: found ? `https://github.com/${REPO}/releases/tag/v${found}` : `https://github.com/${REPO}/releases` }),
    start() { const go = () => { if (store.settings().updates !== false) check().catch(() => {}); }; timer = setTimeout(() => { go(); timer = setInterval(go, DAY); timer.unref?.(); }, 15000); timer.unref?.(); }, stop() { clearTimeout(timer); clearInterval(timer); },
    // Downloads the update; its checksum is verified against the release. `agree` asks the person before the app restarts.
    async install(agree) {
      if (!self || !found || busy) return false; busy = 'downloading'; changed();
      try { const u = updater(); u.autoDownload = false; u.autoInstallOnAppQuit = false; u.allowDowngrade = false; u.disableWebInstaller = true; u.allowPrerelease = version.startsWith('0.'); u.logger = null; const r = await u.checkForUpdates(); if (!r || !newer(r.updateInfo.version, version)) throw new Error('nothing to install'); await u.downloadUpdate(); if (await agree(r.updateInfo.version)) { u.quitAndInstall(false, true); return true; } return false; }
      catch { throw new Error('the update could not be downloaded; get it from the download page instead'); } finally { busy = ''; changed(); }
    },
  };
}
module.exports = { createUpdates, newer, canInstall };

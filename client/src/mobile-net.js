// The phone app's connections: Linger account, cloud sessions, your computers (end-to-end encrypted) and, on Android, a basic local shell.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { connect } from '../../desktop/src/computers.mjs';
import { createIdentity } from '../../desktop/src/e2e.mjs';

export const platform = Capacitor.getPlatform(); // 'android' | 'ios' | 'web' (development only)
const LocalShell = registerPlugin('LocalShell');
const READY = 1;
let account = null; // { site, token, email, name }
let onSignedOut = () => {};
export const signedOutHandler = (f) => { onSignedOut = f; };
export const current = () => account && { site: account.site, email: account.email, name: account.name };

// The token lives in the Android Keystore / iOS Keychain. The identity key never leaves WebCrypto: it cannot be exported, even by this app.
export async function restore() { try { account = JSON.parse((await SecureStorage.get('account')) || 'null'); } catch { account = null; } return current(); }
const idb = () => new Promise((ok, no) => { const r = indexedDB.open('linger', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const kv = async (mode, f) => { const db = await idb(); try { return await new Promise((ok, no) => { const t = db.transaction('kv', mode), r = f(t.objectStore('kv')); t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); }); } finally { db.close(); } };
let identity = null;
async function me() { if (identity) return identity; if (!globalThis.crypto?.subtle) throw new Error('This phone\'s web engine is too old for a secure connection. Update your phone and try again.'); identity = await kv('readonly', (s) => s.get('identity')); if (!identity) { identity = await createIdentity(); await kv('readwrite', (s) => s.put(identity, 'identity')); } return identity; }
const pins = { get: async () => { try { return JSON.parse((await SecureStorage.get('pins')) || '{}'); } catch { return {}; } }, set: (p) => SecureStorage.set('pins', JSON.stringify(p)) };
export async function forgetComputer(id) { const p = await pins.get(); delete p[id]; await pins.set(p); computers.get(id)?.then((c) => c.close(), () => {}); }

async function api(path, method = 'GET', body, site = account?.site, token = account?.token) {
  let r; try { r = await fetch(site + '/api' + path, { method, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); } catch { throw new Error('Could not reach Linger. Check the address and your connection.'); }
  const j = await r.json().catch(() => ({})); if (r.status === 401 && token) { await signOutLocal(); throw new Error('You were signed out. Sign in again.'); } if (!r.ok) throw new Error(j.error || 'Linger could not do that.'); return j;
}
export function siteOf(s) { let u; try { u = new URL(/^[a-z]+:\/\//i.test(s.trim()) ? s.trim() : 'https://' + s.trim()); } catch { throw new Error('Enter your Linger address, for example https://linger.example.com'); } if (u.protocol !== 'https:' || u.username || u.password) throw new Error('The Linger address must start with https://'); return u.origin; }
export async function signIn({ site, email, code, password, name }) {
  const s = siteOf(site); const r = await api('/app/login', 'POST', { email: email.trim(), code: code.replace(/\s/g, ''), password: password || undefined, name, platform: platform === 'ios' ? 'ios' : 'android' }, s, null);
  const last = await SecureStorage.get('lastEmail').catch(() => null); if (last && last !== r.email) await pins.set({}); await SecureStorage.set('lastEmail', r.email);
  account = { site: s, token: r.token, email: r.email, name }; await SecureStorage.set('account', JSON.stringify(account)); return current();
}
async function signOutLocal() { account = null; for (const c of computers.values()) c.then((x) => x.close(), () => {}); computers.clear(); await SecureStorage.remove('account').catch(() => {}); onSignedOut(); }
export async function signOut() { try { await api('/app/logout', 'POST', {}); } catch { /* offline: at least forget it here */ } if (account) await signOutLocal(); }

export async function list() {
  const [h, p, d] = await Promise.all([api('/ssh/profiles'), api('/panes'), api('/app/devices')]); const names = new Map(h.profiles.map((x) => [x.id, x.name]));
  return { hosts: h.profiles.map((x) => ({ id: x.id, name: x.name, detail: `${x.username}@${x.host}` })), panes: p.filter((x) => !x.exited).map((x) => ({ id: x.id, name: x.label || names.get(x.profile) || 'Session' })), computers: d.devices.filter((x) => ['windows', 'macos', 'linux'].includes(x.platform)) };
}
const open = async (path) => { const { ticket } = await api('/app/ticket', 'POST', {}); const ws = new WebSocket(`${account.site.replace(/^http/, 'ws')}${path}?ticket=${encodeURIComponent(ticket)}`); ws.binaryType = 'arraybuffer'; return ws; };

// Every session gives the screen the same things: write, resize, kill, detach, wake.  h = { data, snapshot, size, exit, state }
export async function cloudSession(target, h) {
  const info = target.host ? await api('/ssh/connect', 'POST', { id: target.host }) : { id: target.pane }; let ws = null, over = false, timer = 0, delay = 500, size = null, gen = 0;
  const tx = (m) => { if (ws?.readyState === READY) ws.send(JSON.stringify(m)); };
  const end = (code) => { if (over) return; over = true; clearTimeout(timer); gen++; ws?.close(); h.exit(code); };
  const retry = () => { if (over) return; h.state('Reconnecting…'); clearTimeout(timer); timer = setTimeout(go, delay); delay = Math.min(delay * 2, 15000); };
  async function go() { clearTimeout(timer); const g = ++gen; ws?.close(); let w; try { w = await open('/ws/' + info.id); } catch { return account ? g === gen && retry() : end(0); } if (g !== gen) return w.close(); ws = w;
    w.onopen = () => { delay = 500; h.state(''); if (size) tx({ t: 'resize', ...size }); }; w.onclose = (e) => { if (g !== gen) return; if (e.code === 4404) end(0); else retry(); };
    w.onmessage = (e) => { if (g !== gen) return; const m = JSON.parse(e.data); if (m.t === 'snapshot') { h.snapshot(m); if (m.exited) end(0); } else if (m.t === 'out') h.data(m.d); else if (m.t === 'size') h.size(m.cols, m.rows); else if (m.t === 'exit') end(m.exitCode); }; }
  await go();
  return { write: (d) => { for (let i = 0; i < d.length; i += 32768) tx({ t: 'in', d: d.slice(i, i + 32768) }); }, resize: (cols, rows) => { size = { cols, rows }; tx({ t: 'resize', cols, rows }); }, focus: () => tx({ t: 'focus' }), wake: () => { if (!over && ws?.readyState !== READY) { delay = 500; go(); } }, detach: () => { over = true; gen++; clearTimeout(timer); ws?.close(); }, kill: () => api('/panes/' + info.id, 'DELETE').catch(() => {}) };
}

const computers = new Map(); // device id -> Promise<connection>
export function computer(id, askCode) {
  if (computers.has(id)) return computers.get(id);
  const p = (async () => { const ident = await me(), saved = await pins.get(); const ws = await open('/ws/relay/' + id); let why = '';
    const wire = { onmessage: null, onclose: null, send: (d) => { if (ws.readyState === READY) ws.send(d); }, close: () => ws.close() }; ws.onmessage = (e) => wire.onmessage?.(new Uint8Array(e.data));
    await new Promise((ok, no) => { ws.onopen = ok; ws.onclose = (e) => { why = e.reason; no(new Error(e.reason || 'Could not connect')); }; }); ws.onclose = (e) => { why = e.reason; wire.onclose?.(); };
    let c; try { c = await connect(wire, { identity: ident, pinned: saved[id] || null, confirmCode: askCode }); } catch (e) { throw new Error(why || e.message); }
    if (!saved[id]) await pins.set({ ...(await pins.get()), [id]: c.pub });
    c.views = new Map(); c.sessions = c.info.sessions; c.onmessage = (m) => { if (m.t === 'sessions') { c.sessions = m.sessions; c.onsessions?.(); return; } const h = c.views.get(m.id); if (!h) return; if (m.t === 'snapshot') { h.snapshot(m); c.ack(m.id, m.d.length); } else if (m.t === 'out') { h.data(m.d, () => c.ack(m.id, m.d.length)); } else if (m.t === 'size') h.size(m.cols, m.rows); else if (m.t === 'exit') { c.views.delete(m.id); h.exit(m.code); } };
    c.onclose = () => { if (computers.get(id) === p) computers.delete(id); for (const h of [...c.views.values()]) h.lost(); }; return c; })();
  computers.set(id, p); p.catch(() => { if (computers.get(id) === p) computers.delete(id); }); return p;
}
export async function refreshSessions(c) { await new Promise((ok) => { c.onsessions = ok; setTimeout(ok, 4000); c.list(); }); return c.sessions; }
export async function computerSession({ id, shell, session }, h, askCode) {
  let c = await computer(id, askCode), over = false, timer = 0, delay = 1000, size = { cols: 80, rows: 24 }; const sid = session || (await c.open(shell, 80, 24)).id;
  const view = { ...h, exit: (code) => { over = true; h.exit(code); }, lost: () => { if (over) return; h.state('Reconnecting…'); clearTimeout(timer); timer = setTimeout(again, delay); delay = Math.min(delay * 2, 20000); } };
  const bind = () => { c.views.set(sid, view); c.attach(sid, size.cols, size.rows); h.state(''); };
  async function again() { clearTimeout(timer); if (over) return; try { const n = await computer(id, () => false); if (over) return; c = n; const s = await refreshSessions(c); if (!s.some((x) => x.id === sid)) return view.exit(0); delay = 1000; bind(); } catch { if (account) view.lost(); else view.exit(0); } }
  bind();
  return { sid, write: (d) => c.write(sid, d), resize: (cols, rows) => { size = { cols, rows }; c.resize(sid, cols, rows); }, focus() {}, wake: () => { if (!over && !computers.has(id)) { delay = 1000; again(); } }, detach: () => { over = true; clearTimeout(timer); c.views.delete(sid); c.detach(sid); }, kill: () => c.kill(sid) };
}

export const hasLocalShell = platform === 'android';
export async function localSession(h) {
  const dec = new TextDecoder(); let id = null; const early = []; const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const on = (e) => { if (id === null) return early.push(e); if (e.id !== id) return; if (e.data !== undefined) h.data(dec.decode(bytes(e.data), { stream: true })); else { subs.forEach((s) => s.remove()); h.exit(e.code); } };
  const subs = await Promise.all([LocalShell.addListener('data', on), LocalShell.addListener('exit', on)]);
  try { id = (await LocalShell.open({ cols: 80, rows: 24 })).id; } catch (e) { subs.forEach((s) => s.remove()); throw e; } for (const e of early.splice(0)) on(e);
  return { write: (d) => LocalShell.write({ id, data: d }), resize: (cols, rows) => LocalShell.resize({ id, cols, rows }), focus() {}, wake() {}, detach: () => LocalShell.kill({ id }), kill: () => LocalShell.kill({ id }) };
}

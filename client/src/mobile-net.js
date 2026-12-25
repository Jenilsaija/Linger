// The phone app's connections: Linger account, cloud sessions, your computers (end-to-end encrypted) and, on Android, a basic local shell.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { connect } from '../../desktop/src/computers.mjs';
import { createIdentity } from '../../desktop/src/e2e.mjs';
import { UPDATE, apiPaths, connectPane, paneUrl } from '../../desktop/src/link.mjs';
import { keyOf } from '../../desktop/src/session-list.mjs';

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

const paths = apiPaths(async (url) => { const r = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000) }); return r.ok ? r.json().catch(() => null) : null; });
async function api(path, method = 'GET', body, site = account?.site, token = account?.token) {
  let r; try { r = await fetch(await paths(site) + path, { method, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); } catch (e) { throw new Error(e.message === UPDATE ? UPDATE : 'Could not reach Linger. Check the address and your connection.'); }
  const j = await r.json().catch(() => ({})); if (r.status === 401 && token) { await signOutLocal(); throw new Error('You were signed out. Sign in again.'); } if (!r.ok) throw new Error(j.error || 'Linger could not do that.'); return j;
}
export function siteOf(s) { let u; try { u = new URL(/^[a-z]+:\/\//i.test(s.trim()) ? s.trim() : 'https://' + s.trim()); } catch { throw new Error('Enter your Linger address, for example https://linger.example.com'); } if (u.protocol !== 'https:' || u.username || u.password) throw new Error('The Linger address must start with https://'); return u.origin; }
export async function signIn({ site, email, code, password, name }) {
  const s = siteOf(site); const r = await api('/app/login', 'POST', { email: email.trim(), code: code.replace(/\s/g, ''), password: password || undefined, name, platform: platform === 'ios' ? 'ios' : 'android' }, s, null);
  return remember(s, r, name);
}
// The address is filled in only when this phone has used it before.
export const lastSite = () => { try { return localStorage.getItem('linger.site') || ''; } catch { return ''; } };
async function remember(site, r, name) { try { localStorage.setItem('linger.site', site); } catch { /* storage blocked */ }
  const last = await SecureStorage.get('lastEmail').catch(() => null); if (last && last !== r.email) await pins.set({}); await SecureStorage.set('lastEmail', r.email);
  account = { site, token: r.token, email: r.email, name }; await SecureStorage.set('account', JSON.stringify(account)); return current();
}

// ---------- signing in with a passkey. Passkeys belong to the website, so the phone's own browser asks for it (/connect-app) and sends back a
// code. The code is useless without the secret kept here, and an answer we did not ask for is ignored.
const SCHEME = 'app.linger.terminal', WAIT = 'linger.signin', b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), random = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
export const canPasskey = platform !== 'web';
// Returns the account on iOS, where the answer comes straight back. On Android it returns null and the answer arrives through finishPasskey.
export async function passkeySignIn({ site, name }) {
  const s = siteOf(site); let p; try { p = await paths(s); } catch (e) { throw new Error(e.message === UPDATE ? UPDATE : 'Could not reach Linger. Check the address and your connection.'); } if (p.endsWith('/api')) throw new Error('This Linger server is too old for passkeys in the app. Sign in with your code instead.');
  const verifier = random(32), state = random(16), challenge = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))); localStorage.setItem(WAIT, JSON.stringify({ site: s, verifier, state, name, at: Date.now() }));
  const r = await LingerNet.signIn({ url: `${s}/connect-app#${new URLSearchParams({ challenge, state, name, platform, app: 2 })}`, scheme: SCHEME }); return r?.url ? finishPasskey(r.url) : null;
}
export async function finishPasskey(url) {
  let u; try { u = new URL(url); } catch { return null; } if (u.protocol !== SCHEME + ':') return null; let w = null; try { w = JSON.parse(localStorage.getItem(WAIT)); } catch { /* nothing was started */ }
  if (!w || account || u.searchParams.get('state') !== w.state) return null; localStorage.removeItem(WAIT); if (Date.now() - w.at > 10 * 60e3) throw new Error('That took too long. Try again.');
  return remember(w.site, await api('/app/passkey/token', 'POST', { code: u.searchParams.get('code') || '', verifier: w.verifier }, w.site, null), w.name);
}
async function signOutLocal() { account = null; for (const c of computers.values()) c.then((x) => x.close(), () => {}); computers.clear(); await SecureStorage.remove('account').catch(() => {}); onSignedOut(); }
export async function signOut() { try { await api('/app/logout', 'POST', {}); } catch { /* offline: at least forget it here */ } if (account) await signOutLocal(); }

// ---------- Windows desktops: through your Linger server; the password is encrypted for the Windows computer
export async function desktopTicket(id, allowPlain) { const t = await api('/rdp/connect', 'POST', { id, allowPlain }); return { ticket: t.ticket, destination: t.host, url: account.site.replace(/^http/, 'ws') + '/ws/rdp' }; }

// ---------- notifications
const LingerNet = registerPlugin('LingerNet');
export async function pushOn(openPane, ask = false) {
  if (platform === 'web' || !account) return 'off'; try { if (!(await LingerNet.canNotify()).ready) return 'build'; if (!(await api('/app/push')).on) return 'server';
    let p = (await PushNotifications.checkPermissions()).receive; if (p !== 'granted' && ask) p = (await PushNotifications.requestPermissions()).receive; if (p !== 'granted') return 'denied';
    if (!pushOn.wired) { pushOn.wired = true; await PushNotifications.addListener('registration', ({ value }) => { if (account) api('/app/push', 'POST', { token: value }).catch(() => {}); }); await PushNotifications.addListener('registrationError', () => {}); await PushNotifications.addListener('pushNotificationActionPerformed', (e) => { const id = e.notification?.data?.pane; if (typeof id === 'string') openPane(id); }); }
    await PushNotifications.register(); return 'on'; } catch { return 'error'; }
}
export const pushOff = () => api('/app/push', 'POST', { token: null });
export async function deleteAccount(code) { await api('/account/delete', 'POST', { confirm: 'DELETE', code: code.trim() }); await signOutLocal(); }

// ---------- SSH straight from this phone. Hosts and the key stay in the phone's Keystore / Keychain.
export const canSsh = platform !== 'web';
export const phoneHosts = async () => { try { return JSON.parse((await SecureStorage.get('sshHosts')) || '[]'); } catch { return []; } };
const saveHosts = (l) => SecureStorage.set('sshHosts', JSON.stringify(l));
export async function savePhoneHost(f) {
  const name = f.name.trim(), host = f.host.trim().toLowerCase(), port = Number(f.port), username = f.username.trim(); if (!name || name.length > 40) throw new Error('Enter a name.'); if (!/^[a-z0-9]([a-z0-9.:-]{0,251}[a-z0-9])?$/.test(host)) throw new Error('Enter a valid address.'); if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The port must be 1 to 65535.'); if (!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(username)) throw new Error('Enter a valid username.');
  const l = await phoneHosts(); const old = l.find((x) => x.id === f.id); const n = { id: old?.id || crypto.randomUUID(), name, host, port, username, auth: f.auth === 'password' ? 'password' : 'key', keep: !!f.keep, pin: old && old.host === host && old.port === port ? old.pin : '' }; await saveHosts([...l.filter((x) => x.id !== n.id), n].sort((a, b) => a.name.localeCompare(b.name))); return n;
}
export const removePhoneHost = async (id) => saveHosts((await phoneHosts()).filter((x) => x.id !== id));
export async function phoneKey() { let k = JSON.parse((await SecureStorage.get('sshKey').catch(() => null)) || 'null'); if (!k) { const { newKey } = await import('./phone-ssh.js'); k = await newKey(); await SecureStorage.set('sshKey', JSON.stringify(k)); } return k; }
async function dial(host, port) {
  const { id } = await LingerNet.connect({ host, port }); const c = { onData() {}, onClose() {} }; let over = false; const done = () => { if (over) return; over = true; subs.forEach((s) => s.remove()); };
  const subs = await Promise.all([LingerNet.addListener('data', (e) => { if (e.id !== id || over) return; c.onData(Uint8Array.from(atob(e.data), (x) => x.charCodeAt(0))); LingerNet.ack({ id }).catch(() => {}); }), LingerNet.addListener('close', (e) => { if (e.id !== id || over) return; done(); c.onClose(); })]);
  c.write = (b) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return LingerNet.write({ id, data: btoa(s) }); }; c.close = () => { if (over) return; done(); LingerNet.close({ id }).catch(() => {}); };
  setTimeout(() => LingerNet.start({ id }).catch(() => { if (!over) { done(); c.onClose(); } }), 0); return c; // starts after the caller has set onData
}
export async function phoneSession(id, h, { password, trust }) {
  const host = (await phoneHosts()).find((x) => x.id === id); if (!host) throw new Error('That host was removed.'); const { openSsh } = await import('./phone-ssh.js');
  const s = await openSsh({ dial, host, secret: host.auth === 'password' ? { password } : { key: (await phoneKey()).priv }, trust: (fp, changed) => trust(host, fp, changed), h: { data: h.data, exit: h.exit } });
  if (s.fingerprint !== host.pin) { const l = await phoneHosts(); const x = l.find((y) => y.id === id); if (x) { x.pin = s.fingerprint; await saveHosts(l); } } return s;
}

export async function list() {
  const [h, p, d, saved] = await Promise.all([api('/ssh/profiles'), api('/panes'), api('/app/devices'), pins.get()]); const names = new Map(h.profiles.map((x) => [x.id, x.name]));
  return { hosts: h.profiles.map((x) => ({ id: x.id, name: x.name, rdp: x.proto === 'rdp', username: x.username, domain: x.domain, detail: `${x.proto === 'rdp' ? 'Windows desktop, ' : ''}${x.username ? x.username + '@' : ''}${x.host}${x.shared ? ', team' : ''}` })), panes: p.filter((x) => !x.exited).map((x) => ({ id: x.id, name: x.label || names.get(x.profile) || 'Session' })), computers: await Promise.all(d.devices.filter((x) => ['windows', 'macos', 'linux'].includes(x.platform)).map(async (x) => ({ ...x, known: !!saved[x.id], sessions: ready.has(x.id) ? (await refreshSessions(ready.get(x.id), 1500)).map((y) => ({ id: y.id, name: y.label, created: y.created })) : null }))) };
}
const open = async (path) => { const { ticket } = await api('/app/ticket', 'POST', {}); const ws = new WebSocket(`${account.site.replace(/^http/, 'ws')}${path}?ticket=${encodeURIComponent(ticket)}`); ws.binaryType = 'arraybuffer'; return ws; };

// Every session gives the screen the same things: write, resize, kill, detach, wake.  h = { data, snapshot, size, exit, state }
export async function cloudSession(target, h) {
  const info = target.host ? await api('/ssh/connect', 'POST', { id: target.host }) : { id: target.pane }; let over = false, size = null;
  const end = (code) => { if (over) return; over = true; link.close(); h.exit(code); };
  const link = connectPane({ on: { retrySignedOut: true, // a ticket can expire on a slow connection; a real sign-out is noticed when asking for the next one
    up: () => { h.state(''); if (size) link.send({ t: 'resize', ...size }); }, down: () => h.state('Reconnecting…'), end: (why) => { if (why === 'too-old') h.data(`\r\n${UPDATE}\r\n`); end(0); },
    message: (m) => { if (m.t === 'snapshot') { h.snapshot(m); if (m.exited) end(0); } else if (m.t === 'out') h.data(m.d); else if (m.t === 'size') h.size(m.cols, m.rows); else if (m.t === 'exit') end(m.exitCode); } },
  open: async () => { let ticket; try { ({ ticket } = await api('/app/ticket', 'POST', {})); } catch (e) { if (!account) e.end = 'signed-out'; throw e; } return new WebSocket(paneUrl(account.site, info.id, { ticket })); } });
  return { key: keyOf.cloud(info.id), write: (d) => link.write(d), resize: (cols, rows) => { size = { cols, rows }; link.send({ t: 'resize', cols, rows }); }, focus: () => link.send({ t: 'focus' }), wake: () => link.wake(), detach: () => { over = true; link.close(); }, kill: () => api('/panes/' + info.id, 'DELETE').catch(() => {}) };
}

const computers = new Map(), ready = new Map(); // device id -> Promise<connection> · device id -> connection that is open now
export function computer(id, askCode) {
  if (computers.has(id)) return computers.get(id);
  const p = (async () => { const ident = await me(), saved = await pins.get(); const ws = await open('/ws/relay/' + id); let why = '';
    const wire = { onmessage: null, onclose: null, send: (d) => { if (ws.readyState === READY) ws.send(d); }, close: () => ws.close() }; ws.onmessage = (e) => wire.onmessage?.(new Uint8Array(e.data));
    await new Promise((ok, no) => { ws.onopen = ok; ws.onclose = (e) => { why = e.reason; no(new Error(e.reason || 'Could not connect')); }; }); ws.onclose = (e) => { why = e.reason; wire.onclose?.(); };
    let c; try { c = await connect(wire, { identity: ident, pinned: saved[id] || null, confirmCode: askCode }); } catch (e) { throw new Error(why || e.message); }
    if (!saved[id]) await pins.set({ ...(await pins.get()), [id]: c.pub });
    c.views = new Map(); c.sessions = c.info.sessions; c.onmessage = (m) => { if (m.t === 'sessions') { c.sessions = m.sessions; c.onsessions?.(); return; } const h = c.views.get(m.id); if (!h) return; if (m.t === 'snapshot') { h.snapshot(m); c.ack(m.id, m.d.length); } else if (m.t === 'out') { h.data(m.d, () => c.ack(m.id, m.d.length)); } else if (m.t === 'size') h.size(m.cols, m.rows); else if (m.t === 'exit') { c.views.delete(m.id); h.exit(m.code); } };
    ready.set(id, c); c.onclose = () => { if (ready.get(id) === c) ready.delete(id); if (computers.get(id) === p) computers.delete(id); for (const h of [...c.views.values()]) h.lost(); }; return c; })();
  computers.set(id, p); p.catch(() => { if (computers.get(id) === p) computers.delete(id); }); return p;
}
export async function refreshSessions(c, ms = 4000) { await new Promise((ok) => { c.onsessions = ok; setTimeout(ok, ms); c.list(); }); return c.sessions; }
export async function computerSession({ id, shell, session }, h, askCode) {
  let c = await computer(id, askCode), over = false, timer = 0, delay = 1000, size = { cols: 80, rows: 24 }; const sid = session || (await c.open(shell, 80, 24)).id;
  const view = { ...h, exit: (code) => { over = true; h.exit(code); }, lost: () => { if (over) return; h.state('Reconnecting…'); clearTimeout(timer); timer = setTimeout(again, delay); delay = Math.min(delay * 2, 20000); } };
  const bind = () => { c.views.set(sid, view); c.attach(sid, size.cols, size.rows); h.state(''); };
  async function again() { clearTimeout(timer); if (over) return; try { const n = await computer(id, () => false); if (over) return; c = n; const s = await refreshSessions(c); if (!s.some((x) => x.id === sid)) return view.exit(0); delay = 1000; bind(); } catch { if (account) view.lost(); else view.exit(0); } }
  bind();
  return { sid, key: keyOf.computer(id, sid), write: (d) => c.write(sid, d), resize: (cols, rows) => { size = { cols, rows }; c.resize(sid, cols, rows); }, focus() {}, wake: () => { if (!over && !computers.has(id)) { delay = 1000; again(); } }, detach: () => { over = true; clearTimeout(timer); c.views.delete(sid); c.detach(sid); }, kill: () => c.kill(sid) };
}

export const hasLocalShell = platform === 'android';
export async function localSession(h) {
  const dec = new TextDecoder(); let id = null; const early = []; const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const on = (e) => { if (id === null) return early.push(e); if (e.id !== id) return; if (e.data !== undefined) h.data(dec.decode(bytes(e.data), { stream: true })); else { subs.forEach((s) => s.remove()); h.exit(e.code); } };
  const subs = await Promise.all([LocalShell.addListener('data', on), LocalShell.addListener('exit', on)]);
  try { id = (await LocalShell.open({ cols: 80, rows: 24 })).id; } catch (e) { subs.forEach((s) => s.remove()); throw e; } for (const e of early.splice(0)) on(e);
  return { write: (d) => LocalShell.write({ id, data: d }), resize: (cols, rows) => LocalShell.resize({ id, cols, rows }), focus() {}, wake() {}, detach: () => LocalShell.kill({ id }), kill: () => LocalShell.kill({ id }) };
}

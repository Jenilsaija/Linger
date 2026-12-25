// Linger for phones and tablets. One list (your computers, cloud sessions, hosts) and a full-screen terminal with a key row.
import './style.css';
import './mobile.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { App } from '@capacitor/app';
import { BiometricAuth } from '@aparajita/capacitor-biometric-auth';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { THEMES, themeById, xtermTheme, applyChrome, cache, cached, FONTS } from './themes.js';
import { touchScroll, watchKeyboard } from './core/touch.js';
import { onFontsLoaded } from './core/fonts.js';
import * as net from './mobile-net.js';
import { mountDesktop } from './rdp-view.js';
import { describe, keyOf, osName, sessionList } from '../../desktop/src/session-list.mjs';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const toast = (m) => { const t = el('div', { className: 'toast', role: 'status', textContent: m }); document.body.append(t); setTimeout(() => t.remove(), 3500); };
let settings = cached({ fontSize: 13 }); const panes = new Set(); let active = null, ctrl = false, locked = false, away = 0, unlocking = false;
// The look is kept on this phone. The clock and battery at the top follow the theme, or they would be dark on dark.
function look(next) {
  settings = { ...settings, ...next }; if (next) cache(settings); const t = themeById(settings.theme); applyChrome(t); if (net.platform !== 'web') SystemBars.setStyle({ style: t.dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  for (const p of panes) { p.term.options.theme = xtermTheme(t); p.term.options.fontSize = settings.fontSize; p.term.options.fontFamily = FONTS[settings.fontFamily]?.css || FONTS.system.css; if (p === active) requestAnimationFrame(() => p.fit.fit()); }
}
look(); watchKeyboard(); onFontsLoaded(() => [...panes].map((p) => p.term), () => active?.fit.fit());
function lookSheet() { sheet('Appearance', (box) => { const pick = (label, opts, key) => { const s = el('select', {}, ...opts.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === settings[key] }))); s.onchange = () => look({ [key]: s.value }); return el('label', {}, label, s); };
  const n = el('b', { textContent: settings.fontSize }), size = (d) => { const v = Math.max(8, Math.min(24, settings.fontSize + d)); look({ fontSize: v }); n.textContent = v; }; const less = btn('A−', 'ghost sm', () => size(-1)), more = btn('A+', 'ghost sm', () => size(1)); less.setAttribute('aria-label', 'Smaller text'); more.setAttribute('aria-label', 'Larger text');
  box.append(pick('Theme', THEMES.map((t) => [t.id, t.name]), 'theme'), pick('Terminal font', Object.entries(FONTS).map(([k, f]) => [k, f.label]), 'fontFamily'), el('div', { className: 'm-size' }, el('span', { textContent: 'Text size' }), less, n, more)); }); }
const btn = (text, cls, onclick) => el('button', { type: 'button', className: cls, textContent: text, onclick });

function sheet(title, build) { document.querySelector('.dlg-ov')?.remove(); const ov = el('div', { className: 'dlg-ov' }), box = el('div', { className: 'dlg', role: 'dialog' }); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title); const close = () => ov.remove(); ov.onclick = (e) => { if (e.target === ov) close(); }; ov.append(box); box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: title }), btn('×', 'ibtn', close))); document.body.append(ov); build(box, close); return close; }
// First connection to a computer: the person compares the code on both screens.
const askCode = (code) => new Promise((ok) => { const ov = el('div', { className: 'dlg-ov' }); const done = (v) => { ov.remove(); ok(v); };
  ov.append(el('div', { className: 'dlg', role: 'alertdialog' }, el('h2', { textContent: 'Check the code' }), el('p', { className: 'desc', textContent: 'Your computer is showing a code. Continue only if it is the same as this one, and allow the connection there.' }), el('p', { className: 'm-code', textContent: code.slice(0, 3) + ' ' + code.slice(3) }), btn('The codes match', 'primary', () => done(true)), btn('Cancel', 'ghost', () => done(false)))); document.body.append(ov); });

// ---------- sign in
function signInScreen() {
  view('home'); const f = (label, props) => { const i = el('input', props); return [el('label', {}, label, i), i]; };
  const [a, site] = f('Linger address', { type: 'text', inputMode: 'url', value: net.lastSite(), placeholder: 'https://linger.example.com', required: true, autocapitalize: 'off', autocomplete: 'url', spellcheck: false }), [b, email] = f('Email', { type: 'email', autocomplete: 'username', autocapitalize: 'off' }), [c, password] = f('Password (only if you set one)', { type: 'password', autocomplete: 'current-password' }), [d, code] = f('Authenticator code or recovery code', { autocomplete: 'one-time-code', autocapitalize: 'off', spellcheck: false, maxLength: 20 }), [e, name] = f('Name for this device', { value: net.platform === 'ios' ? 'My iPhone' : 'My phone', maxLength: 60 });
  const msg = el('div', { className: 'err', role: 'status' }), go = el('button', { type: 'submit', className: 'primary', textContent: 'Sign in' }); const form = el('form', { className: 'card' }, el('div', { className: 'brand' }, el('img', { src: '/icons/v2/icon-192.png', alt: '', width: 32, height: 32 }), 'Linger'), el('p', { className: 'sub', textContent: 'Your terminals, on your phone.' }), a, b, c, d, e, msg, go);
  form.onsubmit = async (ev) => { ev.preventDefault(); go.disabled = true; msg.textContent = ''; try { await net.signIn({ site: site.value, email: email.value, password: password.value, code: code.value, name: name.value.trim() || 'My phone' }); entered(); } catch (x) { msg.textContent = x.message; } go.disabled = false; };
  const pk = btn('Sign in with a passkey', 'ghost', async () => { pk.disabled = true; msg.textContent = ''; try { if (await net.passkeySignIn({ site: site.value, name: name.value.trim() || 'My phone' })) entered(); else msg.textContent = 'Continue in the browser that just opened.'; } catch (x) { msg.textContent = x.message; } pk.disabled = false; });
  $('#home').replaceChildren(form); if (net.canPasskey) go.after(pk); if (net.canSsh) form.append(btn('Connect to a server with SSH without signing in', 'ghost', phoneSsh)); if (net.hasLocalShell) form.append(btn('Use this phone\'s basic shell without signing in', 'ghost', () => openTerm('This phone', (h) => net.localSession(h), undefined, true))); form.append(btn('Appearance…', 'ghost', lookSheet));
}

const entered = () => { home(); net.pushOn(openPane, true); };
const cameBack = async (url) => { if (!url) return; try { if (await net.finishPasskey(url)) entered(); } catch (e) { toast(e.message); } }; // the browser hands a passkey sign-in back to the app

// ---------- home list
let drawing = 0;
async function home() {
  if (!net.current()) return signInScreen(); view('home'); const turn = ++drawing; const root = $('#home'); const row = (name, small, onclick, off) => { const b = el('button', { type: 'button', className: 'm-row', disabled: !!off, onclick }, el('b', { textContent: name }), el('small', { textContent: small })); return b; };
  const old = root.querySelector('.m-list'); const body = old || el('div', { className: 'm-list' }, el('p', { className: 'desc', textContent: 'Loading…' })); if (!old) root.replaceChildren( // keep showing the last list while a new one loads
    el('header', { className: 'm-top' }, el('h1', { textContent: 'Linger' }), btn('↻', 'ibtn', home), btn('⋯', 'ibtn', accountSheet)), body);
  const part = (title, rows, empty) => [el('h2', { textContent: title }), ...(rows.length ? rows : [el('p', { className: 'desc', textContent: empty })])]; const here = [...panes].map((p, i) => ({ id: i, key: p.key, name: p.name, ended: p.exited, place: p.place || 'This phone' })), tabs = [...panes];
  // One list, wherever a session runs: open here, in the cloud, and on the computers this phone is connected to.
  const sessions = (l) => sessionList({ here, cloud: l?.panes || [], computers: (l?.computers || []).filter((c) => c.online && (c.sessions || c.known)) }).map((s) => row(s.name, describe(s), () => { const t = s.target; if (t.kind === 'here') show(tabs[t.id]); else if (t.kind === 'cloud') openTerm(s.name, (h) => net.cloudSession({ pane: t.id }, h), s.key, false, 'Cloud'); else { const c = l.computers.find((x) => x.id === t.computer); if (t.kind === 'look') computerSheet(c); else openTerm(`${s.name} · ${c.name}`, (h) => net.computerSession({ id: c.id, session: t.id }, h, askCode), s.key, false, c.name); } }));
  const local = [...(net.canSsh ? [row('SSH from this phone', 'straight to a server, also on your own network', phoneSsh)] : []), ...(net.hasLocalShell ? [row('This phone', 'Android\'s basic shell', () => openTerm('This phone', (h) => net.localSession(h), undefined, true))] : [])];
  try { const l = await net.list(); if (turn !== drawing) return;
    body.replaceChildren(...part('Sessions', sessions(l), 'Nothing is running.'), ...part('My computers', l.computers.map((c) => row(c.name, `${osName(c.platform)}, ${c.online ? 'online' : 'offline'}`, () => computerSheet(c), !c.online)), 'On your PC, open the Linger app, sign in, and turn on "Share this computer".'), ...part('Cloud hosts', l.hosts.map((h) => row(h.name, h.detail, () => (h.rdp ? openDesktop(h) : openTerm(h.name, (x) => net.cloudSession({ host: h.id }, x), undefined, false, 'Cloud')))), 'Add hosts on the Linger website.'), ...(local.length ? part('On this phone', local) : []));
  } catch (e) { if (turn === drawing && net.current()) body.replaceChildren(el('p', { className: 'err', textContent: e.message }), btn('Try again', 'primary', home), ...(here.length ? part('Sessions', sessions()) : []), ...local); }
}
function computerSheet(c) {
  sheet(c.name, async (box, close) => { const body = el('div', {}, el('p', { className: 'desc', textContent: 'Connecting securely. The first time, allow this device on the computer.' })); box.append(body);
    try { const conn = await net.computer(c.id, askCode); const sessions = await net.refreshSessions(conn); body.replaceChildren(el('h3', { textContent: 'New terminal' }), ...conn.info.shells.map((s) => btn(s.label, 'ghost', () => { close(); openTerm(`${s.label} · ${c.name}`, (h) => net.computerSession({ id: c.id, shell: s.id }, h, askCode), undefined, false, c.name); })), ...(sessions.length ? [el('h3', { textContent: 'Already running' }), ...sessions.map((s) => btn(`${s.label}, started ${new Date(s.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, 'ghost', () => { close(); openTerm(`${s.label} · ${c.name}`, (h) => net.computerSession({ id: c.id, session: s.id }, h, askCode), keyOf.computer(c.id, s.id), false, c.name); }))] : [])); }
    catch (e) { body.replaceChildren(el('p', { className: 'err', textContent: e.message }), ...(/identity has changed/.test(e.message) ? [btn('Forget this computer', 'ghost', async () => { await net.forgetComputer(c.id); close(); })] : [])); } });
}
function accountSheet() { const a = net.current(); sheet('Account', (box, close) => box.append(el('p', { textContent: a.email }), el('p', { className: 'desc', textContent: `${a.site}, signed in as "${a.name}"` }), el('label', { className: 'chk' }, Object.assign(el('input', { type: 'checkbox', checked: lockOn() }), { onchange: async (e) => { if (e.target.checked && !await unlock()) { e.target.checked = false; return; } localStorage.setItem('linger.lock', e.target.checked ? '1' : '0'); } }), ' Ask for fingerprint, face or screen lock'), btn('Appearance…', 'ghost', () => { close(); lookSheet(); }), btn('Notifications…', 'ghost', async () => { const r = await net.pushOn(openPane, true); toast({ on: 'You will be told when a session needs you or ends.', server: 'Your Linger server does not send notifications.', build: 'This copy of the app was built without notifications.', denied: 'Allow notifications for Linger in the phone\'s settings.' }[r] || 'Notifications could not be turned on.'); }), btn('Delete my account…', 'ghost', () => { close(); deleteSheet(); }), btn('Sign out', 'ghost', async () => { close(); await net.signOut(); }))); }

function deleteSheet() { sheet('Delete account', (box, close) => { const code = el('input', { autocapitalize: 'off', maxLength: 20, autocomplete: 'one-time-code' }), msg = el('div', { className: 'err', role: 'status' }); const go = btn('Delete everything', 'primary danger', async () => { go.disabled = true; try { await net.deleteAccount(code.value); close(); toast('Your account was deleted.'); } catch (e) { msg.textContent = e.message; go.disabled = false; } });
  box.append(el('p', { className: 'desc', textContent: 'This ends your cloud sessions and deletes your hosts, keys and settings from the server. It cannot be undone.' }), el('label', {}, 'Authenticator code or recovery code', code), msg, go); }); }
const openPane = (id) => { const go = () => openTerm('Session', (h) => net.cloudSession({ pane: id }, h), keyOf.cloud(id), false, 'Cloud'); if (locked) after = go; else go(); }; let after = null;

// ---------- Windows desktops
let desk = null;
function openDesktop(h) { const box = $('#rdp'); box.hidden = false; desk = mountDesktop(box, { name: h.name, username: h.username, domain: h.domain, start: (plain) => net.desktopTicket(h.id, plain), onClose: () => { desk = null; box.hidden = true; } }); }

// ---------- SSH from this phone
const askTrust = (host, fp, changed) => new Promise((ok) => { const ov = el('div', { className: 'dlg-ov' }); const done = (v) => { ov.remove(); ok(v); };
  ov.append(el('div', { className: 'dlg', role: 'alertdialog' }, el('h2', { textContent: changed ? 'The server\'s identity has changed' : 'New server' }), el('p', { className: 'desc', textContent: changed ? `${host.host} shows a different key than before. If you did not reinstall it, someone may be intercepting the connection.` : `This is the first connection to ${host.host}. Compare this fingerprint with the one the server shows.` }), el('code', { className: 'secret', textContent: fp }), btn(changed ? 'Cancel' : 'Trust and connect', 'primary', () => done(!changed)), btn(changed ? 'I reinstalled it. Trust the new key' : 'Cancel', 'ghost', () => done(changed)))); document.body.append(ov); });
function phoneSsh() { sheet('SSH from this phone', async (box, close) => { const draw = async () => { const list = await net.phoneHosts(); body.replaceChildren(...(list.length ? list.map((h) => el('div', { className: 'm-two' }, el('button', { type: 'button', className: 'm-row', onclick: () => { close(); connectPhone(h); } }, el('b', { textContent: h.name }), el('small', { textContent: `${h.username}@${h.host}:${h.port}` })), btn('Edit', 'ghost', () => { close(); phoneHostSheet(h); }))) : [el('p', { className: 'desc', textContent: 'Connects straight from this phone. Nothing passes through Linger. The connection ends when the phone closes the app in the background.' })]), btn('Add a server', 'primary', () => { close(); phoneHostSheet(); }), btn('Show this phone\'s public key', 'ghost', () => { close(); keySheet(); })); }; const body = el('div'); box.append(body); await draw(); }); }
function keySheet() { sheet('This phone\'s key', async (box) => { const k = await net.phoneKey(); const b = btn('Copy', 'primary', async () => { try { await navigator.clipboard.writeText(k.pub); toast('Copied'); } catch { toast('Hold the text to copy it.'); } }); box.append(el('p', { className: 'desc', textContent: 'Add this line to ~/.ssh/authorized_keys on each server. The private half never leaves this phone.' }), el('textarea', { className: 'm-copy', style: 'height:120px', readOnly: true, value: k.pub }), b); }); }
function phoneHostSheet(e = {}) { sheet(e.id ? 'Edit server' : 'Add a server', (box, close) => { const f = (label, props) => { const i = el('input', { autocapitalize: 'off', spellcheck: false, ...props }); return [el('label', {}, label, i), i]; };
  const [a, name] = f('Name', { value: e.name || '', maxLength: 40, autocapitalize: 'words' }), [b, host] = f('Address', { value: e.host || '', inputMode: 'url', placeholder: '192.168.1.20' }), [c, port] = f('Port', { type: 'number', value: e.port || 22 }), [d, username] = f('Username', { value: e.username || '' }); const auth = el('select', {}, el('option', { value: 'key', textContent: 'This phone\'s key (recommended)' }), el('option', { value: 'password', textContent: 'Password, asked each time' })); auth.value = e.auth || 'key'; const keep = el('input', { type: 'checkbox', checked: !!e.keep });
  const msg = el('div', { className: 'err', role: 'status' }); box.append(a, b, c, d, el('label', {}, 'Sign in with', auth), el('label', { className: 'chk' }, keep, ' Keep the session alive with tmux, if the server has it'), msg, btn('Save', 'primary', async () => { try { await net.savePhoneHost({ id: e.id, name: name.value, host: host.value, port: port.value, username: username.value, auth: auth.value, keep: keep.checked }); close(); phoneSsh(); } catch (x) { msg.textContent = x.message; } }), ...(e.id ? [btn('Delete', 'ghost', async () => { await net.removePhoneHost(e.id); close(); phoneSsh(); })] : [])); }); }
function connectPhone(h) { const go = (password) => openTerm(h.name, (x) => net.phoneSession(h.id, x, { password, trust: askTrust }), undefined, true); if (h.auth !== 'password') return go();
  sheet(h.name, (box, close) => { const p = el('input', { type: 'password', autocomplete: 'off' }); const f = el('form', {}, el('label', {}, `Password for ${h.username}`, p), el('button', { type: 'submit', className: 'primary', textContent: 'Connect' })); f.onsubmit = (e) => { e.preventDefault(); close(); go(p.value); }; box.append(f); p.focus(); }); }

// ---------- terminal
const KEYS = { esc: '\x1b', tab: '\t', up: 'A', down: 'B', right: 'C', left: 'D' };
function view(id) { if (locked) id = 'lock'; for (const v of ['home', 'app', 'lock']) $('#' + v).hidden = v !== id; }
async function openTerm(name, start, key, own = false, place = '') {
  const same = key && [...panes].find((p) => p.key === key && !p.exited); if (same) return show(same); if (panes.size >= 8) return toast('Close a session first'); view('app');
  const box = el('div', { className: 'pane' }); $('#stage').append(box); const term = new Terminal({ fontFamily: FONTS[settings.fontFamily]?.css || FONTS.system.css, fontSize: settings.fontSize, scrollback: 3000, cursorBlink: true, theme: xtermTheme(themeById(settings.theme)) }); const fit = new FitAddon(); term.loadAddon(fit); term.open(box);
  const tab = el('div', { className: 'tab' }, btn(name, 'tab-l', () => show(p)), btn('×', 'tab-x', () => closeAsk(p))); const p = { name, key, own, place, box, term, fit, tab, s: null, exited: false, note: 'Connecting…', quiet: false }; panes.add(p); $('#tabs').append(tab);
  for (const [k, v] of Object.entries({ autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false' })) term.textarea.setAttribute(k, v);
  const sized = (c, r) => { p.quiet = true; term.resize(c, r); p.quiet = false; }; term.onResize(({ cols, rows }) => { if (!p.quiet) p.s?.resize(cols, rows); });
  term.onData((d) => { if (p.exited) return; if (ctrl && d.length === 1) { d = ctrlKey(d); setCtrl(false); } p.s?.write(d); }); swipe(p); show(p);
  const h = { data: (d, done) => term.write(d, done), snapshot: (m) => { term.reset(); sized(m.cols, m.rows); term.write(m.d, () => { if (active === p) fit.fit(); }); }, size: (c, r) => { if (c !== term.cols || r !== term.rows) sized(c, r); }, state: (t) => { p.note = t; if (active === p) note(p); }, exit: (code) => { p.exited = true; p.note = 'Ended'; term.write(`\r\n[session ended${code ? ': ' + code : ''}]\r\n`); if (active === p) note(p); } };
  try { const s = await start(h); if (!panes.has(p)) return s.detach(); p.s = s; if (s.key) p.key = s.key; if (!p.exited) h.state(''); s.resize(term.cols, term.rows); } catch (e) { remove(p); toast(e.message); home(); }
}
const note = (p) => { $('#conn').textContent = p.note; $('#conn').hidden = !p.note; };
function show(p) { active = p; view('app'); for (const q of panes) { q.box.hidden = q !== p; q.tab.classList.toggle('on', q === p); } note(p); p.tab.scrollIntoView({ inline: 'nearest' }); requestAnimationFrame(() => { p.fit.fit(); p.s?.resize(p.term.cols, p.term.rows); p.s?.focus(); p.term.focus(); }); }
function remove(p) { panes.delete(p); p.term.dispose(); p.box.remove(); p.tab.remove(); if (active === p) active = null; }
function closeAsk(p) { const gone = () => { remove(p); const n = [...panes].pop(); if (n) show(n); else home(); }; if (p.exited || !p.s) { p.s?.detach(); return gone(); } sheet(p.name, (box, close) => box.append(btn('Leave it running', 'primary', () => { close(); p.s.detach(); gone(); }), btn('End the session', 'ghost', () => { close(); p.s.kill(); p.s.detach(); gone(); }))); }
const setCtrl = (on) => { ctrl = on; $('#ctrl').classList.toggle('on', on); $('#ctrl').setAttribute('aria-pressed', on); };
const ctrlKey = (d) => { const c = d.toUpperCase().charCodeAt(0); return c >= 64 && c <= 95 ? String.fromCharCode(c & 31) : c === 32 ? '\0' : d; };
$('#keys').addEventListener('pointerdown', (e) => e.preventDefault()); // keep the keyboard open
$('#keys').addEventListener('click', async (e) => { const b = e.target.closest('button'), p = active; if (!b || !p) return; if (b.id === 'ctrl') return setCtrl(!ctrl);
  if (b.id === 'paste') { try { const t = await navigator.clipboard.readText(); if (t) p.term.paste(t); } catch { toast('Paste was blocked. Hold the terminal to paste instead.'); } return; }
  let k = b.dataset.k; if (KEYS[k]) { const x = KEYS[k]; k = x.length === 1 && /[A-D]/.test(x) ? (p.term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + x : x; } else if (ctrl) { k = ctrlKey(k); setCtrl(false); } p.s?.write(k); });
// Drag to scroll; hold to copy what is on screen.
function swipe(p) { let hold = 0; const stop = () => clearTimeout(hold); touchScroll(p.box, p.term, { start: () => { stop(); hold = setTimeout(() => copySheet(p), 600); }, moved: stop }); }
function copySheet(p) { const b = p.term.buffer.active, out = []; for (let i = Math.max(0, b.viewportY - 200); i < b.viewportY + p.term.rows; i++) out.push(b.getLine(i)?.translateToString(true) ?? ''); sheet('Select text to copy', (box) => { const t = el('textarea', { className: 'm-copy', readOnly: true, value: out.join('\n').trimEnd() }); box.append(t); t.scrollTop = t.scrollHeight; }); }

// ---------- lock, background, back button
const lockOn = () => localStorage.getItem('linger.lock') !== '0';
async function unlock() { if (net.platform === 'web') return true; try { await BiometricAuth.authenticate({ reason: 'Unlock Linger', allowDeviceCredential: true, androidTitle: 'Unlock Linger' }); return true; } catch (e) { if (/passcodeNotSet|noDeviceCredential/i.test(e?.code || '')) { toast('Set a screen lock on this phone to protect Linger.'); return true; } return false; } }
async function guard(then) { if (!lockOn() || !net.current()) return then(); locked = true; view('lock'); $('#lock').replaceChildren(el('div', { className: 'card' }, el('h2', { textContent: 'Linger is locked' }), btn('Unlock', 'primary', attempt))); async function attempt() { if (unlocking) return; unlocking = true; const ok = await unlock(); unlocking = false; if (ok) { locked = false; away = 0; then(); const f = after; after = null; f?.(); } } attempt(); }
const resume = () => { for (const p of panes) p.s?.wake(); if (active) show(active); else home(); };
App.addListener('appStateChange', ({ isActive }) => { if (unlocking) return; if (!isActive) { away ||= Date.now(); return; } if (locked) return; if (away && Date.now() - away > 60000) return guard(resume); away = 0; resume(); });
App.addListener('backButton', () => { const d = document.querySelector('.dlg-ov'); if (d) { if (!d.querySelector('[role=alertdialog]')) d.remove(); } else if (desk) desk.close(); else if (!$('#app').hidden) { active = null; home(); } else App.minimizeApp(); });
$('#back').onclick = () => { active = null; home(); };
new ResizeObserver(() => { if (active && !$('#app').hidden) active.fit.fit(); }).observe($('#stage'));
net.signedOutHandler(() => { locked = false; desk?.close(); for (const p of [...panes]) if (!p.own) { p.s?.detach(); remove(p); } signInScreen(); });
App.addListener('appUrlOpen', ({ url }) => cameBack(url));
net.restore().then(async () => { guard(home); net.pushOn(openPane); if (!net.current()) cameBack((await App.getLaunchUrl().catch(() => null))?.url); });

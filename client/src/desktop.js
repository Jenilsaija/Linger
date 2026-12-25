// Linger desktop UI. Same look, themes and terminal as the web app; the terminals are local shells and direct SSH sessions run by the
// desktop app's main process (see ../../desktop). All dynamic text goes through textContent, never innerHTML.
import './style.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { THEMES, FONTS, themeById, xtermTheme, applyChrome, cached, cache } from './themes.js';
import { beep, copyText } from './alerts.js';
import { LocalTransport } from './transport.js';
import { mountDesktop } from './rdp-view.js';
import { onFontsLoaded } from './core/fonts.js';
import { describe, keyOf, osName, sessionList } from '../../desktop/src/session-list.mjs';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const panes = new Map(); const early = new Map(); // early: output that arrives before its tab exists
let newVersion = ''; let active = null, tp = null, meta = null, settings = cached();
const toast = (msg) => { if (msg === 'Copied') document.querySelectorAll('.toast.cp').forEach((x) => x.remove()); const t = el('div', { className: 'toast' + (msg === 'Copied' ? ' cp' : ''), role: 'status', textContent: msg }); document.body.append(t); setTimeout(() => t.remove(), 3200); };
applyChrome(themeById(settings.theme)); document.documentElement.classList.add('desktop');

// ---------- small UI helpers
function dialog(title, build) {
  document.querySelector('.dlg-ov')?.remove(); const ov = el('div', { className: 'dlg-ov' }); const box = el('div', { className: 'dlg', role: 'dialog' }); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); panes.get(active)?.term.focus(); }; const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true); ov.onclick = (e) => { if (e.target === ov) close(); }; ov.append(box); document.body.append(ov); build(box, close); return close;
}
const head = (title, close) => { const x = el('button', { type: 'button', className: 'ibtn', title: 'Close', textContent: '×' }); x.onclick = close; return el('div', { className: 'dlg-h' }, el('h2', { textContent: title }), x); };
const field = (label, props = {}, tag = 'input') => { const i = el(tag, props); i.id = 'f' + Math.random().toString(36).slice(2, 8); return [el('label', { htmlFor: i.id, textContent: label }), i]; };
const select = (label, opts, value) => { const [l, s] = field(label, {}, 'select'); for (const [v, t] of opts) s.append(el('option', { value: v, textContent: t, selected: v === value })); return [l, s]; };
const btn = (text, cls = 'ghost sm', onclick) => el('button', { type: 'button', className: cls, textContent: text, onclick });
function menu(button, box, build) {
  const close = () => { box.hidden = true; button.setAttribute('aria-expanded', 'false'); };
  button.onclick = (e) => { e.stopPropagation(); const open = box.hidden; document.querySelectorAll('.menu').forEach((m) => { m.hidden = true; }); document.querySelectorAll('[aria-haspopup]').forEach((b) => b.setAttribute('aria-expanded', 'false')); if (!open) return; box.replaceChildren(); build(box, close); box.hidden = false; button.setAttribute('aria-expanded', 'true'); };
}
const closeMenus = () => { const open = [...document.querySelectorAll('.menu')].filter((m) => !m.hidden); for (const m of open) m.hidden = true; document.querySelectorAll('[aria-haspopup]').forEach((b) => b.setAttribute('aria-expanded', 'false')); return open.length > 0; };
addEventListener('click', closeMenus); addEventListener('keydown', (e) => { if (e.key === 'Escape' && closeMenus()) { e.stopPropagation(); e.preventDefault(); panes.get(active)?.term.focus(); } }, true);
const item = (text, onclick, close) => el('button', { type: 'button', textContent: text, onclick: () => { close(); onclick(); } });

// ---------- sessions
function sizeFor(host, term, fit) { host.hidden = false; const d = fit.proposeDimensions(); return d && d.cols > 1 && d.rows > 1 ? d : { cols: term.cols, rows: term.rows }; }
async function openSession(kind, spec, fallbackName) {
  if (panes.size >= 24) return toast('You have 24 sessions open, close one first');
  $('#empty')?.remove(); const before = active;
  const host = el('div', { className: 'pane', hidden: true }); $('#stage').append(host);
  const term = new Terminal({ cursorBlink: settings.cursorBlink, cursorStyle: settings.cursorStyle, fontFamily: FONTS[settings.fontFamily]?.css || FONTS.system.css, fontSize: settings.fontSize, lineHeight: settings.lineHeight, scrollback: 5000, allowProposedApi: false, theme: xtermTheme(themeById(settings.theme)) });
  const fit = new FitAddon(); term.loadAddon(fit); term.loadAddon(new WebLinksAddon()); term.open(host);
  for (const p of panes.values()) p.host.hidden = true;
  const size = sizeFor(host, term, fit); let info;
  try { info = await tp.open(kind, spec, size); } catch (e) { term.dispose(); host.remove(); toast(e.message); if (before) show(before); if (!panes.size) emptyState(); return; }
  const name = info.label || fallbackName;
  const label = el('button', { type: 'button', className: 'tab-l', textContent: name, title: name }); label.onclick = () => show(info.id);
  const x = el('button', { type: 'button', className: 'tab-x', title: 'Close session', textContent: '×' }); x.setAttribute('aria-label', 'Close ' + name); x.onclick = (e) => { e.stopPropagation(); closeTab(info.id); };
  const tab = el('div', { className: 'tab' }, label, x); tab.oncontextmenu = (e) => { e.preventDefault(); closeTab(info.id); }; $('#tabs').append(tab);
  const p = { id: info.id, term, fit, host, tab, name, exited: false, quiet: false, far: ['cloudPane', 'cloudHost', 'computer'].includes(kind) }; panes.set(info.id, p);
  if (info.d) { sized(p, info.cols, info.rows); term.write(info.d); } for (const f of early.get(info.id) || []) f(p); early.delete(info.id);
  term.onData((d) => { if (!p.exited) tp.write(p.id, d); }); term.onBell(() => { if (!document.hasFocus() || active !== p.id) beep('bell'); });
  wireCopyPaste(p); show(info.id);
  term.onResize(({ cols, rows }) => { if (!p.quiet) tp.resize(p.id, cols, rows); });
  requestAnimationFrame(() => { if (panes.has(p.id)) tp.resize(p.id, term.cols, term.rows); });
  host.addEventListener('focusin', () => { if (p.away) { p.away = false; p.fit.fit(); } }); // using this screen again takes the size back from the other device
}
// A Windows desktop in a tab. `where`: 'here' connects from this computer, 'cloud' through your Linger server.
function openDesktop(where, h) {
  if (panes.size >= 24) return toast('You have 24 sessions open, close one first'); $('#empty')?.remove(); const id = crypto.randomUUID(); const host = el('div', { className: 'pane', hidden: true }); $('#stage').append(host);
  const label = el('button', { type: 'button', className: 'tab-l', textContent: h.name, title: h.name }); label.onclick = () => show(id); const x = el('button', { type: 'button', className: 'tab-x', title: 'Disconnect', textContent: '×' }); x.setAttribute('aria-label', 'Close ' + h.name); x.onclick = (e) => { e.stopPropagation(); closeTab(id); };
  const tab = el('div', { className: 'tab' }, label, x); $('#tabs').append(tab); let view = null; const quiet = { focus() { host.querySelector('.rdp-stage:not([hidden]) canvas')?.focus(); }, dispose() { view.close(); }, options: {} };
  panes.set(id, { id, term: quiet, fit: { fit() {} }, host, tab, name: h.name, exited: false, quiet: true }); show(id);
  view = mountDesktop(host, { name: h.name, username: h.username, domain: h.domain, start: (plain) => tp.rdp(where, h.id, plain), onClose: () => { if (panes.has(id)) queueMicrotask(() => closeTab(id)); } });
}
const connectSaved = (h) => (h.proto === 'rdp' ? openDesktop('here', h) : openSession('host', h.id, h.name));
const sized = (p, cols, rows) => { p.quiet = true; try { p.term.resize(cols, rows); } finally { p.quiet = false; } };
const withPane = (id, f) => { const p = panes.get(id); if (p) return f(p); if (early.size > 32) early.clear(); const q = early.get(id) || []; if (q.length < 500) q.push(f); early.set(id, q); };
function wireOutput() {
  tp.onData((id, d) => withPane(id, (p) => p.term.write(d)));
  tp.onSnapshot((id, x) => withPane(id, (p) => { p.term.reset(); sized(p, x.cols, x.rows); p.term.write(x.d); if (active === id && document.hasFocus()) requestAnimationFrame(() => p.fit.fit()); }));
  tp.onSize((id, cols, rows) => withPane(id, (p) => { if (cols === p.term.cols && rows === p.term.rows) return; sized(p, cols, rows); p.away = true; }));
  tp.onExit((id, code) => withPane(id, () => ended(id, code)));
  tp.onLost((id) => withPane(id, (p) => { ended(id, 0, 'connection to that computer was lost; its session may still be running'); }));
}
function show(id) { const p = panes.get(id); if (!p) return; active = id; for (const q of panes.values()) { q.host.hidden = q !== p; q.tab.classList.toggle('on', q === p); } requestAnimationFrame(() => { p.fit.fit(); p.term.focus(); }); }
// A session that runs somewhere else may be in use on another device, so closing its tab asks first.
function closeTab(id) { const p = panes.get(id); if (!p) return; if (!p.far || p.exited) return dropTab(id, true);
  dialog(p.name, (box, close) => box.append(head(p.name, close), el('p', { className: 'desc', textContent: 'This session runs on another machine. It can keep running after you close the tab, and you can open it again from the list of sessions.' }), btn('Leave it running', 'primary', () => { close(); dropTab(id, false); }), btn('End the session', 'ghost', () => { close(); dropTab(id, true); }))); }
function dropTab(id, end) { const p = panes.get(id); if (!p) return; if (end) tp.kill(id); else tp.leave(id); p.term.dispose(); p.host.remove(); p.tab.remove(); panes.delete(id); if (active === id) { active = null; const next = [...panes.keys()].pop(); if (next) show(next); } if (!panes.size) emptyState(); }
function ended(id, code, why) { const p = panes.get(id); if (!p) return; p.exited = true; p.term.write(`\r\n[${why || 'session ended' + (code ? ': ' + code : '')}] press any key to close this tab\r\n`); p.term.onKey(() => closeTab(id)); p.tab.classList.add('dead'); }

// ---------- copy and paste (selection copies; Ctrl/Cmd+C copies when something is selected; Ctrl+Shift+V pastes; right-click copies or pastes)
function wireCopyPaste(p) {
  const { term, host } = p; let lastCopied = '', dragging = false, timer = 0;
  const copySel = () => { if (!settings.copyOnSelect && settings.copyOnSelect !== undefined) return; if (!term.hasSelection()) return; const t = term.getSelection(); if (!t.trim() || t === lastCopied) return; copyText(t, (ok) => { if (ok) { lastCopied = t; toast('Copied'); } else toast('Could not copy. Press Ctrl+C to copy the selection.'); }); };
  const copyNow = () => { const t = term.getSelection(); if (t) copyText(t, (ok) => { if (ok) { lastCopied = t; toast('Copied'); } }); };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); if (t) term.paste(t); } catch { toast('Paste was blocked'); } };
  host.addEventListener('mousedown', () => { dragging = true; lastCopied = ''; });
  addEventListener('mouseup', () => { if (!dragging) return; dragging = false; clearTimeout(timer); setTimeout(copySel, 0); }, true);
  host.addEventListener('dblclick', () => setTimeout(copySel, 0));
  term.onSelectionChange(() => { if (!term.hasSelection()) { lastCopied = ''; return; } if (dragging) return; clearTimeout(timer); timer = setTimeout(copySel, 500); });
  host.addEventListener('contextmenu', (e) => { e.preventDefault(); if (term.hasSelection()) copyNow(); else paste(); });
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true; const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.code === 'KeyT') { newDefault(); return false; } if (mod && e.shiftKey && e.code === 'KeyW') { closeTab(p.id); return false; }
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) { const id = [...panes.keys()][Number(e.code.slice(5)) - 1]; if (id) show(id); return false; }
    if (mod && !e.altKey && e.code === 'KeyV' && (e.shiftKey || e.metaKey)) { paste(); return false; }
    if (term.hasSelection() && mod && !e.altKey && (e.code === 'KeyC' || (e.code === 'Insert' && e.ctrlKey))) { copyNow(); return false; }
    return true;
  });
}

// ---------- hosts
function keyBox(pub) {
  const cmd = `echo '${pub}' >> ~/.ssh/authorized_keys`; const b1 = btn('Copy public key', 'ghost sm', () => copyText(pub, (ok) => toast(ok ? 'Copied' : 'Could not copy'))); const b2 = btn('Copy install command', 'ghost sm', () => copyText(cmd, (ok) => toast(ok ? 'Copied' : 'Could not copy')));
  return el('div', {}, el('p', { className: 'desc', textContent: 'Add this public key to the server so you can sign in without a password. Run the command on that machine, or paste the key into ~/.ssh/authorized_keys:' }), el('code', { className: 'secret', textContent: pub }), el('div', { className: 'copyrow' }, b1, b2));
}
function hostForm(existing, done) {
  const e = existing || {}; const msg = el('div', { className: 'err', role: 'status' });
  const [lk, kind] = select('Type', [['ssh', 'Terminal (SSH)'], ['rdp', 'Windows desktop (RDP)']], e.proto || 'ssh'); kind.disabled = !!existing; const [ld, dom] = field('Domain (work computers only)', { value: e.domain || '', maxLength: 64, autocapitalize: 'off', spellcheck: false });
  const [ln, name] = field('Name', { value: e.name || '', maxLength: 40, placeholder: 'Home server', required: true });
  const [lh, hostIn] = field('Host or IP address', { value: e.host || '', placeholder: '192.168.1.20 or server.example.com', required: true, autocapitalize: 'off', spellcheck: false });
  const [lp, port] = field('Port', { type: 'number', value: e.port || 22, min: 1, max: 65535 });
  const [lu, user] = field('Username', { value: e.username || '', placeholder: 'pi', required: true, autocapitalize: 'off', spellcheck: false });
  const [lr, remote] = select('Session persistence', [['none', 'Direct shell'], ['tmux', 'Keep alive with tmux'], ['screen', 'Keep alive with screen']], e.remote || 'none');
  const authOpts = existing ? [['keep', existing.keyMode === 'none' ? 'No key (type password when connecting)' : 'Keep the current key'], ['generated', 'Generate a new key'], ['file', 'Use a key file from this computer…'], ['none', 'No key (type password when connecting)']] : [['generated', 'Generate a new key (recommended)'], ['file', 'Use a key file from this computer…'], ['none', 'Password: I will type it when connecting']];
  const [la, auth] = select('Authentication', authOpts, existing ? 'keep' : 'generated');
  const save = el('button', { type: 'submit', className: 'primary', textContent: existing ? 'Save changes' : 'Add host' });
  const sshOnly = el('div', {}, lr, remote, la, auth, el('p', { className: 'desc', textContent: 'Passwords are never saved: you type them in the terminal. Generated keys are encrypted by your operating system. Your first connection shows the server\'s fingerprint and asks you to confirm it.' })), rdpOnly = el('div', {}, ld, dom, el('p', { className: 'desc', textContent: 'You type the Windows password each time you connect; it is never saved. Remote Desktop must be turned on in the Windows settings of that computer.' }));
  const setKind = () => { const r = kind.value === 'rdp'; sshOnly.hidden = r; rdpOnly.hidden = !r; user.required = !r; if (!existing) port.value = r ? 3389 : 22; }; kind.onchange = setKind; setKind();
  const f = el('form', {}, lk, kind, ln, name, lh, hostIn, lp, port, lu, user, sshOnly, rdpOnly, save, msg);
  f.onsubmit = async (ev) => { ev.preventDefault(); save.disabled = true; msg.textContent = '';
    const profile = { name: name.value, host: hostIn.value, port: Number(port.value), username: user.value, ...(kind.value === 'rdp' ? { proto: 'rdp', domain: dom.value } : { remote: remote.value }) };
    const r = existing ? await tp.hosts.update(e.id, profile, auth.value) : await tp.hosts.add(profile, auth.value);
    if (!r.ok) { msg.textContent = r.error; save.disabled = false; return; } meta = await tp.meta(); done(r.host); };
  return f;
}
function manageHosts() {
  dialog('SSH hosts', (box, close) => {
    const draw = (editing, fresh) => { box.replaceChildren(head('SSH hosts', close)); box.append(el('p', { className: 'desc', textContent: 'Connect straight from this computer, including to machines on your own network such as 192.168.1.20. Nothing passes through the cloud.' }));
      if (!meta.sshFound) box.append(el('p', { className: 'err', textContent: 'The OpenSSH client was not found on this computer. On Windows, turn on "OpenSSH Client" in Optional Features.' }));
      if (editing !== null) { box.append(hostForm(editing === 'new' ? null : meta.hosts.find((h) => h.id === editing), (h) => draw(null, h && h.pub ? h : null))); return; }
      if (fresh?.pub) box.append(el('div', { className: 'notice' }, el('b', { textContent: `Last step for "${fresh.name}": authorise this key on the server` }), keyBox(fresh.pub)));
      const list = el('div', { className: 'share-list' }); if (!meta.hosts.length) list.append(el('p', { className: 'desc', textContent: 'No hosts yet.' }));
      for (const h of meta.hosts) { const row = el('div', { className: 'row' }, el('div', {}, el('b', { textContent: h.name }), el('small', { textContent: `${h.username ? h.username + '@' : ''}${h.host}:${h.port}${h.proto === 'rdp' ? ' · Windows desktop' : ''}` })),
        el('div', { className: 'copyrow' }, btn('Connect', 'ghost sm', () => { close(); connectSaved(h); }), btn('Edit', 'ghost sm', () => draw(h.id)),
          btn('Forget key', 'ghost sm', async () => { if (confirm(`Forget the saved server identity for ${h.host}? Only do this if you rebuilt that server yourself.`)) { await tp.hosts.forgetKey(h.id); toast('Server key forgotten'); } }),
          btn('Delete', 'ghost sm', async () => { if (confirm(`Delete "${h.name}"? Its saved key is removed from this computer.`)) { await tp.hosts.remove(h.id); meta = await tp.meta(); draw(null); } }))); list.append(row); }
      box.append(list, btn('Add a host', 'primary', () => draw('new'))); };
    draw(null);
  });
}

// ---------- Linger account, cloud sessions and My computers
function signIn(after) {
  dialog('Sign in to Linger', (box, close) => {
    const [ls, site] = field('Linger address', { value: meta.cloudUrl.replace(/\/app$/, ''), placeholder: 'https://linger.example.com', autocapitalize: 'off', spellcheck: false }); const [le, email] = field('Email', { type: 'email', autocomplete: 'username' });
    const [lp, password] = field('Password (only if you set one)', { type: 'password', autocomplete: 'current-password' }); const [lc, code] = field('Authenticator code or recovery code', { autocapitalize: 'off', spellcheck: false, maxLength: 20, autocomplete: 'one-time-code' });
    const msg = el('div', { className: 'err', role: 'status' }), go = el('button', { type: 'submit', className: 'primary', textContent: 'Sign in' }); const f = el('form', {}, ls, site, le, email, lp, password, lc, code, go, msg);
    f.onsubmit = async (e) => { e.preventDefault(); go.disabled = true; msg.textContent = ''; try { const r = await tp.cloud.setUrl(site.value); if (!r.ok) throw new Error(r.error); await tp.account.login({ email: email.value, code: code.value, password: password.value }); meta = await tp.meta(); close(); after?.(); } catch (x) { msg.textContent = x.message; go.disabled = false; } };
    box.append(head('Sign in to Linger', close), f); (site.value ? email : site).focus(); });
}
const ago = (t) => new Date(t).toLocaleString();
async function cloudSessions() {
  const [st, own] = await Promise.all([tp.account.status(), tp.sessions().catch(() => ({ sessions: [] }))]);
  dialog('Sessions and computers', async (box, close) => {
    const body = el('div', { className: 'share-list' }, el('p', { className: 'desc', textContent: 'Loading…' })); box.append(head('Sessions and computers', close), body); const row = (name, small, ...b) => el('div', { className: 'row' }, el('div', {}, el('b', { textContent: name }), el('small', { textContent: small })), el('div', { className: 'copyrow' }, ...b));
    let l = { panes: [], hosts: [], computers: [] }, problem = ''; if (st.signedIn) try { l = await tp.cloud.list(); } catch (e) { problem = e.message; }
    // One list, wherever a session runs. A tab here gets the key of the session it shows, so nothing is listed twice.
    const keys = new Map([...l.panes.filter((x) => x.open).map((x) => [x.id, [keyOf.cloud(x.id), 'Cloud']]), ...l.computers.flatMap((c) => (c.sessions || []).filter((s) => s.tab).map((s) => [s.tab, [keyOf.computer(c.id, s.id), c.name]]))]);
    const all = sessionList({ here: [...panes.values()].map((p) => ({ id: p.id, name: p.name, ended: p.exited, key: keys.get(p.id)?.[0] || keyOf.device(p.id), place: keys.get(p.id)?.[1] })), device: own.sessions.map((s) => ({ id: s.id, name: s.label })), cloud: l.panes.map((x) => ({ id: x.id, name: x.label })), computers: l.computers.map((c) => ({ id: c.id, name: c.name, sessions: c.sessions?.map((s) => ({ ...s, name: s.label })) || null })), places: { device: 'This computer' } });
    const open = (s) => { close(); const t = s.target; if (t.kind === 'here') show(t.id); else if (t.kind === 'cloud') openSession('cloudPane', t.id, s.name); else if (t.kind === 'device') openSession('adopt', t.id, s.name); else if (t.kind === 'look') computer(l.computers.find((c) => c.id === t.computer)); else openSession('computer', { id: t.computer, what: 'attach', ref: t.id }, s.name); };
    body.replaceChildren(el('h3', { textContent: 'Sessions' }), ...(all.length ? all.map((s) => row(s.name, describe(s), btn({ open: 'Show', ended: 'Show', running: 'Open', unknown: 'Look' }[s.state], 'ghost sm', () => open(s)))) : [el('p', { className: 'desc', textContent: 'Nothing is running.' })]));
    if (!st.signedIn) return body.append(el('p', { className: 'desc', textContent: 'Sign in to see your cloud sessions and your other computers here too.' }), btn('Sign in to Linger', 'primary', () => { close(); signIn(cloudSessions); }));
    if (problem) return body.append(el('p', { className: 'err', textContent: problem }));
    body.append(el('h3', { textContent: 'Cloud SSH hosts' })); if (!l.hosts.length) body.append(el('p', { className: 'desc', textContent: 'Add hosts on the Linger website.' })); for (const h of l.hosts) body.append(row(h.name, h.detail, btn('Connect', 'ghost sm', () => { close(); if (h.proto === 'rdp') openDesktop('cloud', h); else openSession('cloudHost', h.id, h.name); })));
    body.append(el('h3', { textContent: 'My computers' })); if (!l.computers.length) body.append(el('p', { className: 'desc', textContent: 'No other computer is online. On the other computer, open Linger, sign in and turn on "Share this computer".' })); for (const c of l.computers) body.append(row(c.name, osName(c.platform), btn('Open…', 'ghost sm', () => computer(c))));
  });
}
function computer(c) {
  dialog(c.name, async (box, close) => { const body = el('div', { className: 'share-list' }, el('p', { className: 'desc', textContent: 'Connecting. The first time, approve this device on the other computer.' })); box.append(head(c.name, close), body);
    try { const r = await tp.computers.info(c.id, c.name); body.replaceChildren(el('h3', { textContent: 'New terminal' })); for (const s of r.shells) body.append(btn(s.label, 'ghost sm', () => { close(); openSession('computer', { id: c.id, what: 'open', ref: s.id }, s.label); }));
      if (r.sessions.length) body.append(el('h3', { textContent: 'Already running' })); for (const s of r.sessions) body.append(btn(s.label, 'ghost sm', () => { close(); openSession('computer', { id: c.id, what: 'attach', ref: s.id }, s.label); })); } catch (e) { body.replaceChildren(el('p', { className: 'err', textContent: e.message })); } });
}
async function shareComputer() {
  const first = await tp.account.status(); if (!first.signedIn) return signIn(shareComputer);
  dialog('Share this computer', (box, close) => {
    const draw = (s) => { const says = { on: 'On. Your devices can reach this computer.', connecting: 'Connecting…', offline: 'Offline. Trying again…', elsewhere: 'Another copy of Linger took over. Turn sharing off and on to use this one.', off: 'Off.' };
      const act = (label, f) => btn(label, 'ghost sm', async () => { try { await f(); draw(await tp.account.status()); } catch (e) { toast(e.message); } });
      box.replaceChildren(head('Share this computer', close), el('p', { className: 'desc', textContent: 'Use the terminals on this computer (PowerShell, bash and others) from your phone or another computer. This computer must be on and awake. Traffic is encrypted between your devices, so the Linger server cannot read it.' }), el('p', {}, el('b', { textContent: says[s.state] || '' })), act(s.sharing ? 'Turn off' : 'Turn on', () => tp.share.set(!s.sharing)));
      if (s.connected.length) box.append(el('h3', { textContent: 'Connected now' }), ...s.connected.map((c) => el('p', { textContent: `${c.name} (${osName(c.platform)})` })), act('Disconnect all', () => tp.share.disconnect()));
      box.append(el('h3', { textContent: 'Approved devices' })); const list = el('div', { className: 'share-list' }); box.append(list); if (!s.approved.length) list.append(el('p', { className: 'desc', textContent: 'None yet. You will be asked here when a device first connects.' }));
      for (const d of s.approved) list.append(el('div', { className: 'row' }, el('div', {}, el('b', { textContent: d.name }), el('small', { textContent: `${osName(d.platform)}, approved ${ago(d.at)}` })), act('Remove', () => tp.share.forget(d.ref))));
      if (s.log.length) box.append(el('details', {}, el('summary', { textContent: 'Recent activity' }), ...s.log.map((l) => el('p', { className: 'desc', textContent: `${ago(l.at)}: ${l.who} ${l.what}` }))));
      box.append(el('p', { className: 'desc', textContent: `Signed in as ${s.email} on ${s.site}` }), btn('Sign out', 'ghost sm', async () => { await tp.account.logout(); close(); })); };
    draw(first); const off = tp.onChanged(async () => { if (!box.isConnected) return off(); try { draw(await tp.account.status()); } catch { /* window is closing */ } }); });
}

// ---------- updates
function updatesDialog() {
  dialog('Updates', async (box, close) => { const body = el('div', {}); box.append(head('Updates', close), body);
    const draw = (u, msg = '') => { const act = (text, cls, f) => btn(text, cls, async (e) => { e.target.disabled = true; try { draw(await f() || await tp.updates.status()); } catch (x) { draw(await tp.updates.status(), x.message); } }); const auto = el('input', { type: 'checkbox', checked: u.auto }); auto.onchange = () => tp.updates.auto(auto.checked);
      body.replaceChildren(el('p', { textContent: u.busy ? 'Downloading the update…' : u.available ? `Version ${u.available} is available. You have ${u.version}.` : `You have version ${u.version}. No newer version is known.` }), ...(msg ? [el('p', { className: 'err', textContent: msg })] : []),
        el('div', { className: 'copyrow' }, ...(u.available && u.canInstall && !u.busy ? [act('Download and install', 'primary', async () => { await tp.updates.install(); })] : []), btn(u.available ? 'Open the download page' : 'All releases', 'ghost sm', () => tp.updates.page()), act('Check now', 'ghost sm', () => tp.updates.check())), el('label', { className: 'chk' }, auto, ' Look for updates once a day (asks GitHub; sends nothing about you)')); };
    draw(await tp.updates.status()); const off = tp.updates.onChanged(async () => { if (!box.isConnected) return off(); draw(await tp.updates.status()); }); });
}
// ---------- cloud + appearance
function cloud() {
  const open = async () => { const r = await tp.cloud.open(); if (!r.ok) toast(r.error); };
  if (meta.cloudUrl) return open(); setCloudUrl();
}
function setCloudUrl() {
  dialog('Linger Cloud address', (box, close) => { const [l, url] = field('Your Linger site', { placeholder: 'https://linger.example.com', value: meta.cloudUrl.replace(/\/app$/, ''), autocapitalize: 'off', spellcheck: false }); const msg = el('div', { className: 'err' }); const go = el('button', { type: 'button', className: 'primary', textContent: 'Save and open' });
    go.onclick = async () => { const r = await tp.cloud.setUrl(url.value); if (!r.ok) { msg.textContent = r.error; return; } meta = await tp.meta(); close(); cloud(); };
    box.append(head('Linger Cloud address', close), el('p', { className: 'desc', textContent: 'Your cloud account opens in its own protected window, separate from your local terminals. Only https addresses are accepted.' }), l, url, msg, go); url.focus(); });
}
function appearance() {
  dialog('Appearance', (box, close) => { const [l, th] = select('Terminal theme', THEMES.map((t) => [t.id, t.name]), settings.theme); const [lf, fs] = select('Font', Object.entries(FONTS).map(([k, f]) => [k, f.label]), settings.fontFamily); const [lz, size] = field('Font size', { type: 'number', min: 10, max: 28, value: settings.fontSize });
    const cp = el('input', { type: 'checkbox', checked: settings.copyOnSelect !== false }); const cpl = el('label', { className: 'chk' }, cp, ' Copy text when I select it');
    const apply = () => { settings = { ...settings, theme: th.value, fontFamily: fs.value, fontSize: Math.min(28, Math.max(10, Number(size.value) || 14)), copyOnSelect: cp.checked }; cache(settings); applyChrome(themeById(settings.theme)); for (const p of panes.values()) { p.term.options.theme = xtermTheme(themeById(settings.theme)); p.term.options.fontFamily = FONTS[settings.fontFamily]?.css; p.term.options.fontSize = settings.fontSize; p.fit.fit(); } };
    th.onchange = fs.onchange = size.onchange = cp.onchange = apply; box.append(head('Appearance', close), l, th, lf, fs, lz, size, cpl); });
}

// ---------- chrome
const newDefault = () => { const s = meta.shells[0]; if (s) openSession('shell', s.id, s.label); else toast('No local shell was found on this computer'); };
function emptyState() {
  if ($('#empty')) return; const box = el('div', { id: 'empty', className: 'empty' }, el('h2', { textContent: 'Open a terminal' }), el('p', { className: 'desc', textContent: 'Local shells run on this computer. SSH hosts connect directly from here, including to machines on your own network.' }));
  const row = el('div', { className: 'copyrow', style: 'flex-wrap:wrap;justify-content:center' }); for (const s of meta.shells) row.append(btn(s.label, 'primary', () => openSession('shell', s.id, s.label)));
  for (const h of meta.hosts.slice(0, 6)) row.append(btn(`${h.name}`, 'ghost sm', () => connectSaved(h))); row.append(btn('Manage SSH hosts…', 'ghost sm', manageHosts));
  box.append(row); if (!meta.keystore) box.append(el('p', { className: 'desc', textContent: 'Note: no secure key storage was found, so Linger cannot generate and keep SSH keys on this computer. Key files you choose yourself still work.' })); $('#stage').append(box);
}
async function boot() {
  try { tp = new LocalTransport(); meta = await tp.meta(); } catch (e) { document.body.replaceChildren(el('p', { style: 'padding:24px', textContent: 'Linger desktop could not start: ' + e.message })); return; }
  wireOutput(); onFontsLoaded(() => [...panes.values()].filter((p) => p.term.element).map((p) => p.term), () => panes.get(active)?.fit.fit());
  menu($('#new'), $('#newmenu'), (box, close) => { for (const s of meta.shells) box.append(item(s.label, () => openSession('shell', s.id, s.label), close)); if (!meta.shells.length) box.append(el('div', { className: 'sub', textContent: 'No local shell found' }));
    tp.sessions().then(({ sessions }) => { for (const s of sessions) if (!s.ui && !panes.has(s.id)) box.append(item(`Opened from another device: ${s.label}`, () => openSession('adopt', s.id, s.label), close)); }).catch(() => {}); });
  menu($('#hostsbtn'), $('#hostsmenu'), (box, close) => { for (const h of meta.hosts) box.append(item(`${h.name}  ·  ${h.username ? h.username + '@' : ''}${h.host}`, () => connectSaved(h), close)); box.append(item('Manage hosts…', manageHosts, close)); });
  menu($('#mbtn'), $('#menu'), (box, close) => { box.append(item('Sessions and computers…', cloudSessions, close), item('Share this computer…', shareComputer, close), item('Linger website…', cloud, close), item('Linger address…', setCloudUrl, close), item('Appearance', appearance, close), item(newVersion ? `Update to ${newVersion}…` : 'Updates…', updatesDialog, close)); });
  new ResizeObserver(() => { const p = panes.get(active); if (p) p.fit.fit(); }).observe($('#stage'));
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyT') { e.preventDefault(); newDefault(); } });
  tp.updates.onChanged(async () => { const u = await tp.updates.status(); if (u.available && u.available !== newVersion) { newVersion = u.available; toast(`Linger ${newVersion} is available. See the menu.`); } });
  emptyState(); if (meta.shells[0]) newDefault();
}
boot();

import './report.js';
import './style.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { SerializeAddon } from '@xterm/addon-serialize';
import { startRegistration, startAuthentication, browserSupportsWebAuthn } from '@simplewebauthn/browser';

import { icon } from './icons.js';
import { getPrefs, setPrefs, beep, popup, badge, permission, askPermission, copyText } from './alerts.js';
import { THEMES, FONTS, DEFAULTS, themeById, xtermTheme, applyChrome, cached, cache, bootAppearance } from './themes.js';
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const api = async (path, method = 'GET', body) => {
  const r = await fetch('/api' + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j;
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// ---------- auth screens (all dynamic text via textContent: no innerHTML)
const brand = () => el('div', { className: 'brand' }, Object.assign(el('img', { src: '/icons/v2/icon-192.png', width: 28, height: 28, alt: '' })), 'Linger');
function seg(active) {
  const a = el('button', { type: 'button', textContent: 'Sign in', className: active === 'in' ? 'on' : '' }), b = el('button', { type: 'button', textContent: 'Join with invite', className: active === 'up' ? 'on' : '' });
  a.onclick = authScreen; b.onclick = signupScreen; return el('div', { className: 'seg' }, a, b);
}
const field = (label, props) => { const i = el('input', props); const id = 'f' + Math.random().toString(36).slice(2, 7); i.id = id; return [el('label', { htmlFor: id, textContent: label }), i, i]; };
function authScreen() {
  const box = $('#auth'); box.hidden = false; $('#app').hidden = true; box.replaceChildren();
  const err = el('div', { className: 'err', role: 'alert' });
  const [l1, i1] = field('Email', { type: 'email', autocomplete: 'username', inputMode: 'email', autocapitalize: 'off' });
  const [lp, ip] = field('Password (only if you set one)', { type: 'password', autocomplete: 'current-password' });
  const [l2, i2] = field('Authenticator code', { placeholder: '123456 or a recovery code', autocomplete: 'one-time-code', autocapitalize: 'off', spellcheck: false, maxLength: 20 });
  const go = el('button', { className: 'primary', textContent: 'Sign in', type: 'submit' });
  const form = el('form', {}, l1, i1, lp, ip, l2, i2, go); form.onsubmit = async (e) => { e.preventDefault(); go.disabled = true; try { await api('/login', 'POST', { email: i1.value, code: i2.value, password: ip.value || undefined }); boot(); } catch (x) { err.textContent = x.message; go.disabled = false; } };
  const card = el('div', { className: 'card' }, brand(), el('h2', { textContent: 'Welcome back' }), el('p', { className: 'sub', textContent: 'Sign in to your workspace.' }), seg('in'), form);
  if (browserSupportsWebAuthn()) {
    const pk = el('button', { className: 'ghost', type: 'button', textContent: 'Sign in with a passkey' });
    pk.onclick = async () => { try { const { opts, chId } = await api('/passkey/login/options', 'POST', {}); const response = await startAuthentication({ optionsJSON: opts }); await api('/passkey/login/verify', 'POST', { chId, response }); boot(); } catch (x) { err.textContent = x.message || 'Passkey sign-in failed'; } };
    card.append(el('div', { className: 'or', textContent: 'or' }), pk);
  }
  card.append(err, el('div', { className: 'back' }, el('a', { href: '/', textContent: '← Back to website' }))); box.append(card);
}
// Shown once, right after sign-up.
function codesScreen(codes, team) {
  const box = $('#auth'); const text = codes.join('\n'); const copy = el('button', { className: 'ghost', type: 'button', textContent: 'Copy' }), done = el('button', { className: 'primary', type: 'button', textContent: 'I have saved them' });
  copy.onclick = async () => { try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { /* clipboard unavailable */ } }; done.onclick = () => boot();
  box.replaceChildren(el('div', { className: 'card' }, brand(), el('h2', { textContent: 'Save your recovery codes' }), el('p', { className: 'sub', textContent: `${team ? `You joined ${team}. ` : ''}If you lose your authenticator, one of these codes signs you in. Each works once. Keep them in a password manager; they are not shown again.` }), Object.assign(el('code', { className: 'secret', textContent: text }), { style: 'white-space:pre;display:block' }), copy, done));
}
function signupScreen() {
  const box = $('#auth'); box.hidden = false; $('#app').hidden = true; box.replaceChildren(); const err = el('div', { className: 'err', role: 'alert' });
  const [l1, inv] = field('Invite code', { autocapitalize: 'off', spellcheck: false, value: /^#invite=([\w-]{20,60})$/.exec(location.hash)?.[1] || '' }); const step = el('div'); const start = el('button', { className: 'primary', textContent: 'Continue', type: 'submit' });
  const form = el('form', {}, l1, inv, start);
  form.onsubmit = async (e) => { e.preventDefault(); try {
    const s = await api('/signup/start', 'POST', { invite: inv.value.trim() }); const [l2, code] = field('Code from your authenticator', { placeholder: '123456', inputMode: 'numeric', maxLength: 6, autocomplete: 'one-time-code' });
    const fin = el('button', { className: 'primary', textContent: 'Create account', type: 'submit' }); const f2 = el('form', {}, l2, code, fin);
    f2.onsubmit = async (ev) => { ev.preventDefault(); try { const r = await api('/signup/finish', 'POST', { invite: inv.value.trim(), secret: s.secret, code: code.value }); history.replaceState(null, '', '/app'); codesScreen(r.recoveryCodes, r.team); } catch (x) { err.textContent = x.message; } };
    step.replaceChildren(el('p', { className: 'sub', textContent: `Add this key to an authenticator app for ${s.email}:` }), el('code', { className: 'secret', textContent: s.secret }), f2); form.hidden = true; err.textContent = '';
  } catch (x) { err.textContent = x.message; } };
  box.append(el('div', { className: 'card' }, brand(), el('h2', { textContent: 'Join Linger' }), el('p', { className: 'sub', textContent: 'Use the invite you were sent.' }), seg('up'), form, step, err));
}

// ---------- workspace
const panes = new Map(); // id -> {term, fit, ws, host, tab, retry}
let active = null, ctrl = false, localShell = false, isAdmin = false;
let profiles = new Map(); const loadProfiles = async () => { try { const d = await api('/ssh/profiles'); profiles = new Map(d.profiles.map((x) => [x.id, x])); } catch { /* offline */ } };
function toast(msg) { if (msg === 'Copied') document.querySelectorAll('.toast.cp').forEach((x) => x.remove()); const t = el('div', { className: 'toast' + (msg === 'Copied' ? ' cp' : ''), role: 'status', textContent: msg }); document.body.append(t); setTimeout(() => t.remove(), 3200); }
let settings = cached(); applyChrome(themeById(settings.theme)); // instant, from this device's cache
const setConn = (ok, txt) => { const c = $('#conn'); c.textContent = txt; c.className = 'pill ' + (ok ? 'ok' : 'bad'); };

const WS_BASE = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
function connect(p) {
  clearTimeout(p.retry);
  const ws = new WebSocket(`${WS_BASE}/ws/${p.id}`); p.ws = ws;
  ws.onopen = () => { setConn(true, 'connected'); p.delay = 500; };
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data);
    if (m.t === 'snapshot' && p.truth) seedTruth(p, m);
    else if (m.t === 'snapshot') { p.catchingUp = true; setTimeout(() => { p.catchingUp = false; }, 1500); p.term.reset(); if (m.cols && (m.cols !== p.term.cols || m.rows !== p.term.rows)) p.term.resize(m.cols, m.rows); p.term.write(m.d, () => { if (m.exited) p.term.write('\r\n[session ended]\r\n', () => showEnded(p)); }); sendSize(p); onSize(p, m.cols, m.rows); if (p.id === active && document.hasFocus()) claim(p); }
    else if (m.t === 'size') onSize(p, m.cols, m.rows);
    else if (m.t === 'out') { if (p.truth) { if (p.syncing) p.pend.push(m.d); else { p.truth.write(m.d); scheduleRender(p); } } else p.term.write(m.d); noteOutput(p); } else if (m.t === 'exit') { p.term.write(`\r\n[session ended: ${m.exitCode}]\r\n`, () => showEnded(p)); clearTimeout(p.quiet); alertUser(p, 'ended', 'Session ended'); } };
  ws.onclose = (ev) => { if (ev.code === 4401) return boot(); if (ev.code === 4404) return drop(p.id);
    setConn(false, 'reconnecting'); p.delay = Math.min((p.delay || 500) * 2, 8000); p.retry = setTimeout(() => panes.has(p.id) && connect(p), p.delay); };
}
// One terminal has one size. The device you are using decides it; other devices show the real size and say so.
const ownSize = (p) => { const d = p.fit.proposeDimensions(); return d && d.cols > 1 && d.rows > 1 ? d : { cols: p.term.cols, rows: p.term.rows }; };
const sendSize = (p) => { if (p.ws?.readyState !== 1) return; const s = ownSize(p); p.ws.send(JSON.stringify({ t: 'resize', cols: s.cols, rows: s.rows })); };
// A terminal has one size at a time. The device you are using owns it; any other device that shows the same session scales the whole
// screen down to fit (no buttons, nothing to click), and takes over the size the moment you touch, scroll or type on it.
const MIN_ZOOM = 0.75; // never shrink a full-screen app below this: smaller than that is unreadable on a phone
function applyScale(p) {
  const t = p.term.element; if (!t) return; p.host.classList.toggle('lb', !!p.lb);
  const clear = () => { t.style.transform = ''; t.style.transformOrigin = ''; t.style.zoom = ''; p.host.classList.remove('pan'); };
  if (!p.lb || p.reflow) return clear();
  t.style.zoom = ''; const scr = t.querySelector('.xterm-screen'); const w = scr?.offsetWidth, h = scr?.offsetHeight; if (!w || !h) return;
  p.cell = { w: w / p.term.cols, h: h / p.term.rows };
  const cs = getComputedStyle(t); const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const fit = Math.min(1, (p.host.clientWidth - padX) / w, (p.host.clientHeight - padY) / h); const k = Math.min(1, Math.max(fit, MIN_ZOOM));
  t.style.transform = ''; t.style.zoom = k < 1 ? String(k) : ''; p.host.classList.toggle('pan', k > fit + 0.01); // pan = the screen is bigger than the window: drag to look around
  if (p.host.classList.contains('pan')) followCursor(p);
}
// While you are not panning by hand, keep the cursor (where the action is) in view.
function followCursor(p) {
  if (!p.truth || !p.cell || Date.now() - (p.panAt || 0) < 4000) return; const b = p.truth.buffer.active; const k = parseFloat(p.term.element.style.zoom) || 1;
  p.host.scrollLeft = Math.max(0, (b.cursorX + 0.5) * p.cell.w * k - p.host.clientWidth * 0.5); p.host.scrollTop = Math.max(0, (b.cursorY + 0.5) * p.cell.h * k - p.host.clientHeight * 0.5);
}
function setLetterbox(p, on) { const was = p.lb; p.lb = on; if (on && !was) enterIdle(p); else if (!on && was) leaveIdle(p); applyScale(p); }

// ---- the idle device's own view of a session
// The real terminal has one size (set by the device in use). While another device is in use, this device keeps an exact hidden copy of the
// real screen ("truth", fed the same output) and shows it re-wrapped to THIS device's width, so text stays full size and readable.
// A full-screen app (vim, htop, tmux) draws by exact position and cannot be re-wrapped, so for those the whole screen is scaled to fit instead.
function enterIdle(p) {
  if (p.truth) return;
  const t = new Terminal({ cols: p.term.cols, rows: p.term.rows, scrollback: 3000, allowProposedApi: true }); const ser = new SerializeAddon(); t.loadAddon(ser);
  p.truth = t; p.ser = ser; p.syncing = true; p.pend = []; if (p.ws?.readyState === 1) p.ws.send(JSON.stringify({ t: 'sync' })); // the copy starts from a fresh snapshot of the real screen
  if (!p.scrollHook) p.scrollHook = p.term.onScroll(() => { if (p.dirty) scheduleRender(p); });
}
function seedTruth(p, m) {
  const t = p.truth; t.reset(); if (m.cols && (m.cols !== t.cols || m.rows !== t.rows)) t.resize(m.cols, m.rows);
  t.write(m.d, () => { p.syncing = false; for (const d of p.pend.splice(0)) t.write(d); t.write('', () => renderIdle(p)); });
}
function leaveIdle(p) { // this device became the one in use: show the real screen again, at the real size
  const t = p.truth; if (!t) return; p.truth = null; p.syncing = false; p.reflow = false; clearTimeout(p.rt); p.dirty = false;
  const snap = p.ser.serialize(); p.ser = null; const cols = t.cols, rows = t.rows; t.dispose();
  p.term.reset(); p.term.resize(cols, rows); p.term.write(snap); applyScale(p);
}
function scheduleRender(p) { if (p.rt) return; p.rt = setTimeout(() => { p.rt = 0; renderIdle(p); }, 110); }
function renderIdle(p) {
  const t = p.truth; if (!t || p.syncing) return; const b = p.term.buffer.active;
  if (p.term.hasSelection() || b.viewportY < b.baseY) { p.dirty = true; return; } // do not yank the view while you are selecting or reading history
  p.dirty = false;
  if (t.buffer.active.type === 'alternate') { p.reflow = false; p.term.reset(); if (p.term.cols !== t.cols || p.term.rows !== t.rows) p.term.resize(t.cols, t.rows); p.term.write(p.ser.serialize()); applyScale(p); return; }
  p.reflow = true; applyScale(p); p.fit.fit();
  const data = p.ser.serialize({ scrollback: 800, excludeModes: true }).replace(/(\x1b\[\d+;\d+H)+$/, '');
  p.term.write('\x1bc' + data);
}
function onSize(p, cols, rows) { if (!cols || !rows) return; const hidden = p.host.hidden; const o = ownSize(p); setLetterbox(p, !hidden && (o.cols !== cols || o.rows !== rows));
  if (p.truth) { if (p.truth.cols !== cols || p.truth.rows !== rows) { p.truth.resize(cols, rows); scheduleRender(p); } return; }
  if (p.term.cols !== cols || p.term.rows !== rows) p.term.resize(cols, rows); requestAnimationFrame(() => applyScale(p)); }
// soft = "I'm here" (granted only if the other device hasn't been typing lately); hard = I typed or tapped the button.
function claim(p, hard = false) { if (!p || p.ws?.readyState !== 1 || p.host.hidden) return; sendSize(p); p.ws.send(JSON.stringify({ t: 'focus', hard })); }
function send(p, d) { if (p.ws?.readyState === 1) p.ws.send(JSON.stringify({ t: 'in', d })); }

function addPane(info) {
  if (panes.has(info.id)) return;
  $('#empty')?.remove(); const host = el('div', { className: 'pane', hidden: true }); $('#stage').append(host);
  const prof = profiles.get(info.profile); const override = prof?.theme ? themeById(prof.theme) : null;
  const term = new Terminal({ cursorBlink: settings.cursorBlink, cursorStyle: settings.cursorStyle, fontFamily: FONTS[settings.fontFamily]?.css || FONTS.system.css, fontSize: settings.fontSize, lineHeight: settings.lineHeight, scrollback: 3000, allowProposedApi: false, theme: xtermTheme(override || themeById(settings.theme)) });
  const fit = new FitAddon(); term.loadAddon(fit); term.loadAddon(new WebLinksAddon()); term.open(host);
  const base = info.label || 'shell ' + (panes.size + 1); const name = names[info.id] || base;
  const label = el('button', { type: 'button', className: 'tab-l', textContent: name, title: name }); label.onclick = () => show(info.id); label.ondblclick = () => renamePane(info.id);
  const xbtn = el('button', { type: 'button', className: 'tab-x', title: 'Close session', textContent: '×' }); xbtn.setAttribute('aria-label', 'Close ' + name); xbtn.onclick = (e) => { e.stopPropagation(); closePane(info.id); };
  const tab = el('div', { className: 'tab' }, ...(override ? [Object.assign(el('i', { className: 'tdot' }), { title: 'Host theme: ' + override.name })] : []), label, xbtn); if (override) tab.querySelector('.tdot').style.background = override.accent; tab.oncontextmenu = (e) => { e.preventDefault(); closePane(info.id); };
  $('#tabs').append(tab);
  const p = { id: info.id, term, fit, host, tab, profile: info.profile, kind: info.kind, override, name, base }; panes.set(info.id, p);
  term.onData((d) => { if (p.lb) claim(p, true); if (ctrl && d.length === 1) { d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31); ctrl = false; $('#ctrl').classList.remove('on'); } send(p, d); });
  // Touch scrolling: the terminal library only reacts to a mouse wheel, so a finger swipe is turned into wheel events (this keeps scrollback,
  // full-screen apps like vim/less and tmux mouse mode working), with a little momentum after you lift your finger.
  // touch-action:none makes the browser hand the gesture to us instead of trying to pan the page.
  host.style.touchAction = 'none';
  { let y0 = 0, last = 0, lastT = 0, vel = 0, moving = false, raf = 0, id = null;
    const wheel = (dy, e) => { const root = term.element; if (!root) return; const t = root.querySelector('.xterm-screen') || root; const r = t.getBoundingClientRect(); t.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true, clientX: e?.clientX ?? r.left + r.width / 2, clientY: e?.clientY ?? r.top + r.height / 2 })); };
    let lx = 0; host.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; cancelAnimationFrame(raf); if (id !== null) { id = null; return; } id = e.pointerId; lx = e.clientX; y0 = last = e.clientY; lastT = e.timeStamp; vel = 0; moving = false; });
    host.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; const y = e.clientY;
      if (!moving) { if (Math.abs(y - y0) < 8 || term.hasSelection()) return; moving = true; last = y; try { host.setPointerCapture(id); } catch { /* gone */ } }
      if (host.classList.contains('pan')) { host.scrollBy(lx - e.clientX, last - y); lx = e.clientX; last = y; p.panAt = Date.now(); e.preventDefault(); return; }
      const dy = last - y; last = y; const dt = Math.max(1, e.timeStamp - lastT); lastT = e.timeStamp; vel = 0.8 * vel + 0.2 * (dy / dt); if (dy) wheel(dy * 1.4, e); e.preventDefault(); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; if (!moving) return; moving = false; let v = vel * 16 * 1.4; const step = () => { if (Math.abs(v) < 0.6) return; wheel(v); v *= 0.94; raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); };
    host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end); }
  // Copy on select: after a drag or a long-press selection finishes, or a keyboard selection settles.
  let copyTimer = 0, lastCopied = '';
  const copySel = () => {  if (!getPrefs().copyOnSelect || !term.hasSelection()) return; const t = term.getSelection(); if (!t.trim() || t === lastCopied) return; copyText(t, (ok) => { if (ok) { lastCopied = t; toast('Copied'); } else toast('Could not copy. Press Ctrl+C to copy the selection.'); }); };
  // Keyboard and menu copy, so it also works in an installed app window (which has no browser menu): Ctrl/Cmd+C copies when text is selected
  // (with nothing selected it is still the interrupt key), Ctrl+Shift+C and Ctrl+Insert always copy, and right-click copies a selection.
  const copyNow = () => { const t = term.getSelection(); if (!t) return; copyText(t, (ok) => { if (ok) { lastCopied = t; toast('Copied'); } else toast('Could not copy. Your browser blocked clipboard access.'); }); };
  term.attachCustomKeyEventHandler((e) => { if (e.type !== 'keydown' || !term.hasSelection()) return true;
    const mod = e.ctrlKey || e.metaKey; if (mod && !e.altKey && (e.code === 'KeyC' || (e.code === 'Insert' && e.ctrlKey))) { copyNow(); return false; } return true; });
  host.addEventListener('contextmenu', (e) => { if (term.hasSelection()) { e.preventDefault(); copyNow(); } });
  // Mouse: copy the instant the button is released, even if that happens outside the terminal (a drag that ends past the edge).
  let dragging = false; host.addEventListener('mousedown', () => { dragging = true; lastCopied = ''; });
  addEventListener('mouseup', () => { if (!dragging) return; dragging = false; clearTimeout(copyTimer); setTimeout(copySel, 0); }, true);
  host.addEventListener('dblclick', () => setTimeout(copySel, 0)); host.addEventListener('touchend', () => { clearTimeout(copyTimer); copyTimer = setTimeout(copySel, 350); });
  // Anything else (shift+arrows, long-press handles on a phone, select all): copy shortly after the selection settles.
  term.onSelectionChange(() => { if (!term.hasSelection()) { lastCopied = ''; return; } if (dragging) return; clearTimeout(copyTimer); copyTimer = setTimeout(copySel, 500); });
  term.onResize(() => sendSize(p)); term.onBell(() => { if (getPrefs().sound) beep('bell'); alertUser(p, 'bell', 'Bell (a command asked for your attention)', true); });
  // Using this device (a tap or click, or typing) makes it the one that sets the terminal size. Scrolling does not, so you can read history on the other device.
  { let dx = 0, dy = 0, dt = 0; host.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; dt = e.timeStamp; }, { capture: true, passive: true });
    host.addEventListener('pointerup', (e) => { if (p.lb && Math.hypot(e.clientX - dx, e.clientY - dy) < 8 && e.timeStamp - dt < 700 && !term.hasSelection()) claim(p, true); }, { capture: true, passive: true }); }
  new ResizeObserver(() => { if (active !== info.id) return; if (p.lb) { sendSize(p); applyScale(p); if (p.truth) scheduleRender(p); } else fit.fit(); }).observe(host);
  show(info.id); fit.fit(); connect(p);
}
function show(id) { active = id; panes.get(id)?.tab.classList.remove('ping'); queueMicrotask(() => { updateSw(); recount(); }); for (const [k, p] of panes) { p.host.hidden = k !== id; p.tab.classList.toggle('on', k === id); }
  panes.get(id)?.tab.scrollIntoView({ inline: 'nearest', block: 'nearest' }); const p = panes.get(id); requestAnimationFrame(() => { p.fit.fit(); p.term.focus(); claim(p); }); }
function drop(id) { const p = panes.get(id); if (!p) return; clearTimeout(p.retry); p.ws?.close(); p.term.dispose(); p.host.remove(); p.tab.remove(); panes.delete(id); if (active === id) { const n = [...panes.keys()][0]; n ? show(n) : (active = null); } if (!panes.size && !localShell) renderEmpty(); updateSw(); }
const store = { get: (k) => { try { return localStorage.getItem('linger.' + k); } catch { return null; } }, set: (k) => { try { localStorage.setItem('linger.' + k, '1'); } catch { /* storage blocked */ } } };
// First steps, ticked off from the account's real state. Disappears when everything is done or when it is dismissed.
async function guide(box, all) {
  const acc = await api('/account'), pr = all.filter((x) => x.proto !== 'rdp').at(-1), copy = el('button', { type: 'button', className: 'linkish', textContent: 'Copy the command to run on it' });
  if (pr?.pub) copy.onclick = async () => { try { await navigator.clipboard.writeText(`mkdir -p ~/.ssh && echo '${pr.pub.trim()}' >> ~/.ssh/authorized_keys && chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys`); copy.textContent = 'Copied. Run it on ' + pr.name; } catch { location.href = '/ssh'; } };
  const steps = [[all.length > 0, 'Add a server', el('a', { href: '/ssh', textContent: 'Address and username' })], [all.some((x) => x.last_used), 'Let Linger in, then connect', pr?.pub ? copy : el('span', { textContent: all.length ? 'Choose your server below' : 'Linger makes a key for you to add' })],
    [acc.passkeys.length > 0, 'Add a passkey', el('a', { href: '/account', textContent: 'Sign in with your fingerprint or face' })], [acc.recoveryLeft > 0, 'Save recovery codes', el('a', { href: '/account', textContent: 'For when you lose your phone' })], [!!store.get('resumed'), 'Come back to a running session', el('span', { textContent: 'Start something, close this page, then open Linger again, here or on another device' })]];
  if (steps.every(([ok]) => ok)) return store.set('guide');
  const x = el('button', { type: 'button', className: 'linkish', textContent: 'Hide this list' }), d = el('div', { className: 'guide' }, el('b', { textContent: `First steps: ${steps.filter(([ok]) => ok).length} of ${steps.length}` }), el('ol', {}, ...steps.map(([ok, t, how]) => el('li', { className: ok ? 'done' : '' }, el('span', { className: 'gt', textContent: (ok ? '✓ ' : '') + t }), ...(ok ? [] : [how])))), x);
  x.onclick = () => { store.set('guide'); d.remove(); }; box.append(d);
}
async function renderEmpty() {
  if ($('#empty') || panes.size) return;
  const box = el('div', { id: 'empty' }); $('#stage').append(box);
  const h = el('h2', { textContent: 'Connect to a server' }), p = el('p', { textContent: 'Pick a saved host. The session keeps running when you close this tab, so you can pick it up from any device.' });
  const list = el('div', { className: 'hosts' }); box.append(h, p, list);
  try { await loadProfiles(); const all = [...profiles.values()].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name));
    if (!store.get('guide')) await guide(box, all); if (!all.length) { h.textContent = 'Welcome to Linger'; p.textContent = 'Your terminal keeps running after you close this page. Let\'s set it up.'; list.remove(); }
    for (const pr of all) { const b = el('button', { type: 'button', className: 'host' }, el('b', { textContent: (pr.favorite ? '★ ' : '') + pr.name }), el('small', { textContent: `${pr.grp ? pr.grp + ' · ' : ''}${pr.username}@${pr.host}:${pr.port}` })); b.onclick = () => connectHost(pr.id, b); list.append(b); }
    box.append(el('a', { className: 'primary-link', href: '/ssh', textContent: all.length ? 'Manage SSH hosts' : 'Add your first server' }), el('p', { className: 'hint', textContent: all.length ? 'Tip: press ' + (/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl+Shift+K') + ' to jump to any host.' : '' }));
  } catch (x) { p.textContent = x.message; } }
function tail(p) { const b = p.term.buffer.active; let out = ''; for (let i = Math.max(0, b.length - 60); i < b.length; i++) out += (b.getLine(i)?.translateToString(true) || '') + '\n'; return out; }
// Say in plain words why an SSH session probably ended, and what to do about it.
function whyEnded(p) {
  if (p.kind !== 'ssh') return null; const t = tail(p);
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(t)) return { kind: 'hostkey', msg: "This server's identity key is different from the one Linger remembered. That's normal if you reinstalled the server. It can also mean someone is intercepting the connection, so only continue if you know the server changed." };
  if (/Permission denied/i.test(t)) return { kind: 'auth', msg: "The server refused the sign-in. Check that this host's public key is in ~/.ssh/authorized_keys for that user, or that you typed the right password." };
  if (/timed out|No route to host|Connection refused|Could not resolve/i.test(t)) return { kind: 'net', msg: "Linger couldn't reach the server. Check the address and port, and that SSH is running and open to the internet." };
  if (/Connection (closed|reset)|broken pipe/i.test(t)) return { kind: 'drop', msg: 'The connection dropped. If the server was restarting, reconnecting usually works.' };
  return null;
}
function showEnded(p) {
  if (p.host.querySelector('.ended')) return; p.ended = true; updateSw(); const can = p.kind === 'ssh' && p.profile && profiles.has(p.profile); const why = whyEnded(p);
  const bar = el('div', { className: 'ended', role: 'alert' }, el('div', { className: 'why' }, el('b', { textContent: why?.kind === 'hostkey' ? 'Server key changed' : why ? 'Couldn\'t stay connected' : 'This session has ended' }), ...(why ? [el('p', { textContent: why.msg })] : [])));
  const reconnect = async () => { const info = await api('/ssh/connect', 'POST', { id: p.profile }); addPane(info); try { await api('/panes/' + p.id, 'DELETE'); } catch { /* ignore */ } drop(p.id); };
  const acts = el('div', { className: 'acts' });
  if (why?.kind === 'hostkey' && can) { const t = el('button', { type: 'button', className: 'rc', textContent: 'I changed the server. Trust the new key' }); t.onclick = async () => { if (!confirm('Trust the new key for this server? Only do this if you reinstalled or rebuilt it yourself.')) return; t.disabled = true; try { await api(`/ssh/profiles/${p.profile}/forget-host-key`, 'POST', {}); await reconnect(); } catch (x) { toast(x.message); t.disabled = false; } }; acts.append(t); }
  else if (can) { const r = el('button', { type: 'button', className: 'rc', textContent: 'Reconnect' }); r.onclick = async () => { r.disabled = true; try { await reconnect(); } catch (x) { toast(x.message); r.disabled = false; } }; acts.append(r); }
  if (why?.kind === 'auth' || why?.kind === 'net') acts.append(Object.assign(el('a', { href: '/ssh', textContent: 'Edit host' }), { className: 'lnk' }));
  const c = el('button', { type: 'button', textContent: 'Close tab' }); c.onclick = async () => { try { await api('/panes/' + p.id, 'DELETE'); } catch { /* ignore */ } drop(p.id); }; acts.append(c); bar.append(acts); p.host.append(bar);
}
async function connectHost(id, btn) { if (profiles.get(id)?.proto === 'rdp') { location.href = '/rdp?host=' + encodeURIComponent(id); return; } if (btn) btn.disabled = true; try { addPane(await api('/ssh/connect', 'POST', { id })); } catch (x) { alert(x.message); if (btn) btn.disabled = false; } }
const names = (() => { try { return JSON.parse(localStorage.getItem('kestrel.names') || '{}'); } catch { return {}; } })();
function renamePane(id) { const p = panes.get(id); if (!p) return; const n = prompt('Name this tab', p.name); if (n === null) return; const v = n.trim().slice(0, 40); if (v) names[id] = v; else delete names[id]; try { localStorage.setItem('kestrel.names', JSON.stringify(names)); } catch { /* storage full */ } p.name = v || p.base; const l = p.tab.querySelector('.tab-l'); l.textContent = p.name; l.title = p.name; updateSw(); }
async function closePane(id) { if (!confirm('End this session? Anything still running in it will stop.')) return; try { await api('/panes/' + id, 'DELETE'); } catch { /* already gone */ } drop(id); }
const fontsReady = () => Promise.race([document.fonts.load('14px "IBM Plex Mono"').catch(() => 0), new Promise((r) => setTimeout(r, 1500))]);
function applySettings(next) {
  settings = { ...DEFAULTS, ...next }; cache(settings); const t = themeById(settings.theme); applyChrome(t);
  for (const p of panes.values()) { const o = p.term.options; o.theme = xtermTheme(p.override || t); o.fontSize = settings.fontSize; o.fontFamily = FONTS[settings.fontFamily]?.css || FONTS.system.css; o.lineHeight = settings.lineHeight; o.cursorStyle = settings.cursorStyle; o.cursorBlink = settings.cursorBlink; if (p.id === active) requestAnimationFrame(() => p.fit.fit()); }
  fontsReady().then(() => { for (const p of panes.values()) { p.term.options.fontFamily = FONTS[settings.fontFamily]?.css || FONTS.system.css; if (p.id === active) p.fit.fit(); } });
}
let saveT; const saveSettings = () => { clearTimeout(saveT); saveT = setTimeout(() => api('/settings', 'POST', settings).catch(() => {}), 400); };
function openAppearance() {
  if ($('#appr-ov')) return; const ov = el('div', { id: 'appr-ov' }); const panel = el('aside', { id: 'appr', role: 'dialog' }); panel.setAttribute('aria-label', 'Appearance'); panel.setAttribute('aria-modal', 'true');
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); }; const esc = (e) => e.key === 'Escape' && close();
  const x = el('button', { className: 'ibtn', type: 'button', textContent: '×', title: 'Close' }); x.onclick = close; document.addEventListener('keydown', esc); ov.onclick = (e) => { if (e.target === ov) close(); };
  const body = el('div', { className: 'body' }); panel.append(el('header', {}, el('h2', { textContent: 'Appearance' }), x), body); ov.append(panel); document.body.append(ov);
  const set = (patch) => { applySettings({ ...settings, ...patch }); saveSettings(); render(); };
  const render = () => {
    const cur = themeById(settings.theme); body.replaceChildren(); const grid = el('div', { className: 'themes', role: 'radiogroup' });
    for (const t of THEMES) { const sw = el('div', { className: 'sw' }, el('div', { textContent: 'user@host:~$ ls' })); sw.style.background = t.bg; sw.style.color = t.fg;
      const dots = el('div', { className: 'dots' }); for (const i of [1, 2, 3, 4, 5, 6]) { const d = el('i'); d.style.background = t.ansi[i]; dots.append(d); } sw.append(dots);
      const b = el('button', { type: 'button', className: 'theme' + (t.id === cur.id ? ' on' : '') }, sw, el('div', { className: 'nm' }, el('b', { textContent: t.name }), el('span', { className: 'ck', textContent: t.id === cur.id ? '✓' : '' })));
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(t.id === cur.id)); b.onclick = () => set({ theme: t.id }); grid.append(b); }
    const pv = el('div', { className: 'pv' }); pv.style.background = cur.bg; pv.style.color = cur.fg; pv.style.fontSize = settings.fontSize + 'px'; pv.style.lineHeight = String(settings.lineHeight); pv.style.fontFamily = FONTS[settings.fontFamily]?.css;
    const span = (txt, c) => { const e = el('span', { textContent: txt }); e.style.color = c; return e; }; pv.append(span('deploy@prod', cur.ansi[2]), span(':', cur.fg), span('~/app', cur.ansi[4]), span('$ git status\n', cur.fg), span('On branch ', cur.fg), span('main', cur.ansi[6]), span('\n  modified:   ', cur.fg), span('server.js\n', cur.ansi[1]), span('  new file:   ', cur.fg), span('notes.md', cur.ansi[3]));
    const range = (label, key, min, max, step, fmt) => { const inp = el('input', { type: 'range', min, max, step, value: settings[key] }); const out = el('output', { textContent: fmt(settings[key]) }); inp.oninput = () => { out.textContent = fmt(Number(inp.value)); applySettings({ ...settings, [key]: Number(inp.value) }); saveSettings(); pv.style.fontSize = settings.fontSize + 'px'; pv.style.lineHeight = String(settings.lineHeight); }; inp.setAttribute('aria-label', label); return el('div', { className: 'ctl' }, el('label', { textContent: label }), inp, out); };
    const sel = (label, key, opts) => { const s2 = el('select'); for (const [v, t] of opts) s2.append(el('option', { value: v, textContent: t, selected: String(settings[key]) === v })); s2.onchange = () => set({ [key]: s2.value }); s2.setAttribute('aria-label', label); return el('div', { className: 'ctl' }, el('label', { textContent: label }), s2); };
    const blink = el('input', { type: 'checkbox', checked: settings.cursorBlink }); blink.onchange = () => set({ cursorBlink: blink.checked }); blink.setAttribute('aria-label', 'Blinking cursor');
    const reset = el('button', { type: 'button', className: 'reset', textContent: 'Reset to defaults' }); reset.onclick = () => set({ ...DEFAULTS });
    body.append(el('h3', { textContent: 'Theme' }), grid, el('h3', { textContent: 'Preview' }), pv, el('h3', { textContent: 'Text' }), range('Font size', 'fontSize', 10, 24, 1, (v) => v + ' px'), range('Line height', 'lineHeight', 1, 1.6, 0.05, (v) => v.toFixed(2)),
      sel('Font', 'fontFamily', Object.entries(FONTS).map(([k, v]) => [k, v.label])), el('h3', { textContent: 'Cursor' }), sel('Style', 'cursorStyle', [['block', 'Block'], ['bar', 'Bar'], ['underline', 'Underline']]), el('div', { className: 'ctl' }, el('label', { textContent: 'Blinking' }), blink), reset);
  };
  render();
}
function dialog(title, build) {
  document.querySelector('.dlg-ov')?.remove(); const ov = el('div', { className: 'dlg-ov' }); const box = el('div', { className: 'dlg', role: 'dialog' }); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); active && panes.get(active)?.term.focus(); }; const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true); ov.onclick = (e) => { if (e.target === ov) close(); }; ov.append(box); document.body.append(ov); build(box, close); return close;
}
const sendText = (txt) => { const p = panes.get(active); if (!p) { toast('Open a session first'); return false; } send(p, txt.replace(/\r?\n/g, '\r')); p.term.focus(); return true; };
async function openPalette() {
  const [snips] = await Promise.all([api('/snippets').then((d) => d.snippets).catch(() => []), loadProfiles()]);
  const items = [];
  for (const pr of [...profiles.values()].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name))) items.push({ k: 'Connect', t: (pr.favorite ? '★ ' : '') + pr.name, s: `${pr.username}@${pr.host}${pr.grp ? ' · ' + pr.grp : ''}`, run: () => connectHost(pr.id) });
  for (const [id, p] of panes) items.push({ k: 'Switch', t: p.name, s: 'open session', run: () => show(id) });
  for (const sn of snips) items.push({ k: 'Run', t: sn.name, s: sn.command.split('\n')[0].slice(0, 70), run: () => sendText(sn.command + '\n') });
  items.push({ k: 'Do', t: 'Alerts and clipboard', s: 'bell, finished, copy on select', run: openAlerts }, { k: 'Do', t: 'Appearance & themes', s: 'colors, font, cursor', run: openAppearance }, { k: 'Do', t: 'Keyboard shortcuts', s: 'what to press', run: openShortcuts }, ...(active ? [{ k: 'Do', t: 'Rename this tab', s: 'or double-click the tab', run: () => renamePane(active) }] : []), { k: 'Do', t: 'Share this session…', s: 'read-only live link', run: openShare }, { k: 'Go', t: 'Manage SSH hosts', s: '', run: () => (location.href = '/ssh') }, { k: 'Go', t: 'Manage snippets', s: '', run: () => (location.href = '/snippets') },
    { k: 'Go', t: 'Account settings', s: '', run: () => (location.href = '/account') }, ...(active ? [{ k: 'Do', t: 'Close current session', s: '', run: () => closePane(active) }] : []));
  dialog('Command palette', (box, close) => {
    box.classList.add('pal'); const input = el('input', { type: 'text', placeholder: 'Type to search hosts, sessions, snippets, actions…', autocomplete: 'off', spellcheck: false }); input.setAttribute('aria-label', 'Search'); const list = el('div', { className: 'pal-list', role: 'listbox' }); box.append(input, list);
    let sel = 0, shown = []; const score = (q, t) => { q = q.toLowerCase(); t = t.toLowerCase(); if (!q) return 1; if (t.includes(q)) return 100 - t.indexOf(q); let i = 0; for (const ch of t) if (ch === q[i]) i++; return i === q.length ? 10 : 0; };
    const draw = () => { const q = input.value.trim(); shown = items.map((it) => ({ it, sc: Math.max(score(q, it.t), score(q, it.s) * 0.6, score(q, it.k) * 0.3) })).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc).map((x) => x.it).slice(0, 40); sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.replaceChildren(...(shown.length ? shown.map((it, i) => { const r = el('button', { type: 'button', className: 'pal-item' + (i === sel ? ' on' : '') }, el('span', { className: 'pk', textContent: it.k }), el('span', { className: 'pt' }, el('b', { textContent: it.t }), el('small', { textContent: it.s }))); r.setAttribute('role', 'option'); r.onclick = () => { close(); it.run(); }; return r; }) : [el('div', { className: 'pal-empty', textContent: 'No matches' })]));
      list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); };
    input.oninput = () => { sel = 0; draw(); }; input.onkeydown = (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); draw(); } else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); } else if (e.key === 'Enter' && shown[sel]) { e.preventDefault(); close(); shown[sel].run(); } };
    draw(); input.focus(); });
}
function openShortcuts() {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform); const mod = mac ? '⌘' : 'Ctrl+Shift+'; const rows = [[mac ? '⌘K' : 'Ctrl+Shift+K', 'Command palette: find a host, session, snippet or action'], ['Ctrl+Shift+T', 'New session'], ['Double-click a tab', 'Rename it'], ['Right-click a tab', 'End that session'], [mod + 'C / ' + mod + 'V', 'Copy and paste in the terminal'], ['Esc', 'Close a dialog or panel']];
  dialog('Keyboard shortcuts', (box, close) => { const x = el('button', { className: 'ibtn', type: 'button', textContent: '×', title: 'Close' }); x.onclick = close; box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: 'Keyboard shortcuts' }), x), el('dl', { className: 'keys' }, ...rows.flatMap(([k, d]) => [el('dt', {}, el('kbd', { textContent: k })), el('dd', { textContent: d })]))); });
}
async function openShare() {
  if (!active) return toast('Open a session first'); const id = active;
  dialog('Share this session', async (box, close) => {
    const out = el('div'); const x = el('button', { className: 'ibtn', type: 'button', textContent: '×', title: 'Close' }); x.onclick = close;
    box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: 'Share this session' }), x), el('p', { className: 'desc', textContent: 'Create a link that lets someone watch this session live. They can see everything on screen, including anything sensitive, but cannot type. Links expire and you can revoke them any time.' }), out);
    const dur = el('select'); for (const [v, t] of [[15, '15 minutes'], [60, '1 hour'], [1440, '24 hours']]) dur.append(el('option', { value: v, textContent: t })); dur.setAttribute('aria-label', 'Link lifetime');
    const go = el('button', { type: 'button', className: 'primary', textContent: 'Create read-only link' }); const res = el('div', { className: 'share-res' });
    const refresh = async () => { let l = []; try { l = await api('/shares'); } catch { /* ignore */ } box.querySelector('.share-list')?.remove(); if (l.length) box.append(el('div', { className: 'share-list' }, el('h3', { textContent: 'Active links' }), ...l.map((sh) => { const rv = el('button', { type: 'button', className: 'ghost sm', textContent: 'Revoke' }); rv.onclick = async () => { await api('/shares/revoke', 'POST', { id: sh.id }).catch((e) => toast(e.message)); refresh(); }; return el('div', { className: 'row' }, el('div', {}, el('b', { textContent: sh.label || 'session' }), el('small', { textContent: `expires ${new Date(sh.expires_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} · ${sh.viewers} watching` })), rv); }))); };
    go.onclick = async () => { go.disabled = true; res.replaceChildren(); try { const r = await api(`/panes/${id}/share`, 'POST', { minutes: Number(dur.value) }); const u = el('input', { type: 'text', readOnly: true, value: r.url }); u.onfocus = () => u.select(); const cp = el('button', { type: 'button', className: 'ghost sm', textContent: 'Copy' }); cp.onclick = async () => { try { await navigator.clipboard.writeText(r.url); cp.textContent = 'Copied'; } catch { u.select(); } }; res.append(el('p', { className: 'desc', textContent: 'Shown once. Copy it now:' }), el('div', { className: 'copyrow' }, u, cp)); refresh(); } catch (e) { res.append(el('p', { className: 'err', textContent: e.message })); } go.disabled = false; };
    out.append(el('div', { className: 'ctl' }, el('label', { textContent: 'Link lifetime' }), dur), go, res); refresh(); });
}
async function newPane() { if (!localShell) { $('#sshbtn').click(); return; } try { addPane(await api('/panes', 'POST', {})); } catch (e) { alert(e.message); } }

async function boot() {
  try { await api('/me'); } catch { return location.hash.startsWith('#invite=') ? signupScreen() : authScreen(); }
  await Promise.all([loadProfiles(), fontsReady()]); bootAppearance(applySettings); // sync this account's saved look (cached copy is already applied)
  const me = await api('/me'); localShell = !!me.localShell; $('#new').title = localShell ? 'New pane (Ctrl+Shift+T)' : 'Connect to an SSH host'; $('#auth').hidden = true; $('#app').hidden = false; $('#admin').hidden = me.role !== 'admin'; isAdmin = me.role === 'admin';
  const running = await api('/panes'); if (running.some((x) => !x.exited)) store.set('resumed'); for (const info of running) addPane(info); // ended sessions stay visible so you can see why and reconnect
  const want = new URLSearchParams(location.search).get('pane'); if (want && panes.has(want)) show(want); if (want) history.replaceState(null, '', '/app');
  if (!panes.size) { if (localShell) await newPane(); else renderEmpty(); }
}
$('#appr-btn').onclick = () => openAppearance(); $('#alerts-btn').onclick = () => openAlerts();
$('#new').onclick = (e) => { if (!localShell) e.stopPropagation(); newPane(); }; // restricted users: opens the SSH menu; stop the click reaching the "click outside" closer
const sm = $('#sshmenu'), sb = $('#sshbtn'); const setSsh = (o) => { sm.hidden = !o; sb.setAttribute('aria-expanded', String(o)); };
sb.onclick = async (e) => { e.stopPropagation(); if (!sm.hidden) return setSsh(false); sm.replaceChildren(el('div', { className: 'sub', textContent: 'Loading…' })); setSsh(true);
  try { const d = await api('/ssh/profiles'); sm.replaceChildren();
    if (!d.profiles.length) sm.append(el('div', { className: 'sub', textContent: 'No SSH hosts saved yet.' }));
    for (const p of [...d.profiles].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name))) { const b = el('button', { type: 'button' }, (p.favorite ? '★ ' : '') + p.name, el('small', { textContent: `${p.grp ? p.grp + ' · ' : ''}${p.username}@${p.host}` })); b.onclick = () => { setSsh(false); connectHost(p.id); }; sm.append(b); }
    sm.append(el('hr'), el('a', { href: '/ssh', textContent: 'Manage SSH hosts…' })); } catch (x) { sm.replaceChildren(el('div', { className: 'sub', textContent: x.message })); } };
document.addEventListener('click', (e) => { if (!sm.contains(e.target) && e.target !== sb) setSsh(false); }); document.addEventListener('keydown', (e) => e.key === 'Escape' && setSsh(false));
const menu = $('#menu'), mbtn = $('#mbtn'); const setMenu = (o) => { menu.hidden = !o; mbtn.setAttribute('aria-expanded', String(o)); };
mbtn.onclick = (e) => { e.stopPropagation(); setMenu(menu.hidden); }; document.addEventListener('click', (e) => { if (!menu.contains(e.target)) setMenu(false); }); document.addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false)); menu.addEventListener('click', () => setMenu(false));
$('#pk').onclick = async () => { try { const o = await api('/passkey/register/options', 'POST', {}); const response = await startRegistration({ optionsJSON: o });
  await api('/passkey/register/verify', 'POST', response); alert('Passkey added.'); } catch (e) { alert(e.message || 'Could not add passkey'); } };
$('#revoke').onclick = async () => { if (confirm('Sign out every device?')) { await api('/account/sessions/revoke-all', 'POST', {}); location.reload(); } };
$('#out').onclick = async () => { await api('/logout', 'POST', {}); for (const id of [...panes.keys()]) drop(id); authScreen(); };
$('#paste').onclick = async () => { const p = panes.get(active); if (!p) return toast('Open a session first'); try { const t = await navigator.clipboard.readText(); if (t) { send(p, t.replace(/\r?\n/g, '\r')); p.term.focus(); } else toast('Clipboard is empty'); } catch { toast('Your browser blocked clipboard access. Long-press the terminal to paste instead.'); } };
$('#ctrl').onclick = (e) => { ctrl = !ctrl; e.currentTarget.classList.toggle('on', ctrl); };
// Tapping a helper key must not take focus from the terminal, or phones close the on-screen keyboard.
for (const sel of ['#keys', '#paste']) { const e = $(sel); e.addEventListener('mousedown', (ev) => ev.preventDefault()); e.addEventListener('pointerdown', (ev) => { if (ev.pointerType !== 'mouse') ev.preventDefault(); }); e.querySelectorAll?.('button').forEach((b) => b.setAttribute('tabindex', '-1')); }
$('#paste').setAttribute('tabindex', '-1'); $('#keys').addEventListener('click', (e) => { const k = e.target.dataset?.k; if (k && active) { send(panes.get(active), JSON.parse('"' + k.replace(/\\x1b/g, '\\u001b').replace(/\\t/g, '\\t') + '"')); panes.get(active).term.focus(); } });
addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.key === 'T') { e.preventDefault(); newPane(); } if (((e.metaKey && !e.shiftKey) || (e.ctrlKey && e.shiftKey)) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); } }, true);
$('#pal-btn').onclick = () => openPalette(); $('#share-btn').onclick = () => openShare();
addEventListener('online', () => panes.forEach((p) => p.ws?.readyState !== 1 && connect(p)));
boot();

/* ---------------- phone layout: top session switcher, bottom tab bar, bottom sheets ---------------- */
function updateSw() { const p = panes.get(active); $('#swname').textContent = p ? p.name : 'No session'; const d = $('#swdot'); d.style.background = p ? (p.ended ? 'var(--mut)' : p.override?.accent || 'var(--ok)') : 'var(--line)'; }
const sheet = (title, build) => dialog(title, (box, close) => { box.classList.add('sheet'); const x = el('button', { className: 'ibtn', type: 'button', title: 'Close' }); x.innerHTML = icon('close', 18); x.onclick = close; box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: title }), x)); build(box, close); });
const row = (ic, title, sub, onclick, cls = '') => { const b = el('button', { type: 'button', className: 'rw ' + cls }); b.innerHTML = `<span class="rw-i">${icon(ic, 20)}</span>`; b.append(el('span', { className: 'rw-t' }, el('b', { textContent: title }), ...(sub ? [el('small', { textContent: sub })] : []))); const c = el('span', { className: 'rw-c' }); c.innerHTML = icon('right', 16); b.append(c); b.onclick = onclick; return b; };
function openSessions() {
  sheet('Sessions', (box, close) => { const list = el('div', { className: 'rows' });
    if (!panes.size) list.append(el('p', { className: 'mut pad', textContent: 'No sessions yet. Connect to a host to start one.' }));
    for (const [id, p] of panes) { const r = el('div', { className: 'rw sess' + (id === active ? ' on' : '') }); const dot = el('i', { className: 'swdot' }); dot.style.background = p.ended ? 'var(--mut)' : p.override?.accent || 'var(--ok)';
      const main = el('button', { type: 'button', className: 'rw-main' }, el('b', { textContent: p.name }), el('small', { textContent: p.ended ? 'ended' : p.kind === 'ssh' ? 'connected' : 'local' })); main.onclick = () => { close(); show(id); };
      const x = el('button', { type: 'button', className: 'ibtn', title: 'End session', 'aria-label': 'End ' + p.name }); x.innerHTML = icon('close', 18); x.onclick = async () => { close(); await closePane(id); };
      r.append(dot, main, x); list.append(r); }
    box.append(list, el('button', { type: 'button', className: 'primary', textContent: localShell ? 'New session' : 'Connect to a host', onclick: () => { close(); localShell ? newPane() : openHosts(); } })); });
}
async function openHosts() {
  await loadProfiles(); const all = [...profiles.values()].sort((a, b) => (b.favorite - a.favorite) || (a.grp || '~').localeCompare(b.grp || '~') || a.name.localeCompare(b.name));
  sheet('Connect to a host', (box, close) => { const list = el('div', { className: 'rows' });
    const draw = (q = '') => { list.replaceChildren(); const shown = all.filter((h) => !q || `${h.name} ${h.host} ${h.grp}`.toLowerCase().includes(q.toLowerCase())); let last = null;
      if (!all.length) list.append(el('p', { className: 'mut pad', textContent: 'No hosts saved yet. Add your first server and Linger will keep its sessions alive for you.' }));
      for (const h of shown) { const g = h.favorite ? 'Favorites' : h.grp || ''; if (g !== last) { last = g; if (g) list.append(el('div', { className: 'rows-h', textContent: g })); }
        const r = row('server', (h.favorite ? '★ ' : '') + h.name, `${h.username}@${h.host}`, () => { close(); connectHost(h.id); }); if (h.theme) { const t = themeById(h.theme); r.querySelector('.rw-i').style.color = t.accent; } list.append(r); } };
    if (all.length > 6) { const q = el('input', { type: 'search', className: 'sheet-search', placeholder: 'Search hosts' }); q.setAttribute('aria-label', 'Search hosts'); q.oninput = () => draw(q.value); box.append(q); }
    draw(); box.append(list, el('a', { className: 'primary as-link', href: '/ssh', textContent: all.length ? 'Manage hosts' : 'Add your first server' })); });
}
async function openSnips() {
  let sn = []; try { sn = (await api('/snippets')).snippets; } catch { /* offline */ }
  sheet('Snippets', (box, close) => { const list = el('div', { className: 'rows' }); if (!sn.length) list.append(el('p', { className: 'mut pad', textContent: 'No snippets yet. Save the commands you type often and run them here in one tap.' })); let last = null;
    for (const s2 of sn) { if (s2.grp !== last) { last = s2.grp; if (s2.grp) list.append(el('div', { className: 'rows-h', textContent: s2.grp })); } list.append(row('bolt', s2.name, s2.command.split('\n')[0].slice(0, 60), () => { if (!panes.has(active)) return toast('Open a session first'); close(); sendText(s2.command + '\n'); toast('Sent: ' + s2.name); })); }
    box.append(list, el('a', { className: 'primary as-link', href: '/snippets', textContent: 'Manage snippets' })); });
}
function openMore() {
  sheet('More', (box, close) => { const act = (fn) => () => { close(); fn(); }; const list = el('div', { className: 'rows' });
    list.append(row('palette', 'Appearance', 'Theme, font, cursor', act(openAppearance)), row('bolt', 'Alerts and clipboard', 'Bell, finished, copy on select', act(openAlerts)), row('share', 'Share this session', 'Read-only live link', act(openShare)), row('search', 'Command palette', 'Find anything', act(openPalette)),
      row('phone', 'Install as an app', 'Home screen, dock, desktop', act(() => (location.href = '/install'))), row('user', 'Account and plan', 'Email, security, usage', act(() => (location.href = '/account'))));
    if (isAdmin) list.append(row('shield', 'Admin', 'Users, requests, audit', act(() => (location.href = '/admin'))));
    list.append(row('key', 'Add a passkey', 'Sign in with your fingerprint or face', act(() => $('#pk').click())), row('lock', 'Sign out everywhere', 'Ends every device', act(() => $('#revoke').click())), row('logout', 'Log out', '', act(() => $('#out').click()), 'danger'));
    box.append(list, el('p', { className: 'desc', style: 'text-align:center;margin:14px 0 4px;font-size:12px', textContent: `Linger build ${__BUILD__}` })); });
}
$('#msearch').innerHTML = icon('search', 20); $('#msearch').onclick = () => openPalette(); $('#sw').onclick = () => openSessions();
const tb = $('#tabbar'); tb.innerHTML = [['term', 'terminal', 'Terminal'], ['hosts', 'server', 'Hosts'], ['snips', 'bolt', 'Snippets'], ['more', 'more', 'More']].map(([k, i, t]) => `<button type="button" data-t="${k}">${icon(i, 23)}<span>${t}</span></button>`).join('');
tb.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; document.querySelector('.dlg-ov')?.remove(); ({ term: () => (panes.size ? panes.get(active)?.term.focus() : openHosts()), hosts: openHosts, snips: openSnips, more: openMore })[b.dataset.t](); };
// Keep the layout inside the visible area when the on-screen keyboard opens, and give the terminal the room the tab bar used.
if (window.visualViewport) { const vv = visualViewport; const upd = () => { document.documentElement.style.setProperty('--vvh', vv.height + 'px'); const open = innerHeight - vv.height > 140; document.body.classList.toggle('kbd', open); if (open) scrollTo(0, 0); }; vv.addEventListener('resize', upd); vv.addEventListener('scroll', upd); upd(); }

// Coming back to this window (or tab, or phone) means this is the device in use: take the terminal size back.
// The terminal is measured with the fallback font before the web font arrives; measure again once fonts are ready so the last row is not clipped.
const refit = () => { const p = panes.get(active); if (!p) return; p.term.clearTextureAtlas?.(); if (p.lb) { sendSize(p); if (p.truth) scheduleRender(p); } else p.fit.fit(); };
document.fonts?.ready.then(() => setTimeout(refit, 50)); document.fonts?.addEventListener?.('loadingdone', () => setTimeout(refit, 50));
const reclaim = () => { if (document.visibilityState === 'visible' && active) claim(panes.get(active), document.hasFocus()); };
addEventListener('focus', reclaim); document.addEventListener('visibilitychange', reclaim);

// ---- Alerts: tell the person when a background session needs them, without nagging while they're watching it
let lastTouch = Date.now(); for (const ev of ['keydown', 'pointerdown', 'touchstart']) addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
const watching = (p) => p.id === active && document.visibilityState === 'visible' && document.hasFocus() && Date.now() - lastTouch < 20000;
function noteOutput(p) { const t = Date.now(); if (!p.burstAt || t - p.lastOut > 4000) p.burstAt = t; p.lastOut = t; clearTimeout(p.quiet); p.quiet = setTimeout(() => quietNow(p), 4000); }
function quietNow(p) { const a = getPrefs(); const ran = p.lastOut - p.burstAt; p.burstAt = 0; if (!a.finished || ran < a.minSecs * 1000 || p.ended || p.catchingUp) return; alertUser(p, 'finished', 'Looks finished: output has stopped'); }
function alertUser(p, kind, text, soundDone = false) {
  if (watching(p)) return; const a = getPrefs();
  if (a.sound && !soundDone) beep(kind === 'ended' ? 'ended' : 'done');
  if (kind !== 'bell' || document.visibilityState === 'visible') toast(`${p.name}: ${text}`);
  p.tab.classList.add('ping'); recount(); navigator.vibrate?.(kind === 'ended' ? [120, 60, 120] : 80);
  if (a.popup && (document.hidden || !document.hasFocus())) popup(p.name, text, 'k-' + p.id, () => show(p.id));
}
const recount = () => badge([...panes.values()].filter((q) => q.tab.classList.contains('ping')).length);
const seen = () => { if (document.visibilityState === 'visible' && document.hasFocus()) panes.get(active)?.tab.classList.remove('ping'); recount(); };
addEventListener('focus', seen); document.addEventListener('visibilitychange', seen);
function openAlerts() {
  dialog('Alerts and clipboard', (box, close) => {
    const x = el('button', { className: 'ibtn', type: 'button', textContent: '×', title: 'Close' }); x.onclick = close;
    const a = getPrefs(); const save = (patch) => { Object.assign(a, patch); setPrefs(a); };
    const toggle = (label, hint, key, after) => { const cb = el('input', { type: 'checkbox' }); cb.checked = !!a[key]; cb.onchange = () => { save({ [key]: cb.checked }); after?.(cb.checked); }; return el('label', { className: 'tgl' }, cb, el('span', {}, el('b', { textContent: label }), el('small', { textContent: hint }))); };
    const permNote = el('p', { className: 'desc' }); const showPerm = () => { const s = permission(); permNote.textContent = s === 'granted' ? 'Desktop notifications are allowed.' : s === 'denied' ? 'Notifications are blocked for this site in your browser settings.' : s === 'unsupported' ? 'This browser does not support notifications. You will still get sounds and in-page alerts.' : 'Your browser will ask for permission.'; };
    const mins = el('select', {}, ...[5, 10, 30, 60].map((n) => el('option', { value: n, textContent: `after ${n} seconds of output` }))); mins.value = String(a.minSecs); mins.onchange = () => save({ minSecs: Number(mins.value) });
    const test = el('button', { className: 'btn', type: 'button', textContent: 'Play a test sound' }); test.onclick = () => beep('done');
    box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: 'Alerts and clipboard' }), x), el('p', { className: 'desc', textContent: 'Get told when a session you are not looking at needs you, and copy text the easy way. These settings are for this device only.' }),
      toggle('Copy what I select', 'Highlight text in the terminal and it is copied for you.', 'copyOnSelect'), toggle('Sound', 'A short beep, and the terminal bell.', 'sound'), toggle('Pop-up notifications', 'Shown when this tab is in the background.', 'popup', async (on) => { if (on && permission() === 'default') { await askPermission(); showPerm(); } }), permNote,
      toggle('Tell me when a command looks finished', 'When a session has been busy for a while and then goes quiet.', 'finished'), el('div', { className: 'ctl' }, el('label', { textContent: 'Count it as finished' }), mins), test,
      el('p', { className: 'desc', textContent: 'For an exact signal, end any command with a bell: make build; printf \'\\a\'' }), el('p', { className: 'desc', textContent: 'Alerts arrive while Linger is open in a tab or installed as an app. A closed browser can\'t be notified yet.' }));
    showPerm();
  });
}

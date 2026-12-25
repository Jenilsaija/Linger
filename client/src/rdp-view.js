// A Windows desktop in the page. The RDP protocol runs here (IronRDP, WebAssembly); the other end only opens the connection.
// Used by the website, the phone app and the desktop app: each passes `start(allowPlain)`, which returns { ticket, url, destination }.
// The password stays in this page's memory for the time it takes to sign in and is never stored.
import './rdp.css';
import { createSound } from './rdp-sound.js';

const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const X = 0xe000; // extended keys
const CODES = { Escape: 1, Minus: 12, Equal: 13, Backspace: 14, Tab: 15, BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29, Semicolon: 39, Quote: 40, Backquote: 41, ShiftLeft: 42, Backslash: 43, Comma: 51, Period: 52, Slash: 53, ShiftRight: 54, NumpadMultiply: 55, AltLeft: 56, Space: 57, CapsLock: 58, NumLock: 69, ScrollLock: 70, Numpad7: 71, Numpad8: 72, Numpad9: 73, NumpadSubtract: 74, Numpad4: 75, Numpad5: 76, Numpad6: 77, NumpadAdd: 78, Numpad1: 79, Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83, IntlBackslash: 86, F11: 87, F12: 88,
  NumpadEnter: X | 28, ControlRight: X | 29, NumpadDivide: X | 53, PrintScreen: X | 55, AltRight: X | 56, Home: X | 71, ArrowUp: X | 72, PageUp: X | 73, ArrowLeft: X | 75, ArrowRight: X | 77, End: X | 79, ArrowDown: X | 80, PageDown: X | 81, Insert: X | 82, Delete: X | 83, MetaLeft: X | 91, MetaRight: X | 92, ContextMenu: X | 93 };
'1234567890'.split('').forEach((c, i) => { CODES['Digit' + c] = 2 + i; }); ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].forEach((row, r) => row.split('').forEach((c, i) => { CODES['Key' + c] = [16, 30, 44][r] + i; })); for (let i = 1; i <= 10; i++) CODES['F' + i] = 58 + i;

const HTTP = { 401: 'This connection request expired. Try again.', 403: 'You no longer have access to this computer.', 426: 'plain', 495: 'This computer shows a different identity than last time. If you reinstalled it or replaced its certificate, choose "Forget saved server key" for this host. Otherwise someone may be intercepting the connection.', 502: 'That address did not answer like a Windows desktop. Check the address and port, and that Remote Desktop is turned on.' };
const WSA = { 10061: 'The computer refused the connection. Turn on Remote Desktop on it, and check the port.', 10060: 'The computer did not answer. Check that it is on, and that a firewall is not blocking it.', 10065: 'The computer cannot be reached from here.', 10051: 'That network cannot be reached from here.', 10054: 'The computer closed the connection.' };
function explain(e) {
  if (typeof e?.kind !== 'function') return { text: e?.message || 'The connection failed.' };
  const d = e.rdcleanpathDetails?.(); const http = d?.httpStatusCode, wsa = d?.wsaErrorCode; if (http === 426) return { plain: true, text: '' }; if (d?.errorCode === 2) return { text: 'This computer offers only the old, unencrypted kind of Remote Desktop, which Linger does not use. Turn on TLS or Network Level Authentication on it.' };
  if (HTTP[http] || WSA[wsa]) return { text: HTTP[http] || WSA[wsa] };
  console.error('Remote Desktop:', e.kind(), String(e.backtrace?.() || '').slice(0, 1500)); // for the person's own developer tools; it is not sent anywhere
  return { text: { 1: 'The username or password is wrong.', 2: 'Windows did not accept this sign-in. Check the username, password and domain.', 3: 'This account is not allowed to use Remote Desktop.', 5: 'Could not reach Linger. Check your internet connection.', 6: 'This computer does not accept a secure connection.' }[e.kind()] || 'The connection failed.' };
}

export function mountDesktop(root, { name, username = '', domain = '', start, onClose }) {
  let session = null, rdp = null, closed = false, scale = 1, clip = false; const sound = createSound(); const held = new Set();
  const canvas = el('canvas', { className: 'rdp-c', tabIndex: 0 }); canvas.setAttribute('aria-label', `Desktop of ${name}`); const stage = el('div', { className: 'rdp-stage', hidden: true }, canvas);
  const bar = el('div', { className: 'rdp-bar', hidden: true }), panel = el('div', { className: 'rdp-panel' }); root.replaceChildren(el('div', { className: 'rdp' }, panel, stage, bar));
  const send = (...ev) => { if (!session) return; const t = new rdp.Backend.InputTransaction(); for (const e of ev) t.addEvent(e); try { session.applyInputs(t); } catch { /* the session just ended */ } };
  const D = () => rdp.Backend.DeviceEvent; const tap = (...codes) => { send(...codes.map((c) => D().keyPressed(c))); send(...codes.reverse().map((c) => D().keyReleased(c))); };

  function form(error = '', plain = false) {
    stage.hidden = bar.hidden = true; panel.hidden = false; const id = (n) => 'rdp-' + n;
    const u = el('input', { id: id('u'), value: username, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, required: true, maxLength: 104 }), p = el('input', { id: id('p'), type: 'password', autocomplete: 'off' }), d = el('input', { id: id('d'), value: domain, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, maxLength: 64 });
    const go = el('button', { className: 'btn primary', type: 'submit', textContent: plain ? 'Connect anyway' : 'Connect' }), back = el('button', { className: 'btn btn-ghost ghost', type: 'button', textContent: 'Back', onclick: () => close() });
    const f = el('form', {}, el('h1', { textContent: name }), el('p', { className: 'mut', textContent: 'Sign in with your account on that computer. Linger does not store the password.' }),
      ...(plain ? [el('p', { className: 'rdp-warn', role: 'alert', textContent: 'This computer does not support Network Level Authentication. If you continue, your password can be read by the Linger server on its way there. Turn on "Require Network Level Authentication" on the computer to avoid this.' })] : []),
      el('label', { htmlFor: u.id, textContent: 'Username' }), u, el('label', { htmlFor: p.id, textContent: 'Password' }), p, el('label', { htmlFor: d.id, textContent: 'Domain (work computers only)' }), d, el('div', { className: 'actions' }, go, back), el('p', { className: 'rdp-err', role: 'alert', textContent: error }));
    f.onsubmit = async (e) => { e.preventDefault(); sound.unlock(); username = u.value.trim(); domain = d.value.trim(); const password = p.value; p.value = ''; go.disabled = true; go.textContent = 'Connecting…'; f.querySelector('.rdp-err').textContent = '';
      // DOMAIN\user is how Windows people usually write it.
      let user = username, dom = domain; const m = /^([^\\]+)\\(.+)$/.exec(user); if (m) { dom ||= m[1] === '.' ? '' : m[1]; user = m[2]; }
      try { await connect({ username: user, password, ...(dom ? { domain: dom } : {}) }, plain); } catch (x) { if (closed) return; const w = explain(x); form(w.text, w.plain); } };
    panel.replaceChildren(f); (username ? p : u).focus();
  }

  const room = () => { const r = root.getBoundingClientRect(), k = Math.min(window.devicePixelRatio || 1, 2); let w = r.width * k, h = (r.height - 44) * k; const grow = Math.max(1, 1024 / w); w *= grow; h *= grow; // a phone still gets a usable desktop, shown smaller
    return { width: Math.min(4096, Math.max(800, Math.round(w / 4) * 4)), height: Math.min(2304, Math.max(480, Math.round(h / 2) * 2)) }; };

  async function connect(creds, allowPlain) {
    if (!rdp) { rdp = await import('@devolutions/iron-remote-desktop-rdp'); await rdp.init('OFF'); } const to = await start(allowPlain); const { width, height } = room();
    const b = new rdp.Backend.SessionBuilder().proxyAddress(to.url).authToken(to.ticket).destination(to.destination).username(creds.username).password('').desktopSize(new rdp.Backend.DesktopSize(width, height)).renderCanvas(canvas)
      .setCursorStyleCallbackContext(canvas).setCursorStyleCallback((kind, data, x, y) => { canvas.style.cursor = kind === 'none' ? 'none' : kind === 'url' && /^data:image\//.test(data) ? `url("${data}") ${x | 0} ${y | 0}, default` : 'default'; })
      .remoteClipboardChangedCallback((c) => { if (!clip) return; for (const i of c.items()) if (i.mimeType() === 'text/plain') navigator.clipboard?.writeText(String(i.value())).catch(() => {}); })
      .canvasResizedCallback(() => layout()).extension(rdp.credentialsCallback(() => creds)).extension(rdp.displayControl(true)).extension(rdp.audioPlayback((m) => sound.message(m))).extension(rdp.clientName('Linger'));
    session = await b.connect(); if (closed) return session.shutdown(); panel.hidden = true; stage.hidden = bar.hidden = false; panel.replaceChildren(); layout(); canvas.focus();
    session.run().then((r) => ended(r?.reason?.() || ''), (e) => ended(explain(e).text));
  }
  function ended(why) { session = null; sound.stop(); held.clear(); if (!closed) form(why ? `Disconnected: ${why}` : 'Disconnected. Your programs on that computer keep running; connect again to continue.'); }
  function close() { closed = true; sound.close(); ro.disconnect(); mo.disconnect(); removeEventListener('blur', release); try { session?.shutdown(); } catch { /* already gone */ } session = null; root.replaceChildren(); onClose?.(); }

  // ---------- size
  function layout() { if (!canvas.width) return; const fit = Math.min(stage.clientWidth / canvas.width, stage.clientHeight / canvas.height, 1); canvas.style.width = canvas.width * fit * scale + 'px'; canvas.style.height = canvas.height * fit * scale + 'px'; }
  const mo = new MutationObserver(layout); mo.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] }); // the RDP library sets the real size some time after connecting
  let rt = 0; const ro = new ResizeObserver(() => { layout(); clearTimeout(rt); if (!session || document.activeElement === typing) return; // the phone keyboard opening must not resize Windows
    rt = setTimeout(() => { if (!session) return; const { width, height } = room(); if (Math.abs(width - canvas.width) > 8 || Math.abs(height - canvas.height) > 8) { try { session.resize(width, height); } catch { /* not supported */ } } setTimeout(layout, 600); }, 500); }); ro.observe(root);

  // ---------- mouse and touch
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - r.left) * canvas.width / r.width))), Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - r.top) * canvas.height / r.height)))]; };
  const move = (e) => D().mouseMove(...at(e)); const touches = new Map(); let hold = 0, dragging = false, startAt = null, pinch = null, moved = false;
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => { e.preventDefault(); if (e.pointerType !== 'touch') { canvas.focus(); canvas.setPointerCapture(e.pointerId); return send(move(e), D().mouseButtonPressed(e.button)); }
    touches.set(e.pointerId, e); clearTimeout(hold); if (touches.size === 1) { startAt = e; moved = false; hold = setTimeout(() => { if (!moved && touches.size === 1) { startAt = null; send(move(e), D().mouseButtonPressed(2)); send(D().mouseButtonReleased(2)); navigator.vibrate?.(15); } }, 550); }
    else if (touches.size === 2) { if (dragging) { send(D().mouseButtonReleased(0)); dragging = false; } startAt = null; const [a, b] = [...touches.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), s: scale, y: (a.clientY + b.clientY) / 2, x: (a.clientX + b.clientX) / 2, mode: '' }; } };
  canvas.onpointermove = (e) => { if (e.pointerType !== 'touch') return send(move(e)); if (!touches.has(e.pointerId)) return; touches.set(e.pointerId, e);
    if (touches.size === 1 && startAt) { if (!dragging && Math.hypot(e.clientX - startAt.clientX, e.clientY - startAt.clientY) > 9) { moved = dragging = true; clearTimeout(hold); send(move(startAt), D().mouseButtonPressed(0)); } if (dragging) send(move(e)); }
    else if (touches.size === 2 && pinch) { const [a, b] = [...touches.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), y = (a.clientY + b.clientY) / 2, x = (a.clientX + b.clientX) / 2; if (!pinch.mode) pinch.mode = Math.abs(d - pinch.d) > 24 ? 'zoom' : Math.hypot(y - pinch.y, x - pinch.x) > 14 ? 'scroll' : '';
      if (pinch.mode === 'zoom') { scale = Math.max(1, Math.min(5, pinch.s * d / pinch.d)); layout(); stage.scrollBy(pinch.x - x, pinch.y - y); pinch.x = x; pinch.y = y; } else if (pinch.mode === 'scroll') { if (scale > 1) { stage.scrollBy(pinch.x - x, pinch.y - y); pinch.x = x; pinch.y = y; } else if (Math.abs(y - pinch.y) >= 6) { send(D().wheelRotations(true, Math.round((y - pinch.y) * 3), 0)); pinch.y = y; } } } };
  const up = (e) => { if (e.pointerType !== 'touch') return send(move(e), D().mouseButtonReleased(e.button)); if (!touches.delete(e.pointerId)) return; clearTimeout(hold); if (dragging) { send(move(e), D().mouseButtonReleased(0)); dragging = false; } else if (startAt && e.type === 'pointerup') { send(move(e), D().mouseButtonPressed(0)); send(D().mouseButtonReleased(0)); } startAt = null; if (touches.size < 2) pinch = null; };
  canvas.onpointerup = canvas.onpointercancel = up;
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (e.deltaY) send(D().wheelRotations(true, -Math.round(e.deltaY), e.deltaMode)); if (e.deltaX) send(D().wheelRotations(false, Math.round(e.deltaX), e.deltaMode)); }, { passive: false });

  // ---------- keyboard: real keys go as key positions, so the Windows keyboard layout applies; typed text (phone keyboards) goes as characters
  const key = (e, down) => { const c = CODES[e.code]; if (!c || e.isComposing) return; e.preventDefault(); if (down) held.add(c); else held.delete(c); send(down ? D().keyPressed(c) : D().keyReleased(c)); };
  const paste = async () => { if (!clip || !session) return; try { const t = await navigator.clipboard.readText(); if (!t) return; const c = new rdp.Backend.ClipboardData(); c.addText('text/plain', t); await session.onClipboardPaste(c); } catch { /* permission refused */ } };
  canvas.onkeydown = (e) => { key(e, true); }; canvas.onkeyup = (e) => key(e, false); canvas.onfocus = paste; const release = () => { if (!session) return; held.clear(); try { session.releaseAllInputs(); } catch { /* ended */ } }; canvas.onblur = release; addEventListener('blur', release);
  const typing = el('textarea', { className: 'rdp-type', autocapitalize: 'off', autocomplete: 'off', spellcheck: false }); typing.setAttribute('aria-label', 'Type on the desktop'); typing.setAttribute('autocorrect', 'off'); typing.value = ' ';
  typing.oninput = (e) => { if (e.isComposing) return; if (e.inputType?.startsWith('delete')) tap(CODES.Backspace); else for (const ch of typing.value.slice(1)) { if (ch === '\n') tap(CODES.Enter); else { const mods = [...sticky].map((s) => CODES[s]); const code = /[a-z0-9]/i.test(ch) ? CODES[/\d/.test(ch) ? 'Digit' + ch : 'Key' + ch.toUpperCase()] : 0; if (mods.length && code) tap(...mods, code); else { send(D().unicodePressed(ch)); send(D().unicodeReleased(ch)); } unstick(); } } typing.value = ' '; typing.setSelectionRange(1, 1); };
  typing.addEventListener('compositionend', () => { const t = typing.value.slice(1); for (const ch of t) { send(D().unicodePressed(ch)); send(D().unicodeReleased(ch)); } typing.value = ' '; });
  const sticky = new Set(); const unstick = () => { sticky.clear(); for (const b of bar.querySelectorAll('[aria-pressed=true][data-mod]')) b.setAttribute('aria-pressed', 'false'); };
  const b = (text, label, run, props = {}) => { const x = el('button', { type: 'button', textContent: text, title: label, ...props }); x.setAttribute('aria-label', label); x.onpointerdown = (e) => e.preventDefault(); x.onclick = () => run(x); return x; };
  const press = (...c) => { tap(...[...sticky].map((s) => CODES[s]), ...c.map((k) => CODES[k])); unstick(); };
  const mod = (text, code) => { const x = b(text, text, () => { const on = !sticky.has(code); if (on) sticky.add(code); else sticky.delete(code); x.setAttribute('aria-pressed', String(on)); }); x.dataset.mod = code; x.setAttribute('aria-pressed', 'false'); return x; };
  const clipB = b('Clipboard: off', 'Share the clipboard with this computer', (x) => { clip = !clip; x.textContent = `Clipboard: ${clip ? 'on' : 'off'}`; x.setAttribute('aria-pressed', String(clip)); if (clip) paste(); }); clipB.setAttribute('aria-pressed', 'false');
  const soundB = b('Sound: on', 'Play the sound of this computer here', (x) => { sound.unlock(); sound.mute(!sound.muted); x.textContent = `Sound: ${sound.muted ? 'off' : 'on'}`; x.setAttribute('aria-pressed', String(!sound.muted)); }); soundB.setAttribute('aria-pressed', 'true');
  bar.append(b('⌨', 'Show the keyboard', () => { if (document.activeElement === typing) typing.blur(); else typing.focus(); }), b('Esc', 'Escape', () => press('Escape')), b('Tab', 'Tab', () => press('Tab')), mod('Ctrl', 'ControlLeft'), mod('Alt', 'AltLeft'), mod('Shift', 'ShiftLeft'), b('Win', 'Windows key', () => press('MetaLeft')), b('Ctrl+Alt+Del', 'Ctrl+Alt+Delete', () => tap(CODES.ControlLeft, CODES.AltLeft, CODES.Delete)),
    b('←', 'Left', () => press('ArrowLeft')), b('↑', 'Up', () => press('ArrowUp')), b('↓', 'Down', () => press('ArrowDown')), b('→', 'Right', () => press('ArrowRight')), clipB, soundB, b('Disconnect', 'Disconnect. Programs keep running', () => { try { session?.shutdown(); } catch { ended(''); } }), typing);
  form(); return { close };
}

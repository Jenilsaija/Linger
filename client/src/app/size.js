// Which device sets the size of a terminal, and what the other devices show meanwhile.
import { Terminal } from '@xterm/xterm';
import { remeasure } from '../core/fonts.js';
import { SerializeAddon } from '@xterm/addon-serialize';

// One terminal has one size. The device you are using decides it; other devices show the real size and say so.
const ownSize = (p) => { const d = p.fit.proposeDimensions(); return d && d.cols > 1 && d.rows > 1 ? d : { cols: p.term.cols, rows: p.term.rows }; };
export const sendSize = (p) => { if (!p.link?.live) return; const s = ownSize(p); p.link.send({ t: 'resize', cols: s.cols, rows: s.rows }); };
// A terminal has one size at a time. The device you are using owns it; any other device that shows the same session scales the whole
// screen down to fit (no buttons, nothing to click), and takes over the size the moment you touch, scroll or type on it.
const MIN_ZOOM = 0.75; // never shrink a full-screen app below this: smaller than that is unreadable on a phone
// Letter widths measured at one zoom level are wrong at another: without this, letters stay squeezed after a session was open on a bigger screen.
function zoomed(p) { const z = p.term.element.style.zoom; if (z === (p.zoom || '')) return; p.zoom = z; remeasure(p.term); }
export function applyScale(p) {
  const t = p.term.element; if (!t) return; p.host.classList.toggle('lb', !!p.lb);
  const clear = () => { t.style.transform = ''; t.style.transformOrigin = ''; t.style.zoom = ''; p.host.classList.remove('pan'); zoomed(p); };
  if (!p.lb || p.reflow) return clear();
  t.style.zoom = ''; const scr = t.querySelector('.xterm-screen'); const w = scr?.offsetWidth, h = scr?.offsetHeight; if (!w || !h) return;
  p.cell = { w: w / p.term.cols, h: h / p.term.rows };
  const cs = getComputedStyle(t); const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const fit = Math.min(1, (p.host.clientWidth - padX) / w, (p.host.clientHeight - padY) / h); const k = Math.min(1, Math.max(fit, MIN_ZOOM));
  t.style.transform = ''; t.style.zoom = k < 1 ? String(k) : ''; zoomed(p); p.host.classList.toggle('pan', k > fit + 0.01); // pan = the screen is bigger than the window: drag to look around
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
  p.truth = t; p.ser = ser; p.syncing = true; p.pend = []; p.link?.send({ t: 'sync' }); // the copy starts from a fresh snapshot of the real screen
  if (!p.scrollHook) p.scrollHook = p.term.onScroll(() => { if (p.dirty) scheduleRender(p); });
}
export function seedTruth(p, m) {
  const t = p.truth; t.reset(); if (m.cols && (m.cols !== t.cols || m.rows !== t.rows)) t.resize(m.cols, m.rows);
  t.write(m.d, () => { p.syncing = false; for (const d of p.pend.splice(0)) t.write(d); t.write('', () => renderIdle(p)); });
}
function leaveIdle(p) { // this device became the one in use: show the real screen again, at the real size
  const t = p.truth; if (!t) return; p.truth = null; p.syncing = false; p.reflow = false; clearTimeout(p.rt); p.dirty = false;
  const snap = p.ser.serialize(); p.ser = null; const cols = t.cols, rows = t.rows; t.dispose();
  p.term.reset(); p.term.resize(cols, rows); p.term.write(snap); applyScale(p);
}
export function scheduleRender(p) { if (p.rt) return; p.rt = setTimeout(() => { p.rt = 0; renderIdle(p); }, 110); }
function renderIdle(p) {
  const t = p.truth; if (!t || p.syncing) return; const b = p.term.buffer.active;
  if (p.term.hasSelection() || b.viewportY < b.baseY) { p.dirty = true; return; } // do not yank the view while you are selecting or reading history
  p.dirty = false;
  if (t.buffer.active.type === 'alternate') { p.reflow = false; p.term.reset(); if (p.term.cols !== t.cols || p.term.rows !== t.rows) p.term.resize(t.cols, t.rows); p.term.write(p.ser.serialize()); applyScale(p); return; }
  p.reflow = true; applyScale(p); p.fit.fit();
  const data = p.ser.serialize({ scrollback: 800, excludeModes: true }).replace(/(\x1b\[\d+;\d+H)+$/, '');
  p.term.write('\x1bc' + data);
}
export function onSize(p, cols, rows) { if (!cols || !rows) return; const hidden = p.host.hidden; const o = ownSize(p); setLetterbox(p, !hidden && (o.cols !== cols || o.rows !== rows));
  if (p.truth) { if (p.truth.cols !== cols || p.truth.rows !== rows) { p.truth.resize(cols, rows); scheduleRender(p); } return; }
  if (p.term.cols !== cols || p.term.rows !== rows) p.term.resize(cols, rows); requestAnimationFrame(() => applyScale(p)); }
// soft = "I'm here" (granted only if the other device hasn't been typing lately); hard = I typed or tapped the button.
export function claim(p, hard = false) { if (!p?.link?.live || p.host.hidden) return; sendSize(p); p.link.send({ t: 'focus', hard }); }
export function send(p, d) { p.link?.write(d); }

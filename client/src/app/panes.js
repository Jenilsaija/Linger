// The open terminals: tabs, connections, input and output.
import { $, el, toast } from '../core/dom.js';
import { api } from '../core/api.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { getPrefs, beep, copyText } from '../alerts.js';
import { FONTS, themeById, xtermTheme } from '../themes.js';
import { sendSize, applyScale, seedTruth, scheduleRender, onSize, claim, send } from './size.js';
import { showEnded } from './ended.js';
import { renderEmpty } from './empty.js';
import { settings } from './appearance.js';
import { noteOutput, alertUser, recount } from './alerts-panel.js';
import { updateSw } from './phone.js';
import { boot } from './boot.js';
import { connectPane, paneUrl } from '../../../desktop/src/link.mjs';

export const panes = new Map(); // id -> {term, fit, link, host, tab}
export let active = null, ctrl = false, localShell = false, isAdmin = false;
export const setAccount = (me) => { localShell = !!me.localShell; isAdmin = me.role === 'admin'; };
export const setCtrl = (on) => { ctrl = on; $('#ctrl').classList.toggle('on', on); };
export let profiles = new Map();
export const loadProfiles = async () => { try { const d = await api('/ssh/profiles'); profiles = new Map(d.profiles.map((x) => [x.id, x])); } catch { /* offline */ } };
const setConn = (ok, txt) => { const c = $('#conn'); c.textContent = txt; c.className = 'pill ' + (ok ? 'ok' : 'bad'); };

export function connect(p) {
  p.link?.close();
  p.link = connectPane({ maxDelay: 8000, open: () => new WebSocket(paneUrl(location.origin, p.id)), on: {
    up: () => setConn(true, 'connected'), down: () => setConn(false, 'reconnecting'),
    end: (why) => { if (why === 'signed-out') boot(); else if (why === 'gone') drop(p.id); else { setConn(false, 'reload this page'); toast('Linger was updated. Reload this page.'); } },
    message: (m) => {
      if (m.t === 'snapshot' && p.truth) seedTruth(p, m);
      else if (m.t === 'snapshot') { p.catchingUp = true; setTimeout(() => { p.catchingUp = false; }, 1500); p.term.reset(); if (m.cols && (m.cols !== p.term.cols || m.rows !== p.term.rows)) p.term.resize(m.cols, m.rows); p.term.write(m.d, () => { if (m.exited) p.term.write('\r\n[session ended]\r\n', () => showEnded(p)); }); sendSize(p); onSize(p, m.cols, m.rows); if (p.id === active && document.hasFocus()) claim(p); }
      else if (m.t === 'size') onSize(p, m.cols, m.rows);
      else if (m.t === 'out') { if (p.truth) { if (p.syncing) p.pend.push(m.d); else { p.truth.write(m.d); scheduleRender(p); } } else p.term.write(m.d); noteOutput(p); } else if (m.t === 'exit') { p.term.write(`\r\n[session ended: ${m.exitCode}]\r\n`, () => showEnded(p)); clearTimeout(p.quiet); alertUser(p, 'ended', 'Session ended'); }
    } } });
}
export function addPane(info) {
  if (panes.has(info.id)) { const p = panes.get(info.id); if (!p.link?.live) connect(p); return; } // still on screen from before signing in again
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
  term.onData((d) => { if (p.lb) claim(p, true); if (ctrl && d.length === 1) { d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31); setCtrl(false); } send(p, d); });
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
export function show(id) { active = id; panes.get(id)?.tab.classList.remove('ping'); queueMicrotask(() => { updateSw(); recount(); }); for (const [k, p] of panes) { p.host.hidden = k !== id; p.tab.classList.toggle('on', k === id); }
  panes.get(id)?.tab.scrollIntoView({ inline: 'nearest', block: 'nearest' }); const p = panes.get(id); requestAnimationFrame(() => { p.fit.fit(); p.term.focus(); claim(p); }); }
export function drop(id) { const p = panes.get(id); if (!p) return; p.link?.close(); p.term.dispose(); p.host.remove(); p.tab.remove(); panes.delete(id); if (active === id) { const n = [...panes.keys()][0]; n ? show(n) : (active = null); } if (!panes.size && !localShell) renderEmpty(); updateSw(); }
export const sendText = (txt) => { const p = panes.get(active); if (!p) { toast('Open a session first'); return false; } send(p, txt.replace(/\r?\n/g, '\r')); p.term.focus(); return true; };
export async function connectHost(id, btn) { if (profiles.get(id)?.proto === 'rdp') { location.href = '/rdp?host=' + encodeURIComponent(id); return; } if (btn) btn.disabled = true; try { addPane(await api('/ssh/connect', 'POST', { id })); } catch (x) { alert(x.message); if (btn) btn.disabled = false; } }
const names = (() => { try { return JSON.parse(localStorage.getItem('kestrel.names') || '{}'); } catch { return {}; } })();
export function renamePane(id) { const p = panes.get(id); if (!p) return; const n = prompt('Name this tab', p.name); if (n === null) return; const v = n.trim().slice(0, 40); if (v) names[id] = v; else delete names[id]; try { localStorage.setItem('kestrel.names', JSON.stringify(names)); } catch { /* storage full */ } p.name = v || p.base; const l = p.tab.querySelector('.tab-l'); l.textContent = p.name; l.title = p.name; updateSw(); }
export async function closePane(id) { if (!confirm('End this session? Anything still running in it will stop.')) return; try { await api('/panes/' + id, 'DELETE'); } catch { /* already gone */ } drop(id); }
export async function newPane() { if (!localShell) { $('#sshbtn').click(); return; } try { addPane(await api('/panes', 'POST', {})); } catch (e) { alert(e.message); } }
// Coming back to this window (or tab, or phone) means this is the device in use: take the terminal size back.
// The terminal is measured with the fallback font before the web font arrives; measure again once fonts are ready so the last row is not clipped.
const refit = () => { const p = panes.get(active); if (!p) return; p.term.clearTextureAtlas?.(); if (p.lb) { sendSize(p); if (p.truth) scheduleRender(p); } else p.fit.fit(); };
document.fonts?.ready.then(() => setTimeout(refit, 50)); document.fonts?.addEventListener?.('loadingdone', () => setTimeout(refit, 50));
const reclaim = () => { if (document.visibilityState === 'visible' && active) claim(panes.get(active), document.hasFocus()); };
addEventListener('focus', reclaim); document.addEventListener('visibilitychange', reclaim);

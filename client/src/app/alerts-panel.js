// Tells you when a session you are not looking at needs you.
import { el, toast } from '../core/dom.js';
import { getPrefs, setPrefs, beep, popup, badge, permission, askPermission } from '../alerts.js';
import { panes, active, show } from './panes.js';
import { dialog } from './dialogs.js';

// ---- Alerts: tell the person when a background session needs them, without nagging while they're watching it
let lastTouch = Date.now();
for (const ev of ['keydown', 'pointerdown', 'touchstart']) addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
export const watching = (p) => p.id === active && document.visibilityState === 'visible' && document.hasFocus() && Date.now() - lastTouch < 20000;
export function noteOutput(p) { const t = Date.now(); if (!p.burstAt || t - p.lastOut > 4000) p.burstAt = t; p.lastOut = t; clearTimeout(p.quiet); p.quiet = setTimeout(() => quietNow(p), 4000); }
function quietNow(p) { const a = getPrefs(); const ran = p.lastOut - p.burstAt; p.burstAt = 0; if (!a.finished || ran < a.minSecs * 1000 || p.ended || p.catchingUp) return; alertUser(p, 'finished', 'Looks finished: output has stopped'); }
export function alertUser(p, kind, text, soundDone = false) {
  if (watching(p)) return; const a = getPrefs();
  if (a.sound && !soundDone) beep(kind === 'ended' ? 'ended' : 'done');
  if (kind !== 'bell' || document.visibilityState === 'visible') toast(`${p.name}: ${text}`);
  p.tab.classList.add('ping'); recount(); navigator.vibrate?.(kind === 'ended' ? [120, 60, 120] : 80);
  if (a.popup && (document.hidden || !document.hasFocus())) popup(p.name, text, 'k-' + p.id, () => show(p.id));
}
export const recount = () => badge([...panes.values()].filter((q) => q.tab.classList.contains('ping')).length);
const seen = () => { if (document.visibilityState === 'visible' && document.hasFocus()) panes.get(active)?.tab.classList.remove('ping'); recount(); };
addEventListener('focus', seen); document.addEventListener('visibilitychange', seen);
export function openAlerts() {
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

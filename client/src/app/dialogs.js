// Dialogs, sheets and rows.
import { el } from '../core/dom.js';
import { icon } from '../icons.js';
import { panes, active } from './panes.js';

export function dialog(title, build) {
  document.querySelector('.dlg-ov')?.remove(); const ov = el('div', { className: 'dlg-ov' }); const box = el('div', { className: 'dlg', role: 'dialog' }); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); active && panes.get(active)?.term.focus(); }; const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true); ov.onclick = (e) => { if (e.target === ov) close(); }; ov.append(box); document.body.append(ov); build(box, close); return close;
}
export const sheet = (title, build) => dialog(title, (box, close) => { box.classList.add('sheet'); const x = el('button', { className: 'ibtn', type: 'button', title: 'Close' }); x.innerHTML = icon('close', 18); x.onclick = close; box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: title }), x)); build(box, close); });
export const row = (ic, title, sub, onclick, cls = '') => { const b = el('button', { type: 'button', className: 'rw ' + cls }); b.innerHTML = `<span class="rw-i">${icon(ic, 20)}</span>`; b.append(el('span', { className: 'rw-t' }, el('b', { textContent: title }), ...(sub ? [el('small', { textContent: sub })] : []))); const c = el('span', { className: 'rw-c' }); c.innerHTML = icon('right', 16); b.append(c); b.onclick = onclick; return b; };

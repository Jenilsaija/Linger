// Themes, fonts and cursor.
import { $, el } from '../core/dom.js';
import { api } from '../core/api.js';
import { THEMES, FONTS, DEFAULTS, themeById, xtermTheme, applyChrome, cached, cache } from '../themes.js';
import { panes, active } from './panes.js';

export let settings = cached(); applyChrome(themeById(settings.theme)); // instant, from this device's cache
export const fontsReady = () => Promise.race([document.fonts.load('14px "IBM Plex Mono"').catch(() => 0), new Promise((r) => setTimeout(r, 1500))]);
export function applySettings(next) {
  settings = { ...DEFAULTS, ...next }; cache(settings); const t = themeById(settings.theme); applyChrome(t);
  for (const p of panes.values()) { const o = p.term.options; o.theme = xtermTheme(p.override || t); o.fontSize = settings.fontSize; o.fontFamily = FONTS[settings.fontFamily]?.css || FONTS.system.css; o.lineHeight = settings.lineHeight; o.cursorStyle = settings.cursorStyle; o.cursorBlink = settings.cursorBlink; if (p.id === active) requestAnimationFrame(() => p.fit.fit()); }
  fontsReady().then(() => { for (const p of panes.values()) { p.term.options.fontFamily = FONTS[settings.fontFamily]?.css || FONTS.system.css; if (p.id === active) p.fit.fit(); } });
}
let saveT;
const saveSettings = () => { clearTimeout(saveT); saveT = setTimeout(() => api('/settings', 'POST', settings).catch(() => {}), 400); };
export function openAppearance() {
  if ($('#appr-ov')) return; const ov = el('div', { id: 'appr-ov' }); const panel = el('aside', { id: 'appr', role: 'dialog' }); panel.setAttribute('aria-label', 'Appearance'); panel.setAttribute('aria-modal', 'true');
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); panes.get(active)?.term.focus(); }; const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }; // before the terminal sees the key
  const x = el('button', { className: 'ibtn', type: 'button', textContent: '×', title: 'Close' }); x.onclick = close; document.addEventListener('keydown', esc, true); ov.onclick = (e) => { if (e.target === ov) close(); };
  const body = el('div', { className: 'body' }); panel.append(el('header', {}, el('h2', { textContent: 'Appearance' }), x), body); ov.append(panel); document.body.append(ov); x.focus();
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

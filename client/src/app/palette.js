// Command palette and keyboard shortcuts.
import { el } from '../core/dom.js';
import { api } from '../core/api.js';
import { panes, active, profiles, loadProfiles, show, sendText, connectHost, renamePane, closePane } from './panes.js';
import { openAppearance } from './appearance.js';
import { dialog } from './dialogs.js';
import { openShare } from './sharing.js';
import { openAlerts } from './alerts-panel.js';

export async function openPalette() {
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

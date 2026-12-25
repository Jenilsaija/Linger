// Phone layout: session switcher, bottom tab bar and sheets.
import { $, el, toast } from '../core/dom.js';
import { api } from '../core/api.js';
import { icon } from '../icons.js';
import { themeById } from '../themes.js';
import { panes, active, profiles, loadProfiles, show, sendText, connectHost, closePane, newPane, localShell, isAdmin } from './panes.js';
import { openAppearance } from './appearance.js';
import { sheet, row } from './dialogs.js';
import { openPalette } from './palette.js';
import { openShare } from './sharing.js';
import { openAlerts } from './alerts-panel.js';

/* ---------------- phone layout: top session switcher, bottom tab bar, bottom sheets ---------------- */
export function updateSw() { const p = panes.get(active); $('#swname').textContent = p ? p.name : 'No session'; const d = $('#swdot'); d.style.background = p ? (p.ended ? 'var(--mut)' : p.override?.accent || 'var(--ok)') : 'var(--line)'; }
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

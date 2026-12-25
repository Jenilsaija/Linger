import './report.js';
import './style.css';
// The terminal page. Each part lives in app/; what the website shares with the phone and desktop apps is in core/ and desktop/src/*.mjs.
import { $, el, toast } from './core/dom.js';
import { api } from './core/api.js';
import { startRegistration } from '@simplewebauthn/browser';
import { authScreen } from './app/auth.js';
import { send } from './app/size.js';
import { panes, active, setCtrl, drop, connectHost, newPane, ctrl, localShell } from './app/panes.js';
import { openAppearance } from './app/appearance.js';
import { openPalette } from './app/palette.js';
import { openShare } from './app/sharing.js';
import { openAlerts } from './app/alerts-panel.js';
import { boot } from './app/boot.js';

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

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
$('#ctrl').onclick = () => setCtrl(!ctrl);
// Tapping a helper key must not take focus from the terminal, or phones close the on-screen keyboard.
for (const sel of ['#keys', '#paste']) { const e = $(sel); e.addEventListener('mousedown', (ev) => ev.preventDefault()); e.addEventListener('pointerdown', (ev) => { if (ev.pointerType !== 'mouse') ev.preventDefault(); }); e.querySelectorAll?.('button').forEach((b) => b.setAttribute('tabindex', '-1')); }
$('#paste').setAttribute('tabindex', '-1'); $('#keys').addEventListener('click', (e) => { const k = e.target.dataset?.k; if (k && active) { send(panes.get(active), JSON.parse('"' + k.replace(/\\x1b/g, '\\u001b').replace(/\\t/g, '\\t') + '"')); panes.get(active).term.focus(); } });
addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.key === 'T') { e.preventDefault(); newPane(); } if (((e.metaKey && !e.shiftKey) || (e.ctrlKey && e.shiftKey)) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); } }, true);
$('#pal-btn').onclick = () => openPalette(); $('#share-btn').onclick = () => openShare();
addEventListener('online', () => panes.forEach((p) => p.link?.wake()));
boot();

// What you see with no session open: first steps and saved servers.
import { $, el } from '../core/dom.js';
import { api } from '../core/api.js';
import { panes, profiles, loadProfiles, connectHost } from './panes.js';

export const store = { get: (k) => { try { return localStorage.getItem('linger.' + k); } catch { return null; } }, set: (k) => { try { localStorage.setItem('linger.' + k, '1'); } catch { /* storage blocked */ } } };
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
export async function renderEmpty() {
  if ($('#empty') || panes.size) return;
  const box = el('div', { id: 'empty' }); $('#stage').append(box);
  const h = el('h2', { textContent: 'Connect to a server' }), p = el('p', { textContent: 'Pick a saved host. The session keeps running when you close this tab, so you can pick it up from any device.' });
  const list = el('div', { className: 'hosts' }); box.append(h, p, list);
  try { await loadProfiles(); const all = [...profiles.values()].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name));
    if (!store.get('guide')) await guide(box, all); if (!all.length) { h.textContent = 'Welcome to Linger'; p.textContent = 'Your terminal keeps running after you close this page. Let\'s set it up.'; list.remove(); }
    for (const pr of all) { const b = el('button', { type: 'button', className: 'host' }, el('b', { textContent: (pr.favorite ? '★ ' : '') + pr.name }), el('small', { textContent: `${pr.grp ? pr.grp + ' · ' : ''}${pr.username}@${pr.host}:${pr.port}` })); b.onclick = () => connectHost(pr.id, b); list.append(b); }
    box.append(el('a', { className: 'primary-link', href: '/ssh', textContent: all.length ? 'Manage SSH hosts' : 'Add your first server' }), el('p', { className: 'hint', textContent: all.length ? 'Tip: press ' + (/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl+Shift+K') + ' to jump to any host.' : '' }));
  } catch (x) { p.textContent = x.message; } }

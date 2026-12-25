// Read-only links to a live session.
import { el, toast } from '../core/dom.js';
import { api } from '../core/api.js';
import { active } from './panes.js';
import { dialog } from './dialogs.js';

export async function openShare() {
  if (!active) return toast('Open a session first'); const id = active;
  dialog('Share this session', async (box, close) => {
    const out = el('div'); const x = el('button', { className: 'ibtn', type: 'button', textContent: '×', title: 'Close' }); x.onclick = close;
    box.append(el('div', { className: 'dlg-h' }, el('h2', { textContent: 'Share this session' }), x), el('p', { className: 'desc', textContent: 'Create a link that lets someone watch this session live. They can see everything on screen, including anything sensitive, but cannot type. Links expire and you can revoke them any time.' }), out);
    const dur = el('select'); for (const [v, t] of [[15, '15 minutes'], [60, '1 hour'], [1440, '24 hours']]) dur.append(el('option', { value: v, textContent: t })); dur.setAttribute('aria-label', 'Link lifetime');
    const go = el('button', { type: 'button', className: 'primary', textContent: 'Create read-only link' }); const res = el('div', { className: 'share-res' });
    const refresh = async () => { let l = []; try { l = await api('/shares'); } catch { /* ignore */ } box.querySelector('.share-list')?.remove(); if (l.length) box.append(el('div', { className: 'share-list' }, el('h3', { textContent: 'Active links' }), ...l.map((sh) => { const rv = el('button', { type: 'button', className: 'ghost sm', textContent: 'Revoke' }); rv.onclick = async () => { await api('/shares/revoke', 'POST', { id: sh.id }).catch((e) => toast(e.message)); refresh(); }; return el('div', { className: 'row' }, el('div', {}, el('b', { textContent: sh.label || 'session' }), el('small', { textContent: `expires ${new Date(sh.expires_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} · ${sh.viewers} watching` })), rv); }))); };
    go.onclick = async () => { go.disabled = true; res.replaceChildren(); try { const r = await api(`/panes/${id}/share`, 'POST', { minutes: Number(dur.value) }); const u = el('input', { type: 'text', readOnly: true, value: r.url }); u.onfocus = () => u.select(); const cp = el('button', { type: 'button', className: 'ghost sm', textContent: 'Copy' }); cp.onclick = async () => { try { await navigator.clipboard.writeText(r.url); cp.textContent = 'Copied'; } catch { u.select(); } }; res.append(el('p', { className: 'desc', textContent: 'Shown once. Copy it now:' }), el('div', { className: 'copyrow' }, u, cp)); refresh(); } catch (e) { res.append(el('p', { className: 'err', textContent: e.message })); } go.disabled = false; };
    out.append(el('div', { className: 'ctl' }, el('label', { textContent: 'Link lifetime' }), dur), go, res); refresh(); });
}

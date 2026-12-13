import './tabbar.js';
import { bootAppearance } from './themes.js'; bootAppearance();
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const API = import.meta.env.VITE_API_BASE || ''; // empty = same host; set when the API lives on its own host (see VERCEL.md)
const api = async (path, method = 'GET', body) => { const r = await fetch(API + '/api' + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; };
const fmt = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
const TILES = [['newRequests', 'New requests'], ['users', 'Users'], ['sessionsLive', 'Live sessions'], ['sshLive', 'Live SSH'], ['hosts', 'Saved hosts'], ['signins24h', 'Sign-ins (24 h)'], ['failed24h', 'Failures (24 h)'], ['openInvites', 'Open invites'], ['activeShares', 'Share links']];
async function load() {
  let users, log, st, inv, reqs; try { [users, log, st, inv, reqs] = await Promise.all([api('/admin/users'), api('/admin/audit'), api('/admin/stats'), api('/admin/invites'), api('/admin/inquiries')]); } catch { location.href = '/app'; return; }
  $('#stats').replaceChildren(...TILES.map(([k, l]) => el('div', { className: 'tile' + (k === 'failed24h' && st[k] > 10 ? ' warn' : '') }, el('b', { textContent: st[k] }), el('span', { textContent: l }))));
  const KIND = { access: 'Invite request', pro: 'Upgrade to Pro', team: 'Upgrade to Team', enterprise: 'Custom needs', question: 'Question' };
  $('#reqs').replaceChildren(...(reqs.length ? reqs.filter((r) => r.status !== 'spam').slice(0, 50).map((r) => {
    const u = users.find((x) => x.email === r.email); const acts = el('div', { className: 'actions inline' });
    acts.append(Object.assign(el('a', { className: 'btn btn-ghost sm', textContent: 'Reply by email' }), { href: `mailto:${encodeURIComponent(r.email).replace('%40', '@')}?subject=${encodeURIComponent('Your Linger request')}` }));
    if (u && (r.kind === 'pro' || r.kind === 'team') && u.plan !== r.kind) { const b = el('button', { className: 'btn sm', type: 'button', textContent: `Set ${r.kind}` }); b.onclick = async () => { await api('/admin/user/' + u.id, 'POST', { plan: r.kind }).catch((e) => alert(e.message)); await api('/admin/inquiries/' + r.id, 'POST', { status: 'done', note: `Plan set to ${r.kind}` }); load(); }; acts.append(b); }
    const done = el('button', { className: 'btn btn-ghost sm', type: 'button', textContent: r.status === 'done' ? 'Reopen' : 'Mark done' }); done.onclick = async () => { await api('/admin/inquiries/' + r.id, 'POST', { status: r.status === 'done' ? 'new' : 'done' }); load(); };
    const spam = el('button', { className: 'btn danger sm', type: 'button', textContent: 'Spam' }); spam.onclick = async () => { await api('/admin/inquiries/' + r.id, 'POST', { status: 'spam' }); load(); }; acts.append(done, spam);
    return el('div', { className: 'req' + (r.status === 'done' ? ' done' : '') }, el('div', { className: 'meta' }, el('b', { textContent: r.name }), el('span', { textContent: r.email }), el('span', { className: 'badge2' + (r.status === 'new' ? ' on' : ''), textContent: KIND[r.kind] || r.kind }), ...(r.company ? [el('span', { textContent: r.company })] : []), ...(r.seats ? [el('span', { textContent: r.seats + ' seats' })] : []), ...(r.country ? [el('span', { textContent: r.country })] : []), el('span', { textContent: fmt(r.created_at) + (u ? ` · account on ${u.plan}` : '') })), el('p', { textContent: r.message }), ...(r.note ? [el('small', { className: 'mut', textContent: 'Note: ' + r.note })] : []), acts); }) : [el('p', { className: 'mut', textContent: 'No requests yet.' })]));
  const open = inv.filter((i) => !i.used && i.expires_at > Date.now());
  $('#invites').replaceChildren(...(open.length ? [el('h3', { className: 'grp', textContent: 'Open invites' }), ...open.map((i) => { const b = el('button', { className: 'btn btn-ghost sm', type: 'button', textContent: 'Revoke' }); b.onclick = async () => { await api('/admin/invites/revoke', 'POST', { ref: i.ref }); load(); };
    return el('div', { className: 'row2' }, el('div', { className: 't' }, i.email, el('small', { textContent: 'expires ' + fmt(i.expires_at) })), b); })] : []));
  $('#users tbody').replaceChildren(...users.map((u) => {
    const plan = el('select', {}, ...['free', 'pro'].map((p) => el('option', { value: p, textContent: p, selected: u.plan === p }))); plan.setAttribute('aria-label', 'Plan for ' + u.email); plan.onchange = () => api('/admin/user/' + u.id, 'POST', { plan: plan.value }).then(load).catch((e) => alert(e.message));
    const tog = el('button', { className: 'btn btn-ghost sm', type: 'button', textContent: u.disabled ? 'Enable' : 'Disable' }); tog.onclick = () => api('/admin/user/' + u.id, 'POST', { disabled: !u.disabled }).then(load).catch((e) => alert(e.message));
    const del = el('button', { className: 'btn danger sm', type: 'button', textContent: 'Delete' }); del.onclick = async () => { if (confirm(`Permanently delete ${u.email} and all their hosts, keys and snippets?`)) { try { await api(`/admin/user/${u.id}/delete`, 'POST', {}); load(); } catch (e) { alert(e.message); } } };
    return el('tr', {}, el('td', { textContent: u.email }), el('td', { textContent: u.role }), el('td', {}, plan), el('td', { textContent: u.panes }), el('td', {}, el('span', { className: 'badge2' + (u.disabled ? '' : ' on'), textContent: u.disabled ? 'disabled' : 'active' })), el('td', { className: 'acts' }, tog, ' ', del));
  }));
  $('#audit tbody').replaceChildren(...log.map((e) => el('tr', {}, el('td', { textContent: fmt(e.ts) }), el('td', { textContent: e.event }), el('td', { textContent: e.detail || '' }))));
}
$('#inv').onsubmit = async (e) => { e.preventDefault(); const out = $('#invout'); out.className = 'msg'; try { const r = await api('/admin/invite', 'POST', { email: $('#email').value }); out.className = 'msg ok'; out.textContent = `Invite code for ${r.email} (shown once, valid 48 h): ${r.token}`; $('#email').value = ''; load(); } catch (err) { out.className = 'msg err'; out.textContent = err.message; } };
load();

import './report.js';
import './tabbar.js';
import { bootAppearance } from './themes.js'; bootAppearance();
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const api = async (path, method = 'GET', body) => { const r = await fetch('/api' + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; };
const fmt = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const field = (label, props) => { const i = el('input', props); i.id = 'f' + Math.random().toString(36).slice(2, 8); return [el('label', { htmlFor: i.id, textContent: label }), i]; };
const sect = (title, desc, ...kids) => el('section', { className: 'sect' }, el('h2', { textContent: title }), el('p', { className: 'desc', textContent: desc }), ...kids);
const button = (text, cls, run) => { const b = el('button', { type: 'button', className: 'btn ' + cls, textContent: text }); b.onclick = async () => { b.disabled = true; try { await run(b); } catch (x) { alert(x.message); } finally { b.disabled = false; } }; return b; };
function form(fields, label, action, danger) { const msg = el('div', { className: 'msg', role: 'status' }), btn = el('button', { type: 'submit', className: 'btn' + (danger ? ' danger' : ''), textContent: label }); const f = el('form', {}, ...fields.flat(), el('div', { className: 'actions' }, btn), msg);
  f.onsubmit = async (e) => { e.preventDefault(); btn.disabled = true; msg.className = 'msg'; msg.textContent = ''; try { await action(msg); } catch (x) { msg.className = 'msg err'; msg.textContent = x.message; } finally { btn.disabled = false; } }; return f; }
const ROLE = { owner: 'Owner', admin: 'Admin', member: 'Member' };
// The invitation code is after the #, so it is not sent to the server in the page address or stored in its logs.
let token = /^#join=([\w-]{20,60})$/.exec(location.hash)?.[1] || ''; let lastInvite = null;

async function load() {
  const root = $('#root'); let d; try { d = await api('/team'); } catch (e) { if (e.status !== 401) { root.replaceChildren(el('p', { className: 'msg err', textContent: 'Could not load your team. Reload the page to try again.' })); return; }
    if (!token) { location.href = '/app'; return; }
    root.replaceChildren(sect('You are invited to a team', 'If you are new to Linger, create your account first. If you already have one, sign in and open the invitation link again.', el('div', { className: 'actions' }, el('a', { className: 'btn', href: '/app#invite=' + token, textContent: 'Create an account' }), el('a', { className: 'btn btn-ghost', href: '/app', textContent: 'Sign in' })))); return; }
  root.replaceChildren();
  if (!d.team) {
    if (token) root.append(sect('You are invited to a team', 'You will be able to use its shared servers. Your own hosts and sessions stay private.', el('div', { className: 'actions' }, button('Join the team', '', async () => { await api('/team/join', 'POST', { token }); token = ''; history.replaceState(null, '', '/team'); load(); }))));
    else if (d.canCreate) { const [l, i] = field('Team name', { maxLength: 60, required: true, placeholder: 'Acme operations' }); root.append(sect('Create your team', 'You can then invite people and share servers with them.', form([[l, i]], 'Create team', async () => { await api('/team', 'POST', { name: i.value }); load(); }))); }
    else root.append(sect('You are not in a team', 'Teams share servers without sharing keys, and see who connected to what. Creating one needs the Team plan.', el('div', { className: 'actions' }, el('a', { className: 'btn', href: '/contact?plan=team', textContent: 'Ask about the Team plan' }))));
    return;
  }
  const t = d.team, admin = t.role !== 'member', owner = t.role === 'owner';
  if (!t.active) root.append(el('div', { className: 'notice' }, el('b', { textContent: 'The Team plan has ended.' }), el('p', { textContent: 'Shared hosts are locked until it is renewed. Nothing was deleted.' })));
  const people = sect(t.name, `${t.used} of ${t.seats} seats used${admin ? ', including open invitations' : ''}.`, ...d.members.map((m) => {
    const acts = el('div', { className: 'actions inline' });
    if (owner && m.role !== 'owner') acts.append(button(m.role === 'admin' ? 'Make member' : 'Make admin', 'btn-ghost sm', async () => { await api('/team/members/' + m.id, 'POST', { role: m.role === 'admin' ? 'member' : 'admin' }); load(); }));
    if (admin && !m.you && m.role !== 'owner' && (owner || m.role === 'member')) acts.append(button('Remove', 'danger sm', async () => { if (confirm(`Remove ${m.email}? Their sessions on shared servers end at once.`)) { await api(`/team/members/${m.id}/remove`, 'POST', {}); load(); } }));
    return el('div', { className: 'row2' }, el('div', { className: 't' }, el('b', { textContent: m.email }), el('span', { className: 'badge2' + (m.role === 'member' ? '' : ' on'), textContent: ROLE[m.role] }), ...(m.you ? [el('span', { className: 'badge2', textContent: 'You' })] : []), el('small', { textContent: `Joined ${fmt(m.joined_at)}${m.passkey === undefined ? '' : m.passkey ? ' · has a passkey' : ' · no passkey'}` })), acts); }));
  for (const i of d.invites) people.append(el('div', { className: 'row2' }, el('div', { className: 't' }, i.email, el('span', { className: 'badge2', textContent: 'Invited' }), el('small', { textContent: `${ROLE[i.role]} · expires ${fmt(i.expires_at)}` })), button('Cancel', 'btn-ghost sm', async () => { await api('/team/invite/revoke', 'POST', { ref: i.ref }); load(); })));
  root.append(people);
  root.append(sect('Shared servers', admin ? 'Add a shared host, or share one you already saved. Members can connect but never see its key.' : 'Your admins choose which servers are shared with you.', el('div', { className: 'actions' }, el('a', { className: 'btn btn-ghost', href: '/ssh', textContent: 'Open hosts' }))));
  if (admin && t.active) { const [l, i] = field('Email', { type: 'email', required: true, placeholder: 'name@example.com' }); const role = el('select', { id: 'trole' }, el('option', { value: 'member', textContent: 'Member: can connect' }), ...(owner ? [el('option', { value: 'admin', textContent: 'Admin: can also manage hosts and members' })] : []));
    const s = sect('Invite someone', 'The link works for 7 days and only once.', form([[l, i], [el('label', { htmlFor: 'trole', textContent: 'Role' }), role]], 'Send invitation', async () => { lastInvite = await api('/team/invite', 'POST', { email: i.value, role: role.value }); load(); }));
    if (lastInvite) s.append(el('div', { className: 'notice' }, el('b', { textContent: lastInvite.sent ? `Invitation emailed to ${lastInvite.email}.` : `Send this link to ${lastInvite.email}:` }), el('code', { className: 'secret', textContent: lastInvite.url }))); root.append(s); }
  if (admin) { const c = el('input', { type: 'checkbox', checked: t.requirePasskey }); c.onchange = async () => { try { await api('/team/update', 'POST', { requirePasskey: c.checked }); } catch (x) { alert(x.message); } load(); }; const [l, i] = field('Team name', { value: t.name, maxLength: 60, required: true });
    root.append(sect('Security', 'A passkey cannot be phished. People without one can still sign in, but cannot open shared servers.', el('label', { className: 'chk' }, c, ' Require a passkey for shared servers')), sect('Settings', 'The name appears in invitations.', form([[l, i]], 'Save name', async () => { await api('/team/update', 'POST', { name: i.value }); load(); })));
    const log = el('div'); root.append(sect('Activity', 'Who connected to which shared server, and changes to the team.', el('div', { className: 'actions' }, button('Show recent activity', 'btn-ghost', async () => { const rows = await api('/team/activity'); log.replaceChildren(...(rows.length ? rows : [{ event: 'Nothing yet', ts: Date.now() }]).map((r) => el('div', { className: 'row2' }, el('div', { className: 't' }, r.event.replace(/_/g, ' '), el('small', { textContent: `${fmt(r.ts)}${r.email ? ' · ' + r.email : ''}${r.detail ? ' · ' + r.detail : ''}` }))))); }), el('a', { className: 'btn btn-ghost', href: '/api/team/activity?format=csv', download: 'linger-team-activity.csv', textContent: 'Download CSV' })), log)); }
  if (owner) { const [l, i] = field('Current authenticator code', { inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 20, required: true }); root.append(el('details', { className: 'sect fold danger-zone' }, el('summary', { textContent: 'Delete this team…' }), el('p', { className: 'desc', textContent: 'Members lose access at once. Shared hosts and snippets become your personal ones.' }), form([[l, i]], 'Delete team', async () => { await api('/team/delete', 'POST', { code: i.value }); load(); }, true))); }
  else root.append(sect('Leave', 'You lose access to the shared servers. Your own account stays.', el('div', { className: 'actions' }, button('Leave team', 'danger', async () => { if (confirm(`Leave ${t.name}?`)) { await api('/team/leave', 'POST', {}); load(); } }))));
}
load();

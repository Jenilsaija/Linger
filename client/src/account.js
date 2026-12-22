import './report.js';
import './tabbar.js';
import { bootAppearance } from './themes.js'; bootAppearance();
import { startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const api = async (path, method = 'GET', body) => { const r = await fetch('/api' + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; };
const fmt = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const field = (label, props) => { const i = el('input', props); i.id = 'f' + Math.random().toString(36).slice(2, 8); return [el('label', { htmlFor: i.id, textContent: label }), i]; };
const codeField = () => field('Current authenticator code', { placeholder: '123456 or a recovery code', autocomplete: 'one-time-code', autocapitalize: 'off', spellcheck: false, maxLength: 20 });
const sect = (title, desc, ...kids) => el('section', { className: 'sect' }, el('h2', { textContent: title }), el('p', { className: 'desc', textContent: desc }), ...kids);
// A form helper: runs `action`, shows result inline, then reloads the data on success.
function form(fields, label, action, { danger = false } = {}) {
  const msg = el('div', { className: 'msg', role: 'status' }); const btn = el('button', { type: 'submit', className: 'btn' + (danger ? ' danger' : ''), textContent: label });
  const f = el('form', {}, ...fields.flat(), el('div', { className: 'actions' }, btn), msg);
  f.onsubmit = async (e) => { e.preventDefault(); btn.disabled = true; msg.className = 'msg'; msg.textContent = ''; try { const note = await action(); msg.className = 'msg ok'; msg.textContent = note || 'Saved.'; setTimeout(load, 700); } catch (x) { msg.className = 'msg err'; msg.textContent = x.message; btn.disabled = false; } };
  return f;
}
async function load() {
  let a; try { a = await api('/account'); } catch { location.href = '/app'; return; }
  $('#who').textContent = `${a.email} · ${a.plan} plan · member since ${new Date(a.created_at).toLocaleDateString()}`;
  const root = $('#root'); root.replaceChildren();

  // Email
  { const [l1, e1] = field('New email address', { type: 'email', autocomplete: 'email', value: '' }); const [l2, c2] = codeField();
    root.append(sect('Email', 'Used to sign in. Changing it requires your current authenticator code.', el('p', {}, 'Current: ', el('b', { textContent: a.email })), form([[l1, e1], [l2, c2]], 'Change email', async () => { await api('/account/email', 'POST', { email: e1.value, code: c2.value }); return 'Email updated.'; }))); }

  // Password
  { const fs = []; let cur; if (a.hasPassword) { const [lc, ic] = field('Current password', { type: 'password', autocomplete: 'current-password' }); cur = ic; fs.push([lc, ic]); }
    const [ln, inw] = field('New password (min. 12 characters)', { type: 'password', autocomplete: 'new-password' }); const [lc2, c2] = codeField(); fs.push([ln, inw], [lc2, c2]);
    const kids = [el('p', {}, 'Status: ', el('span', { className: 'badge2' + (a.hasPassword ? ' on' : ''), textContent: a.hasPassword ? 'Password set' : 'No password' }))];
    kids.push(form(fs, a.hasPassword ? 'Change password' : 'Set password', async () => { await api('/account/password', 'POST', { password: inw.value, current: cur?.value, code: c2.value }); return 'Password saved. Other devices were signed out.'; }));
    if (a.hasPassword) { const [lc3, ic3] = field('Current password', { type: 'password', autocomplete: 'current-password' }); const [lc4, c4] = codeField();
      kids.push(el('details', { className: 'fold' }, el('summary', { textContent: 'Remove password' }), form([[lc3, ic3], [lc4, c4]], 'Remove password', async () => { await api('/account/password/remove', 'POST', { current: ic3.value, code: c4.value }); return 'Password removed.'; }, { danger: true }))); }
    root.append(sect('Password', 'Optional. When set, signing in with email needs your password and an authenticator code. Passkeys stay passwordless.', ...kids)); }

  // Authenticator
  { const holder = el('div'); const start = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Replace authenticator…' });
    start.onclick = async () => { const s = await api('/account/authenticator/start', 'POST', {}); start.hidden = true; const [ln, nc] = field('Code from the new authenticator entry', { placeholder: '123456', inputMode: 'numeric', maxLength: 6, autocomplete: 'off' }); const [lc, c] = codeField();
      holder.replaceChildren(el('p', { className: 'desc', textContent: 'Add this key to your authenticator app, then confirm with its new code and your current one. Other devices are signed out.' }), el('code', { className: 'secret', textContent: s.secret }),
        form([[ln, nc], [lc, c]], 'Confirm new authenticator', async () => { await api('/account/authenticator/finish', 'POST', { secret: s.secret, newCode: nc.value, code: c.value }); return 'Authenticator replaced.'; })); };
    root.append(sect('Authenticator app', 'Lost or replaced your phone? Move your 2FA to a new authenticator.', start, holder)); }

  // Recovery codes
  { const out = el('div'); const [lc, c] = codeField(); const f = form([[lc, c]], a.recoveryLeft ? 'Make new codes' : 'Create recovery codes', null);
    f.onsubmit = async (e) => { e.preventDefault(); const msg = f.querySelector('.msg'); try { const { codes } = await api('/account/recovery', 'POST', { code: c.value }); f.hidden = true; const text = codes.join('\n'); const b = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Copy' }); b.onclick = async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { /* unavailable */ } };
      out.replaceChildren(el('div', { className: 'notice' }, el('b', { textContent: 'Save these now. They are not shown again.' }), Object.assign(el('code', { className: 'secret', textContent: text }), { style: 'white-space:pre;display:block' }), el('div', { className: 'actions' }, b))); } catch (x) { msg.className = 'msg err'; msg.textContent = x.message; } };
    root.append(sect('Recovery codes', 'If you lose your authenticator, a recovery code signs you in or confirms a change. Each works once. New codes replace the old ones.', el('p', {}, 'Status: ', el('span', { className: 'badge2' + (a.recoveryLeft ? ' on' : ''), textContent: a.recoveryLeft ? `${a.recoveryLeft} left` : 'None. Create them now' })), f, out)); }

  // Passkeys
  { const list = a.passkeys.length ? a.passkeys.map((p, i) => { const [lc, c] = codeField(); const rm = el('details', { className: 'fold' }, el('summary', { textContent: 'Remove' }), form([[lc, c]], 'Remove passkey', async () => { await api('/account/passkeys/remove', 'POST', { id: p.id, code: c.value }); return 'Passkey removed.'; }, { danger: true }));
      return el('div', { className: 'row2' }, el('div', { className: 't' }, `Passkey ${i + 1}`, el('small', { textContent: 'Added ' + fmt(p.created_at) })), rm); }) : [el('p', { className: 'mut', textContent: 'No passkeys yet.' })];
    const add = el('button', { className: 'btn', type: 'button', textContent: 'Add a passkey' }); const msg = el('div', { className: 'msg' });
    add.onclick = async () => { try { const o = await api('/passkey/register/options', 'POST', {}); await api('/passkey/register/verify', 'POST', await startRegistration({ optionsJSON: o })); msg.className = 'msg ok'; msg.textContent = 'Passkey added.'; setTimeout(load, 600); } catch (x) { msg.className = 'msg err'; msg.textContent = x.message || 'Could not add passkey'; } };
    if (!browserSupportsWebAuthn()) { add.disabled = true; msg.textContent = 'This browser does not support passkeys.'; }
    root.append(sect('Passkeys', 'Sign in with your fingerprint, face or device PIN. Phishing-resistant.', ...list, el('div', { className: 'actions' }, add), msg)); }

  // Sessions
  { const rows = a.sessions.map((s) => { const r = el('div', { className: 'row2' }, el('div', { className: 't' }, (s.ua || 'Unknown browser').slice(0, 90), el('small', { textContent: `Signed in ${fmt(s.created_at)} · expires ${fmt(s.expires_at)}` })));
      if (s.current) r.append(el('span', { className: 'badge2 on', textContent: 'This device' })); else { const b = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Sign out' }); b.onclick = async () => { await api('/account/sessions/revoke', 'POST', { ref: s.ref }); load(); }; r.append(b); } return r; });
    const all = el('button', { className: 'btn danger', type: 'button', textContent: 'Sign out of all devices' }); all.onclick = async () => { if (confirm('Sign out everywhere, including this device?')) { await api('/account/sessions/revoke-all', 'POST', {}); location.href = '/app'; } };
    root.append(sect('Active sessions', 'Browsers currently signed in to your account.', ...rows, el('div', { className: 'actions' }, all))); }
  { const { devices } = await api('/app/devices'); const rows = devices.map((d) => { const b = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Sign out' }); b.onclick = async () => { if (confirm(`Sign out "${d.name}"? Its open connections close at once.`)) { await api(`/app/devices/${d.id}/revoke`, 'POST', {}); load(); } };
      return el('div', { className: 'row2' }, el('div', { className: 't' }, d.name, el('small', { textContent: `${d.platform} app · last used ${fmt(d.last_seen)}${d.online ? ' · sharing its terminals now' : ''}` })), b); });
    root.append(sect('Apps', 'Desktop and phone apps signed in to your account. If you lose a device, sign it out here.', ...(rows.length ? rows : [el('p', { className: 'desc', textContent: 'No apps are signed in.' })]))); }
  // Plan and usage
  { let us = null; try { us = await api('/account/usage'); } catch { /* offline */ }
    if (us) { const meter = (label, used, lim) => el('div', {}, el('b', { textContent: label }), el('small', { textContent: `  ${used} of ${lim}` }), el('div', { className: 'meter' }, Object.assign(el('i'), { style: `width:${Math.min(100, Math.round(used / lim * 100))}%` })));
      const more = el('button', { className: 'btn', type: 'button', textContent: us.plan === 'team' ? 'Ask about custom needs' : 'Request an upgrade' }); const holder = el('div');
      more.onclick = () => { more.hidden = true; const sel = el('select', {}, ...(us.plan === 'free' ? [['pro', 'Upgrade to Pro'], ['team', 'Upgrade to Team']] : us.plan === 'pro' ? [['team', 'Upgrade to Team'], ['enterprise', 'Talk about custom needs']] : [['enterprise', 'Talk about custom needs'], ['question', 'Ask a question']]).map(([v, t]) => el('option', { value: v, textContent: t }))); const [lm, msg] = field('Anything we should know? (optional)', { placeholder: 'e.g. I need 40 hosts for client servers' });
        const send = el('button', { className: 'btn', type: 'submit', textContent: 'Send request' }); const out = el('div', { className: 'msg', role: 'status' }); const f = el('form', {}, el('label', { textContent: 'I would like to' }), sel, lm, msg, el('div', { className: 'actions' }, send), out);
        f.onsubmit = async (e) => { e.preventDefault(); send.disabled = true; try { await api('/contact', 'POST', { plan: sel.value, message: (msg.value.trim() || 'Please get in touch about my plan.') + ` (current plan: ${us.plan})` }); f.replaceChildren(el('p', { className: 'msg ok', textContent: "Thanks. We'll reply to the email on your account." })); } catch (x) { out.className = 'msg err'; out.textContent = x.message; send.disabled = false; } }; holder.replaceChildren(f); };
      root.append(sect('Your plan', 'What you can use right now. Limits are per account.', el('p', {}, el('span', { className: 'planbadge', textContent: us.plan }), a.plan_until ? ` ${a.plan_until > Date.now() ? 'until' : 'ended on'} ${new Date(a.plan_until).toLocaleDateString()}` : '', ...(a.team ? [' · Team: ', el('a', { href: '/team', textContent: a.team.name })] : us.plan === 'team' ? [' · ', el('a', { href: '/team', textContent: 'Create your team' })] : [])), el('div', { className: 'usage' }, meter('Saved hosts', us.used.hosts, us.limits.hosts), meter('Snippets', us.used.snippets, us.limits.snippets), meter('Share links', us.used.shares, us.limits.shares), el('div', {}, el('b', { textContent: 'Open sessions' }), el('small', { textContent: `  up to ${us.limits.sessions}` }))), el('div', { className: 'actions' }, more, el('a', { className: 'btn btn-ghost', href: '/pricing', textContent: 'See plans' })), holder)); } }

  // Activity
  { const holder = el('div'); const btn = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Show recent activity' });
    btn.onclick = async () => { btn.disabled = true; const rows = await api('/account/activity'); holder.replaceChildren(el('div', { className: 'actlog' }, ...rows.map((r) => el('div', { className: 'row2' }, el('div', { className: 't' }, r.event.replace(/_/g, ' '), el('small', { textContent: fmt(r.ts) + (r.detail ? ' · ' + String(r.detail).slice(0, 60) : '') })))))); btn.hidden = true; };
    root.append(sect('Security activity', 'Sign-ins, changes and share links on your account. If anything looks wrong, sign out of all devices and replace your authenticator.', btn, holder)); }

  // Your data
  { const ex = el('a', { className: 'btn btn-ghost', href: '/api/account/export', download: 'linger-export.json', textContent: 'Download my data (JSON)' });
    const [lc, c] = codeField(); const [lt, t] = field('Type DELETE to confirm', { autocomplete: 'off', placeholder: 'DELETE' });
    const del = form([[lt, t], [lc, c]], 'Delete my account permanently', async () => { await api('/account/delete', 'POST', { confirm: t.value, code: c.value }); location.href = '/'; return 'Account deleted.'; }, { danger: true });
    root.append(sect('Your data', 'Export your hosts, snippets and settings. Private keys and secrets are never included.', el('div', { className: 'actions' }, ex), el('details', { className: 'fold danger-zone' }, el('summary', { textContent: 'Delete my account…' }), el('p', { className: 'desc', textContent: 'This ends your sessions and permanently removes your account, saved hosts and keys, snippets and settings. It cannot be undone.' }), del))); }
}
load();

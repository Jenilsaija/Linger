import './tabbar.js';
import { bootAppearance, THEMES } from './themes.js'; bootAppearance();
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const API = import.meta.env.VITE_API_BASE || ''; // empty = same host; set when the API lives on its own host (see VERCEL.md)
const api = async (path, method = 'GET', body) => { const r = await fetch(API + '/api' + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; };
const field = (label, props, tag = 'input') => { const i = el(tag, props); i.id = 'f' + Math.random().toString(36).slice(2, 8); return [el('label', { htmlFor: i.id, textContent: label }), i]; };
const select = (label, opts, value) => { const [l, s] = field(label, {}, 'select'); for (const [v, t] of opts) s.append(el('option', { value: v, textContent: t, selected: v === value })); return [l, s]; };
const REMOTE = [['none', 'Direct shell'], ['tmux', 'Keep alive with tmux (recommended)'], ['screen', 'Keep alive with screen']];
const copy = async (txt, btn) => { try { await navigator.clipboard.writeText(txt); const o = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = o), 1200); } catch { /* clipboard unavailable */ } };

function keyBox(pub) {
  const cmd = `echo '${pub}' >> ~/.ssh/authorized_keys`; const b1 = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Copy public key' }); const b2 = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Copy install command' });
  b1.onclick = () => copy(pub, b1); b2.onclick = () => copy(cmd, b2);
  return el('div', {}, el('p', { className: 'desc', textContent: 'Add this public key to the server so Linger can sign in. Run the command on your server (or paste the key into ~/.ssh/authorized_keys):' }), el('code', { className: 'secret', textContent: pub }), el('div', { className: 'actions' }, b1, b2));
}

function profileForm(existing, onDone) {
  const e = existing || {}; const msg = el('div', { className: 'msg', role: 'status' });
  const [ln, name] = field('Name', { value: e.name || '', maxLength: 40, placeholder: 'My VPS', required: true });
  const [lh, host] = field('Host or IP address', { value: e.host || '', placeholder: 'server.example.com', required: true, autocapitalize: 'off', spellcheck: false });
  const [lp, port] = field('Port', { type: 'number', value: e.port || 22, min: 1, max: 65535 });
  const [lu, user] = field('Username', { value: e.username || '', placeholder: 'root', required: true, autocapitalize: 'off', spellcheck: false });
  const [lr, remote] = select('Session persistence', REMOTE, e.remote || 'none');
  const [lgp, grp] = field('Group (optional)', { value: e.grp || '', maxLength: 30, placeholder: 'Production' }); grp.setAttribute('list', 'grp-list'); const dl = el('datalist', { id: 'grp-list' }, ...[...new Set(knownGroups)].map((g) => el('option', { value: g })));
  const [lth, theme] = select('Color theme for this host', [['', 'Default (my theme)'], ...THEMES.map((t) => [t.id, t.name])], e.theme || '');
  const fav = el('input', { type: 'checkbox', checked: !!e.favorite }); const favRow = el('label', { className: 'chk' }, fav, ' Pin to favorites');
  const authOpts = existing ? [['keep', existing.hasKey ? 'Keep the current key' : 'No key (type password when connecting)'], ['generate', 'Generate a new key'], ['paste', 'Use my own private key'], ['none', 'No key (type password when connecting)']]
    : [['generate', 'Generate a new key (recommended)'], ['paste', 'Use my own private key'], ['none', 'Password: I will type it when connecting']];
  const [la, auth] = select('Authentication', authOpts, existing ? 'keep' : 'generate');
  const [lk, key] = field('Private key (kept encrypted, never shown again)', { placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----', rows: 6, spellcheck: false, autocapitalize: 'off' }, 'textarea'); const kw = el('div', { hidden: true }, lk, key);
  auth.onchange = () => { kw.hidden = auth.value !== 'paste'; };
  const btn = el('button', { type: 'submit', className: 'btn', textContent: existing ? 'Save changes' : 'Add host' }); const cancel = existing ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Cancel' }) : null;
  if (cancel) cancel.onclick = () => onDone();
  const row = el('div', { className: 'grid2' }, el('div', {}, lh, host), el('div', {}, lp, port));
  const f = el('form', {}, ln, name, row, lu, user, lr, remote, lgp, grp, dl, lth, theme, favRow, la, auth, kw, el('div', { className: 'actions' }, btn, ...(cancel ? [cancel] : [])), msg);
  f.onsubmit = async (ev) => { ev.preventDefault(); btn.disabled = true; msg.className = 'msg'; msg.textContent = '';
    const body = { name: name.value, host: host.value, port: Number(port.value), username: user.value, remote: remote.value, grp: grp.value, theme: theme.value, favorite: fav.checked };
    if (auth.value !== 'keep') body.keyMode = auth.value; if (auth.value === 'paste') body.privateKey = key.value;
    try { const r = existing ? await api('/ssh/profiles/' + e.id, 'POST', body) : await api('/ssh/profiles', 'POST', body); onDone(r, auth.value === 'generate'); }
    catch (x) { msg.className = 'msg err'; msg.textContent = x.message; btn.disabled = false; } };
  return f;
}

let editing = null, justCreated = null, knownGroups = [], query = '';
let load = async function () {
  let data; try { data = await api('/ssh/profiles'); } catch { location.href = '/app'; return; }
  const root = $('#root'); root.replaceChildren(); knownGroups = data.profiles.map((p) => p.grp).filter(Boolean);
  const list = el('section', { className: 'sect' }, el('h2', { textContent: 'Saved hosts' }), el('p', { className: 'desc', textContent: `${data.profiles.length} of ${data.limit} used on your plan.` }));
  if (!data.profiles.length) list.append(el('p', { className: 'mut', textContent: 'No hosts yet. Add your first one below.' }));
  if (data.profiles.length > 4) { const q = el('input', { type: 'search', placeholder: 'Search hosts…', value: query, className: 'search' }); q.setAttribute('aria-label', 'Search hosts'); q.oninput = () => { query = q.value; const pos = q.selectionStart; load().then(() => { const n = $('.search'); n?.focus(); n?.setSelectionRange(pos, pos); }); }; list.append(q); }
  const shown = data.profiles.filter((p) => !query || `${p.name} ${p.host} ${p.username} ${p.grp}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => (b.favorite - a.favorite) || (a.grp || '~').localeCompare(b.grp || '~') || a.name.localeCompare(b.name));
  if (query && !shown.length) list.append(el('p', { className: 'mut', textContent: 'No hosts match your search.' }));
  let lastGrp = null;
  for (const p of shown) {
    const gl = p.favorite ? '★ Favorites' : p.grp || 'Ungrouped'; if (gl !== lastGrp) { lastGrp = gl; if (data.profiles.some((x) => x.grp || x.favorite)) list.append(el('h3', { className: 'grp', textContent: gl })); }
    if (editing === p.id) { list.append(el('div', { className: 'row2 col' }, profileForm(p, (r, gen) => { editing = null; if (r && gen) justCreated = r; load(); }))); continue; }
    const badges = [el('span', { className: 'badge2' + (p.hasKey ? ' on' : ''), textContent: p.hasKey ? 'Key' : 'Password' })]; if (p.remote !== 'none') badges.push(el('span', { className: 'badge2', textContent: p.remote }));
    const go = el('button', { className: 'btn', type: 'button', textContent: 'Connect' }); const edit = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Edit' }); const del = el('button', { className: 'btn danger', type: 'button', textContent: 'Delete' });
    go.onclick = async () => { go.disabled = true; go.textContent = 'Connecting…'; try { const pane = await api('/ssh/connect', 'POST', { id: p.id }); location.href = '/app?pane=' + encodeURIComponent(pane.id); } catch (x) { alert(x.message); go.disabled = false; go.textContent = 'Connect'; } };
    edit.onclick = () => { editing = p.id; load(); };
    del.onclick = async () => { if (confirm(`Delete "${p.name}"? Its saved key is removed from Linger.`)) { await api('/ssh/profiles/' + p.id + '/delete', 'POST', {}); load(); } };
    const row = el('div', { className: 'row2' }, el('div', { className: 't' }, el('b', { textContent: p.name }), ' ', ...badges, ...(p.theme ? [el('span', { className: 'badge2', textContent: (THEMES.find((t) => t.id === p.theme)?.name || p.theme) })] : []), el('small', { textContent: `${p.username}@${p.host}:${p.port}` })), el('div', { className: 'actions inline' }, go, edit, del));
    list.append(row);
    { const forget = el('button', { className: 'btn btn-ghost sm', type: 'button', textContent: 'Forget saved server key' }); const note = el('span', { className: 'msg', role: 'status' });
      forget.onclick = async () => { if (!confirm(`Forget the saved key for ${p.host}? Only do this if you reinstalled or rebuilt that server yourself. Linger will trust whatever key it shows next time.`)) return; try { const r = await api(`/ssh/profiles/${p.id}/forget-host-key`, 'POST', {}); note.className = 'msg ok'; note.textContent = r.removed ? ' Forgotten. The next connection saves the new key.' : ' Nothing was saved for this host yet.'; } catch (x) { note.className = 'msg err'; note.textContent = ' ' + x.message; } };
      list.append(el('details', { className: 'fold' }, el('summary', { textContent: 'Server was reinstalled?' }), el('p', { className: 'desc', textContent: 'Linger remembers each server\'s identity key and refuses to connect if it changes, which protects you from impersonation. If you rebuilt the server, forget the old key here.' }), forget, note)); }
    if (justCreated && justCreated.id === p.id && p.pub) list.append(el('div', { className: 'notice' }, el('b', { textContent: 'Last step: authorise this key on your server' }), keyBox(p.pub)));
    else if (p.pub) { const d = el('details', { className: 'fold' }, el('summary', { textContent: 'Show public key' }), keyBox(p.pub)); list.append(d); }
  }
  root.append(list);
  if (data.profiles.length < data.limit) root.append(el('section', { className: 'sect' }, el('h2', { textContent: 'Add a host' }), el('p', { className: 'desc', textContent: 'Only public servers are allowed. Passwords are never stored; you type them in the terminal. Host keys are pinned on first connect and a changed key is refused.' }),
    profileForm(null, (r, gen) => { if (r) { justCreated = gen ? r : null; load(); } })));
  else root.append(el('p', { className: 'mut', textContent: 'You have reached the host limit for your plan.' }));
};
function importSection() {
  const ta = el('textarea', { rows: 8, placeholder: 'Host web1\n  HostName 203.0.113.10\n  User deploy\n  Port 22', spellcheck: false, className: 'mono' }); ta.setAttribute('aria-label', '~/.ssh/config contents'); const out = el('div', { className: 'msg', role: 'status' });
  const prev = el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Preview' }); const go = el('button', { type: 'button', className: 'btn', textContent: 'Import hosts', disabled: true });
  const run = async (dry) => { out.className = 'msg'; out.replaceChildren(); try { const r = await api('/ssh/import', 'POST', { text: ta.value, dryRun: dry }); const ok = r.results.filter((x) => x.ok).length;
    out.append(el('p', { textContent: dry ? `${ok} of ${r.results.length} hosts can be imported.` : `Imported ${r.created} host${r.created === 1 ? '' : 's'}.` }), el('ul', { className: 'imp' }, ...r.results.map((x) => el('li', { className: x.ok ? 'ok' : 'bad', textContent: `${x.alias} — ${x.ok ? `${x.user}@${x.host}:${x.port}` : x.reason}` }))));
    go.disabled = !(dry && ok); if (!dry) { ta.value = ''; setTimeout(load, 900); } } catch (x) { out.className = 'msg err'; out.textContent = x.message; go.disabled = true; } };
  prev.onclick = () => run(true); go.onclick = () => run(false); ta.oninput = () => { go.disabled = true; };
  return el('details', { className: 'sect fold' }, el('summary', { textContent: 'Import from ~/.ssh/config' }), el('p', { className: 'desc', textContent: 'Paste your config. Hosts are added without keys (private keys are never imported): add or generate a key afterwards, or use a password when connecting. Wildcard entries and private addresses are skipped.' }), ta, el('div', { className: 'actions' }, prev, go), out);
}
const origLoad = load; load = async function () { await origLoad(); $('#root').append(importSection()); };
load();

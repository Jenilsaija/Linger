import './report.js';
import './tabbar.js';
import { bootAppearance } from './themes.js'; bootAppearance();
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const api = async (path, method = 'GET', body) => { const r = await fetch('/api' + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; };
const field = (label, props, tag = 'input') => { const i = el(tag, props); i.id = 'f' + Math.random().toString(36).slice(2, 8); return [el('label', { htmlFor: i.id, textContent: label }), i]; };
let editing = null, canShare = false;
function form(e, done) {
  const msg = el('div', { className: 'msg', role: 'status' });
  const [ln, name] = field('Name', { value: e?.name || '', maxLength: 60, placeholder: 'Disk usage', required: true });
  const [lg, grp] = field('Group (optional)', { value: e?.grp || '', maxLength: 30, placeholder: 'Ops' });
  const [lc, cmd] = field('Command(s) — each line is sent followed by Enter', { value: e?.command || '', rows: 4, placeholder: 'df -h', spellcheck: false, autocapitalize: 'off', required: true, maxLength: 4000 }, 'textarea'); cmd.style.fontFamily = 'ui-monospace,Menlo,monospace';
  const share = el('input', { type: 'checkbox' });
  const b = el('button', { type: 'submit', className: 'btn', textContent: e ? 'Save changes' : 'Add snippet' }); const f = el('form', {}, ln, name, lg, grp, lc, cmd, ...(canShare && !e ? [el('label', { className: 'chk' }, share, ' Share with my team')] : []), el('div', { className: 'actions' }, b, ...(e ? [Object.assign(el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Cancel' }), { onclick: () => done() })] : [])), msg);
  f.onsubmit = async (ev) => { ev.preventDefault(); b.disabled = true; try { await api(e ? '/snippets/' + e.id : '/snippets', 'POST', { name: name.value, grp: grp.value, command: cmd.value, ...(share.checked ? { shared: true } : {}) }); done(true); } catch (x) { msg.className = 'msg err'; msg.textContent = x.message; b.disabled = false; } }; return f;
}
async function load() {
  let d; try { d = await api('/snippets'); } catch { location.href = '/app'; return; } const root = $('#root'); root.replaceChildren();
  const sec = el('section', { className: 'sect' }, el('h2', { textContent: 'Your snippets' }), el('p', { className: 'desc', textContent: `${d.snippets.filter((s) => !s.shared).length} of ${d.limit} used on your plan. Snippets are private to you unless marked Team.` })); if (!d.snippets.length) sec.append(el('p', { className: 'mut', textContent: 'No snippets yet.' }));
  let last = null;
  for (const s of d.snippets) { if (s.grp !== last) { last = s.grp; sec.append(el('h3', { className: 'grp', textContent: s.grp || 'Ungrouped' })); }
    if (editing === s.id) { sec.append(el('div', { className: 'row2 col' }, form(s, () => { editing = null; load(); }))); continue; }
    const edit = el('button', { className: 'btn btn-ghost', type: 'button', textContent: 'Edit' }); edit.onclick = () => { editing = s.id; load(); };
    const del = el('button', { className: 'btn danger', type: 'button', textContent: 'Delete' }); del.onclick = async () => { if (confirm(`Delete "${s.name}"?`)) { await api(`/snippets/${s.id}/delete`, 'POST', {}); load(); } };
    sec.append(el('div', { className: 'row2' }, el('div', { className: 't' }, el('b', { textContent: s.name }), ...(s.shared ? [el('span', { className: 'badge2 on', textContent: 'Team' })] : []), el('small', { className: 'mono', textContent: s.command.split('\n')[0].slice(0, 90) + (s.command.includes('\n') ? ' …' : '') })), el('div', { className: 'actions inline' }, ...(s.canEdit ? [edit, del] : [])))); }
  root.append(sec); canShare = d.canShare; if (canShare || d.snippets.filter((s) => !s.shared).length < d.limit) root.append(el('section', { className: 'sect' }, el('h2', { textContent: 'Add a snippet' }), form(null, (ok) => ok && load())));
  else root.append(el('p', { className: 'mut', textContent: 'You have reached the snippet limit for your plan.' }));
}
load();

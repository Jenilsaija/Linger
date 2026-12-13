// Linger desktop UI. Same look, themes and terminal as the web app; the terminals are local shells and direct SSH sessions run by the
// desktop app's main process (see ../../desktop). All dynamic text goes through textContent, never innerHTML.
import './style.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { THEMES, FONTS, themeById, xtermTheme, applyChrome, cached, cache } from './themes.js';
import { beep, copyText } from './alerts.js';
import { LocalTransport } from './transport.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const panes = new Map(); let active = null, tp = null, meta = null, settings = cached();
const toast = (msg) => { if (msg === 'Copied') document.querySelectorAll('.toast.cp').forEach((x) => x.remove()); const t = el('div', { className: 'toast' + (msg === 'Copied' ? ' cp' : ''), role: 'status', textContent: msg }); document.body.append(t); setTimeout(() => t.remove(), 3200); };
applyChrome(themeById(settings.theme)); document.documentElement.classList.add('desktop');

// ---------- small UI helpers
function dialog(title, build) {
  document.querySelector('.dlg-ov')?.remove(); const ov = el('div', { className: 'dlg-ov' }); const box = el('div', { className: 'dlg', role: 'dialog' }); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); panes.get(active)?.term.focus(); }; const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true); ov.onclick = (e) => { if (e.target === ov) close(); }; ov.append(box); document.body.append(ov); build(box, close); return close;
}
const head = (title, close) => { const x = el('button', { type: 'button', className: 'ibtn', title: 'Close', textContent: '×' }); x.onclick = close; return el('div', { className: 'dlg-h' }, el('h2', { textContent: title }), x); };
const field = (label, props = {}, tag = 'input') => { const i = el(tag, props); i.id = 'f' + Math.random().toString(36).slice(2, 8); return [el('label', { htmlFor: i.id, textContent: label }), i]; };
const select = (label, opts, value) => { const [l, s] = field(label, {}, 'select'); for (const [v, t] of opts) s.append(el('option', { value: v, textContent: t, selected: v === value })); return [l, s]; };
const btn = (text, cls = 'ghost sm', onclick) => el('button', { type: 'button', className: cls, textContent: text, onclick });
function menu(button, box, build) {
  const close = () => { box.hidden = true; button.setAttribute('aria-expanded', 'false'); };
  button.onclick = (e) => { e.stopPropagation(); const open = box.hidden; document.querySelectorAll('.menu').forEach((m) => { m.hidden = true; }); document.querySelectorAll('[aria-haspopup]').forEach((b) => b.setAttribute('aria-expanded', 'false')); if (!open) return; box.replaceChildren(); build(box, close); box.hidden = false; button.setAttribute('aria-expanded', 'true'); };
}
addEventListener('click', () => document.querySelectorAll('.menu').forEach((m) => { m.hidden = true; }));
const item = (text, onclick, close) => el('button', { type: 'button', textContent: text, onclick: () => { close(); onclick(); } });

// ---------- sessions
function sizeFor(host, term, fit) { host.hidden = false; const d = fit.proposeDimensions(); return d && d.cols > 1 && d.rows > 1 ? d : { cols: term.cols, rows: term.rows }; }
async function openSession(kind, spec, fallbackName) {
  if (panes.size >= 24) return toast('You have 24 sessions open, close one first');
  $('#empty')?.remove();
  const host = el('div', { className: 'pane', hidden: true }); $('#stage').append(host);
  const term = new Terminal({ cursorBlink: settings.cursorBlink, cursorStyle: settings.cursorStyle, fontFamily: FONTS[settings.fontFamily]?.css || FONTS.system.css, fontSize: settings.fontSize, lineHeight: settings.lineHeight, scrollback: 5000, allowProposedApi: false, theme: xtermTheme(themeById(settings.theme)) });
  const fit = new FitAddon(); term.loadAddon(fit); term.loadAddon(new WebLinksAddon()); term.open(host);
  for (const p of panes.values()) p.host.hidden = true;
  const size = sizeFor(host, term, fit); let info;
  try { info = await tp.open(kind, spec, size); } catch (e) { term.dispose(); host.remove(); toast(e.message); if (!panes.size) emptyState(); return; }
  const name = info.label || fallbackName;
  const label = el('button', { type: 'button', className: 'tab-l', textContent: name, title: name }); label.onclick = () => show(info.id);
  const x = el('button', { type: 'button', className: 'tab-x', title: 'Close session', textContent: '×' }); x.setAttribute('aria-label', 'Close ' + name); x.onclick = (e) => { e.stopPropagation(); closeTab(info.id); };
  const tab = el('div', { className: 'tab' }, label, x); tab.oncontextmenu = (e) => { e.preventDefault(); closeTab(info.id); }; $('#tabs').append(tab);
  const p = { id: info.id, term, fit, host, tab, name, exited: false }; panes.set(info.id, p);
  term.onData((d) => { if (!p.exited) tp.write(p.id, d); }); term.onBell(() => { if (!document.hasFocus() || active !== p.id) beep('bell'); });
  wireCopyPaste(p); show(info.id);
  term.onResize(({ cols, rows }) => tp.resize(p.id, cols, rows));
}
function show(id) { const p = panes.get(id); if (!p) return; active = id; for (const q of panes.values()) { q.host.hidden = q !== p; q.tab.classList.toggle('on', q === p); } requestAnimationFrame(() => { p.fit.fit(); p.term.focus(); }); }
function closeTab(id) { const p = panes.get(id); if (!p) return; tp.kill(id); p.term.dispose(); p.host.remove(); p.tab.remove(); panes.delete(id); if (active === id) { active = null; const next = [...panes.keys()].pop(); if (next) show(next); } if (!panes.size) emptyState(); }
function ended(id, code) { const p = panes.get(id); if (!p) return; p.exited = true; p.term.write(`\r\n[session ended${code ? ': ' + code : ''}] press any key to close this tab\r\n`); p.term.onKey(() => closeTab(id)); p.tab.classList.add('dead'); }

// ---------- copy and paste (selection copies; Ctrl/Cmd+C copies when something is selected; Ctrl+Shift+V pastes; right-click copies or pastes)
function wireCopyPaste(p) {
  const { term, host } = p; let lastCopied = '', dragging = false, timer = 0;
  const copySel = () => { if (!settings.copyOnSelect && settings.copyOnSelect !== undefined) return; if (!term.hasSelection()) return; const t = term.getSelection(); if (!t.trim() || t === lastCopied) return; copyText(t, (ok) => { if (ok) { lastCopied = t; toast('Copied'); } else toast('Could not copy. Press Ctrl+C to copy the selection.'); }); };
  const copyNow = () => { const t = term.getSelection(); if (t) copyText(t, (ok) => { if (ok) { lastCopied = t; toast('Copied'); } }); };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); if (t) term.paste(t); } catch { toast('Paste was blocked'); } };
  host.addEventListener('mousedown', () => { dragging = true; lastCopied = ''; });
  addEventListener('mouseup', () => { if (!dragging) return; dragging = false; clearTimeout(timer); setTimeout(copySel, 0); }, true);
  host.addEventListener('dblclick', () => setTimeout(copySel, 0));
  term.onSelectionChange(() => { if (!term.hasSelection()) { lastCopied = ''; return; } if (dragging) return; clearTimeout(timer); timer = setTimeout(copySel, 500); });
  host.addEventListener('contextmenu', (e) => { e.preventDefault(); if (term.hasSelection()) copyNow(); else paste(); });
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true; const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.code === 'KeyT') { newDefault(); return false; } if (mod && e.shiftKey && e.code === 'KeyW') { closeTab(p.id); return false; }
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) { const id = [...panes.keys()][Number(e.code.slice(5)) - 1]; if (id) show(id); return false; }
    if (mod && !e.altKey && e.code === 'KeyV' && (e.shiftKey || e.metaKey)) { paste(); return false; }
    if (term.hasSelection() && mod && !e.altKey && (e.code === 'KeyC' || (e.code === 'Insert' && e.ctrlKey))) { copyNow(); return false; }
    return true;
  });
}

// ---------- hosts
function keyBox(pub) {
  const cmd = `echo '${pub}' >> ~/.ssh/authorized_keys`; const b1 = btn('Copy public key', 'ghost sm', () => copyText(pub, (ok) => toast(ok ? 'Copied' : 'Could not copy'))); const b2 = btn('Copy install command', 'ghost sm', () => copyText(cmd, (ok) => toast(ok ? 'Copied' : 'Could not copy')));
  return el('div', {}, el('p', { className: 'desc', textContent: 'Add this public key to the server so you can sign in without a password. Run the command on that machine, or paste the key into ~/.ssh/authorized_keys:' }), el('code', { className: 'secret', textContent: pub }), el('div', { className: 'copyrow' }, b1, b2));
}
function hostForm(existing, done) {
  const e = existing || {}; const msg = el('div', { className: 'err', role: 'status' });
  const [ln, name] = field('Name', { value: e.name || '', maxLength: 40, placeholder: 'Home server', required: true });
  const [lh, hostIn] = field('Host or IP address', { value: e.host || '', placeholder: '192.168.1.20 or server.example.com', required: true, autocapitalize: 'off', spellcheck: false });
  const [lp, port] = field('Port', { type: 'number', value: e.port || 22, min: 1, max: 65535 });
  const [lu, user] = field('Username', { value: e.username || '', placeholder: 'pi', required: true, autocapitalize: 'off', spellcheck: false });
  const [lr, remote] = select('Session persistence', [['none', 'Direct shell'], ['tmux', 'Keep alive with tmux'], ['screen', 'Keep alive with screen']], e.remote || 'none');
  const authOpts = existing ? [['keep', existing.keyMode === 'none' ? 'No key (type password when connecting)' : 'Keep the current key'], ['generated', 'Generate a new key'], ['file', 'Use a key file from this computer…'], ['none', 'No key (type password when connecting)']] : [['generated', 'Generate a new key (recommended)'], ['file', 'Use a key file from this computer…'], ['none', 'Password: I will type it when connecting']];
  const [la, auth] = select('Authentication', authOpts, existing ? 'keep' : 'generated');
  const save = el('button', { type: 'submit', className: 'primary', textContent: existing ? 'Save changes' : 'Add host' });
  const f = el('form', {}, ln, name, lh, hostIn, lp, port, lu, user, lr, remote, la, auth, el('p', { className: 'desc', textContent: 'Passwords are never saved: you type them in the terminal. Generated keys are encrypted by your operating system. Your first connection shows the server\'s fingerprint and asks you to confirm it.' }), save, msg);
  f.onsubmit = async (ev) => { ev.preventDefault(); save.disabled = true; msg.textContent = '';
    const profile = { name: name.value, host: hostIn.value, port: Number(port.value), username: user.value, remote: remote.value };
    const r = existing ? await tp.hosts.update(e.id, profile, auth.value) : await tp.hosts.add(profile, auth.value);
    if (!r.ok) { msg.textContent = r.error; save.disabled = false; return; } meta = await tp.meta(); done(r.host); };
  return f;
}
function manageHosts() {
  dialog('SSH hosts', (box, close) => {
    const draw = (editing, fresh) => { box.replaceChildren(head('SSH hosts', close)); box.append(el('p', { className: 'desc', textContent: 'Connect straight from this computer, including to machines on your own network such as 192.168.1.20. Nothing passes through the cloud.' }));
      if (!meta.sshFound) box.append(el('p', { className: 'err', textContent: 'The OpenSSH client was not found on this computer. On Windows, turn on "OpenSSH Client" in Optional Features.' }));
      if (editing !== null) { box.append(hostForm(editing === 'new' ? null : meta.hosts.find((h) => h.id === editing), (h) => draw(null, h && h.pub ? h : null))); return; }
      if (fresh?.pub) box.append(el('div', { className: 'notice' }, el('b', { textContent: `Last step for "${fresh.name}": authorise this key on the server` }), keyBox(fresh.pub)));
      const list = el('div', { className: 'share-list' }); if (!meta.hosts.length) list.append(el('p', { className: 'desc', textContent: 'No hosts yet.' }));
      for (const h of meta.hosts) { const row = el('div', { className: 'row' }, el('div', {}, el('b', { textContent: h.name }), el('small', { textContent: `${h.username}@${h.host}:${h.port}` })),
        el('div', { className: 'copyrow' }, btn('Connect', 'ghost sm', () => { close(); openSession('host', h.id, h.name); }), btn('Edit', 'ghost sm', () => draw(h.id)),
          btn('Forget key', 'ghost sm', async () => { if (confirm(`Forget the saved server identity for ${h.host}? Only do this if you rebuilt that server yourself.`)) { await tp.hosts.forgetKey(h.id); toast('Server key forgotten'); } }),
          btn('Delete', 'ghost sm', async () => { if (confirm(`Delete "${h.name}"? Its saved key is removed from this computer.`)) { await tp.hosts.remove(h.id); meta = await tp.meta(); draw(null); } }))); list.append(row); }
      box.append(list, btn('Add a host', 'primary', () => draw('new'))); };
    draw(null);
  });
}

// ---------- cloud + appearance
function cloud() {
  const open = async () => { const r = await tp.cloud.open(); if (!r.ok) toast(r.error); };
  if (meta.cloudUrl) return open(); setCloudUrl();
}
function setCloudUrl() {
  dialog('Linger Cloud address', (box, close) => { const [l, url] = field('Your Linger site', { placeholder: 'https://linger.example.com', value: meta.cloudUrl.replace(/\/app$/, ''), autocapitalize: 'off', spellcheck: false }); const msg = el('div', { className: 'err' }); const go = el('button', { type: 'button', className: 'primary', textContent: 'Save and open' });
    go.onclick = async () => { const r = await tp.cloud.setUrl(url.value); if (!r.ok) { msg.textContent = r.error; return; } meta = await tp.meta(); close(); cloud(); };
    box.append(head('Linger Cloud address', close), el('p', { className: 'desc', textContent: 'Your cloud account opens in its own protected window, separate from your local terminals. Only https addresses are accepted.' }), l, url, msg, go); url.focus(); });
}
function appearance() {
  dialog('Appearance', (box, close) => { const [l, th] = select('Terminal theme', THEMES.map((t) => [t.id, t.name]), settings.theme); const [lf, fs] = select('Font', Object.entries(FONTS).map(([k, f]) => [k, f.label]), settings.fontFamily); const [lz, size] = field('Font size', { type: 'number', min: 10, max: 28, value: settings.fontSize });
    const cp = el('input', { type: 'checkbox', checked: settings.copyOnSelect !== false }); const cpl = el('label', { className: 'chk' }, cp, ' Copy text when I select it');
    const apply = () => { settings = { ...settings, theme: th.value, fontFamily: fs.value, fontSize: Math.min(28, Math.max(10, Number(size.value) || 14)), copyOnSelect: cp.checked }; cache(settings); applyChrome(themeById(settings.theme)); for (const p of panes.values()) { p.term.options.theme = xtermTheme(themeById(settings.theme)); p.term.options.fontFamily = FONTS[settings.fontFamily]?.css; p.term.options.fontSize = settings.fontSize; p.fit.fit(); } };
    th.onchange = fs.onchange = size.onchange = cp.onchange = apply; box.append(head('Appearance', close), l, th, lf, fs, lz, size, cpl); });
}

// ---------- chrome
const newDefault = () => { const s = meta.shells[0]; if (s) openSession('shell', s.id, s.label); else toast('No local shell was found on this computer'); };
function emptyState() {
  if ($('#empty')) return; const box = el('div', { id: 'empty', className: 'empty' }, el('h2', { textContent: 'Open a terminal' }), el('p', { className: 'desc', textContent: 'Local shells run on this computer. SSH hosts connect directly from here, including to machines on your own network.' }));
  const row = el('div', { className: 'copyrow', style: 'flex-wrap:wrap;justify-content:center' }); for (const s of meta.shells) row.append(btn(s.label, 'primary', () => openSession('shell', s.id, s.label)));
  for (const h of meta.hosts.slice(0, 6)) row.append(btn(`${h.name}`, 'ghost sm', () => openSession('host', h.id, h.name))); row.append(btn('Manage SSH hosts…', 'ghost sm', manageHosts));
  box.append(row); if (!meta.keystore) box.append(el('p', { className: 'desc', textContent: 'Note: no secure key storage was found, so Linger cannot generate and keep SSH keys on this computer. Key files you choose yourself still work.' })); $('#stage').append(box);
}
async function boot() {
  try { tp = new LocalTransport(); meta = await tp.meta(); } catch (e) { document.body.replaceChildren(el('p', { style: 'padding:24px', textContent: 'Linger desktop could not start: ' + e.message })); return; }
  tp.onExit((id, code) => ended(id, code));
  menu($('#new'), $('#newmenu'), (box, close) => { for (const s of meta.shells) box.append(item(s.label, () => openSession('shell', s.id, s.label), close)); if (!meta.shells.length) box.append(el('div', { className: 'sub', textContent: 'No local shell found' })); });
  menu($('#hostsbtn'), $('#hostsmenu'), (box, close) => { for (const h of meta.hosts) box.append(item(`${h.name}  ·  ${h.username}@${h.host}`, () => openSession('host', h.id, h.name), close)); box.append(item('Manage hosts…', manageHosts, close)); });
  menu($('#mbtn'), $('#menu'), (box, close) => { box.append(item('Linger Cloud…', cloud, close), item('Linger Cloud address…', setCloudUrl, close), item('Appearance', appearance, close)); });
  new ResizeObserver(() => { const p = panes.get(active); if (p) p.fit.fit(); }).observe($('#stage'));
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyT') { e.preventDefault(); newDefault(); } });
  emptyState(); if (meta.shells[0]) newDefault();
}
boot();

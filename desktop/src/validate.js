'use strict';
// Every value that crosses from the UI process into the main process is validated here, with no Electron dependency so it can be unit-tested.
// Rule of thumb: reject anything we do not positively recognise. Nothing is ever passed to a shell; ssh/ssh-keygen/pty get argument arrays only.
const net = require('node:net');

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const USER_RE = /^[a-z_][a-z0-9_.-]{0,31}$/i; // never starts with "-" (option injection) and has no "@", spaces or quotes
const WIN_USER_RE = /^[^\u0000-\u001f"/\\[\]:;|=,+*?<>]{0,104}$/; // for Windows desktops; may be empty
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CTRL = /[\u0000-\u001f\u007f]/;
const REMOTE_MODES = ['none', 'tmux', 'screen'];
const PROTOS = ['ssh', 'rdp'];
const KEY_MODES = ['none', 'file', 'generated'];
const MAX_INPUT = 64 * 1024;

class Invalid extends Error { constructor(m) { super(m); this.name = 'Invalid'; } }
const bad = (m) => { throw new Invalid(m); };

function host(v) {
  const h = String(v ?? '').trim().toLowerCase();
  if (!h || h.length > 253 || h.startsWith('-')) bad('enter a valid host name or IP address');
  if (net.isIP(h)) return h;
  if (/^[0-9.]+$/.test(h)) bad('enter a valid host name or IP address'); // looks like an IPv4 but is not one
  if (!h.split('.').every((l) => HOST_LABEL.test(l))) bad('enter a valid host name or IP address');
  return h;
}
function port(v, fallback = 22) { const n = Number(v ?? fallback); if (!Number.isInteger(n) || n < 1 || n > 65535) bad('port must be 1-65535'); return n; }
function username(v) { const u = String(v ?? '').trim(); if (!USER_RE.test(u)) bad('enter a valid username'); return u; }
function winUser(v) { const u = String(v ?? '').trim(); if (!WIN_USER_RE.test(u)) bad('enter a valid username'); return u; }
function label(v, what, max = 40, required = true) { const s = String(v ?? '').trim(); if ((required && !s) || s.length > max || CTRL.test(s)) bad(`${what} must be 1-${max} characters`); return s; }
function oneOf(v, list, what) { const s = String(v ?? list[0]); if (!list.includes(s)) bad(`invalid ${what}`); return s; }
function id(v) { const s = String(v ?? ''); if (!ID_RE.test(s)) bad('invalid id'); return s; }
function size(cols, rows) { const c = Number(cols), r = Number(rows); if (!Number.isInteger(c) || !Number.isInteger(r) || c < 2 || r < 2 || c > 500 || r > 300) bad('invalid terminal size'); return { cols: c, rows: r }; }
function input(v) { if (typeof v !== 'string' || v.length > MAX_INPUT) bad('invalid input'); return v; }
function shellId(v) { const s = String(v ?? ''); if (!/^[a-z0-9:_.-]{1,40}$/i.test(s)) bad('invalid shell'); return s; }

// A saved SSH host. Keys are never part of this object: they are referenced by mode and stored separately.
function hostProfile(b, { partial = false, proto = oneOf(b.proto, PROTOS, 'type') } = {}) {
  const o = {}, rdp = proto === 'rdp'; if (!partial) o.proto = proto;
  if (!partial || b.name !== undefined) o.name = label(b.name, 'name');
  if (!partial || b.host !== undefined) o.host = host(b.host);
  if (!partial || b.port !== undefined) o.port = port(b.port, rdp ? 3389 : 22);
  if (!partial || b.username !== undefined) o.username = rdp ? winUser(b.username) : username(b.username);
  if (rdp && (!partial || b.domain !== undefined)) { o.domain = String(b.domain ?? '').trim(); if (!/^[A-Za-z0-9.-]{0,64}$/.test(o.domain)) bad('enter a valid domain, or leave it empty'); }
  if (!partial || b.remote !== undefined) o.remote = oneOf(b.remote ?? 'none', REMOTE_MODES, 'persistence mode');
  if (!partial || b.grp !== undefined) o.grp = label(b.grp ?? '', 'group', 30, false);
  if (b.useAgent !== undefined) o.useAgent = !!b.useAgent;
  return o;
}
function keyMode(v) { return oneOf(v ?? 'none', KEY_MODES, 'key mode'); }

// The only URL the cloud window may load: https, a real host name, no credentials, no odd ports unless explicit, no path tricks.
function cloudUrl(v) {
  const s = String(v ?? '').trim(); if (!s) return '';
  let u; try { u = new URL(s); } catch { bad('enter the address as https://your-linger-site'); }
  if (u.protocol !== 'https:') bad('the Linger address must start with https://');
  if (u.username || u.password) bad('the address must not contain a login');
  if (!u.hostname.includes('.') || net.isIP(u.hostname)) bad('use your Linger site name, not an IP address');
  return u.origin + '/app';
}

// Node reports the origin of a custom scheme such as app:// as "null", so compare scheme and host instead.
function originOf(url) { try { const u = new URL(url); return u.host ? `${u.protocol}//${u.host}` : ''; } catch { return ''; } }

module.exports = { originOf, Invalid, host, port, username, label, id, size, input, shellId, hostProfile, keyMode, cloudUrl, MAX_INPUT, REMOTE_MODES };

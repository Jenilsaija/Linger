'use strict';
// Everything the desktop app does with your Linger account: signing in, cloud sessions, offering this computer's terminals
// ("My computers") and using another computer's. It runs in the main process; the UI only sees session ids and plain data.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const v = require('./validate');

const PLATFORM = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform] || 'linux';
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max); // names come from the server and end up in a security dialog

// deps: safe (keystore), host (ptyhost), shells, send (to the UI), origin() -> 'https://…', ask.approve / ask.confirm (native dialogs), WebSocket, fetch
function createCloud({ dir, safe, host, shells, send, origin, ask, notify = () => {}, WebSocket = require('ws'), fetch = globalThis.fetch, version = '0' }) {
  const file = path.join(dir, 'account.json');
  let st = { account: null, identity: null, sharing: false, approved: [], pinned: {}, log: [] }; // approved: devices that may use this computer; pinned: computers we use
  let identity = null, agent = null, state = 'off', retry = null, wait = 1000, asking = false, quietUntil = 0;
  const peers = new Map(), sessions = new Map(), remotes = new Map(), ready = new Map(); let lib = null; // ready: device id -> open connection
  const load = async () => (lib ||= { ...(await import('./e2e.mjs')), ...(await import('./computers.mjs')), ...(await import('./link.mjs')) });

  const seal = (o) => { if (!safe.isEncryptionAvailable()) throw new v.Invalid('This computer has no secure key storage available, so Linger will not store your sign-in. On Linux, unlock or install a keyring such as GNOME Keyring or KWallet.'); return safe.encryptString(JSON.stringify(o)).toString('base64'); };
  const unseal = (s) => JSON.parse(safe.decryptString(Buffer.from(s, 'base64')));
  try { const j = unseal(JSON.parse(fs.readFileSync(file, 'utf8')).data); if (j && typeof j === 'object') st = { ...st, ...j }; } catch { /* first run, or the keystore changed: sign in again */ }
  const save = () => { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ version: 1, data: seal(st) }), { mode: 0o600 }); fs.renameSync(tmp, file); };
  const me = async () => { if (identity) return identity; const l = await load(); if (!st.identity) { st.identity = await l.exportIdentity(await l.createIdentity({ extractable: true })); save(); } return (identity = await l.importIdentity(st.identity)); };
  const log = (what, who) => { st.log = [{ at: Date.now(), what, who }, ...st.log].slice(0, 100); try { save(); } catch { /* keep working */ } changed(); };
  const changed = () => send('cloud:changed');

  let paths = null; // which address the server's API has (see link.mjs)
  const address = async () => (paths ||= (await load()).apiPaths(async (url) => { const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) }); return r.ok ? r.json().catch(() => null) : null; }));
  async function api(p, method = 'GET', body, auth = true) {
    if (auth && !st.account) throw new v.Invalid('sign in to Linger first');
    const base = auth ? st.account.origin : origin(); if (!base) throw new v.Invalid('enter your Linger address first'); let r;
    let root; try { root = await (await address())(base); } catch (e) { throw new v.Invalid(e.message === lib?.UPDATE ? e.message : 'could not reach Linger. Check the address and your connection.'); }
    try { r = await fetch(root + p, { method, redirect: 'error', signal: AbortSignal.timeout(20000), headers: { ...(auth ? { authorization: 'Bearer ' + st.account.token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); }
    catch { throw new v.Invalid('could not reach Linger. Check the address and your connection.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && auth) { signedOut(); throw new v.Invalid('you were signed out of Linger; sign in again'); }
    if (!r.ok) throw new v.Invalid(clean(j.error, 200) || 'Linger could not do that'); return j;
  }
  const wsUrl = (p) => st.account.origin.replace(/^http/, 'ws') + p;
  const options = () => ({ headers: { authorization: 'Bearer ' + st.account.token }, maxPayload: 4 << 20, handshakeTimeout: 15000, followRedirects: false }); const socket = (p) => new WebSocket(wsUrl(p), options());
  function signedOut() { stopSharing(); for (const id of [...sessions.keys()]) drop(id); for (const r of remotes.values()) r.then((c) => c.close(), () => {}); remotes.clear(); st.account = null; try { save(); } catch { /* nothing to protect any more */ } changed(); }

  // ---------- offering this computer
  function startSharing() {
    clearTimeout(retry); if (!st.account || !st.sharing || agent) return; state = 'connecting'; changed();
    const ws = agent = socket('/ws/computer'); let beat = null; const alive = () => { clearTimeout(beat); beat = setTimeout(() => ws.terminate(), 70000); }; // the server pings every 25 s
    ws.on('open', alive); ws.on('ping', alive);
    ws.on('message', (raw, bin) => {
      if (bin) { if (raw.length > 4) peers.get(raw.readUInt32BE(0))?.wire.onmessage?.(new Uint8Array(raw.subarray(4))); return; }
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'hello') { state = 'on'; wait = 1000; changed(); } else if (m.t === 'peer' && Number.isInteger(m.ch)) admit(ws, m.ch, m.device || {}); else if (m.t === 'gone') peers.get(m.ch)?.wire.onclose?.();
    });
    ws.on('error', () => {}); ws.on('close', (code) => { clearTimeout(beat); if (agent !== ws) return; agent = null; for (const p of [...peers.values()]) p.wire.onclose?.(); peers.clear();
      if (code === 4401) return signedOut(); if (code === 4409) { state = 'elsewhere'; return changed(); } state = 'offline'; changed(); if (st.sharing) { retry = setTimeout(startSharing, wait + Math.random() * 1000); wait = Math.min(wait * 2, 60000); } });
  }
  function stopSharing() { clearTimeout(retry); const ws = agent; agent = null; state = 'off'; for (const p of [...peers.values()]) p.ch ? p.ch.close() : p.wire.close(); peers.clear(); ws?.close(); }

  async function admit(ws, ch, dev) {
    const who = clean(dev.name, 60) || 'Unnamed device', platform = clean(dev.platform, 10); const p = { who, platform, ch: null };
    p.wire = { onmessage: null, onclose: null, send: (d) => { if (ws.readyState !== 1) return; const h = Buffer.alloc(4); h.writeUInt32BE(ch); ws.send(Buffer.concat([h, d])); }, close: () => { if (peers.delete(ch) && ws.readyState === 1) ws.send(JSON.stringify({ t: 'close', ch })); changed(); } };
    const early = []; p.wire.onmessage = (d) => { if (early.length < 8) early.push(d); }; peers.set(ch, p);
    try {
      const l = await load(), id = await me(); if (!peers.has(ch)) return;
      const run = l.serve(p.wire, { identity: id, host, info: () => ({ name: os.hostname(), platform: PLATFORM, shells: shells.map(({ id, label }) => ({ id, label })) }),
        isApproved: (pub) => st.approved.some((d) => d.pub === pub),
        approve: async ({ pub, code }) => {
          if (asking || Date.now() < quietUntil) return false; asking = true; // one question at a time, and a pause after a refusal, so nobody can be worn down by prompts
          try { const yes = await ask.approve({ name: who, platform, code }); if (!yes) { quietUntil = Date.now() + 30000; log('refused', who); return false; }
            if (!peers.has(ch)) return false; st.approved.push({ pub, name: who, platform, at: Date.now() }); log('approved', who); return true; } finally { asking = false; } },
        onReady: (c) => { p.ch = c; p.pub = c.peerPub; log('connected', who); notify(`${who} is connected to this computer`); const old = c.onclose; c.onclose = () => { old(); log('disconnected', who); }; } });
      for (const d of early) p.wire.onmessage(d); if (!peers.has(ch)) return;
      await run;
    } catch { p.wire.close(); }
  }

  // ---------- cloud sessions: the same terminals you see on the Linger website
  function drop(id) { const s = sessions.get(id); if (!s) return; sessions.delete(id); s.close(); send('pty:exit', id, 0); }
  async function openPane(info) {
    const l = await load(), id = info.id; if (sessions.has(id)) throw new v.Invalid('that session is already open here'); let size = null;
    const over = (code) => { link.close(); if (sessions.delete(id)) send('pty:exit', id, code); };
    const link = l.connectPane({ open: () => { if (!st.account) throw Object.assign(new Error('signed out'), { end: 'signed-out' }); return new WebSocket(l.paneUrl(st.account.origin, id), options()); }, on: {
      up: () => { if (size) link.send({ t: 'resize', ...size }); },
      end: (why) => { if (why === 'signed-out') return signedOut(); if (why === 'too-old') notify(l.UPDATE); over(0); },
      message: (m) => { if (m.t === 'snapshot') { send('pty:snapshot', id, { d: String(m.d), cols: m.cols, rows: m.rows }); if (m.exited) over(0); } else if (m.t === 'out') send('pty:data', id, String(m.d)); else if (m.t === 'size') send('pty:size', id, m.cols, m.rows); else if (m.t === 'exit') over(m.exitCode ?? 0); } } });
    sessions.set(id, { write: (d) => link.write(d), resize: (cols, rows) => { size = { cols, rows }; link.send({ t: 'resize', cols, rows }); }, ack() {}, close: () => link.close(), leave: () => { link.close(); sessions.delete(id); }, kill: () => { api('/panes/' + id, 'DELETE').catch(() => {}); drop(id); } });
    return { id, label: clean(info.label, 60) || 'Cloud session' };
  }

  // ---------- another of your computers
  function remote(deviceId, name) {
    if (remotes.has(deviceId)) return remotes.get(deviceId);
    const p = (async () => { const l = await load(), id = await me(); const ws = socket('/ws/relay/' + deviceId); const early = [];
      const wire = { onmessage: (d) => early.push(d), onclose: null, send: (d) => { if (ws.readyState === 1) ws.send(d); }, close: () => ws.close() };
      ws.on('message', (raw, bin) => { if (bin) wire.onmessage?.(new Uint8Array(raw)); }); let why = ''; ws.on('error', () => {}); ws.on('close', (c, r) => { why = c === 4404 ? 'that computer is offline' : clean(r, 100); wire.onclose?.(); });
      await new Promise((ok, no) => { ws.once('open', ok); ws.once('close', () => no(new v.Invalid(why || 'could not connect'))); });
      let c; try { c = await l.connect(wire, { identity: id, pinned: st.pinned[deviceId] || null, confirmCode: (code) => ask.confirm({ name, code }) }); } catch (e) { throw new v.Invalid(why || e.message); }
      if (!st.pinned[deviceId]) { st.pinned[deviceId] = c.pub; save(); }
      c.onmessage = (m) => { const mine = c.ids?.get(m.id); if (!mine) return; if (m.t === 'snapshot') { send('pty:snapshot', mine, { d: m.d, cols: m.cols, rows: m.rows }); c.ack(m.id, m.d.length); } else if (m.t === 'out') { send('pty:data', mine, m.d); } else if (m.t === 'size') send('pty:size', mine, m.cols, m.rows); else if (m.t === 'exit') { c.ids.delete(m.id); sessions.delete(mine); send('pty:exit', mine, m.code); } };
      ready.set(deviceId, c); c.ids = new Map(); c.onclose = () => { remotes.delete(deviceId); ready.delete(deviceId); for (const mine of c.ids.values()) { sessions.delete(mine); send('pty:lost', mine); } }; return c; })();
    remotes.set(deviceId, p); p.catch(() => remotes.delete(deviceId)); return p;
  }
  // Asks a connected computer what is running on it now.
  async function running(c) { const list = await new Promise((ok) => { const old = c.onmessage; const t = setTimeout(() => { c.onmessage = old; ok(c.info.sessions); }, 4000); c.onmessage = (m) => { if (m.t !== 'sessions') return old(m); clearTimeout(t); c.onmessage = old; ok(m.sessions); }; c.list(); }); c.info.sessions = list; return list.map((s) => ({ id: s.id, label: clean(s.label, 60), created: Number(s.created) || 0, tab: c.ids.get(s.id) || null })); }
  let asked = Promise.resolve(); const sessionsOf = (c) => (asked = asked.then(() => running(c), () => running(c))); // one question at a time
  function wireRemote(c, theirs, label) { const mine = randomUUID(); c.ids.set(theirs, mine); sessions.set(mine, { write: (d) => c.write(theirs, d), resize: (cols, rows) => c.resize(theirs, cols, rows), ack: (n) => c.ack(theirs, n), kill: () => { c.kill(theirs); }, close: () => c.detach(theirs), leave: () => { c.detach(theirs); c.ids.delete(theirs); sessions.delete(mine); } }); return { id: mine, label }; }

  return {
    async start() { if (st.account && st.sharing) { await me(); startSharing(); } }, stop: stopSharing,
    status: () => ({ signedIn: !!st.account, email: st.account?.email || '', site: st.account?.origin || '', device: st.account?.name || '', sharing: st.sharing, state, connected: [...peers.values()].filter((p) => p.ch).map((p) => ({ name: p.who, platform: p.platform })), approved: st.approved.map((d) => ({ ref: d.pub.slice(-16), name: d.name, platform: d.platform, at: d.at })), log: st.log.slice(0, 30) }),
    async login({ email, code, password, name }) {
      seal({}); const site = origin(); const label = v.label(name || os.hostname().slice(0, 60), 'device name', 60);
      const r = await api('/app/login', 'POST', { email: String(email ?? '').trim().slice(0, 200), code: String(code ?? '').replace(/\s/g, '').slice(0, 20), password: String(password ?? '').slice(0, 200) || undefined, name: label, platform: PLATFORM, version }, false);
      if (st.lastEmail && st.lastEmail !== r.email) { st.approved = []; st.pinned = {}; st.sharing = false; } // another account must not inherit approvals
      st.lastEmail = r.email; st.account = { origin: site, token: r.token, email: clean(r.email, 200), id: r.device.id, name: label }; save(); changed(); await this.start(); },
    async logout() { try { await api('/app/logout', 'POST', {}); } catch { /* the server may be unreachable; forget the token here anyway */ } st.sharing = false; signedOut(); },
    async setSharing(on) { if (on && !st.account) throw new v.Invalid('sign in to Linger first'); if (on) await me(); st.sharing = !!on; save(); if (on) startSharing(); else stopSharing(); log(on ? 'sharing on' : 'sharing off', os.hostname()); },
    forget(ref) { const gone = st.approved.filter((d) => d.pub.slice(-16) === ref); st.approved = st.approved.filter((d) => !gone.includes(d)); save(); for (const p of [...peers.values()]) if (gone.some((d) => d.pub === p.pub)) p.ch?.close(); if (gone[0]) log('removed', gone[0].name); },
    disconnectAll() { for (const p of [...peers.values()]) p.ch ? p.ch.close() : p.wire.close(); },
    async list() { const [h, p, d] = await Promise.all([api('/ssh/profiles'), api('/panes'), api('/app/devices')]); const name = new Map(h.profiles.map((x) => [x.id, clean(x.name, 60)]));
      return { hosts: h.profiles.map((x) => ({ id: x.id, proto: x.proto === 'rdp' ? 'rdp' : 'ssh', username: clean(x.username, 104), domain: clean(x.domain, 64), shared: !!x.shared, name: clean(x.name, 60), detail: clean(`${x.username ? x.username + '@' : ''}${x.host}`, 120) })), panes: p.filter((x) => !x.exited).map((x) => ({ id: x.id, label: clean(x.label, 60) || name.get(x.profile) || 'Cloud session', open: sessions.has(x.id) })), computers: await Promise.all(d.devices.filter((x) => x.online && !x.current).map(async (x) => ({ id: x.id, name: clean(x.name, 60), platform: x.platform, sessions: ready.has(x.id) ? await sessionsOf(ready.get(x.id)) : null }))) }; }, // sessions: null when not connected to it yet
    rdpTicket: (id, allowPlain) => api('/rdp/connect', 'POST', { id: v.id(id), allowPlain }),
    rdpSocket() { if (!st.account) throw new v.Invalid('sign in to Linger first'); return new WebSocket(wsUrl('/ws/rdp'), { origin: st.account.origin, maxPayload: 4 << 20, handshakeTimeout: 15000, followRedirects: false }); },
    async openHost(id) { return openPane(await api('/ssh/connect', 'POST', { id: v.id(id) })); },
    async openPane(id) { const x = (await api('/panes')).find((p) => p.id === v.id(id)); if (!x || x.exited) throw new v.Invalid('that session has ended'); return openPane(x); },
    async computer(id, name) { const c = await remote(v.id(id), clean(name, 60)); return { name: clean(c.info.name, 60), shells: c.info.shells.map((s) => ({ id: clean(s.id, 40), label: clean(s.label, 60) })), sessions: await sessionsOf(c) }; },
    async openRemote(deviceId, what, ref, size) { const c = await remote(v.id(deviceId), ''); const z = v.size(size.cols, size.rows); if (what === 'attach') { if (c.ids.has(ref)) throw new v.Invalid('that session is already open here'); const r = wireRemote(c, v.id(ref), clean(c.info.name, 30)); c.attach(ref, z.cols, z.rows); return r; }
      const r = await c.open(v.shellId(ref), z.cols, z.rows).catch((e) => { throw new v.Invalid(e.message); }); const w = wireRemote(c, r.id, `${clean(r.label, 30)} · ${clean(c.info.name, 24)}`); c.attach(r.id, z.cols, z.rows); return w; },
    has: (id) => sessions.has(id), session: (id) => sessions.get(id), detachAll() { for (const s of sessions.values()) s.close(); sessions.clear(); for (const r of remotes.values()) r.then((c) => c.close(), () => {}); },
  };
}
module.exports = { createCloud };

// Installed apps (desktop and mobile): sign-in per device, one-time WebSocket tickets, and the relay behind "My computers".
//
// Apps hold a random token (stored here only as a hash) and send it as "Authorization: Bearer". They never use the website's cookie.
// The relay joins two devices of the SAME account and copies bytes. Those bytes are end-to-end encrypted by the devices
// (desktop/src/e2e.mjs): this server cannot read them, and the computer itself decides which devices it accepts.
//
// Relay format towards the computer:  text = JSON {t:'peer',ch,device:{id,name,platform}} {t:'gone',ch}   binary = 4-byte channel + bytes
//                 from the computer:   text = JSON {t:'close',ch}                                          binary = 4-byte channel + bytes
import { randomBytes, randomUUID } from 'node:crypto';
import { sha256 } from './db.js';

const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']); // the fixed origins of the Android and iOS app shells
const TOKEN_MS = 90 * 86400e3, TICKET_MS = 30e3, MAX_DEVICES = 20, MAX_PEERS = 8, HIGH = 1 << 20;
const PLATFORMS = ['windows', 'macos', 'linux', 'android', 'ios'];
const now = () => Date.now();
export const isAppOrigin = (o) => APP_ORIGINS.has(o);
export const bearer = (req) => /^Bearer (lga_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1] || null;

export function deviceFrom(b) { const name = String(b?.name ?? '').trim(), platform = String(b?.platform || '');
  return !name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name) ? { error: 'give this device a name (max 60 characters)' } : !PLATFORMS.includes(platform) ? { error: 'unknown platform' } : { name, platform }; }

export function makeDevices({ db }) {
  const tickets = new Map(), sockets = new Map(), computers = new Map(); // ticket -> {row, exp} · device id -> Set<socket> · device id -> {ws, peers, next}
  const SELECT = 'SELECT d.id device_id, d.name device_name, d.platform, d.sharing, d.last_seen, d.expires_at, d.token_hash th, u.id user_id, u.role, u.disabled, u.email, u.plan, u.plan_until FROM app_devices d JOIN users u ON u.id=d.user_id WHERE ';
  // Apps act as an ordinary user, even for admins: the admin area needs a browser session. They never get a shell on the Linger server either.
  const usable = (r) => (r && !r.disabled && r.expires_at > now() ? { ...r, role: 'user', local_shell: 0 } : null);
  return {
    computers, APP: true,
    async byToken(token) {
      const r = usable(await db.prepare(SELECT + 'd.token_hash=?').get(sha256(token))); if (!r) return null;
      if (now() - (r.last_seen || 0) > 60e3) await db.prepare('UPDATE app_devices SET last_seen=?, expires_at=? WHERE id=?').run(now(), now() + TOKEN_MS, r.device_id);
      return r;
    },
    ticket(device) { for (const [k, t] of tickets) if (t.exp < now()) tickets.delete(k); const k = randomBytes(24).toString('base64url'); tickets.set(sha256(k), { id: device.device_id, exp: now() + TICKET_MS }); return k; },
    // A WebView cannot set headers on a WebSocket, so it trades its token for a ticket that works once, for 30 seconds.
    async byTicket(req) { const k = sha256(String(req.query?.ticket || '')); const t = tickets.get(k); if (!t) return null; tickets.delete(k); return t.exp > now() ? usable(await db.prepare(SELECT + 'd.id=?').get(t.id)) : null; },
    track(id, ws) { const s = sockets.get(id) || new Set(); s.add(ws); sockets.set(id, s); ws.on('close', () => { s.delete(ws); if (!s.size && sockets.get(id) === s) sockets.delete(id); }); },
    // Removes devices and cuts their open connections at once.
    async revoke(userId, { only, except } = {}) {
      const rows = (await db.prepare('SELECT id FROM app_devices WHERE user_id=?').all(userId)).filter((r) => (only ? r.id === only : r.id !== except));
      for (const { id } of rows) { await db.prepare('DELETE FROM app_devices WHERE id=? AND user_id=?').run(id, userId); for (const ws of [...sockets.get(id) || []]) ws.close(4401, 'signed out'); }
      return rows.length;
    },
  };
}

export function registerDevices(app, { db, authed, audit, throttled, fail, clearFail, checkLogin, devices }) {
  const need = async (req, rep) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } return a; };
  const view = (r, a) => ({ id: r.id, name: r.name, platform: r.platform, sharing: !!r.sharing, online: devices.computers.has(r.id), last_seen: r.last_seen, created_at: r.created_at, current: r.id === a.device_id });

  app.post('/api/app/login', async (req, rep) => {
    const { name, platform, error } = deviceFrom(req.body); if (error) return rep.code(400).send({ error });
    const u = await checkLogin(req, rep); if (!u) return; return enroll(u, name, platform, rep);
  });
  // Signs an app in for a person who has just proven who they are.
  async function enroll(u, name, platform, rep) {
    if ((await db.prepare('SELECT count(*) n FROM app_devices WHERE user_id=?').get(u.id)).n >= MAX_DEVICES) return rep.code(429).send({ error: `you can sign in on ${MAX_DEVICES} devices; remove one first` });
    const token = 'lga_' + randomBytes(32).toString('base64url'), id = randomUUID();
    await db.prepare('INSERT INTO app_devices(id,user_id,name,platform,token_hash,sharing,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,0,?,?,?)').run(id, u.id, name, platform, sha256(token), now(), now(), now() + TOKEN_MS);
    await audit(u.id, 'app_login', `${platform}: ${name}`); return { token, device: { id, name }, email: u.email }; // the token is shown once
  }
  app.post('/api/app/logout', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (!a.device_id) return rep.code(400).send({ error: 'only for apps' }); await devices.revoke(a.user_id, { only: a.device_id }); await audit(a.user_id, 'app_logout', a.device_name); return { ok: true }; });
  app.post('/api/app/ticket', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (!a.device_id) return rep.code(400).send({ error: 'only for apps' }); return { ticket: devices.ticket(a) }; });
  app.get('/api/app/devices', async (req, rep) => { const a = await need(req, rep); if (!a) return; return { devices: (await db.prepare('SELECT * FROM app_devices WHERE user_id=? AND expires_at>? ORDER BY created_at').all(a.user_id, now())).map((r) => view(r, a)) }; });
  app.post('/api/app/devices/:id/revoke', async (req, rep) => { const a = await need(req, rep); if (!a) return; const n = await devices.revoke(a.user_id, { only: String(req.params.id) }); if (n) await audit(a.user_id, 'app_revoke', req.params.id); return { ok: n > 0 }; });

  // ---------- a computer offering its terminals keeps this connection open (it dials out, so nothing on its network accepts connections)
  const frame = (ch, d) => { const h = Buffer.alloc(4); h.writeUInt32BE(ch); return Buffer.concat([h, d]); };
  app.get('/ws/computer', { websocket: true }, async (ws, req) => {
    if (req.headers.origin) return ws.close(4403, 'bad origin'); // desktop main process only, never a web page
    const key = 'computer|' + req.ip; if (await throttled(key)) return ws.close(4429, 'too many attempts');
    const tok = bearer(req); const a = tok && await devices.byToken(tok); if (!a) { await fail(key); return ws.close(4401, 'signed out'); } await clearFail(key);
    if (!['windows', 'macos', 'linux'].includes(a.platform)) return ws.close(4403, 'not a computer');
    if (ws.readyState !== 1) return; const id = a.device_id;
    devices.computers.get(id)?.ws.close(4409, 'replaced by a newer connection');
    const c = { ws, user: a.user_id, peers: new Map(), next: 1 }; devices.computers.set(id, c); devices.track(id, ws);
    ws.on('message', (raw, bin) => {
      if (bin) { if (raw.length < 5) return; const p = c.peers.get(raw.readUInt32BE(0)); if (p?.readyState === 1) { if (p.bufferedAmount > 8 * HIGH) return p.close(4429, 'too slow'); p.send(raw.subarray(4)); } return; }
      let m; try { m = JSON.parse(raw.toString()); } catch { return; } if (m.t === 'close') c.peers.get(m.ch)?.close(4410, 'closed by the computer');
    });
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 25000); let alive = true; ws.on('pong', () => { alive = true; });
    ws.on('close', () => { clearInterval(beat); for (const p of c.peers.values()) p.close(4404, 'the computer went offline'); if (devices.computers.get(id) === c) { devices.computers.delete(id); db.prepare('UPDATE app_devices SET sharing=0, last_seen=? WHERE id=?').run(now(), id)?.catch?.(() => {}); } });
    await db.prepare('UPDATE app_devices SET sharing=1, last_seen=? WHERE id=?').run(now(), id); if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'hello' }));
  });

  // ---------- another device of the same account connects to it
  app.get('/ws/relay/:id', { websocket: true }, async (ws, req) => {
    const early = []; const hold = (raw) => { if (early.length < 8) early.push(raw); }; ws.on('message', hold); // the first message can arrive while we check the ticket
    if (req.headers.origin && !isAppOrigin(req.headers.origin)) return ws.close(4403, 'bad origin');
    const tok = bearer(req); const a = tok ? await devices.byToken(tok) : await devices.byTicket(req); if (!a) return ws.close(4401, 'signed out');
    const c = devices.computers.get(req.params.id); if (!c || c.user !== a.user_id) return ws.close(4404, 'that computer is offline');
    if (c.peers.size >= MAX_PEERS) return ws.close(4429, 'too many devices are connected to that computer'); if (ws.readyState !== 1) return;
    const ch = c.next++; c.peers.set(ch, ws); devices.track(a.device_id, ws);
    c.ws.send(JSON.stringify({ t: 'peer', ch, device: { id: a.device_id, name: a.device_name, platform: a.platform } }));
    const pass = (raw) => { if (c.ws.readyState !== 1) return; c.ws.send(frame(ch, raw), () => { if (c.ws.bufferedAmount < HIGH / 4) ws.resume(); }); if (c.ws.bufferedAmount > HIGH) ws.pause(); };
    ws.off('message', hold); for (const raw of early) pass(raw); ws.on('message', (raw, bin) => { if (bin) pass(raw); });
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 25000); let alive = true; ws.on('pong', () => { alive = true; });
    ws.on('close', () => { clearInterval(beat); if (c.peers.delete(ch) && c.ws.readyState === 1) c.ws.send(JSON.stringify({ t: 'gone', ch })); });
    await audit(a.user_id, 'computer_connect', `${a.device_name} -> ${req.params.id}`);
  });
  return { enroll };
}

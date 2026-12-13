// Connectors: a small program the user runs on a machine inside their own network (home, office, lab).
// It dials OUT to Linger and keeps a WebSocket open. When the user connects to a saved host "through" that connector,
// Linger opens a one-shot loopback listener, points its (sandboxed) ssh client at it, and relays the bytes over the WebSocket;
// the connector opens the TCP connection to the LAN address. Nothing on the user's network accepts inbound connections.
//
// Wire format (WebSocket):  text  = JSON control  {t:'open',ch,host,port} {t:'opened',ch} {t:'fail',ch,error} {t:'close',ch}
//                           binary = 4-byte big-endian channel id + payload bytes
// The connector enforces what it will dial (private ranges and ports); see client/public/linger-connector.mjs.
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { sha256 } from './db.js';

export function makeHub() {
  const live = new Map(); // connectorId -> { ws, chans: Map<ch, {sock, onFail}>, next }
  const frame = (ch, d) => { const h = Buffer.alloc(4); h.writeUInt32BE(ch); return Buffer.concat([h, d]); };
  return {
    online: (id) => live.has(id),
    attach(id, ws) {
      live.get(id)?.ws.close(4409, 'replaced by a newer connection'); const c = { ws, chans: new Map(), next: 1 }; live.set(id, c);
      const drop = (ch, send) => { const x = c.chans.get(ch); if (!x) return; c.chans.delete(ch); x.sock.destroy(); if (send && ws.readyState === 1) ws.send(JSON.stringify({ t: 'close', ch })); };
      ws.on('message', (raw, isBinary) => {
        if (isBinary) { if (raw.length < 5) return; const x = c.chans.get(raw.readUInt32BE(0)); if (x && !x.sock.destroyed) { if (!x.sock.write(raw.subarray(4))) { ws.pause?.(); x.sock.once('drain', () => ws.resume?.()); } } return; }
        let m; try { m = JSON.parse(raw.toString()); } catch { return; }
        const x = c.chans.get(m.ch);
        if (m.t === 'opened' && x) x.start();
        else if (m.t === 'fail' && x) { x.onFail?.(String(m.error || 'the connector could not reach that address').slice(0, 200)); drop(m.ch, false); }
        else if (m.t === 'close') drop(m.ch, false);
      });
      ws.on('close', () => { if (live.get(id) === c) live.delete(id); for (const ch of [...c.chans.keys()]) drop(ch, false); });
      return c;
    },
    disconnect(id) { live.get(id)?.ws.close(4410, 'connector removed'); },
    // Returns the loopback port ssh should connect to. The listener accepts exactly one connection and then closes.
    openTunnel(id, host, port, { onFail, timeoutMs = 30000 } = {}) {
      const c = live.get(id); if (!c) return Promise.reject(new Error('offline'));
      return new Promise((resolve, reject) => {
        let timer; const srv = net.createServer({ pauseOnConnect: true }, (sock) => {
          srv.close(); clearTimeout(timer); const ch = c.next++;
          // Bytes from ssh are only forwarded once the connector says the LAN connection is open ('opened' -> start()).
          const start = () => { sock.on('data', (d) => { if (c.ws.readyState !== 1) return sock.destroy(); c.ws.send(frame(ch, d), () => { if (c.ws.bufferedAmount < 256 * 1024) sock.resume(); }); if (c.ws.bufferedAmount > 1 << 20) sock.pause(); }); sock.resume(); };
          c.chans.set(ch, { sock, onFail, start });
          sock.on('close', () => { if (c.chans.delete(ch) && c.ws.readyState === 1) c.ws.send(JSON.stringify({ t: 'close', ch })); });
          sock.on('error', () => {});
          c.ws.send(JSON.stringify({ t: 'open', ch, host, port }));
        });
        srv.on('error', reject); srv.listen(0, '127.0.0.1', () => { timer = setTimeout(() => srv.close(), timeoutMs); timer.unref?.(); resolve({ port: srv.address().port }); });
      });
    },
  };
}

export function registerAgents(app, { db, authed, audit, throttled, fail, clearFail, hub, limitFor }) {
  const now = () => Date.now();
  const need = async (req, rep) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } return a; };
  const view = (r) => ({ id: r.id, name: r.name, created_at: r.created_at, last_seen: r.last_seen, online: hub.online(r.id) });

  app.get('/api/connectors', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    return { limit: limitFor(a), connectors: (await db.prepare('SELECT * FROM connectors WHERE user_id=? ORDER BY created_at').all(a.user_id)).map(view) }; });

  app.post('/api/connectors', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const name = String(req.body?.name ?? '').trim(); if (!name || name.length > 40 || /[\u0000-\u001f]/.test(name)) return rep.code(400).send({ error: 'give the connector a name (max 40 characters), for example "Home PC"' });
    if ((await db.prepare('SELECT count(*) n FROM connectors WHERE user_id=?').get(a.user_id)).n >= limitFor(a)) return rep.code(429).send({ error: `your plan allows ${limitFor(a)} connector${limitFor(a) === 1 ? '' : 's'}` });
    const token = 'lgr_' + randomBytes(32).toString('base64url'); const id = randomBytes(12).toString('hex');
    await db.prepare('INSERT INTO connectors(id,user_id,name,token_hash,created_at,last_seen) VALUES(?,?,?,?,?,NULL)').run(id, a.user_id, name, sha256(token), now());
    await audit(a.user_id, 'connector_add', name); return { ...view(await db.prepare('SELECT * FROM connectors WHERE id=?').get(id)), token }; }); // the token is shown once; only its hash is stored

  app.post('/api/connectors/:id/delete', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const r = await db.prepare('DELETE FROM connectors WHERE id=? AND user_id=?').run(req.params.id, a.user_id); if (r.changes) { hub.disconnect(req.params.id); await audit(a.user_id, 'connector_delete', req.params.id); } return { ok: r.changes > 0 }; });

  // The connector program connects here. Browsers always send an Origin header and cannot set Authorization on a WebSocket, so refuse any request that has an Origin.
  app.get('/ws/connector', { websocket: true }, async (socket, req) => {
    if (req.headers.origin) return socket.close(4403, 'bad origin');
    const key = 'connector|' + req.ip; if (await throttled(key)) return socket.close(4429, 'too many attempts');
    const m = /^Bearer (lgr_[A-Za-z0-9_-]{20,80})$/.exec(req.headers.authorization || '');
    const row = m && await db.prepare('SELECT c.id, c.name, u.disabled FROM connectors c JOIN users u ON u.id=c.user_id WHERE c.token_hash=?').get(sha256(m[1]));
    if (!row || row.disabled) { await fail(key); return socket.close(4401, 'invalid token'); }
    await clearFail(key); await db.prepare('UPDATE connectors SET last_seen=? WHERE id=?').run(now(), row.id);
    if (socket.readyState !== 1) return;
    hub.attach(row.id, socket); socket.send(JSON.stringify({ t: 'hello', name: row.name }));
    const beat = setInterval(() => { if (socket.readyState === 1) { socket.ping(); Promise.resolve().then(async () => await db.prepare('UPDATE connectors SET last_seen=? WHERE id=?').run(now(), row.id)).catch(() => socket.close(1011)); } }, 25000);
    socket.on('close', () => clearInterval(beat));
  });
}

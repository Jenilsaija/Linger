'use strict';
// Windows desktops (RDP). The window's page runs the protocol, but it has no network access, so it reaches exactly one place: a WebSocket
// on this computer, under a secret path, with a ticket that works once. From there we connect straight to the saved host (see
// rdcleanpath.mjs), or pass the bytes on to your Linger server for a host saved in the cloud.
const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const v = require('./validate'); const { openTls } = require('./rdptls');

const TICKET_MS = 60e3, MAX = 8;

function createRdp({ store, cloud, uiOrigin, wsLib = require('ws') }) {
  const secret = randomBytes(24).toString('hex'), tickets = new Map(), live = new Set(); let server = null, starting = null, port = 0;
  const wss = new wsLib.WebSocketServer({ noServer: true, maxPayload: 4 << 20 });
  const listen = () => (starting ||= new Promise((ok, no) => { server = http.createServer((q, r) => { r.writeHead(404); r.end(); }); server.on('error', no); server.on('upgrade', upgrade); server.listen(0, '127.0.0.1', () => { port = server.address().port; ok(); }); }));
  function upgrade(req, sock, head) {
    const kind = { [`/${secret}/here`]: 'here', [`/${secret}/cloud`]: 'cloud' }[req.url]; // the origin check keeps websites out, the secret keeps other programs out
    if (!kind || req.headers.origin !== uiOrigin || req.headers.host !== `127.0.0.1:${port}` || live.size >= MAX) return sock.destroy();
    wss.handleUpgrade(req, sock, head, (ws) => { live.add(ws); ws.on('close', () => live.delete(ws)); ws.on('error', () => {}); if (kind === 'cloud') pipe(ws); else here(ws); });
  }
  async function here(ws) {
    const { serveRdp } = await import('./rdcleanpath.mjs');
    await serveRdp(ws, async (token) => { const k = createHash('sha256').update(token).digest('hex'), t = tickets.get(k); tickets.delete(k); if (!t || t.exp < Date.now()) throw Object.assign(new Error('ticket'), { http: 401 });
      const h = store.get(t.id); if (!h) throw Object.assign(new Error('gone'), { http: 403 });
      return { host: h.host, port: h.port, addr: `${h.host}:${h.port}`, allowPlain: t.plain, checkCert: async (fp) => { if (!h.certPin) store.setPin(h.id, fp); else if (h.certPin !== fp) throw new Error('certificate changed'); } }; }, { openTls, onFail: (e) => console.error('remote desktop:', e.code || '', String(e.message).slice(0, 160)) });
  }
  function pipe(ws) {
    let up; try { up = cloud.rdpSocket(); } catch { return ws.close(1011); } const early = []; const end = () => { ws.close(); up.close(); };
    ws.on('message', (d, bin) => { if (!bin) return end(); if (up.readyState === 1) { up.send(d, () => { if (up.bufferedAmount < 1 << 18) ws.resume(); }); if (up.bufferedAmount > 1 << 20) ws.pause(); } else if (early.length < 16) early.push(d); else end(); });
    up.on('open', () => { for (const d of early.splice(0)) up.send(d); }); up.on('message', (d) => { if (ws.readyState !== 1) return; ws.send(d, () => { if (ws.bufferedAmount < 1 << 18) up.resume(); }); if (ws.bufferedAmount > 1 << 20) up.pause(); });
    up.on('error', () => {}); up.on('close', end); ws.on('close', end);
  }
  return {
    allows: (url) => port > 0 && (url === `ws://127.0.0.1:${port}/${secret}/here` || url === `ws://127.0.0.1:${port}/${secret}/cloud`),
    async connect(where, id, plain) {
      id = v.id(id); const url = (k) => `ws://127.0.0.1:${port}/${secret}/${k}`;
      if (where === 'cloud') { const t = await cloud.rdpTicket(id, plain === true); await listen(); return { ticket: t.ticket, destination: t.host, url: url('cloud') }; }
      const h = store.get(id); if (!h || h.proto !== 'rdp') throw new v.Invalid('host not found'); await listen();
      for (const [k, t] of tickets) if (t.exp < Date.now()) tickets.delete(k); const ticket = randomBytes(32).toString('base64url'); tickets.set(createHash('sha256').update(ticket).digest('hex'), { id, plain: plain === true, exp: Date.now() + TICKET_MS });
      return { ticket, destination: h.host, url: url('here') };
    },
    stop() { for (const ws of live) ws.terminate(); server?.close(); },
  };
}
module.exports = { createRdp };

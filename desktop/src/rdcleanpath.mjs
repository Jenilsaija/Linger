// The RDP side of a browser connection (the "RDCleanPath" handshake that IronRDP speaks).
// A browser cannot open TCP connections or TLS to a Windows PC, so this end does both:
//   1. the client sends one DER message with an access ticket and its first RDP packet (X.224 connection request)
//   2. we connect, pass that packet on, start TLS, and answer with the server's reply and certificate
//   3. after that we only copy bytes. With Network Level Authentication the password travels encrypted for the Windows PC inside
//      that stream (CredSSP), and is tied to the certificate we reported.
// This file is used by the server (server/src) and by the desktop app (desktop/src). Keep the two copies identical.
import net from 'node:net';
import tls from 'node:tls';
import { createHash } from 'node:crypto';

const MAX_FIRST = 64 * 1024, HIGH = 1 << 20;

// ---------- just enough DER
function read(buf, at) {
  if (at + 2 > buf.length) throw new Error('short'); const tag = buf[at]; let len = buf[at + 1], p = at + 2;
  if (len & 0x80) { const n = len & 0x7f; if (!n || n > 3 || p + n > buf.length) throw new Error('bad length'); len = 0; for (let i = 0; i < n; i++) len = len * 256 + buf[p++]; }
  if (p + len > buf.length) throw new Error('short'); return { tag, body: buf.subarray(p, p + len), end: p + len };
}
const wrap = (tag, ...parts) => { const b = Buffer.concat(parts); const l = b.length; return Buffer.concat([l < 128 ? Buffer.from([tag, l]) : l < 256 ? Buffer.from([tag, 0x81, l]) : l < 65536 ? Buffer.from([tag, 0x82, l >> 8, l & 255]) : Buffer.from([tag, 0x83, l >> 16, (l >> 8) & 255, l & 255]), b]); };
const integer = (n) => { const b = []; do { b.unshift(n & 255); n = Math.floor(n / 256); } while (n); if (b[0] & 0x80) b.unshift(0); return wrap(2, Buffer.from(b)); };
const field = (n, inner) => wrap(0xa0 | n, inner);

export function parseRequest(buf) {
  if (buf.length > MAX_FIRST) throw new Error('too long'); const seq = read(buf, 0); if (seq.tag !== 0x30) throw new Error('not a request'); const f = {};
  for (let at = 0; at < seq.body.length;) { const x = read(seq.body, at); f[x.tag & 0x1f] = read(x.body, 0).body; at = x.end; }
  if (!f[0] || f[0].length > 6 || !f[6]) throw new Error('incomplete'); return { version: f[0].readUIntBE(0, f[0].length), token: f[3]?.toString('utf8') || '', x224: Buffer.from(f[6]) };
}
export const reply = ({ version, addr, x224, certs }) => wrap(0x30, field(0, integer(version)), field(6, wrap(4, x224)), field(7, wrap(0x30, ...certs.map((c) => wrap(4, c)))), field(9, wrap(12, Buffer.from(addr))));
// code 1: general, with an HTTP-style status or a network error. code 2: the server refused the security settings, and x224 says why.
export const failure = ({ version, code = 1, http, wsa, x224 }) => wrap(0x30, field(0, integer(version)), field(1, wrap(0x30, field(0, integer(code)), ...(http ? [field(1, integer(http))] : []), ...(wsa ? [field(2, integer(wsa))] : []))), ...(x224 ? [field(6, wrap(4, x224))] : []));

const WSA = { ECONNREFUSED: 10061, ETIMEDOUT: 10060, EHOSTUNREACH: 10065, ENETUNREACH: 10051, ECONNRESET: 10054 };
const once = (sock, ok, ms) => new Promise((res, rej) => { const t = setTimeout(() => done(rej, Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms); const bad = (e) => done(rej, e || new Error('error')), shut = () => done(rej, Object.assign(new Error('closed'), { code: 'ECONNRESET' }));
  const good = () => done(res); const done = (f, v) => { clearTimeout(t); sock.off(ok, good); sock.off('error', bad); sock.off('close', shut); f(v); }; sock.once(ok, good); sock.once('error', bad); sock.once('close', shut); });
async function firstPacket(sock, ms) { // one TPKT packet: 03 00 <16-bit length>
  let buf = Buffer.alloc(0); const end = Date.now() + ms;
  for (;;) { const d = sock.read(); if (d) { buf = Buffer.concat([buf, d]); if (buf[0] !== 3) throw new Error('not an RDP server'); if (buf.length >= 4) { const n = buf.readUInt16BE(2); if (n < 7 || n > 512) throw new Error('not an RDP server'); if (buf.length > n) throw new Error('unexpected data'); if (buf.length === n) return buf; } } else await once(sock, 'readable', Math.max(1, end - Date.now())); }
}

// ws: a WebSocket that has just opened. authorize(token) -> { host, port, addr, checkCert(sha256) } or throws { http, message }.
// count(up, down) is told how many bytes pass, for measuring only.
export async function serveRdp(ws, authorize, { onOpen = () => {}, onFail = () => {}, openTls = null, count = () => {}, timeout = 15000 } = {}) {
  let version = 3390, sock = null, sec = null; const say = (o) => { if (ws.readyState === 1) ws.send(failure({ version, ...o })); ws.close(1000); };
  const queue = []; let wake = null; const collect = (raw, bin) => { if (bin === false) return ws.close(1003); if (queue.length > 16) return ws.close(1009); queue.push(raw); wake?.(); }; ws.on('message', collect);
  const stop = () => { sec?.destroy(); sock?.destroy(); wake?.(); }; ws.on('close', stop); ws.on('error', stop);
  try {
    if (!queue.length) await new Promise((r) => { wake = r; setTimeout(r, timeout).unref?.(); }); const first = queue.shift(); if (!first || ws.readyState !== 1) return ws.close(1002);
    const req = parseRequest(first); version = req.version; let to; try { to = await authorize(req.token); } catch (e) { return say({ http: e.http || 403 }); }
    if (ws.readyState !== 1) return;
    sock = net.connect({ host: to.host, port: to.port }); sock.setNoDelay(true); await once(sock, 'connect', timeout); sock.on('error', () => {});
    sock.write(req.x224); let x224 = await firstPacket(sock, timeout);
    // RDP_NEG_RSP is type 2 with the chosen protocol; type 3 is a refusal. No answer, or protocol 0, means old RDP without TLS.
    const neg = x224.length >= 19 ? x224[11] : 0; if (neg !== 2 || x224.readUInt32LE(15) === 0) { sock.destroy(); return say({ code: 2, x224 }); }
    if (!to.allowPlain && !(x224.readUInt32LE(15) & 10)) { sock.destroy(); return say({ http: 426 }); } // no Network Level Authentication: the password would be readable on this server
    // Windows PCs use self-signed certificates: checkCert pins them instead. TLS 1.2 and not newer: with 1.3, current Windows drops the
    // connection while the RDP library signs in (seen with Windows Server 2025; the tests against real Windows cover this).
    sec = tls.connect({ socket: sock, rejectUnauthorized: false, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }); let cert;
    try { await once(sec, 'secureConnect', timeout); cert = sec.getPeerX509Certificate()?.raw; } catch (e) {
      // The certificate Windows makes for itself allows only "key encipherment". Electron's TLS library refuses it for that reason, so the
      // desktop app passes openTls, which starts again with another library. The server never gets here: Node's TLS library accepts it.
      if (!openTls || !/KEY_USAGE_BIT_INCORRECT/.test(`${e.code} ${e.message}`)) throw e;
      sock.destroy(); const chosen = x224.readUInt32LE(15), r = await openTls({ host: to.host, port: to.port, first: req.x224 }); sec = r.io; x224 = r.x224; cert = r.cert;
      if (x224.length < 19 || x224[11] !== 2 || x224.readUInt32LE(15) !== chosen) throw new Error('the PC changed its answer');
    }
    sec.on('error', () => {}); if (!cert) throw new Error('no certificate');
    try { await to.checkCert(createHash('sha256').update(cert).digest('hex')); } catch { sec.destroy(); return say({ http: 495 }); }
    if (ws.readyState !== 1) return stop(); ws.send(reply({ version, addr: to.addr, x224, certs: [cert] })); onOpen();
    ws.off('message', collect); const up = (raw) => { count(raw.length, 0); if (!sec.destroyed && !sec.write(raw)) { ws.pause?.(); sec.once('drain', () => ws.resume?.()); } }; for (const q of queue) up(q); ws.on('message', (raw, bin) => { if (bin !== false) up(raw); });
    sec.on('data', (d) => { if (ws.readyState !== 1) return; count(0, d.length); ws.send(d, () => { if (ws.bufferedAmount < HIGH / 4) sec.resume(); }); if (ws.bufferedAmount > HIGH) sec.pause(); });
    sec.on('close', () => ws.close(1000));
  } catch (e) { onFail(e); stop(); if (ws.readyState === 1) say(WSA[e.code] ? { wsa: WSA[e.code] } : { http: 502 }); }
}

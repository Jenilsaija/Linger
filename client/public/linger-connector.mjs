#!/usr/bin/env node
// Linger Connector: lets Linger reach machines on YOUR network (192.168.x.x, 10.x.x.x, a Raspberry Pi, a NAS...).
//
//   node linger-connector.mjs --server https://linger.example.com --token lgr_xxxxxxxx
//
// It only makes an OUTBOUND connection to Linger; nothing on your network listens for inbound connections.
// When you connect to a host "through" this connector, Linger asks it to open a TCP connection (normally to port 22)
// and relays the bytes. SSH itself, including your key and the host-key check, still happens end to end between
// Linger's SSH client and your machine. Linger cannot make this program dial the public internet or odd ports:
//   --allow  which addresses it may dial (default: private, link-local, loopback and Tailscale ranges)
//   --ports  which ports it may dial (default: 22). Use --ports 22,2222 or --ports any
// Needs Node 18 or newer. No packages to install. Stop it with Ctrl+C.
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';

const args = process.argv.slice(2); const opt = (n, d = '') => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] ?? '' : d; };
if (args.includes('--help') || args.includes('-h')) { console.log(`Usage: node linger-connector.mjs --server <https://your-linger-address> --token <connector token> [--allow cidr,cidr|any] [--ports 22,2222|any]\nThe token can also be given as LINGER_TOKEN, the server as LINGER_SERVER.`); process.exit(0); }
const SERVER = (opt('server', process.env.LINGER_SERVER || '')).replace(/\/+$/, ''); const TOKEN = opt('token', process.env.LINGER_TOKEN || '');
if (!/^https?:\/\//.test(SERVER) || !TOKEN) { console.error('Missing --server or --token. Run with --help.'); process.exit(2); }
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);

// ---- what this connector is willing to dial
const DEFAULT_ALLOW = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '127.0.0.0/8', '100.64.0.0/10', 'fc00::/7', 'fe80::/10', '::1/128'];
const allowSpec = opt('allow', 'private'); const anyAddr = allowSpec === 'any';
const allow = new net.BlockList(); if (!anyAddr) for (const c of (allowSpec === 'private' ? DEFAULT_ALLOW : allowSpec.split(',').map((x) => x.trim()).filter(Boolean))) { const [a, p] = c.split('/'); try { allow.addSubnet(a, Number(p ?? (a.includes(':') ? 128 : 32)), a.includes(':') ? 'ipv6' : 'ipv4'); } catch { console.error('Bad --allow entry: ' + c); process.exit(2); } }
const portSpec = opt('ports', '22'); const anyPort = portSpec === 'any'; const ports = new Set(portSpec.split(',').map(Number).filter(Boolean));
const addrAllowed = (ip) => anyAddr || allow.check(ip.replace(/^::ffff:/, ''), net.isIP(ip.replace(/^::ffff:/, '')) === 6 ? 'ipv6' : 'ipv4');

// ---- a tiny WebSocket client (so there is nothing to install)
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function ws(url, headers, on) {
  const u = new URL(url.replace(/^http/, 'ws')); const secure = u.protocol === 'wss:'; const key = crypto.randomBytes(16).toString('base64');
  const req = (secure ? https : http).request({ hostname: u.hostname, port: u.port || (secure ? 443 : 80), path: u.pathname + u.search, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', ...headers } });
  let sock = null, buf = Buffer.alloc(0), frag = null, alive = true, closeCode = 0;
  const out = (op, payload) => { if (!sock || sock.destroyed) return false; const n = payload.length, mask = crypto.randomBytes(4); const h = n < 126 ? Buffer.from([0x80 | op, 0x80 | n]) : n < 65536 ? Buffer.from([0x80 | op, 0x80 | 126, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 0x80 | 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
    const body = Buffer.from(payload); for (let i = 0; i < n; i++) body[i] ^= mask[i & 3]; return sock.write(Buffer.concat([h, mask, body])); };
  const api = { send: (d) => (typeof d === 'string' ? out(1, Buffer.from(d)) : out(2, d)), close: () => { try { out(8, Buffer.alloc(0)); sock?.end(); } catch { /* closed */ } }, drain: (f) => sock?.once('drain', f) };
  req.on('response', (res) => { on.close(res.statusCode, `HTTP ${res.statusCode}`); res.resume(); });
  req.on('error', (e) => on.close(0, e.message));
  req.on('upgrade', (res, s, head) => {
    if (res.headers['sec-websocket-accept'] !== crypto.createHash('sha1').update(key + GUID).digest('base64')) { s.destroy(); return on.close(0, 'bad handshake'); }
    sock = s; s.setNoDelay(true); on.open();
    const pump = () => { for (;;) { if (buf.length < 2) return; const fin = buf[0] & 0x80, op = buf[0] & 15; let len = buf[1] & 127, off = 2; if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (len > 8 * 1024 * 1024) { s.destroy(); return; } if (buf.length < off + len) return; const p = buf.subarray(off, off + len); buf = buf.subarray(off + len);
        if (op === 9) out(10, p); else if (op === 10) alive = true; else if (op === 8) { closeCode = p.length >= 2 ? p.readUInt16BE(0) : 1005; s.end(); return; }
        else if (op === 1 || op === 2 || op === 0) { if (op !== 0) frag = { op, parts: [] }; if (!frag) continue; frag.parts.push(p); if (fin) { const d = Buffer.concat(frag.parts); const isBin = frag.op === 2; frag = null; on.message(d, isBin); } } } };
    s.on('data', (d) => { buf = Buffer.concat([buf, d]); pump(); }); s.on('close', () => on.close(closeCode || 1006, closeCode === 4401 ? 'token rejected' : closeCode === 4410 ? 'connector removed' : 'connection lost')); s.on('error', () => {}); if (head?.length) { buf = Buffer.from(head); pump(); }
    const t = setInterval(() => { if (!alive) { s.destroy(); } alive = false; out(9, Buffer.alloc(0)); }, 25000); s.on('close', () => clearInterval(t));
  });
  req.end(); return api;
}

// ---- tunnels
const chans = new Map(); let conn = null;
const frame = (ch, d) => { const h = Buffer.alloc(4); h.writeUInt32BE(ch); return Buffer.concat([h, d]); };
const ctl = (o) => conn?.send(JSON.stringify(o));
async function open(m) {
  const { ch, host, port } = m;
  try {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || (!anyPort && !ports.has(port))) throw new Error(`this connector only allows port ${anyPort ? 'any' : [...ports].join(', ')}`);
    if (typeof host !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,252}$/.test(host)) throw new Error('invalid host name');
    const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new Error(`could not find "${host}" on this network`); });
    const ok = addrs.filter((a) => addrAllowed(a.address)); if (!ok.length) throw new Error(`${host} is not an address this connector may dial (see --allow)`);
    const sock = net.connect({ host: ok[0].address, port }); sock.setNoDelay(true); chans.set(ch, sock);
    sock.setTimeout(15000, () => sock.destroy(new Error('timed out connecting'))); sock.once('connect', () => { sock.setTimeout(0); ctl({ t: 'opened', ch }); log(`open  ${host}:${port}`); });
    sock.on('data', (d) => { if (!conn?.send(frame(ch, d))) { sock.pause(); conn?.drain(() => sock.resume()); } });
    sock.on('error', (e) => { if (chans.get(ch) === sock) { ctl({ t: 'fail', ch, error: e.code === 'ECONNREFUSED' ? `${host}:${port} refused the connection (is SSH running there?)` : e.code === 'EHOSTUNREACH' || e.code === 'ENETUNREACH' ? `${host} is unreachable from this computer` : e.message }); log(`fail  ${host}:${port} ${e.code || e.message}`); } chans.delete(ch); });
    sock.on('close', () => { if (chans.get(ch) === sock) { chans.delete(ch); ctl({ t: 'close', ch }); } log(`close ${host}:${port}`); });
  } catch (e) { ctl({ t: 'fail', ch, error: e.message }); log(`refused ${host}:${port} (${e.message})`); }
}
const onMessage = (d, isBin) => {
  if (isBin) { if (d.length < 5) return; const s = chans.get(d.readUInt32BE(0)); if (s && !s.destroyed) s.write(d.subarray(4)); return; }
  let m; try { m = JSON.parse(d.toString()); } catch { return; }
  if (m.t === 'hello') log(`connected as "${m.name}". Leave this window open; press Ctrl+C to stop.`);
  else if (m.t === 'open') open(m); else if (m.t === 'close') { const s = chans.get(m.ch); chans.delete(m.ch); s?.destroy(); }
};

// ---- stay connected
let delay = 2000, stopped = false;
function run() {
  log(`connecting to ${SERVER} ...`);
  conn = ws(SERVER + '/ws/connector', { Authorization: 'Bearer ' + TOKEN }, {
    open: () => { delay = 2000; },
    message: onMessage,
    close: (code, why) => { for (const s of chans.values()) s.destroy(); chans.clear(); conn = null; if (stopped) return;
      if (code === 401 || code === 4401 || code === 4410) { console.error(code === 4410 ? 'This connector was removed in Linger. Stopping.' : 'Linger rejected the token (revoked or mistyped). Create a new connector in Linger and use its token. Stopping.'); process.exit(1); }
      log(`disconnected (${why}); retrying in ${Math.round(delay / 1000)}s`); setTimeout(run, delay); delay = Math.min(delay * 2, 30000); },
  });
}
process.on('SIGINT', () => { stopped = true; conn?.close(); log('stopped'); process.exit(0); });
log(`allowed addresses: ${anyAddr ? 'ANY (not recommended)' : allowSpec === 'private' ? 'private networks only' : allowSpec}; allowed ports: ${anyPort ? 'any' : [...ports].join(', ')}`);
run();

// Runs inside Electron (`npm run test:electron`), whose TLS library is stricter than Node's: a PC with the kind of certificate Windows makes
// for itself must still be reachable. Plain Node accepts that certificate either way, so the other tests cannot notice this.
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveRdp } from '../src/rdcleanpath.mjs';
import rdptls from '../src/rdptls.js';
assert.ok(process.versions.electron, 'run this with Electron');
const dir = mkdtempSync(join(tmpdir(), 'linger-tls-')), f = (n) => join(dir, n); let code = 1;
try {
  writeFileSync(f('conf'), '[req]\ndistinguished_name=d\nx509_extensions=e\nprompt=no\n[d]\nCN=WINPC\n[e]\nkeyUsage=critical,keyEncipherment,dataEncipherment\nextendedKeyUsage=serverAuth\n');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-config', f('conf'), '-keyout', f('k'), '-out', f('c')], { stdio: 'ignore' });
  const ctx = tls.createSecureContext({ key: readFileSync(f('k')), cert: readFileSync(f('c')), ciphers: 'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:TLS_AES_256_GCM_SHA384' }); let calls = 0;
  const answer = Buffer.from('030000130ed000001234000209080002000000', 'hex'); // "use Network Level Authentication"
  const pc = net.createServer((c) => { calls++; c.on('error', () => {}); c.once('data', () => { c.write(answer); const t = new tls.TLSSocket(c, { isServer: true, secureContext: ctx }); t.on('error', () => {}); t.on('data', (d) => t.write(d)); }); }).listen(0, '127.0.0.1'); await new Promise((r) => pc.once('listening', r));
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, got: [], send(d, cb) { this.got.push(Buffer.from(d)); cb?.(); }, close() { this.readyState = 3; this.emit('close'); } }), s = (tag, ...b) => { const x = Buffer.concat(b); return Buffer.concat([Buffer.from([tag, x.length]), x]); };
  let failed = null, pin = null; const done = serveRdp(ws, async () => ({ host: '127.0.0.1', port: pc.address().port, addr: 'pc', checkCert: async (h) => { pin = h; } }), { openTls: rdptls.openTls, onFail: (e) => { failed = e; } });
  ws.emit('message', s(0x30, s(0xa0, s(2, Buffer.from([0x0d, 0x3e]))), s(0xa3, s(12, Buffer.from('ticket'))), s(0xa6, s(4, Buffer.from('030000130ee000000000000100080003000000', 'hex')))), true); await done;
  assert.equal(failed, null, String(failed)); assert.equal(calls, 2, 'refused once, then connected the other way'); assert.match(pin, /^[0-9a-f]{64}$/); ws.emit('message', Buffer.from('ping'), true); for (let i = 0; i < 40 && ws.got.length < 2; i++) await new Promise((r) => setTimeout(r, 50)); assert.equal(ws.got[1]?.toString(), 'ping');
  const big = Buffer.alloc(3e6, 7); ws.emit('message', big, true); const size = () => ws.got.slice(2).reduce((n, b) => n + b.length, 0); for (let i = 0; i < 200 && size() < big.length; i++) await new Promise((r) => setTimeout(r, 50)); assert.equal(size(), big.length, 'large data arrives whole'); assert.ok(Buffer.concat(ws.got.slice(2)).equals(big)); ws.close();
  console.log('ok   a Windows-style certificate works with Electron ' + process.versions.electron); code = 0;
} catch (e) { console.error(e); } finally { rmSync(dir, { recursive: true, force: true }); }
process.exit(code);

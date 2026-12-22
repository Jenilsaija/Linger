'use strict';
// Starts the helper that opens the encrypted connection to a Windows PC (see rdptls/main.go for the reason and the format).
const path = require('node:path'); const fs = require('node:fs'); const { spawn } = require('node:child_process'); const { Duplex } = require('node:stream');

const FILE = process.platform === 'win32' ? 'rdptls.exe' : 'rdptls', OS = { win32: 'win', darwin: 'mac' }[process.platform] || 'linux';
const find = () => [process.resourcesPath && path.join(process.resourcesPath, FILE), path.join(__dirname, '..', 'bin', `${OS}-${process.arch}`, FILE)].find((f) => f && fs.existsSync(f));
const frame = (b) => { const h = Buffer.alloc(4); h.writeUInt32BE(b.length); return Buffer.concat([h, b]); };

function openTls({ host, port, first, timeout = 30000 }) {
  return new Promise((ok, no) => {
    const file = find(); if (!file) return no(new Error('the RDP helper is missing from this copy of Linger'));
    const p = spawn(file, [String(host), String(port)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {} });
    let err = '', buf = Buffer.alloc(0), io = null; const frames = []; const timer = setTimeout(() => fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeout);
    const fail = (e) => { clearTimeout(timer); p.kill(); no(e); };
    p.on('error', (e) => { if (io) io.destroy(); else fail(e); }); p.stderr.on('data', (d) => { if (err.length < 500) err += d; }); p.stdin.on('error', () => {});
    p.on('close', () => { if (io) io.push(null); else fail(Object.assign(new Error(err.trim() || 'the helper stopped'), /refused/.test(err) ? { code: 'ECONNREFUSED' } : /reset|forcibly closed|EOF/.test(err) ? { code: 'ECONNRESET' } : /timeout|timed out/.test(err) ? { code: 'ETIMEDOUT' } : {})); });
    const head = (d) => {
      buf = Buffer.concat([buf, d]); while (frames.length < 2 && buf.length >= 4) { const n = buf.readUInt32BE(0); if (!n || n > 65536) return fail(new Error('bad answer from the helper')); if (buf.length < 4 + n) return; frames.push(buf.subarray(4, 4 + n)); buf = buf.subarray(4 + n); }
      if (frames.length < 2) return; clearTimeout(timer); p.stdout.off('data', head); p.stdout.pause();
      io = new Duplex({ read() { p.stdout.resume(); }, write(d, _, cb) { p.stdin.write(d, cb); }, final(cb) { p.stdin.end(cb); }, destroy(e, cb) { p.kill(); cb(e); } }); io.on('end', () => io.destroy()); io.on('error', () => {});
      p.stdout.on('data', (d) => { if (!io.push(d)) p.stdout.pause(); }); if (buf.length) io.push(buf); ok({ x224: Buffer.from(frames[0]), cert: Buffer.from(frames[1]), io });
    };
    p.stdout.on('data', head); p.stdin.write(frame(first));
  });
}
module.exports = { openTls };

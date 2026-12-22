// The phone's SSH client against a real OpenSSH server on this machine, with WebCrypto as on a phone. Skipped where sshd is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { pathToFileURL } from 'node:url';
import { browserSsh } from '../browser-ssh.mjs';
globalThis.self = globalThis;
const SSHD = '/usr/sbin/sshd';

test('phone SSH against OpenSSH', { skip: !existsSync(SSHD) || process.platform !== 'linux' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'linger-sshd-'));
  await build({ configFile: false, publicDir: false, logLevel: 'error', plugins: [browserSsh()], build: { outDir: join(dir, 'js'), minify: false, rollupOptions: { input: 'src/phone-ssh.js', preserveEntrySignatures: 'strict', output: { entryFileNames: 'ssh.mjs' } } } });
  const code = readFileSync(join(dir, 'js/ssh.mjs'), 'utf8'); const proc = globalThis.process; delete globalThis.process; let mod; try { mod = await import(pathToFileURL(join(dir, 'js/ssh.mjs')).href); } finally { globalThis.process = proc; } const { openSsh, newKey } = mod; assert.ok(!/^import .* from ['"](node:|net|crypto)/m.test(code)); const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  for (const k of ['ecdsa', 'rsa']) execFileSync('ssh-keygen', ['-q', '-t', k, '-N', '', '-f', join(dir, k)]); const key = await newKey(); assert.match(key.pub, /^ecdsa-sha2-nistp256 /); writeFileSync(join(dir, 'auth'), key.pub + '\n', { mode: 0o600 });
  writeFileSync(join(dir, 'conf'), `ListenAddress 127.0.0.1\nPort ${port}\nHostKey ${dir}/ecdsa\nHostKey ${dir}/rsa\nAuthorizedKeysFile ${dir}/auth\nStrictModes no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nPidFile none\n`);
  const d = spawn(SSHD, ['-D', '-e', '-f', join(dir, 'conf')], { stdio: ['ignore', 'ignore', 'pipe'] }); let log = ''; d.stderr.on('data', (x) => { log += x; }); t.after(() => { d.kill(); rmSync(dir, { recursive: true, force: true }); });
  for (let i = 0; i < 50 && !log.includes('listening'); i++) await new Promise((r) => setTimeout(r, 100));
  const dial = (host, p) => new Promise((ok, no) => { const c = net.connect(p, host); const w = { onData() {}, onClose() {}, write: (b) => new Promise((r, x) => c.write(b, (e) => (e ? x(e) : r()))), close: () => c.destroy() }; c.on('data', (b) => w.onData(new Uint8Array(b))); c.on('close', () => w.onClose()); c.once('connect', () => ok(w)); c.once('error', no); });
  const screen = () => { const s = { out: '', code: null, data: (x, done) => { s.out += x; done(); }, exit: (c) => { s.code = c; } }; return s; }; const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(f(), log.slice(-1500)); };
  const host = { host: '127.0.0.1', port, username: userInfo().username, pin: '' }; const asked = []; const h = screen();
  const s = await openSsh({ dial, host, secret: { key: key.priv }, trust: async (fp, changed) => { asked.push([fp, changed]); return true; }, cols: 90, rows: 30, h });
  assert.equal(asked[0][0], execFileSync('ssh-keygen', ['-lf', join(dir, 'ecdsa.pub')]).toString().split(' ')[1]); assert.equal(asked[0][1], false);
  s.write('stty size; echo $((40000+2024)) "é✓"\r'); await until(() => h.out.includes('30 90') && h.out.includes('42024 é✓')); s.resize(100, 40); s.write('stty size\r'); await until(() => h.out.includes('40 100'));
  s.write('head -c 3000000 /dev/zero | tr "\\0" x; echo; echo done-$((1+1))\r'); await until(() => h.out.includes('done-2')); assert.ok(h.out.length > 3e6, 'large output arrives whole'); s.write('exit 7\r'); await until(() => h.code !== null); assert.equal(h.code, 7);
  await assert.rejects(openSsh({ dial, host: { ...host, pin: 'SHA256:other' }, secret: { key: key.priv }, trust: async (fp, changed) => { asked.push([fp, changed]); return false; }, h: screen() }), /identity has changed/); assert.equal(asked.at(-1)[1], true);
  await assert.rejects(openSsh({ dial, host: { ...host, pin: asked[0][0] }, secret: { key: (await newKey()).priv }, trust: async () => assert.fail('already trusted'), h: screen() }), /refused this phone/);
});

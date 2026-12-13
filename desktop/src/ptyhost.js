'use strict';
// Owns every terminal process. The UI asks for a session by id (a detected shell or a saved host); it never supplies a program or arguments.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFile } = require('node:child_process');
const v = require('./validate');
const { sshArgs, sshEnv } = require('./sshargs');
const { shellEnv } = require('./shells');

const MAX_SESSIONS = 24, HIGH = 1 << 20, LOW = 256 << 10, FLUSH_MS = 8, FLUSH_BYTES = 32 << 10;

function createHost({ shells, bins, store, safe, send, dataDir, pty = require('node-pty') }) {
  const sessions = new Map(); const runRoot = path.join(dataDir, 'run');
  fs.mkdirSync(runRoot, { recursive: true, mode: 0o700 });
  for (const d of fs.readdirSync(runRoot)) fs.rmSync(path.join(runRoot, d), { recursive: true, force: true }); // leftovers from a crash: private keys must not survive
  const known = path.join(dataDir, 'known_hosts'); if (!fs.existsSync(known)) fs.writeFileSync(known, '', { mode: 0o600 });

  function start(kind, label, file, args, env, cwd, { cols, rows }, cleanup) {
    if (sessions.size >= MAX_SESSIONS) throw new v.Invalid(`too many open sessions (max ${MAX_SESSIONS})`);
    const id = randomUUID(); let proc;
    try { proc = pty.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env, useConpty: true }); } catch (e) { cleanup?.(); throw new v.Invalid('could not start: ' + String(e.message || e).slice(0, 160)); }
    const s = { id, kind, label, proc, buf: '', timer: null, unacked: 0, paused: false, cleanup, dead: false };
    const flush = () => { s.timer = null; if (!s.buf) return; const d = s.buf; s.buf = ''; s.unacked += d.length; send('pty:data', id, d); if (!s.paused && s.unacked > HIGH) { s.paused = true; proc.pause(); } };
    proc.onData((d) => { s.buf += d; if (s.buf.length >= FLUSH_BYTES) { clearTimeout(s.timer); flush(); } else if (!s.timer) s.timer = setTimeout(flush, FLUSH_MS); });
    proc.onExit(({ exitCode }) => { if (s.dead) return; s.dead = true; clearTimeout(s.timer); flush(); sessions.delete(id); s.cleanup?.(); send('pty:exit', id, exitCode ?? 0); });
    sessions.set(id, s); return { id, label };
  }

  return {
    openShell(shellId, size) {
      const sh = shells.find((x) => x.id === v.shellId(shellId)); if (!sh) throw new v.Invalid('that shell is not available');
      return start('shell', sh.label, sh.file, sh.args, shellEnv(), os.homedir(), v.size(size.cols, size.rows));
    },
    openHost(hostId, size) {
      const h = store.get(v.id(hostId)); if (!h) throw new v.Invalid('host not found'); if (!bins.ssh) throw new v.Invalid('OpenSSH was not found on this computer. Install the OpenSSH client and try again.');
      const run = path.join(runRoot, randomBytes(12).toString('hex')); fs.mkdirSync(run, { recursive: true, mode: 0o700 });
      const cleanup = () => fs.rmSync(run, { recursive: true, force: true });
      try {
        let keyFile = null;
        if (h.keyMode === 'generated') { keyFile = path.join(run, 'id'); fs.writeFileSync(keyFile, store.openKey(h), { mode: 0o600 }); }
        else if (h.keyMode === 'file') { const st = fs.statSync(h.keyPath); if (!st.isFile()) throw new v.Invalid('the key file is no longer there'); keyFile = h.keyPath; }
        const env = sshEnv(run); if (h.useAgent && process.env.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK; // agent access only on request, never forwarded
        return start('ssh', h.name, bins.ssh, sshArgs(h, { knownHosts: known, keyFile }), env, run, v.size(size.cols, size.rows), cleanup);
      } catch (e) { cleanup(); if (e instanceof v.Invalid) throw e; throw new v.Invalid(e.code === 'ENOENT' ? 'the key file is no longer there' : 'could not prepare the connection'); }
    },
    write(id, d) { const s = sessions.get(v.id(id)); if (s && !s.dead) s.proc.write(v.input(d)); },
    resize(id, cols, rows) { const s = sessions.get(v.id(id)); const z = v.size(cols, rows); if (s && !s.dead) { try { s.proc.resize(z.cols, z.rows); } catch { /* process already gone */ } } },
    ack(id, n) { const s = sessions.get(v.id(id)); if (!s) return; s.unacked = Math.max(0, s.unacked - Math.max(0, Math.min(Number(n) || 0, 1 << 24))); if (s.paused && s.unacked < LOW) { s.paused = false; s.proc.resume(); } },
    kill(id) { const s = sessions.get(v.id(id)); if (s && !s.dead) { try { s.proc.kill(); } catch { /* gone */ } } },
    killAll() { for (const s of [...sessions.values()]) { s.dead = true; try { s.proc.kill(); } catch { /* gone */ } s.cleanup?.(); } sessions.clear(); },
    count: () => sessions.size,
    // New SSH key pair for a host. ssh-keygen writes into a private temp folder; both files are removed before this returns.
    generateKey(comment) {
      return new Promise((resolve, reject) => {
        if (!bins.keygen) return reject(new v.Invalid('ssh-keygen was not found on this computer'));
        const run = fs.mkdtempSync(path.join(runRoot, 'kg-')); const f = path.join(run, 'k'); const done = () => fs.rmSync(run, { recursive: true, force: true });
        execFile(bins.keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'linger-desktop:' + comment.replace(/[^\w .-]/g, '_').slice(0, 40), '-f', f], { timeout: 15000, env: { PATH: path.dirname(bins.keygen), HOME: run } }, (err) => {
          try { if (err) throw err; resolve({ priv: fs.readFileSync(f), pub: fs.readFileSync(f + '.pub', 'utf8').trim() }); } catch { reject(new v.Invalid('could not generate a key')); } finally { done(); } });
      });
    },
    forgetHostKey(h) { return new Promise((resolve) => { if (!bins.keygen) return resolve(false); execFile(bins.keygen, ['-q', '-R', `${h.host}:${h.port}`, '-f', known], { timeout: 10000 }, () => { fs.rmSync(known + '.old', { force: true }); resolve(true); }); }); },
  };
}
module.exports = { createHost, MAX_SESSIONS };

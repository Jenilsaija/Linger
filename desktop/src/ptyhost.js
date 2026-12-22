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
const { Terminal } = require('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize');

const MAX_SESSIONS = 24, HIGH = 1 << 20, LOW = 256 << 10, FLUSH_MS = 8, FLUSH_BYTES = 32 << 10;

function createHost({ shells, bins, store, safe, send, dataDir, pty = require('node-pty') }) {
  const sessions = new Map(); const runRoot = path.join(dataDir, 'run');
  fs.mkdirSync(runRoot, { recursive: true, mode: 0o700 });
  for (const d of fs.readdirSync(runRoot)) fs.rmSync(path.join(runRoot, d), { recursive: true, force: true }); // leftovers from a crash: private keys must not survive
  const known = path.join(dataDir, 'known_hosts'); if (!fs.existsSync(known)) fs.writeFileSync(known, '', { mode: 0o600 });

  // ui: whether the window on this computer shows the session. Sessions opened from another device start without a tab here.
  function start(kind, label, file, args, env, cwd, { cols, rows }, cleanup, ui = true) {
    if (sessions.size >= MAX_SESSIONS) throw new v.Invalid(`too many open sessions (max ${MAX_SESSIONS})`);
    const id = randomUUID(); let proc;
    try { proc = pty.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env, useConpty: true }); } catch (e) { cleanup?.(); throw new v.Invalid('could not start: ' + String(e.message || e).slice(0, 160)); }
    const s = { id, kind, label, proc, buf: '', timer: null, unacked: 0, paused: false, cleanup, dead: false, ui, cols, rows, subs: new Set(), created: Date.now() };
    // A headless copy of the screen, so another device (or a reopened tab) can pick the session up exactly where it is.
    s.mirror = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true }); s.ser = new SerializeAddon(); s.mirror.loadAddon(s.ser);
    const flush = () => { s.timer = null; if (!s.buf) return; const d = s.buf; s.buf = ''; s.mirror.write(d); for (const x of s.subs) x.data(d); if (!s.ui) return; s.unacked += d.length; send('pty:data', id, d); if (!s.paused && s.unacked > HIGH) { s.paused = true; proc.pause(); } };
    s.flush = flush;
    proc.onData((d) => { s.buf += d; if (s.buf.length >= FLUSH_BYTES) { clearTimeout(s.timer); flush(); } else if (!s.timer) s.timer = setTimeout(flush, FLUSH_MS); });
    proc.onExit(({ exitCode }) => { if (s.dead) return; s.dead = true; clearTimeout(s.timer); flush(); sessions.delete(id); s.cleanup?.(); for (const x of s.subs) x.exit(exitCode ?? 0); s.subs.clear(); s.mirror.dispose(); if (s.ui) send('pty:exit', id, exitCode ?? 0); changed(); });
    sessions.set(id, s); changed(); return { id, label };
  }

  const changed = () => send('sessions:changed');
  const live = (id) => { const s = sessions.get(v.id(id)); if (!s || s.dead) throw new v.Invalid('that session has ended'); return s; };
  const picture = (s) => ({ d: s.ser.serialize(), cols: s.cols, rows: s.rows, label: s.label });

  return {
    sessions: () => [...sessions.values()].filter((s) => !s.dead).map((s) => ({ id: s.id, kind: s.kind, label: s.label, cols: s.cols, rows: s.rows, ui: s.ui, viewers: s.subs.size, created: s.created })),
    // Follow a session. `onSnapshot` gets the current screen first, then `sub.data` everything after it, with nothing lost or repeated between the two.
    // Resolves to a function that stops following.
    subscribe(id, sub, onSnapshot) {
      const s = live(id);
      if (s.timer) { clearTimeout(s.timer); s.flush(); } // output still being batched belongs to the snapshot
      return new Promise((resolve) => { let queue = []; const x = { data: (d) => { if (queue) queue.push(d); else sub.data(d); }, size: (c, r) => { if (!queue) sub.size?.(c, r); }, exit: (c) => { if (queue) { onSnapshot({ d: '', cols: s.cols, rows: s.rows, label: s.label }); for (const d of queue) sub.data(d); queue = null; resolve(() => {}); } sub.exit?.(c); } };
        s.subs.add(x); s.mirror.write('', () => { if (!queue) return; onSnapshot(picture(s)); const q = queue; queue = null; for (const d of q) sub.data(d); resolve(() => s.subs.delete(x)); }); });
    },
    // Show a session that was opened from another device in this computer's window.
    async adopt(id) { const s = live(id); if (s.ui) throw new v.Invalid('that session is already open here'); let first = ''; const off = await this.subscribe(id, { data: (d) => { first += d; }, exit() {} }, (p) => { first = p.d; }); off(); s.ui = true; s.unacked = 0; changed(); return { id, label: s.label, d: first, cols: s.cols, rows: s.rows }; },
    openShell(shellId, size, { from } = {}) {
      const sh = shells.find((x) => x.id === v.shellId(shellId)); if (!sh) throw new v.Invalid('that shell is not available');
      return start('shell', sh.label, sh.file, sh.args, shellEnv(), os.homedir(), v.size(size.cols, size.rows), null, from !== 'remote');
    },
    openHost(hostId, size) {
      const h = store.get(v.id(hostId)); if (!h) throw new v.Invalid('host not found'); if (h.proto === 'rdp') throw new v.Invalid('this is a Windows desktop, not a terminal'); if (!bins.ssh) throw new v.Invalid('OpenSSH was not found on this computer. Install the OpenSSH client and try again.');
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
    resize(id, cols, rows) { const s = sessions.get(v.id(id)); const z = v.size(cols, rows); if (s && !s.dead) { if (s.cols === z.cols && s.rows === z.rows) return; try { s.proc.resize(z.cols, z.rows); } catch { return; /* process already gone */ } s.cols = z.cols; s.rows = z.rows; s.mirror.resize(z.cols, z.rows); for (const x of s.subs) x.size(z.cols, z.rows); if (s.ui) send('pty:size', id, z.cols, z.rows); } },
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

// Persistent PTY panes. Each pane owns a PTY plus a headless terminal that
// mirrors screen state, so a client attaching later gets a snapshot to resume.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { randomUUID } from 'node:crypto';
import xtermHeadless from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';

const { Terminal } = xtermHeadless;
const { SerializeAddon } = serializePkg;

export class Pane {
  constructor({ id = randomUUID(), owner, shell, args = [], cwd, env, cols = 80, rows = 24, label = '', scrollback = 5000, onDispose, kind = 'local', profile = null }) {
    // HTTP-only deployments never construct a terminal or load its native binding.
    const pty = require('node-pty');
    this.kind = kind; this.profile = profile;
    this.onDispose = onDispose;
    this.id = id; this.owner = owner; this.label = label;
    this.cols = cols; this.rows = rows;
    this.clients = new Set();
    this.exited = null;
    this.term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
    this.serializer = new SerializeAddon();
    this.term.loadAddon(this.serializer);
    this.proc = pty.spawn(shell, args, { name: 'xterm-256color', cols, rows, cwd, env });
    this.proc.onData((d) => {
      this.term.write(d, () => watchAlt(this));
      for (const c of this.clients) c.send({ t: 'out', pane: this.id, d });
    });
    this.proc.onExit(({ exitCode, signal }) => {
      this.exited = { exitCode, signal }; this.dispose();
      for (const c of this.clients) c.send({ t: 'exit', pane: this.id, ...this.exited });
    });
  }
  snapshot() { return this.serializer.serialize(); }
  write(d) { if (!this.exited) this.proc.write(d); }
  resize(cols, rows) {
    cols = Math.max(2, Math.min(500, cols | 0)); rows = Math.max(2, Math.min(200, rows | 0));
    this.cols = cols; this.rows = rows;
    if (!this.exited) this.proc.resize(cols, rows);
    this.term.resize(cols, rows);
  }
  dispose() { const f = this.onDispose; this.onDispose = null; try { f?.(); } catch {} }
  kill() { for (const c of [...this.clients]) c.close?.(); try { this.proc.kill(); } catch {} this.dispose(); this.term.dispose(); }
  info() { return { id: this.id, kind: this.kind, profile: this.profile, label: this.label, cols: this.cols, rows: this.rows, exited: this.exited }; }
}

export class PaneManager {
  constructor({ maxPanesPerUser = 8 } = {}) { this.panes = new Map(); this.max = maxPanesPerUser; }
  create(opts) {
    const mine = [...this.panes.values()].filter((p) => p.owner === opts.owner && !p.exited).length;
    if (mine >= (opts.max ?? this.max)) throw new Error('pane limit reached');
    const { max, ...paneOpts } = opts; const p = new Pane(paneOpts); this.panes.set(p.id, p); return p;
  }
  // Ownership is checked on every lookup: a user can never reach another user's pane.
  get(id, owner) { const p = this.panes.get(id); return p && p.owner === owner ? p : null; }
  list(owner) { return [...this.panes.values()].filter((p) => p.owner === owner).map((p) => p.info()); }
  close(id, owner) { const p = this.get(id, owner); if (!p) return false; p.kill(); this.panes.delete(id); return true; }
}

// One terminal has one real size, and a small screen must never shrink it for everyone else.
//  - In a normal shell the WIDEST connected screen sets the real size. Narrower screens (a phone next to a desktop) keep their own
//    re-wrapped view of the same content, so nothing is squeezed or cut off on either device.
//  - A full-screen program (vim, htop, tmux) draws by exact position and cannot be re-wrapped, so while one is on screen the session
//    takes the size of the device being used right now, and returns to the widest screen when the program exits.
export function applySize(p, cols, rows) {
  cols = Math.max(2, Math.min(500, cols | 0)); rows = Math.max(2, Math.min(200, rows | 0));
  if (p.cols !== cols || p.rows !== rows) p.resize(cols, rows);
  for (const c of p.clients) c.send({ t: 'size', pane: p.id, cols: p.cols, rows: p.rows });
}
export function reconcileSize(p) {
  const sized = [...p.clients].filter((c) => c.size); if (!sized.length) return;
  let pick;
  if (p.alt) pick = (p.active && sized.includes(p.active) ? p.active : [...sized].sort((a, b) => (b.at || 0) - (a.at || 0))[0]).size;
  else pick = [...sized].sort((a, b) => b.size.cols - a.size.cols || b.size.rows - a.size.rows)[0].size; // widest screen; its own height
  applySize(p, pick.cols, pick.rows);
}
// Call after the headless screen has processed output: notices a full-screen program starting or stopping.
export function watchAlt(p) { const a = p.term.buffer.active.type === 'alternate'; if (a !== !!p.alt) { p.alt = a; reconcileSize(p); } }
export const validSize = (m) => Number.isInteger(m?.cols) && Number.isInteger(m?.rows) && m.cols > 1 && m.rows > 1 && m.cols <= 500 && m.rows <= 200;

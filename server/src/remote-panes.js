// Web-server side of the session host: same interface as PaneManager/Pane, but the shells live in ptyd.
// Each pane keeps a local screen mirror so attach/snapshot stays synchronous, and is rebuilt from ptyd after a restart.
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import xtermHeadless from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';
import { PaneManager, watchAlt } from './pty-manager.js';

const { Terminal } = xtermHeadless;
const { SerializeAddon } = serializePkg;

class RemotePane {
  constructor(mgr, { id = randomUUID(), owner, kind = 'local', profile = null, label = '', cols = 80, rows = 24, scrollback = 5000, onDispose, exited = null }) {
    Object.assign(this, { mgr, id, owner, kind, profile, label, cols, rows, onDispose, exited });
    this.clients = new Set(); this.active = null;
    this.term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
    this.serializer = new SerializeAddon(); this.term.loadAddon(this.serializer);
  }
  snapshot() { return this.serializer.serialize(); }
  write(d) { if (!this.exited) this.mgr.send({ op: 'in', id: this.id, d }); }
  resize(cols, rows) {
    cols = Math.max(2, Math.min(500, cols | 0)); rows = Math.max(2, Math.min(200, rows | 0));
    this.cols = cols; this.rows = rows; this.term.resize(cols, rows);
    if (!this.exited) this.mgr.send({ op: 'resize', id: this.id, cols, rows });
  }
  feed(d) { this.term.write(d, () => watchAlt(this)); for (const c of this.clients) c.send({ t: 'out', pane: this.id, d }); }
  markExit(x) { if (this.exited) return; this.exited = x; this.dispose(); for (const c of this.clients) c.send({ t: 'exit', pane: this.id, ...x }); }
  restore(s) {
    this.cols = s.cols; this.rows = s.rows; this.exited = s.exited; this.term.reset(); this.term.resize(s.cols, s.rows);
    this.term.write(s.snap, () => { for (const c of this.clients) c.send({ t: 'snapshot', pane: this.id, d: this.snapshot(), cols: this.cols, rows: this.rows, exited: this.exited }); });
  }
  dispose() { const f = this.onDispose; this.onDispose = null; try { f?.(); } catch { /* ignore */ } }
  kill() { for (const c of [...this.clients]) c.close?.(); this.mgr.send({ op: 'kill', id: this.id }); this.dispose(); this.term.dispose(); }
  info() { return { id: this.id, kind: this.kind, profile: this.profile, label: this.label, cols: this.cols, rows: this.rows, exited: this.exited }; }
}

export class RemotePaneManager extends PaneManager {
  constructor({ socketPath, maxPanesPerUser = 8 }) {
    super({ maxPanesPerUser }); this.socketPath = socketPath; this.sock = null; this.ready = false; this.buf = ''; this.connect();
  }
  connect() {
    const s = net.connect(this.socketPath); this.sock = s; s.setEncoding('utf8');
    s.on('connect', () => s.write(JSON.stringify({ op: 'hello' }) + '\n'));
    s.on('data', (chunk) => {
      this.buf += chunk; let i;
      while ((i = this.buf.indexOf('\n')) >= 0) { const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); try { this.onMessage(JSON.parse(line)); } catch (e) { console.error('ptyd message', e.message); } }
    });
    const lost = () => { if (this.sock !== s) return; this.sock = null; this.ready = false; this.buf = ''; setTimeout(() => this.connect(), 1000).unref?.(); };
    s.on('close', lost); s.on('error', () => {});
  }
  send(m) { if (this.ready && this.sock) this.sock.write(JSON.stringify(m) + '\n'); }
  onMessage(m) {
    if (m.t === 'state') {
      const seen = new Set();
      for (const s of m.panes) { seen.add(s.id); let p = this.panes.get(s.id); if (!p) { p = new RemotePane(this, s); this.panes.set(s.id, p); } p.restore(s); }
      for (const p of this.panes.values()) if (!seen.has(p.id) && !p.exited) p.markExit({ exitCode: -1, signal: 0 });
      this.ready = true; console.log(`session host connected, ${m.panes.length} session(s) resumed`);
    } else if (m.t === 'out') this.panes.get(m.pane)?.feed(m.d);
    else if (m.t === 'exit') this.panes.get(m.pane)?.markExit({ exitCode: m.exitCode, signal: m.signal });
  }
  create(opts) {
    if (!this.ready) throw new Error('The session service is starting. Try again in a few seconds.');
    const mine = [...this.panes.values()].filter((p) => p.owner === opts.owner && !p.exited).length;
    if (mine >= (opts.max ?? this.max)) throw new Error('pane limit reached');
    const { max, shell, args, cwd, env, cleanup, ...meta } = opts; const p = new RemotePane(this, meta); this.panes.set(p.id, p);
    this.send({ op: 'create', id: p.id, owner: p.owner, kind: p.kind, profile: p.profile, label: p.label, shell, args, cwd, env, cols: p.cols, rows: p.rows, cleanup }); return p;
  }
}

// A transport is "where a terminal's bytes go". The terminal UI only talks to this interface, so the same screen can sit on top of
// different backends:
//   LocalTransport  (this file)  the desktop app: local shells and direct SSH, through the narrow bridge exposed by the app's preload.
//   Cloud sessions               today these are served by the website itself (main.js) over WebSocket; moving main.js onto this
//                                interface is the next step of the split.
// Interface:  open(kind, spec, size) -> Promise<{ id, label }>, write(id, d), resize(id, cols, rows), kill(id),
//             onData(cb(id, data)), onExit(cb(id, code)), plus meta(): the shells and saved hosts available.
export class LocalTransport {
  constructor(bridge = window.linger) { if (!bridge) throw new Error('The Linger desktop bridge is not available'); this.b = bridge; this.dataCbs = new Set(); this.exitCbs = new Set();
    this.b.onData((id, d) => { for (const f of this.dataCbs) f(id, d); this.b.ack(id, d.length); }); this.b.onExit((id, code) => { for (const f of this.exitCbs) f(id, code); }); }
  async meta() { const r = await this.b.info(); if (!r.ok) throw new Error(r.error); return r; }
  async open(kind, spec, { cols, rows }) { const r = kind === 'host' ? await this.b.openHost(spec, cols, rows) : await this.b.openShell(spec, cols, rows); if (!r.ok) throw new Error(r.error); return { id: r.id, label: r.label }; }
  write(id, d) { this.b.write(id, d); }
  resize(id, cols, rows) { this.b.resize(id, cols, rows); }
  kill(id) { this.b.kill(id); }
  onData(cb) { this.dataCbs.add(cb); return () => this.dataCbs.delete(cb); }
  onExit(cb) { this.exitCbs.add(cb); return () => this.exitCbs.delete(cb); }
  // host management and cloud window
  hosts = { add: (p, k) => this.b.hosts.add(p, k), update: (id, p, k) => this.b.hosts.update(id, p, k), remove: (id) => this.b.hosts.remove(id), forgetKey: (id) => this.b.hosts.forgetKey(id) };
  cloud = { open: () => this.b.cloud.open(), setUrl: (u) => this.b.cloud.setUrl(u) };
}

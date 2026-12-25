// A transport is "where a terminal's bytes go". The terminal UI only talks to this interface, so the same screen can sit on top of
// different backends:
//   LocalTransport  (this file)  the desktop app: local shells and direct SSH, through the narrow bridge exposed by the app's preload.
//                                cloud sessions and other computers come through the same bridge.
//   The mobile app has its own (mobile-net.js), because there the page itself holds the connections.
// Interface:  open(kind, spec, size) -> Promise<{ id, label }>, write(id, d), resize(id, cols, rows), kill(id),
//             onData(cb(id, data)), onExit(cb(id, code)), plus meta(): the shells and saved hosts available.
export class LocalTransport {
  constructor(bridge = window.linger) { if (!bridge) throw new Error('The Linger desktop bridge is not available'); this.b = bridge; this.dataCbs = new Set(); this.exitCbs = new Set();
    this.b.onData((id, d) => { for (const f of this.dataCbs) f(id, d); this.b.ack(id, d.length); }); this.b.onExit((id, code) => { for (const f of this.exitCbs) f(id, code); }); }
  async meta() { const r = await this.b.info(); if (!r.ok) throw new Error(r.error); return r; }
  // kinds: shell, host (direct SSH), cloudHost, cloudPane, adopt (a session another device opened here), computer (spec: { id, what: 'open' | 'attach', ref })
  async open(kind, spec, { cols, rows }) {
    const b = this.b; const r = await (kind === 'host' ? b.openHost(spec, cols, rows) : kind === 'cloudHost' ? b.cloud.openHost(spec) : kind === 'cloudPane' ? b.cloud.openPane(spec) : kind === 'adopt' ? b.adopt(spec) : kind === 'computer' ? b.computers.open(spec.id, spec.what, spec.ref, cols, rows) : b.openShell(spec, cols, rows));
    if (!r.ok) throw new Error(r.error); return r; }
  write(id, d) { this.b.write(id, d); }
  resize(id, cols, rows) { this.b.resize(id, cols, rows); }
  kill(id) { this.b.kill(id); }
  leave(id) { this.b.leave(id); }
  onData(cb) { this.dataCbs.add(cb); return () => this.dataCbs.delete(cb); }
  onExit(cb) { this.exitCbs.add(cb); return () => this.exitCbs.delete(cb); }
  onSnapshot(cb) { return this.b.onSnapshot(cb); }
  onSize(cb) { return this.b.onSize(cb); }
  onLost(cb) { return this.b.onLost(cb); }
  onChanged(cb) { return this.b.onChanged(cb); }
  async ask(p) { const r = await p; if (!r.ok) throw new Error(r.error); return r; }
  sessions = () => this.ask(this.b.sessions());
  account = { status: () => this.ask(this.b.account.status()).then((r) => r.account), login: (f) => this.ask(this.b.account.login(f)), logout: () => this.ask(this.b.account.logout()) };
  share = { set: (enable) => this.ask(this.b.share.set(enable)).then((r) => r.account), forget: (ref) => this.ask(this.b.share.forget(ref)), disconnect: () => this.ask(this.b.share.disconnect()) };
  computers = { info: (id, name) => this.ask(this.b.computers.info(id, name)) };
  rdp = (where, id, plain) => this.ask(this.b.rdp.connect(where, id, plain));
  updates = { status: () => this.ask(this.b.updates.status()).then((r) => r.update), check: () => this.ask(this.b.updates.check()).then((r) => r.update), auto: (on) => this.ask(this.b.updates.auto(on)).then((r) => r.update), install: () => this.ask(this.b.updates.install()), page: () => this.b.updates.page(), onChanged: (cb) => this.b.updates.onChanged(cb) };
  // host management and cloud window
  hosts = { add: (p, k) => this.b.hosts.add(p, k), update: (id, p, k) => this.b.hosts.update(id, p, k), remove: (id) => this.b.hosts.remove(id), forgetKey: (id) => this.b.hosts.forgetKey(id) };
  cloud = { list: () => this.ask(this.b.cloud.list()), open: () => this.b.cloud.open(), setUrl: (u) => this.b.cloud.setUrl(u) };
}

// "My computers": what travels inside the encrypted channel. One side serves its terminals, the other uses them.
import { acceptFrom, connectTo, ChannelError } from './e2e.mjs';
export { ChannelError };
const HIGH = 1 << 20, LOW = 256 << 10;

// Computer side. `host` is the terminal manager (ptyhost.js). Nothing is reachable until the device is approved on this computer.
//   isApproved(pub) -> bool      approve({ pub, code }) -> Promise<bool>  (shows a native dialog)
export async function serve(wire, { identity, host, info, isApproved, approve, onReady }) {
  const ch = await acceptFrom(wire, { identity }); const subs = new Map(); let ready = false, gone = false;
  const stop = () => { gone = true; ready = false; for (const s of subs.values()) s.off(); subs.clear(); };
  ch.onclose = stop;
  const err = (e, re) => ch.send({ t: 'error', re, error: e?.name === 'Invalid' ? e.message : 'something went wrong' });
  async function attach(id, size) {
    subs.get(id)?.off(); const s = { unacked: 0, lagging: false, off() {} }; subs.set(id, s);
    if (size) host.resize(id, size.cols, size.rows);
    s.resync = () => { s.off(); return start(); };
    // A slow phone must not hold the shell back, nor fill memory: stop streaming, then send a fresh picture once it has caught up.
    const start = async () => { const r = await host.subscribe(id, {
      data: (d) => { if (s.lagging) return; s.unacked += d.length; if (s.unacked > HIGH) { s.lagging = true; return; } ch.send({ t: 'out', id, d }); },
      size: (cols, rows) => ch.send({ t: 'size', id, cols, rows }),
      exit: (code) => { subs.delete(id); ch.send({ t: 'exit', id, code }); },
    }, (x) => { s.unacked = x.d.length; s.lagging = false; ch.send({ t: 'snapshot', id, ...x }); }); if (subs.get(id) === s) s.off = r; else r(); };
    await start();
  }
  ch.onmessage = async (m) => {
    if (!ready || gone) return; // nothing is accepted before approval
    try {
      if (m.t === 'list') ch.send({ t: 'sessions', sessions: host.sessions() });
      else if (m.t === 'open') { const r = host.openShell(m.shell, { cols: m.cols, rows: m.rows }, { from: 'remote' }); ch.send({ t: 'opened', re: m.re, ...r }); await attach(r.id); }
      else if (m.t === 'attach') await attach(m.id, m.cols ? { cols: m.cols, rows: m.rows } : null);
      else if (m.t === 'detach') { subs.get(m.id)?.off(); subs.delete(m.id); }
      else if (m.t === 'in') host.write(m.id, m.d);
      else if (m.t === 'resize') host.resize(m.id, m.cols, m.rows);
      else if (m.t === 'kill') host.kill(m.id);
      else if (m.t === 'ack') { const s = subs.get(m.id); if (s) { s.unacked = Math.max(0, s.unacked - Math.max(0, Number(m.n) || 0)); if (s.lagging && s.unacked < LOW) await s.resync(); } }
    } catch (e) { err(e, m.re); }
  };
  ch.start();
  if (!isApproved(ch.peerPub)) { ch.send({ t: 'pending' }); if (!await approve({ pub: ch.peerPub, code: ch.code }) || gone) { await ch.send({ t: 'denied' }); setTimeout(() => ch.close(), 200); return null; } }
  if (gone) return null;
  ready = true; onReady?.(ch); ch.send({ t: 'ready', ...info(), sessions: host.sessions() });
  return ch;
}

// Using side: connects to a computer and exposes its terminals. `confirmCode(code)` is only asked on the first connection.
export async function connect(wire, { identity, pinned, confirmCode }) {
  const ch = await connectTo(wire, { identity, pinned }); let seq = 0; const waiting = new Map();
  const c = { pub: ch.peerPub, info: null, onmessage: null, onclose: null, close: () => ch.close(),
    open: (shell, cols, rows) => new Promise((ok, no) => { const re = ++seq; waiting.set(re, { ok, no }); ch.send({ t: 'open', re, shell, cols, rows }); }),
    attach: (id, cols, rows) => ch.send({ t: 'attach', id, cols, rows }), detach: (id) => ch.send({ t: 'detach', id }), list: () => ch.send({ t: 'list' }),
    write: (id, d) => { for (let i = 0; i < d.length; i += 32768) ch.send({ t: 'in', id, d: d.slice(i, i + 32768) }); },
    resize: (id, cols, rows) => ch.send({ t: 'resize', id, cols, rows }), kill: (id) => ch.send({ t: 'kill', id }), ack: (id, n) => ch.send({ t: 'ack', id, n }) };
  await new Promise((ok, no) => {
    let approved = false, confirmed = !!pinned;
    const done = () => { if (approved && confirmed) ok(); };
    ch.onclose = () => { no(new ChannelError('the connection was closed')); for (const w of waiting.values()) w.no(new ChannelError('the connection was closed')); waiting.clear(); c.onclose?.(); };
    ch.onmessage = (m) => {
      if (m.t === 'denied') { no(new ChannelError('The computer did not approve this device.')); ch.close(); return; }
      if (m.t === 'ready') { c.info = m; approved = true; return done(); }
      if (m.re && waiting.has(m.re)) { const w = waiting.get(m.re); waiting.delete(m.re); return m.t === 'error' ? w.no(new ChannelError(String(m.error))) : w.ok(m); }
      if (approved) c.onmessage?.(m);
    };
    ch.start();
    if (!pinned) Promise.resolve(confirmCode(ch.code)).then((yes) => { if (!yes) { no(new ChannelError('The codes did not match, so nothing was connected.')); ch.close(); return; } confirmed = true; done(); }, no);
  });
  return c;
}

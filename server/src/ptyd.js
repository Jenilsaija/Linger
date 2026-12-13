// Session host. Owns every shell and its screen state so the web server can be deployed or restarted
// without ending anyone's session. Keep this file small and stable: restarting THIS process ends sessions.
// It trusts whoever can open its socket (mode 0600, owner only) and does no authentication of its own.
import net from 'node:net';
import { existsSync, unlinkSync, rmSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { Pane } from './pty-manager.js';

const dataDir = resolve(process.env.KESTREL_DATA || './data');
const sockPath = process.env.KESTREL_PTYD_SOCKET || `${dataDir}/ptyd.sock`;
const panes = new Map();
const subs = new Set(); // connected web servers; every pane streams to all of them
const underData = (p) => { if (typeof p !== 'string' || !p) return null; const r = resolve(p); return r.startsWith(dataDir + sep) ? r : null; };
const str = (v, max = 4096) => typeof v === 'string' && v.length <= max;
const broadcast = (m) => { for (const s of subs) s.send(m); };

function create(o) {
  if (!str(o.id, 80) || panes.has(o.id) || !str(o.shell) || !Array.isArray(o.args) || !o.args.every((a) => str(a, 8192)) || !str(o.cwd) || typeof o.env !== 'object' || !o.env) return;
  const clean = underData(o.cleanup);
  try {
    const p = new Pane({ id: o.id, owner: o.owner, kind: o.kind, profile: o.profile, label: String(o.label || '').slice(0, 60), shell: o.shell, args: o.args, cwd: o.cwd, env: o.env, cols: o.cols | 0 || 80, rows: o.rows | 0 || 24, onDispose: clean ? () => rmSync(clean, { recursive: true, force: true }) : undefined });
    p.clients = subs; panes.set(p.id, p);
  } catch (e) { if (clean) rmSync(clean, { recursive: true, force: true }); broadcast({ t: 'exit', pane: o.id, exitCode: -1, signal: 0, error: String(e.message).slice(0, 200) }); }
}

async function state(sub) {
  // let queued output reach the screen model first, then snapshot and subscribe in the same tick so nothing is missed or doubled
  await Promise.all([...panes.values()].map((p) => new Promise((r) => p.term.write('', r))));
  const list = [...panes.values()].map((p) => ({ id: p.id, owner: p.owner, kind: p.kind, profile: p.profile, label: p.label, cols: p.cols, rows: p.rows, exited: p.exited, snap: p.snapshot() }));
  subs.add(sub); sub.send({ t: 'state', panes: list });
}

const server = net.createServer((sock) => {
  const sub = { send: (m) => { if (!sock.destroyed) sock.write(JSON.stringify(m) + '\n'); } };
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; }
      const p = panes.get(m.id);
      if (m.op === 'hello') state(sub);
      else if (m.op === 'create') create(m);
      else if (m.op === 'in' && p && str(m.d, 65536)) p.write(m.d);
      else if (m.op === 'resize' && p) p.resize(m.cols, m.rows);
      else if (m.op === 'kill' && p) { panes.delete(m.id); p.kill(); }
    }
    if (buf.length > 64 * 1024 * 1024) sock.destroy();
  });
  const gone = () => subs.delete(sub);
  sock.on('close', gone); sock.on('error', gone);
});

if (existsSync(sockPath)) unlinkSync(sockPath);
process.umask(0o077); // the socket is created owner-only
server.listen(sockPath, () => console.log('linger session host on ' + sockPath));
const bye = () => { for (const p of panes.values()) { try { p.kill(); } catch { /* already gone */ } } try { unlinkSync(sockPath); } catch { /* ignore */ } process.exit(0); };
process.on('SIGTERM', bye); process.on('SIGINT', bye);

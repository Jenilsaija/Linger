// How many sessions can this machine carry?   node load.mjs [sessions]
// Starts its own throwaway Linger (no accounts, nothing saved), opens shells through the real session host and WebSocket, types in all of
// them at once, and reports delay and memory. It never touches an installed Linger. A real session adds one ssh process and its sandbox.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { openDb, sha256 } from './src/db.js';
const WebSocket = createRequire(createRequire(import.meta.url).resolve('@fastify/websocket'))('ws');
const N = Math.max(1, +process.argv[2] || 50), SECONDS = 15, dir = mkdtempSync(join(tmpdir(), 'linger-load-')), kids = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), rss = (p) => Math.round(+/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/status`, 'utf8'))[1] / 1024), avail = () => Math.round(+/^MemAvailable:\s+(\d+)/m.exec(readFileSync('/proc/meminfo', 'utf8'))[1] / 1024);
const start = (f, env) => { const k = spawn(process.execPath, [f], { cwd: import.meta.dirname, env: { ...process.env, KESTREL_DATABASE_URL: '', DATABASE_URL: '', KESTREL_DATA: dir, ...env }, stdio: ['ignore', 'ignore', 'inherit'] }); kids.push(k); return k; };
let failed = false;
try {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }), base = `http://127.0.0.1:${port}`, host = start('src/ptyd.js'); await wait(1500);
  const web = start('src/index.js', { KESTREL_ORIGIN: base, KESTREL_MASTER_KEY: randomBytes(32).toString('base64'), PORT: port, KESTREL_ALLOW_LOCAL_SHELL: 'yes', KESTREL_UNSAFE_NO_SANDBOX: 'yes', KESTREL_MIN_FREE_MB: '60' });
  for (let i = 0; i < 40; i++) { try { if ((await fetch(base + '/api/version')).ok) break; } catch { /* starting */ } await wait(500); } await wait(1000);
  const db = await openDb(join(dir, 'kestrel.db'), ''), conns = []; const before = { web: rss(web.pid), host: rss(host.pid), free: avail() };
  for (let i = 0, tok; i < N; i++) {
    if (i % 5 === 0) { const id = randomUUID(); tok = randomUUID(); await db.prepare("INSERT INTO users(id,email,totp_enc,role,plan,local_shell,created_at) VALUES(?,?,'x','user','pro',1,?)").run(id, id + '@load.invalid', Date.now()); await db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(tok), id, Date.now(), Date.now() + 1e7, ''); }
    const headers = { origin: base, cookie: 'kst=' + tok }, r = await fetch(base + '/api/panes', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' }); if (!r.ok) { console.log(`stopped at ${i} sessions: ${(await r.json()).error}`); break; }
    const c = { ws: new WebSocket(`${base.replace('http', 'ws')}/ws/${(await r.json()).id}`, { headers }), seen: '' }; await new Promise((ok, no) => { c.ws.on('open', ok); c.ws.on('error', no); }); c.ws.on('message', (m) => { const d = JSON.parse(m); if (d.t === 'out') { c.seen += d.d; if (c.want && c.seen.includes(c.want)) { delays.push(performance.now() - c.t); c.want = null; } } }); conns.push(c);
  }
  const delays = [], say = (c, d) => c.ws.send(JSON.stringify({ t: 'in', d })); let missed = 0, k = 40000; await wait(2000); const end = Date.now() + SECONDS * 1000;
  while (Date.now() < end) { await Promise.all(conns.map(async (c, i) => { await wait((i / conns.length) * 1000); if (c.want) missed++; c.seen = ''; c.want = String(++k + 2024); c.t = performance.now(); say(c, `echo $((${k}+2024))\r`); })); await wait(200); } await wait(1500);
  for (const c of conns) say(c, 'head -c 200000 /dev/urandom | base64\r'); await wait(5000); // fill the scrollback: memory at its highest
  delays.sort((a, b) => a - b); const at = (q) => Math.round(delays[Math.floor(q * (delays.length - 1))]), n = conns.length || 1; missed += conns.filter((c) => c.want).length;
  const each = (rss(web.pid) - before.web + rss(host.pid) - before.host) / n;
  console.log(`${conns.length} sessions, ${delays.length} commands, ${missed} without an answer in time\ndelay: half under ${at(0.5)} ms, 95% under ${at(0.95)} ms, slowest ${at(1)} ms\nmemory: web ${rss(web.pid)} MB, session host ${rss(host.pid)} MB, about ${each.toFixed(1)} MB for each session in Linger; ${avail()} MB still free (${before.free} before)`);
  failed = !conns.length || missed > delays.length * 0.01 || at(0.95) > 500; console.log(failed ? 'TOO SLOW: this machine cannot carry this many' : 'OK'); for (const c of conns) c.ws.terminate();
} finally { for (const k of kids) k.kill(); await wait(500); rmSync(dir, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);

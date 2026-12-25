// Watches this server: the public status page, alerts by email, a heartbeat for an outside monitor, and limits that stop it from being
// overloaded. A server that is switched off cannot email anyone, so set KESTREL_HEARTBEAT_URL to hear about that.
import { readFile, readdir, stat, statfs } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { line } from './mail.js';

const MIN = 60e3, HOUR = 3600e3, DAY = 24 * HOUR; const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const STATES = ['investigating', 'maintenance', 'resolved'];

export function makeHealth({ db, panes, mail, origin, dataDir = '', backupDir = '', offsite = false, heartbeatUrl = '', maxAccounts = 0, maxSessions = 0, minFreeMB = 0, fetch = globalThis.fetch, now = () => Date.now(), probe }) {
  const newest = async (dir, re) => { let t = 0; for (const f of await readdir(dir).catch(() => [])) if (re.test(f)) t = Math.max(t, (await stat(`${dir}/${f}`).catch(() => null))?.mtimeMs || 0); return t; };
  const freeMB = async () => { try { return Math.round(/^MemAvailable:\s+(\d+)/m.exec(await readFile('/proc/meminfo', 'utf8'))[1] / 1024); } catch { return null; } };
  const look = probe || (async () => {
    let database = true; try { await db.prepare('SELECT 1 x').get(); } catch { database = false; }
    let diskUsed = null; if (dataDir) try { const s = await statfs(dataDir); diskUsed = Math.round(100 * (1 - s.bavail / s.blocks)); } catch { /* unknown */ }
    return { database, terminals: panes.ready !== false, diskUsed, freeMB: await freeMB(), backupAt: backupDir ? await newest(backupDir, /^linger-.*\.(db|dump)$/) : null, offsiteAt: backupDir ? await newest(backupDir, /^offsite-ok$/) : null };
  });
  const sessions = () => [...panes.panes.values()].filter((p) => !p.exited).length;
  function problems(c) {
    const p = {}; if (!c.database) p.database = 'The database does not answer.'; if (!c.terminals) p.terminals = 'The session host is not running, so terminals cannot be opened.';
    if (c.diskUsed !== null && c.diskUsed >= 85) p.disk = `The disk is ${c.diskUsed}% full.`; if (minFreeMB && c.freeMB !== null && c.freeMB < minFreeMB) p.memory = `Only ${c.freeMB} MB of memory is free, so new sessions are refused.`;
    if (c.backupAt !== null && now() - c.backupAt > 26 * HOUR && now() - started > 26 * HOUR) p.backup = c.backupAt ? `The last backup is from ${dayOf(c.backupAt)}.` : 'There is no backup.';
    if (offsite && now() - (c.offsiteAt || started) > 50 * HOUR) p.offsite = c.offsiteAt ? `The last off-site copy is from ${dayOf(c.offsiteAt)}.` : 'No off-site copy has been stored yet.'; if (maxSessions && sessions() >= maxSessions * 0.9) p.sessions = `${sessions()} of ${maxSessions} sessions are open.`; return p;
  }
  const started = now(); let last = null; const seen = new Map(); let beats = 0; // seen: problem -> { n: checks in a row, told }
  async function tick() {
    const c = await look(); last = c; const good = c.database && c.terminals; const t = now();
    if (c.database) await db.prepare('INSERT INTO status_days(day,first_at,good,bad) VALUES(?,?,?,?) ON CONFLICT(day) DO UPDATE SET good=status_days.good+?, bad=status_days.bad+?').run(dayOf(t), t, good ? 1 : 0, good ? 0 : 1, good ? 1 : 0, good ? 0 : 1);
    const p = problems(c); for (const [k, text] of Object.entries(p)) { const s = seen.get(k) || { n: 0, told: false }; s.n++; seen.set(k, s); if (!s.told && s.n >= 3) { s.told = true; console.error('ALERT', text); if (mail.support) await mail.send(mail.support, `Linger needs attention: ${text}`, [text, `Server: ${origin}`]); } }
    for (const [k, s] of seen) if (!p[k]) { seen.delete(k); if (s.told) { console.log('alert over:', k); if (mail.support) await mail.send(mail.support, `Linger: solved (${k})`, [`The problem "${k}" is over.`, `Server: ${origin}`]); } }
    if (heartbeatUrl && good && beats++ % 5 === 0) fetch(heartbeatUrl, { signal: AbortSignal.timeout(10000) }).catch(() => {});
  }
  // A minute without a check counts as down, because then the server was off. The minutes of an update restart are lost the same way.
  async function history(days = 90) {
    const rows = new Map((await db.prepare('SELECT * FROM status_days WHERE day>=? ORDER BY day').all(dayOf(now() - (days - 1) * DAY))).map((r) => [r.day, r])); const first = [...rows.values()][0]; if (!first) return []; const out = [];
    for (let t = Date.parse(first.day); t <= now(); t += DAY) { const r = rows.get(dayOf(t)); const from = r === first ? r.first_at : t, to = Math.min(t + DAY, now()); const due = Math.max(1, Math.floor((to - from) / MIN) - 1); out.push({ day: dayOf(t), up: r ? Math.min(100, Math.round(10000 * Math.min(r.good, due) / due) / 100) : 0 }); } return out;
  }
  async function full(kind) {
    if (kind === 'account') return maxAccounts && (await db.prepare('SELECT count(*) n FROM users').get()).n >= maxAccounts ? 'This server has reached its limit of accounts.' : '';
    if (maxSessions && sessions() >= maxSessions) return 'This server is full right now. Close a session or try again later.'; const mb = minFreeMB ? await freeMB() : null; return mb !== null && mb < minFreeMB ? 'This server is short of memory right now. Try again in a few minutes.' : '';
  }
  return { tick, history, full, sessions, problems, look: async () => last || look(), limits: { maxAccounts, maxSessions, minFreeMB }, heartbeat: !!heartbeatUrl };
}

const SESSION = ['/api/ssh/connect', '/api/rdp/connect', '/api/panes'], ACCOUNT = ['/api/signup/start', '/api/signup/finish', '/api/admin/invite'];
export function registerHealth(app, { db, authed, audit, health, mail, push, operator = {}, every = MIN }) {
  app.addHook('preHandler', async (req, rep) => { if (req.method !== 'POST') return; const path = req.routeOptions?.url || req.url.split('?')[0]; const kind = SESSION.includes(path) ? 'session' : ACCOUNT.includes(path) ? 'account' : ''; const no = kind && await health.full(kind); if (no) return rep.code(503).send({ error: no }); });
  let busy = false; const timer = setInterval(async () => { if (busy) return; busy = true; try { await health.tick(); } catch (e) { console.error('health check failed:', e.message); } finally { busy = false; } }, every); timer.unref(); app.addHook('onClose', async () => clearInterval(timer));
  let cache = null; const shown = async () => { if (cache && Date.now() - cache.at < 20e3) return cache.v; const c = await health.look(); const v = { ok: c.database && c.terminals, parts: { website: true, database: c.database, terminals: c.terminals }, days: await health.history(), incidents: await db.prepare('SELECT * FROM incidents WHERE updated_at>? ORDER BY created_at DESC LIMIT 20').all(Date.now() - 30 * DAY) }; cache = { at: Date.now(), v }; return v; };
  app.get('/api/site', async () => ({ name: operator.name || '', address: operator.address || '', law: operator.law || '' }));
  app.get('/api/status', async () => shown());
  app.get('/healthz', async (req, rep) => { try { await db.prepare('SELECT 1 x').get(); return { ok: true }; } catch { return rep.code(503).send({ ok: false }); } });
  const admin = async (req, rep) => { const a = await authed(req); if (a?.role === 'admin') return a; rep.code(a ? 403 : 401).send({ error: 'forbidden' }); return null; };
  app.get('/api/admin/health', async (req, rep) => { const a = await admin(req, rep); if (!a) return; const c = await health.look(); return { ...c, sessions: health.sessions(), accounts: (await db.prepare('SELECT count(*) n FROM users').get()).n, limits: health.limits, problems: Object.values(health.problems(c)),
    setup: { email: mail.on, support: !!mail.support, passkey: !!await db.prepare('SELECT 1 x FROM passkeys WHERE user_id=?').get(a.user_id), backup: !!c.backupAt, offsite: !!c.offsiteAt, heartbeat: health.heartbeat, operator: !!(operator.name && operator.address && operator.law), limits: !!(health.limits.maxSessions && health.limits.maxAccounts), push: push.on } }; });
  app.post('/api/admin/incidents', async (req, rep) => { const a = await admin(req, rep); if (!a) return; const { id, title, body, state } = req.body || {}; if (!STATES.includes(state)) return rep.code(400).send({ error: 'choose a state' }); const t = line(title, 120), b = String(body ?? '').trim().slice(0, 2000), at = Date.now(); if (!t) return rep.code(400).send({ error: 'enter a title' });
    if (id) { if (!(await db.prepare('UPDATE incidents SET title=?,body=?,state=?,updated_at=? WHERE id=?').run(t, b, state, at, String(id))).changes) return rep.code(404).send({ error: 'not found' }); } else await db.prepare('INSERT INTO incidents VALUES(?,?,?,?,?,?)').run(randomUUID(), t, b, state, at, at);
    cache = null; await audit(a.user_id, 'incident', `${state}: ${t}`); return { ok: true }; });
}

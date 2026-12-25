import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { build } from '../src/server.js';
import { sha256, openDb } from '../src/db.js';
import { migrateSqlite, STEPS } from '../src/migrate.js';
import { scrub } from '../src/errors.js';

delete process.env.DATABASE_URL; delete process.env.KESTREL_DATABASE_URL; const origin = 'https://example.org'; const PG = process.env.TEST_DATABASE_URL;
async function start(t, options = {}) {
  if (PG) { const { default: postgres } = await import('postgres'); const sql = postgres(PG), name = 'o_' + randomBytes(6).toString('hex'); await sql.unsafe(`CREATE SCHEMA ${name}`); t.after(async () => { await sql.unsafe(`DROP SCHEMA ${name} CASCADE`); await sql.end(); }); process.env.KESTREL_DATABASE_URL = `${PG}${PG.includes('?') ? '&' : '?'}search_path=${name}`; }
  const sent = []; const app = await build({ dbPath: ':memory:', origin, masterKey: randomBytes(32).toString('base64'), mail: { from: 'l@example.org', support: 'ops@example.org', transport: { sendMail: async (m) => { sent.push(m); } } }, ...options }); t.after(() => app.close());
  const user = async (role) => { const id = randomUUID(), tok = randomUUID(); await app.db.prepare('INSERT INTO users(id,email,totp_enc,role,created_at) VALUES(?,?,?,?,?)').run(id, `${id}@example.org`, 'x', role, Date.now()); await app.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(tok), id, Date.now(), Date.now() + 1e6, ''); if (role === 'admin') await app.db.prepare('INSERT INTO passkey_sessions VALUES(?,?)').run(sha256(tok), Date.now()); return async (method, url, payload) => { const r = await app.inject({ method, url, headers: { origin }, cookies: { kst: tok }, ...(payload && { payload }) }); return { status: r.statusCode, body: r.json() }; }; };
  return { app, sent, user };
}

test('database steps: applied once, all or nothing, and safe when two start together', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'linger-')); const file = join(dir, 'a.db'); const a = await openDb(file, ''), b = await openDb(file, ''); assert.deepEqual(a.prepare('SELECT id FROM schema_steps').all().map((r) => r.id), STEPS.map((s) => s.id));
  const bad = [...STEPS, { id: 99, name: 'broken', sql: ['CREATE TABLE half (x TEXT)', 'NOT SQL'] }]; assert.throws(() => migrateSqlite(b, bad)); assert.equal(b.prepare("SELECT count(*) n FROM sqlite_master WHERE name='half'").get().n, 0); migrateSqlite(b, [...STEPS, { id: 99, name: 'ok', sql: ['CREATE TABLE half (x TEXT)'] }]); migrateSqlite(a); a.close(); b.close();
  const ids = STEPS.map((s) => s.id); assert.deepEqual(ids, [...new Set(ids)].sort((x, y) => x - y)); for (const s of STEPS) for (const q of s.sql) assert.match(q, /^(CREATE (TABLE|INDEX)|ALTER TABLE \w+ ADD COLUMN)/, 'only additions, so a rollback keeps working'); rmSync(dir, { recursive: true });
});

test('errors: grouped, cleaned of personal details, hidden from visitors, emailed once', async (t) => {
  const { app, sent, user } = await start(t); app.get('/boom', async () => { throw new Error('no row for jane@example.com token abcdefghijklmnopqrstuvwxyz0123456789 at 10.1.2.3'); }); const admin = await user('admin'), u = await user('user');
  for (let i = 0; i < 3; i++) { const r = await app.inject('/boom'); assert.equal(r.statusCode, 500); assert.ok(!r.body.includes('row')); } const list = (await admin('GET', '/api/admin/errors')).body; assert.equal(list.length, 1); assert.equal(list[0].n, 3); assert.equal(list[0].message, 'no row for [email] token [secret] at [ip]'); assert.equal(sent.length, 1);
  assert.equal((await u('GET', '/api/admin/errors')).status, 403); assert.equal((await app.inject({ method: 'POST', url: '/api/client-error', headers: { origin }, payload: { message: 'x' } })).statusCode, 401);
  for (let i = 0; i < 25; i++) await u('POST', '/api/client-error', { page: '/app', message: 'broken ' + i }); const seen = (await admin('GET', '/api/admin/errors')).body.find((e) => e.place === 'browser /app'); assert.equal(seen.n, 20, 'one person cannot flood the list'); await admin('POST', '/api/admin/errors/clear', {}); assert.equal((await admin('GET', '/api/admin/errors')).body.length, 0);
  assert.equal(scrub('https://a.b/x?token=1 #join=abc', 100), 'https://a.b/x?… #…');
});

test('status: uptime counts lost minutes, alerts come once and end, incidents are public', async (t) => {
  const DAY = 86400e3; let clock = Date.parse('2026-03-01T00:00:00Z'); const state = { database: true, terminals: true, diskUsed: 40, freeMB: 900, backupAt: clock, offsiteAt: 0 }; const { makeHealth } = await import('../src/health.js'); const { app, sent, user } = await start(t); const beats = [];
  const h = makeHealth({ db: app.db, panes: { panes: new Map() }, mail: { support: 'ops', send: async (to, s) => { sent.push(s); } }, origin, heartbeatUrl: 'https://x', fetch: async () => { beats.push(1); }, now: () => clock, probe: async () => ({ ...state }) });
  for (let i = 0; i < 600; i++) { state.terminals = i < 540; await h.tick(); clock += 60e3; } clock = Date.parse('2026-03-01T20:00:00Z'); const [d] = await h.history(); assert.ok(d.up > 44 && d.up < 46, `9 of 20 hours: ${d.up}`); assert.equal(beats.length, 108); assert.equal(sent.length, 1); assert.match(sent[0], /session host/); state.terminals = true; await h.tick(); assert.match(sent[1], /solved/);
  clock += 2 * DAY; for (let i = 0; i < 5; i++) await h.tick(); assert.equal(sent.length, 3); assert.match(sent[2], /last backup is from 2026-03-01/); assert.equal((await h.history()).at(-2).up, 0, 'a whole day off is a day down');
  const admin = await user('admin'), u = await user('user'); assert.equal((await u('POST', '/api/admin/incidents', { title: 'x', state: 'resolved' })).status, 403); assert.equal((await admin('POST', '/api/admin/incidents', { title: 'Slow sign-in', body: 'Looking', state: 'investigating' })).status, 200); const s = (await app.inject('/api/status')).json(); assert.equal(s.incidents[0].title, 'Slow sign-in'); assert.ok(!('diskUsed' in s) && !JSON.stringify(s).includes('freeMB')); assert.equal((await app.inject('/healthz')).statusCode, 200); assert.equal((await admin('GET', '/api/admin/health')).body.setup.email, true);
});

test('limits: a full server refuses new accounts and sessions, politely', async (t) => {
  const { user } = await start(t, { health: { maxAccounts: 2, maxSessions: 1 }, paneManager: { ready: true, panes: new Map([['a', { exited: null, owner: 'x', clients: new Set() }]]), list: () => [] } }); const admin = await user('admin'); assert.equal((await admin('POST', '/api/admin/invite', { email: 'a@example.org' })).status, 200); await user('user');
  const r = await admin('POST', '/api/admin/invite', { email: 'b@example.org' }); assert.equal(r.status, 503); assert.match(r.body.error, /limit of accounts/); assert.match((await admin('POST', '/api/ssh/connect', { id: 'x' })).body.error, /full/);
});

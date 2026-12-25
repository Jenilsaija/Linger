import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { generateSecret, generateSync } from 'otplib';
import { WebSocket } from 'ws';
import { build } from '../src/server.js';
import { makeVault } from '../src/db.js';
import { runUpkeep } from '../src/upkeep.js';
import { parseRequest, reply } from '../src/rdcleanpath.js';

delete process.env.DATABASE_URL; delete process.env.KESTREL_DATABASE_URL;
const origin = 'https://example.org', DAY = 86400e3;
// With TEST_DATABASE_URL every test runs on PostgreSQL, in a schema of its own.
const PG = process.env.TEST_DATABASE_URL;
async function schema(t) { const { default: postgres } = await import('postgres'); const sql = postgres(PG), name = 't_' + randomBytes(6).toString('hex'); await sql.unsafe(`CREATE SCHEMA ${name}`); t.after(async () => { await sql.unsafe(`DROP SCHEMA ${name} CASCADE`); await sql.end(); }); process.env.KESTREL_DATABASE_URL = `${PG}${PG.includes('?') ? '&' : '?'}search_path=${name}`; }

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'linger-')), sent = [], pushed = [];
  const masterKey = randomBytes(32).toString('base64'); if (PG) await schema(t);
  const app = await build({ dbPath: ':memory:', origin, masterKey, ssh: { dataDir: dir, bwrap: '', sandboxed: false, allowPrivate: true }, mail: { from: 'linger@example.org', transport: { sendMail: async (m) => { sent.push(m); } } }, push: { every: 50, senders: { fcm: async (token, n) => { pushed.push({ token, ...n }); } } } });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const vault = makeVault(masterKey);
  const user = async (email, { plan = 'free', role = 'user', seats = 0, until = null } = {}) => { const secret = generateSecret(), id = randomUUID();
    await app.db.prepare('INSERT INTO users(id,email,totp_enc,role,plan,created_at,seats,plan_until) VALUES(?,?,?,?,?,?,?,?)').run(id, email, vault.seal(secret), role, plan, Date.now(), seats, until); const u = { id, email, secret, code: () => generateSync({ secret }) };
    const call = async (method, url, payload) => { const r = await app.inject({ method, url, headers: { origin }, cookies: { kst: u.cookie || '' }, ...(payload && { payload }) }); return { status: r.statusCode, body: r.body.startsWith('{') || r.body.startsWith('[') ? r.json() : r.body, cookies: r.cookies }; };
    u.get = (url) => call('GET', url); u.post = (url, b = {}) => call('POST', url, b); u.login = async (code = u.code()) => { const r = await u.post('/api/login', { email, code }); if (r.status === 200) u.cookie = r.cookies.find((c) => c.name === 'kst').value; return r.status; };
    assert.equal(await u.login(), 200); return u; };
  return { app, user, sent, pushed, dir };
}
const joinWith = (r) => r.body.url.split('#join=')[1];

test('recovery codes: work once, only for their owner, and unlock sensitive changes', async (t) => {
  const { user, sent } = await setup(t); const a = await user('a@example.org'), b = await user('b@example.org');
  assert.equal((await a.post('/api/account/recovery', { code: '000000' })).status, 401);
  const { codes } = (await a.post('/api/account/recovery', { code: a.code() })).body; assert.equal(new Set(codes).size, 10);
  assert.equal(await b.login(codes[0]), 401); assert.equal(await a.login(codes[0]), 200); assert.equal(await a.login(codes[0]), 401);
  assert.equal(await a.login(codes[1].toUpperCase().replaceAll('-', ' ')), 200); assert.equal((await a.get('/api/account')).body.recoveryLeft, 8); assert.equal(sent.length, 2); assert.ok(!sent[0].text.includes(codes[0]));
  const both = await Promise.all([a.login(codes[2]), a.login(codes[2])]); assert.deepEqual(both.sort(), [200, 401]);
  const fresh = (await a.post('/api/account/recovery', { code: codes[3] })).body.codes; assert.equal(await a.login(codes[4]), 401); assert.equal(await a.login(fresh[0]), 200);
});

test('a wrong password does not use up a recovery code', async (t) => {
  const { user, app } = await setup(t); const a = await user('a@example.org'); const { codes } = (await a.post('/api/account/recovery', { code: a.code() })).body;
  assert.equal((await a.post('/api/account/password', { code: a.code(), password: 'a long enough password' })).status, 200);
  assert.equal((await a.post('/api/login', { email: a.email, code: codes[0], password: 'wrong' })).status, 401);
  assert.equal((await app.db.prepare('SELECT count(*) n FROM recovery_codes WHERE used_at IS NOT NULL').get()).n, 0);
  assert.equal((await a.post('/api/login', { email: a.email, code: codes[0], password: 'a long enough password' })).status, 200);
});

test('plans: reminders once each, 7 days of grace, then Free with nothing deleted', async (t) => {
  const { app, user, sent } = await setup(t); const until = Date.now() + 30 * DAY; const a = await user('a@example.org', { plan: 'pro', until }), boss = await user('boss@example.org', { role: 'admin' });
  assert.equal((await a.post('/api/ssh/profiles', { name: 'h', host: '192.0.2.1', username: 'u', keyMode: 'none' })).status, 200);
  const run = async (at) => { const n = sent.length; for (let i = 0; i < 2; i++) await runUpkeep({ db: app.db, origin, now: at, audit: async () => {}, mail: { send: async (to, s) => { sent.push({ to, s }); } } }); return sent.slice(n).map((m) => m.s); };
  assert.equal((await run(until - 20 * DAY)).length, 0); assert.equal((await run(until - 14 * DAY)).length, 1); assert.equal((await run(until - 2 * DAY)).length, 1); assert.match((await run(until + 1))[0], /plan ended on/);
  assert.equal((await run(until + 6 * DAY)).length, 0); assert.match((await run(until + 8 * DAY))[0], /has ended/); assert.equal((await run(until + 9 * DAY)).length, 0);
  assert.equal((await a.get('/api/me')).status, 401); /* upkeep ran in the future, so the session expired too */ await a.login(); assert.equal((await a.get('/api/me')).body.plan, 'free'); assert.equal((await a.get('/api/ssh/profiles')).body.profiles.length, 1);
  await boss.login(); assert.equal((await boss.post(`/api/admin/user/${a.id}`, { plan: 'team' })).status, 403, 'an admin needs a passkey'); await app.db.prepare('INSERT INTO passkey_sessions SELECT token_hash,1 FROM sessions WHERE user_id=?').run(boss.id); assert.equal((await a.post(`/api/admin/user/${a.id}`, { plan: 'team' })).status, 403); assert.equal((await boss.post(`/api/admin/user/${a.id}`, { planUntil: 'soon' })).status, 400);
  assert.equal((await boss.post(`/api/admin/user/${a.id}`, { plan: 'pro', planUntil: '2020-02-02', planNote: 'INV-1' })).status, 200); assert.equal((await a.get('/api/me')).body.plan, 'free', 'an old end date counts before the hourly job runs');
  assert.equal((await boss.post(`/api/admin/user/${a.id}`, { planUntil: null })).status, 200); assert.equal((await a.get('/api/me')).body.plan, 'pro');
});

test('teams: roles, seats, shared hosts, and nothing crosses between teams', async (t) => {
  const { app, user, sent } = await setup(t); const o = await user('owner@example.org', { plan: 'team', seats: 3 }), m = await user('m@example.org'), x = await user('x@example.org'), o2 = await user('o2@example.org', { plan: 'team' });
  assert.equal((await m.post('/api/team', { name: 'No' })).status, 403); assert.equal((await o.post('/api/team', { name: 'Ops' })).status, 200); assert.equal((await o2.post('/api/team', { name: 'Other' })).status, 200); assert.equal((await o.post('/api/team', { name: 'Two' })).status, 409);
  const inv = await o.post('/api/team/invite', { email: m.email }); assert.equal(inv.status, 200); assert.equal(sent.at(-1).to.address, m.email);
  const unknown = await o.post('/api/team/invite', { email: 'new@example.org' }); assert.deepEqual(Object.keys(unknown.body), Object.keys(inv.body)); assert.equal((await o.post('/api/team/invite', { email: x.email })).status, 409, 'seats are full');
  assert.equal((await m.post('/api/team/join', { token: joinWith(inv) })).status, 200); assert.equal((await x.post('/api/team/join', { token: joinWith(inv) })).status, 400); assert.equal((await m.get('/api/me')).body.plan, 'team');
  const own = (await m.post('/api/ssh/profiles', { name: 'mine', host: '192.0.2.9', username: 'u', keyMode: 'none' })).body;
  const h = (await o.post('/api/ssh/profiles', { name: 'web', host: '192.0.2.5', username: 'deploy', keyMode: 'generate', shared: true })).body; assert.equal(h.shared, true);
  const seen = (await m.get('/api/ssh/profiles')).body.profiles; assert.deepEqual(seen.map((p) => [p.name, p.canEdit]), [['mine', true], ['web', false]]); assert.ok(!JSON.stringify(seen).includes('PRIVATE'));
  assert.deepEqual((await o.get('/api/ssh/profiles')).body.profiles.map((p) => p.name), ['web'], 'personal hosts stay private');
  for (const u of [x, o2]) { assert.ok(!(await u.get('/api/ssh/profiles')).body.profiles.length); assert.equal((await u.post('/api/ssh/connect', { id: h.id })).status, 404); assert.equal((await u.post(`/api/ssh/profiles/${h.id}`, { name: 'z' })).status, 404); assert.equal((await u.post(`/api/ssh/profiles/${own.id}/delete`)).status, 404); }
  for (const [url, b] of [[`/api/ssh/profiles/${h.id}`, { name: 'z' }], [`/api/ssh/profiles/${h.id}/delete`, {}], ['/api/team/invite', { email: 'q@example.org' }], ['/api/team/update', { name: 'z' }], [`/api/team/members/${o.id}/remove`, {}], ['/api/team/delete', { code: m.code() }], [`/api/team/members/${m.id}`, { role: 'admin' }], [`/api/ssh/profiles/${own.id}/share`, {}], ['/api/snippets', { name: 's', command: 'ls', shared: true }]]) assert.equal((await m.post(url, b)).status, 403, url);
  assert.equal((await m.get('/api/team/activity')).status, 403); assert.equal((await o2.post(`/api/team/members/${m.id}/remove`)).status, 404); assert.equal((await o2.post(`/api/team/members/${m.id}`, { role: 'admin' })).status, 404);
  // sessions on shared hosts end when someone is removed; their own keep running
  const p1 = (await m.post('/api/ssh/connect', { id: h.id })).body, p2 = (await m.post('/api/ssh/connect', { id: own.id })).body; assert.ok(p1.id && p2.id);
  assert.equal((await o.post(`/api/team/members/${m.id}/remove`)).status, 200); assert.deepEqual((await m.get('/api/panes')).body.map((p) => p.id), [p2.id]); assert.equal((await m.post('/api/ssh/connect', { id: h.id })).status, 404); assert.equal((await m.get('/api/me')).body.plan, 'free');
  const csv = (await o.get('/api/team/activity?format=csv')).body; assert.match(csv, /ssh_connect/); assert.match(csv, /team_remove/); assert.ok((await o2.get('/api/team/activity')).body.every((r) => r.event === 'team_create'));
  // the plan ends for everyone with the owner's
  await app.db.prepare("UPDATE users SET plan='free' WHERE id=?").run(o.id); assert.equal((await o.get('/api/ssh/profiles')).body.profiles.length, 0); assert.equal((await o.post('/api/team/delete', { code: o.code() })).status, 200); assert.deepEqual((await o.get('/api/ssh/profiles')).body.profiles.map((p) => p.name), ['web']);
});

test('teams: a new person signs up with the team link, admins are limited, and shared hosts outlive their creator', async (t) => {
  const { app, user } = await setup(t); const o = await user('owner@example.org', { plan: 'team', seats: 5 }); await o.post('/api/team', { name: 'Ops' });
  const token = joinWith(await o.post('/api/team/invite', { email: 'new@example.org', role: 'admin' })); const { secret } = (await o.post('/api/signup/start', { invite: token })).body; const done = await o.post('/api/signup/finish', { invite: token, secret, code: generateSync({ secret }) });
  assert.equal(done.body.team, 'Ops'); assert.equal(done.body.recoveryCodes.length, 10); const n = { cookie: done.cookies.find((c) => c.name === 'kst').value }; const as = (method, url, payload = {}) => app.inject({ method, url, headers: { origin }, cookies: { kst: n.cookie }, ...(method === 'POST' && { payload }) });
  assert.equal((await as('POST', '/api/team/invite', { email: 'q@example.org', role: 'admin' })).statusCode, 403); assert.equal((await as('POST', '/api/team/invite', { email: 'q@example.org' })).statusCode, 200); assert.equal((await as('POST', `/api/team/members/${o.id}/remove`)).statusCode, 403); assert.equal((await as('POST', '/api/team/delete', { code: '1' })).statusCode, 403);
  const h = (await as('POST', '/api/ssh/profiles', { name: 'db', host: '192.0.2.7', username: 'u', keyMode: 'none', shared: true })).json();
  assert.equal((await as('POST', '/api/account/delete', { confirm: 'DELETE', code: generateSync({ secret }) })).statusCode, 200); assert.deepEqual((await o.get('/api/ssh/profiles')).body.profiles.map((p) => p.id), [h.id]);
  await app.db.prepare('UPDATE orgs SET require_passkey=1').run(); assert.equal((await o.post('/api/ssh/connect', { id: h.id })).status, 403);
  assert.equal((await o.post('/api/account/delete', { confirm: 'DELETE', code: o.code() })).status, 200); assert.equal((await app.db.prepare('SELECT count(*) n FROM ssh_profiles').get()).n, 0, 'no shared keys are left behind');
});

// A stand-in for a Windows PC: answers the first packet, starts TLS and echoes.
function fakeWindows(dir, name) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=' + name, '-keyout', join(dir, name + '.key'), '-out', join(dir, name + '.crt')], { stdio: 'ignore' });
  const ctx = tls.createSecureContext({ key: readFileSync(join(dir, name + '.key')), cert: readFileSync(join(dir, name + '.crt')) });
  return new Promise((r) => { const s = net.createServer((c) => { c.on('error', () => {}); c.once('data', () => { c.write(Buffer.from('030000130ed000001234000209080002000000'.replace('0209080002000000', '02090800' + '02000000'), 'hex')); const sec = new tls.TLSSocket(c, { isServer: true, secureContext: ctx }); sec.on('error', () => {}); sec.on('data', (d) => sec.write(d)); }); }); s.listen(0, '127.0.0.1', () => r(s)); });
}
const der = (tag, b) => Buffer.concat([Buffer.from(b.length < 128 ? [tag, b.length] : [tag, 0x82, b.length >> 8, b.length & 255]), b]);
const hello = (token) => der(0x30, Buffer.concat([der(0xa0, der(2, Buffer.from([0x0d, 0x3e]))), der(0xa2, der(12, Buffer.from('evil.example:1'))), der(0xa3, der(12, Buffer.from(token))), der(0xa6, der(4, Buffer.from('030000130ee000000000000100080003000000', 'hex')))]));

test('RDP: a ticket works once, the certificate is pinned, bytes pass both ways, and access ends with the team', async (t) => {
  const { app, user, dir } = await setup(t); const o = await user('owner@example.org', { plan: 'team', seats: 3 }), m = await user('m@example.org'); await o.post('/api/team', { name: 'Ops' }); await m.post('/api/team/join', { token: joinWith(await o.post('/api/team/invite', { email: m.email })) });
  const pc = await fakeWindows(dir, 'pc1'); t.after(() => pc.close()); await app.listen({ port: 0, host: '127.0.0.1' }); const url = `ws://127.0.0.1:${app.server.address().port}/ws/rdp`;
  const h = (await o.post('/api/ssh/profiles', { proto: 'rdp', name: 'Office PC', host: '127.0.0.1', port: pc.address().port, username: 'Jane Doe', shared: true })).body; assert.equal(h.proto, 'rdp'); assert.equal((await o.post('/api/ssh/connect', { id: h.id })).status, 400);
  const open = async (token, from = origin) => { const ws = new WebSocket(url, { origin: from }); const got = []; let wake; ws.on('message', (d) => { got.push(d); wake?.(); }); ws.on('close', () => { ws.done = true; wake?.(); }); await new Promise((r) => { ws.on('open', r); ws.on('close', r); }); if (ws.readyState === 1) ws.send(hello(token)); return { ws, next: async () => { while (!got.length && !ws.done) await new Promise((r) => { wake = r; }); return got.shift(); } }; };
  const ticket = async () => (await m.post('/api/rdp/connect', { id: h.id })).body.ticket; const first = await ticket(); const a = await open(first); const answer = await a.next(); assert.ok(answer.includes(Buffer.from(`127.0.0.1:${pc.address().port}`)), 'answered for the saved host, not the one the client named'); assert.equal(answer[0], 0x30); assert.ok(answer.length > 500);
  const big = randomBytes(300000); a.ws.send(big); let back = Buffer.alloc(0); while (back.length < big.length) back = Buffer.concat([back, await a.next()]); assert.ok(back.equals(big));
  const again = await open(first); assert.ok((await again.next()).length < 60); const foreign = await open(await ticket(), 'https://evil.example'); assert.equal(await foreign.next(), undefined);
  await app.db.prepare("UPDATE ssh_profiles SET cert_pin='00' WHERE id=?").run(h.id); assert.ok((await (await open(await ticket())).next()).length < 60, 'a changed certificate is refused'); assert.equal((await m.post(`/api/ssh/profiles/${h.id}/forget-host-key`)).status, 403); assert.equal((await o.post(`/api/ssh/profiles/${h.id}/forget-host-key`)).status, 200); const c = await open(await ticket()); assert.ok((await c.next()).length > 500);
  await o.post(`/api/team/members/${m.id}/remove`); assert.equal(await a.next(), undefined); assert.equal(await c.next(), undefined); assert.equal((await m.post('/api/rdp/connect', { id: h.id })).status, 404);
});
test('RDP: broken first messages are rejected', () => { for (const b of ['', '30', '3080', '30820000', '3003a00101', '3005a003020101', 'ff'.repeat(40)]) assert.throws(() => parseRequest(Buffer.from(b, 'hex')), b); const r = parseRequest(hello('t')); assert.equal(r.version, 3390); assert.equal(r.token, 't'); assert.ok(reply({ version: 3390, addr: 'a:1', x224: r.x224, certs: [Buffer.alloc(1200)] }).length > 1200); });

test('push: only when nobody is watching, without terminal contents', async (t) => {
  const { app, user, pushed } = await setup(t); const a = await user('a@example.org'); const login = await app.inject({ method: 'POST', url: '/api/app/login', payload: { email: a.email, code: a.code(), name: 'Phone', platform: 'android' } }); const auth = { authorization: 'Bearer ' + login.json().token };
  assert.equal((await a.post('/api/app/push', { token: 'x'.repeat(40) })).status, 401); assert.equal((await app.inject({ method: 'POST', url: '/api/app/push', headers: auth, payload: { token: 'x'.repeat(140) } })).statusCode, 200);
  const p = app.panes.create({ owner: a.id, label: 'build', shell: '/bin/sh', args: ['-c', "sleep 0.4; printf '\\033]0;title\\007'; sleep 0.2; printf 'secret\\007'; sleep 0.3"], cwd: '/', env: { PATH: '/usr/bin:/bin' } });
  await new Promise((r) => setTimeout(r, 1600)); assert.equal(p.exited.exitCode, 0); assert.deepEqual(pushed.map((n) => n.body), ['Session "build" needs your attention.', 'Session "build" ended.']); assert.ok(!JSON.stringify(pushed).includes('secret'));
});

// API and message versions, passkeys for admins and phones, the master key, usage numbers and RDP measurement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from '../src/server.js';
import { makeVault, sha256 } from '../src/db.js';
import { rotateSecrets } from '../src/rotate.js';
import { decode, encode, pickWire, pieces } from '../src/wire.js';
import { makeUsage } from '../src/usage.js';
import { limitsFromEnv, makeRdpUsage } from '../src/rdp-usage.js';

const WebSocket = createRequire(createRequire(import.meta.url).resolve('@fastify/websocket'))('ws');
delete process.env.DATABASE_URL; delete process.env.KESTREL_DATABASE_URL; const origin = 'https://example.org'; const PG = process.env.TEST_DATABASE_URL, DAY = 86400e3;
async function start(t, options = {}) {
  if (PG) { const { default: postgres } = await import('postgres'); const sql = postgres(PG), name = 'a_' + randomBytes(6).toString('hex'); await sql.unsafe(`CREATE SCHEMA ${name}`); t.after(async () => { await sql.unsafe(`DROP SCHEMA ${name} CASCADE`); await sql.end(); }); process.env.KESTREL_DATABASE_URL = `${PG}${PG.includes('?') ? '&' : '?'}search_path=${name}`; }
  const app = await build({ dbPath: ':memory:', origin, masterKey: randomBytes(32).toString('base64'), ...options }); t.after(() => app.close());
  const user = async (role = 'user', over = {}) => { const id = randomUUID(), tok = randomUUID(); await app.db.prepare('INSERT INTO users(id,email,totp_enc,role,created_at,plan,seats,local_shell) VALUES(?,?,?,?,?,?,?,?)').run(id, `${id}@example.org`, 'x', role, over.created || Date.now(), over.plan || 'free', over.seats || 0, over.shell ? 1 : 0); await app.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(tok), id, Date.now(), Date.now() + 1e6, ''); return { id, tok, call: call(app, { kst: tok }) }; };
  return { app, user };
}
const call = (app, cookies = {}, headers = { origin }) => async (method, url, payload) => { const r = await app.inject({ method, url, headers, cookies, ...(payload && { payload }) }); let body = null; try { body = r.json(); } catch { /* a page */ } return { status: r.statusCode, body, cookies: r.cookies }; };
// A passkey in software: a real P-256 key that signs the way a phone does.
async function passkey(app, userId) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), j = publicKey.export({ format: 'jwk' }), id = randomBytes(16).toString('base64url');
  const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(j.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(j.y, 'base64url')]);
  await app.db.prepare('INSERT INTO passkeys VALUES(?,?,?,?,?,?)').run(id, userId, cose.toString('base64url'), 0, '[]', Date.now()); let n = 0;
  return async (web) => { const { opts, chId } = (await web('POST', '/api/v1/passkey/login/options', {})).body; const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: opts.challenge, origin, crossOrigin: false })); const auth = Buffer.concat([createHash('sha256').update('example.org').digest(), Buffer.from([5, 0, 0, 0, ++n])]);
    const signature = createSign('sha256').update(Buffer.concat([auth, createHash('sha256').update(client).digest()])).sign(privateKey); return { chId, response: { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: client.toString('base64url'), authenticatorData: auth.toString('base64url'), signature: signature.toString('base64url') } } }; };
}

test('API version: with and without the number, and a clear answer for an unknown one', async (t) => {
  const { app, user } = await start(t); const u = await user(); assert.equal((await u.call('GET', '/api/v1/me')).body.email, (await u.call('GET', '/api/me')).body.email);
  const v = (await app.inject('/api/v1/version')).json(); assert.deepEqual([v.api, v.apis, v.wire], [1, [1], { min: 1, max: 2 }]); const no = await u.call('GET', '/api/v2/me'); assert.equal(no.status, 404); assert.match(no.body.error, /API version/);
  assert.equal((await call(app, { kst: u.tok }, { origin: 'https://evil.example' })('POST', '/api/v1/logout', {})).status, 403, 'the origin check also covers the new address'); assert.equal((await app.inject('/api/v1/admin/users')).statusCode, 401);
});

test('messages: both versions carry the same text, and the copies are identical', () => {
  assert.equal(readFileSync(new URL('../src/wire.js', import.meta.url), 'utf8'), readFileSync(new URL('../../desktop/src/wire.mjs', import.meta.url), 'utf8')); assert.equal(readFileSync(new URL('../src/rdcleanpath.js', import.meta.url), 'utf8'), readFileSync(new URL('../../desktop/src/rdcleanpath.mjs', import.meta.url), 'utf8'));
  for (const v of [1, 2]) for (const m of [{ t: 'out', d: 'héllo 😀 \x1b[1m' }, { t: 'in', d: '' }, { t: 'size', cols: 80, rows: 24 }]) assert.deepEqual(decode(encode(m, v)), m); assert.equal(typeof encode({ t: 'out', d: 'x' }, 1), 'string'); assert.equal(decode(new Uint8Array([9, 65])), null); assert.equal(decode('nope'), null); assert.equal(decode('5'), null);
  assert.deepEqual([undefined, '2', '99', 'x', '-1', '1'].map(pickWire), [1, 2, 2, 1, 1, 1]); const long = 'a' + '😀'.repeat(5); assert.deepEqual([...pieces(long, 4)].join(''), long); for (const p of pieces(long, 4)) assert.ok(p.isWellFormed());
});

test('a terminal works for old apps (text) and new ones (binary) at the same time', async (t) => {
  const shell = { shell: '/bin/sh', args: [], cwd: '/tmp', env: { PATH: process.env.PATH, PS1: '$ ' } }; const { app, user } = await start(t, { allowLocalShell: true, spawnFor: () => ({ max: 2, ...shell }) }); const u = await user('user', { shell: true }); await app.listen({ port: 0, host: '127.0.0.1' }); const base = `ws://127.0.0.1:${app.server.address().port}/ws/`;
  const { id } = (await u.call('POST', '/api/v1/panes', {})).body; const open = async (q) => { const ws = new WebSocket(base + id + q, { headers: { origin, cookie: 'kst=' + u.tok } }), c = { ws, all: [], text: '', kinds: new Set() }; ws.on('message', (raw, bin) => { const m = decode(bin ? raw : raw.toString()); c.kinds.add(m.t + (bin ? ':bin' : ':text')); c.all.push(m); if (m.t === 'out') c.text += m.d; }); await once(ws, 'open'); return c; };
  const old = await open(''), fresh = await open('?v=7'); const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(f()); }; await until(() => old.all.length && fresh.all.length > 1);
  assert.equal(old.all[0].t, 'snapshot'); assert.deepEqual(fresh.all[0], { t: 'hello', v: 2 }); fresh.ws.send(encode({ t: 'in', d: 'echo é$((40+2))\r' }, 2)); await until(() => old.text.includes('é42') && fresh.text.includes('é42')); old.ws.send(encode({ t: 'in', d: 'echo $((50+2))\r' })); await until(() => old.text.includes('\n52') && fresh.text.includes('\n52'));
  assert.ok(old.kinds.has('out:text') && !old.kinds.has('out:bin')); assert.ok(fresh.kinds.has('out:bin') && !fresh.kinds.has('out:text')); old.ws.terminate(); fresh.ws.terminate(); await u.call('DELETE', '/api/v1/panes/' + id); assert.equal((await app.db.prepare('SELECT opened FROM usage_days WHERE user_id=?').get(u.id)).opened, 1);
});

test('admin area: needs a passkey, and an authenticator code alone cannot add or remove one', async (t) => {
  const { app, user } = await start(t); const a = await user('admin'), u = await user(); const first = await a.call('GET', '/api/admin/users'); assert.equal(first.status, 403); assert.deepEqual([first.body.needPasskey, first.body.hasPasskey], [true, false]); assert.equal((await a.call('GET', '/api/me')).body.needPasskey, true); assert.equal((await u.call('GET', '/api/me')).body.needPasskey, false);
  for (const url of ['/api/v1/admin/users', '/api/admin/audit?x=1', '/api/admin/health', '/api/admin/usage', '/api/admin/setupx', '/api/%61dmin/users']) assert.notEqual((await a.call('GET', url)).status, 200, url);
  assert.equal((await a.call('POST', '/api/passkey/register/options', {})).status, 200, 'the first passkey can be added'); const sign = await passkey(app, a.id); assert.equal((await a.call('GET', '/api/admin/users')).body.hasPasskey, true);
  assert.equal((await a.call('POST', '/api/passkey/register/options', {})).status, 403); assert.equal((await a.call('POST', '/api/account/passkeys/remove', { id: 'x', code: '1' })).status, 403); assert.equal((await u.call('POST', '/api/passkey/register/options', {})).status, 200);
  const web = call(app), r = await web('POST', '/api/passkey/login/verify', await sign(web)); assert.equal(r.status, 200); const strong = call(app, { kst: r.cookies[0].value }); assert.equal((await strong('GET', '/api/v1/admin/users')).status, 200); assert.equal((await strong('GET', '/api/me')).body.needPasskey, false); assert.equal((await strong('POST', '/api/passkey/register/options', {})).status, 200); assert.equal((await u.call('GET', '/api/admin/users')).status, 403);
  await strong('POST', '/api/logout', {}); assert.equal((await app.db.prepare('SELECT count(*) n FROM passkey_sessions').get()).n, 0);
  const { app: off, user: u2 } = await start(t, { adminPasskey: false }); void off; assert.equal((await (await u2('admin')).call('GET', '/api/admin/users')).status, 200);
});

test('phone: passkey sign-in in the browser gives the app a token once, only to the app that asked', async (t) => {
  const { app, user } = await start(t); const u = await user(), sign = await passkey(app, u.id), web = call(app), phone = call(app, {}, { origin: 'capacitor://localhost' }); const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url'), device = { name: 'My iPhone', platform: 'ios', challenge };
  const fresh = async (over = {}) => (await web('POST', '/api/v1/app/passkey/finish', { ...device, ...await sign(web), ...over })); assert.equal((await fresh({ challenge: 'short' })).status, 400); assert.equal((await fresh({ platform: 'toaster' })).status, 400); const r = await fresh(); assert.equal(r.status, 200); assert.ok(!r.cookies.length, 'the browser is not signed in');
  assert.equal((await phone('POST', '/api/v1/app/passkey/token', { code: r.body.code, verifier: randomBytes(32).toString('base64url') })).status, 401); assert.equal((await phone('POST', '/api/v1/app/passkey/token', { code: r.body.code, verifier })).status, 401, 'a wrong try uses up the code');
  const { code } = (await fresh()).body, ok = await phone('POST', '/api/v1/app/passkey/token', { code, verifier }); assert.equal(ok.status, 200); assert.match(ok.body.token, /^lga_/); assert.equal((await phone('POST', '/api/v1/app/passkey/token', { code, verifier })).status, 401); const app1 = call(app, {}, { origin: 'capacitor://localhost', authorization: 'Bearer ' + ok.body.token });
  assert.equal((await app1('GET', '/api/v1/app/devices')).body.devices[0].name, 'My iPhone'); assert.equal((await app1('POST', '/api/passkey/register/options', {})).status, 400); assert.equal((await call(app, {}, { origin: 'https://evil.example' })('POST', '/api/v1/app/passkey/token', { code, verifier })).status, 403);
  const { code: late } = (await fresh()).body; await app.db.prepare('UPDATE users SET disabled=1 WHERE id=?').run(u.id); assert.equal((await phone('POST', '/api/v1/app/passkey/token', { code: late, verifier })).status, 401);
});

test('master key: old secrets stay readable during the change, then everything uses the new key', async (t) => {
  const [k1, k2, k3] = [1, 2, 3].map(() => randomBytes(32).toString('base64')), before = makeVault(k1), during = makeVault(k2, ` ${k1} ,`), after = makeVault(k2); const { app, user } = await start(t); const a = await user(), b = await user(), c = await user();
  await app.db.prepare('UPDATE users SET totp_enc=? WHERE id=?').run(before.seal('A'), a.id); await app.db.prepare('UPDATE users SET totp_enc=? WHERE id=?').run(during.seal('B'), b.id); await app.db.prepare('UPDATE users SET totp_enc=? WHERE id=?').run(makeVault(k3).seal('C'), c.id); await app.db.prepare("INSERT INTO ssh_profiles(id,user_id,name,host,username,key_enc,created_at) VALUES('p',?,'n','h','u',?,1)").run(a.id, before.seal('KEY'));
  assert.throws(() => makeVault('short')); assert.throws(() => makeVault(k1, 'short')); assert.throws(() => after.open(before.seal('A'))); assert.deepEqual(await rotateSecrets({ db: app.db, vault: during, dry: true }), { current: 1, changed: 0, old: 2, unreadable: 1 });
  assert.deepEqual(await rotateSecrets({ db: app.db, vault: during }), { current: 1, changed: 2, old: 0, unreadable: 1 }); const v = async (id) => (await app.db.prepare('SELECT totp_enc v FROM users WHERE id=?').get(id)).v; assert.equal(after.open(await v(a.id)), 'A'); assert.equal(after.open(await v(b.id)), 'B'); assert.equal(makeVault(k3).open(await v(c.id)), 'C', 'an unreadable secret is left alone'); assert.equal(after.open((await app.db.prepare('SELECT key_enc v FROM ssh_profiles').get()).v), 'KEY');
});

test('usage: weeks, coming back, second device and paying accounts', async (t) => {
  const { app, user } = await start(t); let clock = Date.parse('2026-06-15T12:00:00Z'); const u = makeUsage({ db: app.db, now: () => clock }); const a = await user('user', { created: clock - 40 * DAY, plan: 'pro' }), b = await user('user', { created: clock - 10 * DAY, plan: 'team', seats: 5 }), c = await user('user', { created: clock - 40 * DAY }); const pane = { clients: new Set() };
  await u.opened(a.id); await u.attached(a.id, pane, 'laptop'); u.left(pane, 'laptop'); clock += 5000; await u.attached(a.id, pane, 'laptop'); const row = (id) => app.db.prepare('SELECT opened,resumed,moved FROM usage_days WHERE user_id=?').get(id); assert.deepEqual({ ...await row(a.id) }, { opened: 1, resumed: 0, moved: 0 }, 'a short network drop is not coming back'); u.left(pane, 'laptop'); clock += 60e3; await u.attached(a.id, pane, 'phone'); assert.deepEqual({ ...await row(a.id) }, { opened: 1, resumed: 1, moved: 1 });
  clock -= 5 * DAY; const p2 = { clients: new Set() }; await u.attached(b.id, p2, 'x'); u.left(p2, 'x'); clock += 60e3; await u.attached(b.id, p2, 'y'); clock += 5 * DAY; const r = await u.report(); assert.equal(r.weeks.length, 12); assert.equal(r.weeks.at(-1).users, 2); assert.deepEqual(r.stayed, { of: 2, n: 1 }); assert.deepEqual(r.secondDevice, { of: 3, n: 1 }); assert.deepEqual(r.paying, { pro: 1, team: 1, monthly: 104 }); void c;
});

test('RDP traffic: added up by day, limits only when set', async (t) => {
  const { app, user } = await start(t); let clock = Date.parse('2026-06-15T12:00:00Z'); const u = await user(); assert.deepEqual(limitsFromEnv({}).free, { desktops: null, gb: null }); assert.throws(() => limitsFromEnv({ KESTREL_RDP_GB_PRO: 'lots' })); const m = makeRdpUsage({ db: app.db, limits: limitsFromEnv({ KESTREL_RDP_GB_FREE: '2', KESTREL_RDP_DESKTOPS_FREE: '1' }), now: () => clock });
  const s = { user: u.id, down: 0, up: 0, counted: { down: 0, up: 0, at: clock, first: true } }; s.down = 9e8; s.up = 1e8; clock += 1800e3; await m.save(s); assert.equal(await m.refuse(u.id, 'free'), ''); s.down = 18e8; clock += 1800e3; await m.save(s); await m.save(s); const r = await m.report(); assert.deepEqual([r.sessions, r.seconds, r.bytes, r.perHour, r.users], [1, 3600, 19e8, 19e8, 1]); s.up = 3e8; await m.save(s); assert.match(await m.refuse(u.id, 'free'), /2 GB/); assert.equal(await m.refuse(u.id, 'pro'), '');
  assert.equal(m.desktops('free'), 1); assert.equal(m.desktops('pro'), 8); clock = Date.parse('2026-07-01T00:00:01Z'); assert.equal(await m.refuse(u.id, 'free'), '', 'a new month starts at zero');
});

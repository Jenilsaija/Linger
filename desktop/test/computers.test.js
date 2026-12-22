'use strict';
// Real server, real WebSockets, real shell. A "phone" and a second PC reach this computer's terminal through the relay.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { randomBytes } = require('node:crypto');
const WebSocket = require('ws'); const { createHost } = require('../src/ptyhost'); const { createCloud } = require('../src/cloud');
delete process.env.DATABASE_URL; delete process.env.KESTREL_DATABASE_URL;
const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const r = await fn(); if (r) return r; if (Date.now() > end) assert.fail('timed out: ' + what); await new Promise((r) => setTimeout(r, 25)); } };
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).map((b) => b ^ 90), decryptString: (b) => Buffer.from(b).map((x) => x ^ 90).toString() };

test('My computers, end to end', { timeout: 60000 }, async (t) => {
  const { build } = await import('../../server/src/server.js'); const { generateSecret, generateSync } = await import('../../server/node_modules/otplib/dist/index.js').catch(() => import(require.resolve('otplib', { paths: [path.join(__dirname, '../../server')] })));
  const { makeVault } = await import('../../server/src/db.js'); const { connect } = await import('../src/computers.mjs'); const { createIdentity } = await import('../src/e2e.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgr-')); const masterKey = randomBytes(32).toString('base64');
  const app = await build({ dbPath: path.join(dir, 't.db'), masterKey, origin: 'https://example.org', ssh: { dataDir: dir, sandboxed: false, allowPrivate: true } }); await app.listen({ port: 0, host: '127.0.0.1' }); const base = `http://127.0.0.1:${app.server.address().port}`;
  const vault = makeVault(masterKey); const secrets = {}; for (const u of ['ann', 'eve']) { secrets[u] = generateSecret(); await app.db.prepare('INSERT INTO users(id,email,totp_enc,role,created_at) VALUES(?,?,?,?,1)').run(u, u + '@example.org', vault.seal(secrets[u]), u === 'ann' ? 'admin' : 'user'); }
  const code = (u) => generateSync({ secret: secrets[u] });
  const shells = [{ id: 'sh', label: 'sh', file: '/bin/sh', args: [] }]; const made = [];
  const pc = (name, ask) => { const ev = []; const d = path.join(dir, name); const send = (ch, ...a) => ev.push([ch, ...a]); const host = createHost({ shells, bins: {}, store: {}, safe, send, dataDir: d }); const cloud = createCloud({ dir: d, safe, host, shells, send, origin: () => base, ask }); made.push(() => { cloud.stop(); cloud.detachAll(); host.killAll(); }); return { ev, host, cloud, text: (id) => ev.filter((e) => e[1] === id).map((e) => (e[0] === 'pty:data' ? e[2] : e[0] === 'pty:snapshot' ? e[2].d : '')).join('') }; };
  t.after(async () => { for (const f of made) f(); await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, headers: r.headers, ...(await r.json().catch(() => ({}))) }));
  const phoneLogin = async (u, name) => (await post('/api/app/login', { email: u + '@example.org', code: code(u), name, platform: 'android' }, { origin: 'https://localhost' })).token;
  const auth = (token) => ({ authorization: 'Bearer ' + token, origin: 'https://localhost' });
  const wireFor = async (token, id) => { const { ticket } = await post('/api/app/ticket', {}, auth(token)); const url = `${base.replace('http', 'ws')}/ws/relay/${id}?ticket=${ticket}`; const ws = new WebSocket(url, { origin: 'https://localhost' }); const w = { url, ws, onmessage: null, onclose: null, send: (d) => ws.send(d), close: () => ws.close() }; ws.on('message', (d) => w.onmessage?.(new Uint8Array(d))); ws.on('close', (c) => { w.code = c; w.onclose?.(); }); ws.on('error', () => {}); await new Promise((r) => { ws.once('open', r); ws.once('close', r); }); return w; };

  let answer = false, asked = []; const home = pc('home', { approve: async (q) => { asked.push(q); return answer; } });
  await assert.rejects(home.cloud.login({ email: 'ann@example.org', code: '000000' }), /invalid credentials/);
  await home.cloud.login({ email: 'ann@example.org', code: code('ann') }); assert.equal(home.cloud.status().signedIn, true); assert.equal(home.cloud.status().sharing, false);
  assert.ok(!fs.readFileSync(path.join(dir, 'home', 'account.json'), 'utf8').includes('lga_'), 'token is not stored in clear');
  const phone = await phoneLogin('ann', 'Pixel'); assert.match(phone, /^lga_/); const me = await createIdentity();
  const list = async (tok) => (await fetch(base + '/api/app/devices', { headers: auth(tok) }).then((r) => r.json())).devices; const homeId = (await list(phone)).find((d) => !d.current).id;

  await t.test('sharing is off by default', async () => { const w = await wireFor(phone, homeId); await until(() => w.code, 'refused'); assert.equal(w.code, 4404); });
  await home.cloud.setSharing(true); await until(() => home.cloud.status().state === 'on', 'sharing on'); assert.equal((await list(phone)).find((d) => d.id === homeId).online, true);

  await t.test('a device refused on the computer gets nothing', async () => { await assert.rejects(connect(await wireFor(phone, homeId), { identity: me, confirmCode: async () => true }), /did not approve/); assert.equal(asked.length, 1); assert.equal(asked[0].name, 'Pixel'); assert.equal(home.host.count(), 0);
    await assert.rejects(connect(await wireFor(phone, homeId), { identity: me, confirmCode: async () => true })); assert.equal(asked.length, 1, 'no second prompt right after a refusal'); });
  await t.test('another account cannot reach the computer, even with its id', async () => { const w = await wireFor(await phoneLogin('eve', 'Evil'), homeId); await until(() => w.code, 'refused'); assert.equal(w.code, 4404); });
  await t.test('a ticket works once', async () => { const w = await wireFor(phone, homeId); const again = new WebSocket(w.url, { origin: 'https://localhost' }); again.on('error', () => {}); assert.equal(await new Promise((r) => again.on('close', r)), 4401); w.close(); });

  // skip the 30 s pause after a refusal by restarting the app on the same data, which also proves the sign-in is remembered
  home.cloud.stop(); const home2 = pc('home', { approve: async (q) => { asked.push(q); return answer; } }); await home2.cloud.start(); await until(() => home2.cloud.status().state === 'on', 'sharing resumed after restart'); answer = true;
  let shown, c = await connect(await wireFor(phone, homeId), { identity: me, confirmCode: async (x) => { shown = x; return true; } }); assert.equal(shown, asked.at(-1).code, 'both screens show the same code'); const pinned = c.pub;
  const collect = (c) => { const s = {}; c.onmessage = (m) => { if (m.t === 'snapshot') s[m.id] = { ...m }; else if (m.t === 'out') { s[m.id].d += m.d; c.ack(m.id, m.d.length); } else if (m.t === 'exit') s[m.id].exit = m.code; }; return s; };
  let scr = collect(c); const { id } = await c.open('sh', 80, 24);
  await t.test('the phone runs a command in a shell on the computer', async () => { c.write(id, 'echo $((40+2))-answer\n'); await until(() => scr[id]?.d.includes('42-answer'), 'output'); });
  await t.test('it can resume after losing the connection, without a new prompt', async () => { const n = asked.length; c.close(); c = await connect(await wireFor(phone, homeId), { identity: me, pinned, confirmCode: () => assert.fail('asked again') }); assert.equal(asked.length, n); scr = collect(c); assert.equal(c.info.sessions[0].id, id); c.attach(id, 60, 20); await until(() => scr[id]?.d.includes('42-answer'), 'old screen'); c.write(id, 'stty size\n'); await until(() => /20 60/.test(scr[id].d), 'resized'); });
  await t.test('heavy output: a reader that stops acknowledging is paused, then catches up', async () => { let bytes = 0, acking = false; const seen = scr; c.onmessage = (m) => { if (m.d) { bytes += m.d.length; if (acking) c.ack(id, m.d.length); } if (m.t === 'snapshot') seen[id] = { ...m }; else if (m.t === 'out') seen[id].d = (seen[id].d + m.d).slice(-20000); }; c.write(id, 'head -c 5000000 /dev/zero | tr "\\0" x; echo; echo DONE-$((1+1))\n'); await new Promise((r) => setTimeout(r, 2500)); assert.ok(bytes < 2.5e6, 'stopped at ' + bytes); acking = true; c.ack(id, bytes); await until(() => seen[id].d.includes('DONE-2'), 'fresh snapshot'); });
  await t.test('the computer can show a session the phone opened', async () => { const r = await home2.host.adopt(id); assert.ok(r.d.includes('DONE-2')); home2.host.write(id, 'echo from-pc-$((2+3))\n'); await until(() => home2.text(id).includes('from-pc-5'), 'desktop sees output'); });
  await t.test('a second computer uses it too', async () => { const work = pc('work', { confirm: async ({ code }) => { shown = code; return true; } }); await work.cloud.login({ email: 'ann@example.org', code: code('ann'), name: 'Work' }); const l = await work.cloud.list(); assert.equal(l.computers.length, 1); const info = await work.cloud.computer(l.computers[0].id, 'x'); assert.equal(shown, asked.at(-1).code); assert.equal(info.sessions.length, 1);
    const s = await work.cloud.openRemote(homeId, 'open', 'sh', { cols: 80, rows: 24 }); work.cloud.session(s.id).write('echo hi-$((3*3))\n'); await until(() => work.text(s.id).includes('hi-9'), 'remote shell output'); });
  await t.test('app tokens cannot use the admin area, and other origins cannot use the API', async () => { assert.equal((await fetch(base + '/api/admin/users', { headers: auth(phone) })).status, 403); assert.equal((await fetch(base + '/api/me', { headers: { ...auth(phone), origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
    assert.equal((await post('/api/app/ticket', {}, { ...auth(phone), origin: 'https://evil.example' })).status, 403); assert.equal((await post('/api/login', {}, { origin: 'https://localhost' })).status, 403); });
  await t.test('removing the approval on the computer cuts the phone off', async () => { const closed = new Promise((r) => { c.onclose = r; }); home2.cloud.forget(pinnedRef(home2, 'Pixel')); await closed; assert.ok(!home2.cloud.status().approved.some((d) => d.name === 'Pixel')); });
  await t.test('signing a device out closes its connections at once', async () => { const w = await wireFor(phone, homeId); await post(`/api/app/devices/${homeId}/revoke`, {}, auth(phone)); await until(() => w.code && !home2.cloud.status().signedIn, 'cut off'); assert.equal((await list(phone)).some((d) => d.id === homeId), false); });
});
const pinnedRef = (h, name) => h.cloud.status().approved.find((d) => d.name === name).ref;

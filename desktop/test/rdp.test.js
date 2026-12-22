'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const net = require('node:net'); const { randomUUID } = require('node:crypto');
const { WebSocket } = require('ws');
const v = require('../src/validate'); const { openStore } = require('../src/store'); const { createRdp } = require('../src/rdp'); const { createUpdates, newer, canInstall } = require('../src/updates');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the RDP gateway is the same file as on the server', { skip: !fs.existsSync(path.join(__dirname, '../../server/src/rdcleanpath.js')) }, () => assert.equal(read('src/rdcleanpath.mjs'), read('../server/src/rdcleanpath.js')));
test('Windows desktop hosts are validated, saved and pinned', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linger-')); const safe = { isEncryptionAvailable: () => true }; const s = openStore(dir, safe); const o = v.hostProfile({ proto: 'rdp', name: 'PC', host: '192.168.1.9', username: 'Jane Doe' }); assert.deepEqual([o.proto, o.port, o.domain], ['rdp', 3389, '']);
  for (const bad of [{ username: 'a\nb' }, { username: 'a"b' }, { domain: 'x y' }, { proto: 'vnc' }, { host: '-x' }]) assert.throws(() => v.hostProfile({ proto: 'rdp', name: 'PC', host: 'pc', username: '', ...bad }), v.Invalid); assert.throws(() => v.hostProfile({ name: 'x', host: 'h', username: 'Jane Doe' }), v.Invalid);
  const h = s.add(o, { mode: 'none' }); s.setPin(h.id, 'a'.repeat(64)); assert.equal(openStore(dir, safe).get(h.id).certPin.length, 64); s.update(h.id, { name: 'Two' }); assert.ok(s.get(h.id).certPin); s.update(h.id, { host: 'other' }); assert.equal(s.get(h.id).certPin, ''); fs.rmSync(dir, { recursive: true });
});
test('the local RDP socket refuses other origins, other paths and used tickets', async (t) => {
  const seen = []; const pc = net.createServer((c) => { seen.push(1); c.destroy(); }).listen(0, '127.0.0.1'); await new Promise((r) => pc.once('listening', r)); const id = randomUUID(); const h = { id, proto: 'rdp', host: '127.0.0.1', port: pc.address().port, certPin: '' };
  const rdp = createRdp({ store: { get: (x) => (x === id ? h : null), setPin() {} }, cloud: {}, uiOrigin: 'app://linger' }); t.after(() => { rdp.stop(); pc.close(); }); assert.equal(rdp.allows('ws://127.0.0.1:1/x'), false); await assert.rejects(rdp.connect('here', randomUUID()), v.Invalid);
  const c = await rdp.connect('here', id, false); assert.ok(rdp.allows(c.url)); assert.ok(!rdp.allows(c.url + 'x')); assert.ok(!rdp.allows(c.url.replace('127.0.0.1', 'evil.example')));
  const tryIt = (url, origin, ticket) => new Promise((ok) => { const ws = new WebSocket(url, { origin }); let got = null; ws.on('error', () => {}); ws.on('open', () => { const s = (tag, b) => Buffer.concat([Buffer.from([tag, b.length]), b]); ws.send(s(0x30, Buffer.concat([s(0xa0, s(2, Buffer.from([0x0d, 0x3e]))), s(0xa3, s(12, Buffer.from(ticket))), s(0xa6, s(4, Buffer.alloc(19)))]))); }); ws.on('message', (d) => { got = d; }); ws.on('close', () => ok(got)); });
  assert.equal(await tryIt(c.url, 'https://evil.example', c.ticket), null); assert.equal(await tryIt(c.url.replace(/\/[0-9a-f]{48}\//, '/' + '0'.repeat(48) + '/'), 'app://linger', c.ticket), null); assert.equal(seen.length, 0);
  assert.ok(await tryIt(c.url, 'app://linger', 'wrong')); assert.equal(seen.length, 0); assert.ok(await tryIt(c.url, 'app://linger', c.ticket)); assert.equal(seen.length, 1); assert.ok(await tryIt(c.url, 'app://linger', c.ticket)); assert.equal(seen.length, 1, 'a ticket works once');
});
test('updates: only newer, finished versions are offered', async () => {
  assert.ok(newer('v0.10.0', '0.9.9')); for (const [a, b] of [['0.3.0', '0.3.0'], ['0.2.9', '0.3.0'], ['1.0.0-beta', '0.3.0'], ['junk', '0.3.0'], ['1.0', '0.3.0']]) assert.ok(!newer(a, b), a);
  const mk = (list, ok = true) => createUpdates({ version: '0.3.0', packaged: true, store: { settings: () => ({}) }, changed() {}, fetch: async (u) => { assert.match(u, /^https:\/\/api\.github\.com\/repos\/Jenilsaija\/Linger\//); return { ok, json: async () => list }; } });
  assert.equal(await mk([{ tag_name: 'v0.3.1' }, { tag_name: 'v0.5.0', draft: true }, { tag_name: 'v0.4.0' }, { tag_name: 'v0.2.0' }]).check(), '0.4.0'); assert.equal(await mk([{ tag_name: 'v0.3.0' }]).check(), null); await assert.rejects(mk([], false).check()); assert.equal(canInstall({ platform: 'linux', env: {}, packaged: true }), false); assert.equal(canInstall({ platform: 'linux', env: { APPIMAGE: '/x' }, packaged: true }), true); assert.equal(canInstall({ platform: 'darwin' }), false);
});

'use strict';
// The parts every app shares: finding the API, one terminal connection that comes back, and the single list of sessions. Plus signed updates.
const test = require('node:test'); const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto'); const { execFileSync } = require('node:child_process'); const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { checkSigned, canInstall, infoFile } = require('../src/updates');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('API address: numbered for new servers, plain for old ones, and a clear refusal', async () => {
  const { apiPaths, UPDATE, paneUrl } = await import('../src/link.mjs'); let asked = 0; const answers = { 'https://new': { api: 2, apis: [1, 2] }, 'https://old': { api: 1 }, 'https://ancient': null, 'https://future': { apis: [7] } };
  const of = apiPaths(async (url) => { asked++; const site = url.replace('/api/version', ''); if (site === 'https://down') throw new Error('offline'); return answers[site]; });
  assert.equal(await of('https://new'), 'https://new/api/v1'); assert.equal(await of('https://new'), 'https://new/api/v1'); assert.equal(asked, 1); assert.equal(await of('https://old'), 'https://old/api'); assert.equal(await of('https://ancient'), 'https://ancient/api');
  await assert.rejects(of('https://future'), { message: UPDATE }); await assert.rejects(of('https://down'), /offline/); answers['https://down'] = {}; assert.equal(paneUrl('https://a', 'x', { ticket: 'a b' }), 'wss://a/ws/x?v=2&ticket=a+b');
});

class Fake { constructor() { this.readyState = 0; this.sent = []; Fake.all.push(this); } send(d) { this.sent.push(d); } close() { this.readyState = 3; this.closed = true; } up() { this.readyState = 1; this.onopen?.(); } say(m) { this.onmessage?.({ data: m }); } drop(code) { this.readyState = 3; this.onclose?.({ code }); } }
Fake.all = [];

test('connection: speaks the version the server chose, comes back after a drop, and stops when it should', async () => {
  const { connectPane } = await import('../src/link.mjs'); const { decode, encode } = await import('../src/wire.mjs'); const log = []; const waits = []; const timers = { setTimeout: (f, ms) => { waits.push(ms); return setTimeout(f, 0); }, clearTimeout }; Fake.all = [];
  const make = (over = {}) => connectPane({ timers, open: async () => new Fake(), on: { message: (m) => log.push(m), up: () => log.push('up'), down: () => log.push('down'), end: (why) => log.push('end:' + why), ...over } }); const c = make(); await tick(5);
  let ws = Fake.all.at(-1); assert.equal(c.write('early'), undefined); assert.equal(ws.sent.length, 0); ws.up(); c.write('a'); assert.deepEqual(JSON.parse(ws.sent[0]), { t: 'in', d: 'a' }, 'an old server gets text'); ws.say(JSON.stringify({ t: 'hello', v: 2 })); c.write('é😀'); assert.deepEqual(decode(ws.sent[1]), { t: 'in', d: 'é😀' }); assert.ok(ws.sent[1] instanceof Uint8Array); ws.say(encode({ t: 'out', d: 'x' }, 2).buffer); ws.say('garbage'); assert.deepEqual(log, ['up', { t: 'out', d: 'x' }]);
  for (let i = 0; i < 3; i++) { Fake.all.at(-1).drop(1006); await tick(5); } assert.deepEqual(waits, [500, 1000, 2000]); ws = Fake.all.at(-1); ws.up(); c.write('b'); assert.equal(typeof ws.sent[0], 'string', 'each connection starts with version 1 again'); ws.drop(4404); await tick(5); const n = Fake.all.length; c.wake(); await tick(5); assert.equal(Fake.all.length, n, 'nothing after the end'); assert.equal(log.at(-1), 'end:gone');
  log.length = 0; make(); await tick(5); Fake.all.at(-1).drop(4401); assert.deepEqual(log, ['end:signed-out']); log.length = 0; make(); await tick(5); Fake.all.at(-1).drop(4426); assert.deepEqual(log, ['end:too-old']); log.length = 0; const m = make({ retrySignedOut: true }); await tick(5); Fake.all.at(-1).drop(4401); assert.deepEqual(log, ['down']); m.close(); await tick(5); const k = Fake.all.length; await tick(5); assert.equal(Fake.all.length, k);
  log.length = 0; connectPane({ timers, open: () => { throw Object.assign(new Error('x'), { end: 'signed-out' }); }, on: { end: (w) => log.push(w), message() {} } }); await tick(5); assert.deepEqual(log, ['signed-out']);
});

test('session list: one entry for each session, wherever it runs', async () => {
  const { sessionList, describe, keyOf } = await import('../src/session-list.mjs');
  const l = sessionList({ here: [{ id: 't1', key: keyOf.cloud('A'), name: 'api', place: 'Cloud' }, { id: 't2', key: keyOf.device('L'), name: 'zsh' }, { id: 't3', name: 'old', ended: true }], cloud: [{ id: 'A', name: 'api' }, { id: 'B', name: 'db' }], device: [{ id: 'L', name: 'zsh' }, { id: 'M', name: 'bash' }], computers: [{ id: 'pc', name: 'Office PC', sessions: [{ id: 'A', name: 'PowerShell', created: 1 }] }, { id: 'nas', name: 'NAS', sessions: null }] });
  assert.deepEqual(l.map((s) => [s.name, s.place, s.state]), [['api', 'Cloud', 'open'], ['zsh', 'This device', 'open'], ['db', 'Cloud', 'running'], ['PowerShell', 'Office PC', 'running'], ['bash', 'This device', 'running'], ['Sessions on NAS', 'NAS', 'unknown'], ['old', 'This device', 'ended']]);
  assert.equal(new Set(l.map((s) => s.key)).size, l.length); assert.deepEqual(l[3].target, { kind: 'computer', computer: 'pc', id: 'A' }); assert.match(describe(l[0]), /open here/); assert.deepEqual(sessionList({}), []);
});

test('signing: certificates change the package settings only when present', () => {
  const { make } = require('../scripts/builder-config.cjs'); const plain = make({ CSC_LINK: '', WIN_CSC_LINK: ' ' }); assert.equal(plain.mac.identity, '-'); assert.equal(plain.mac.hardenedRuntime, false); assert.deepEqual(plain.extraMetadata.linger, {});
  assert.throws(() => make({ CSC_LINK: 'x' }), /notarized/); const mac = make({ CSC_LINK: 'x', APPLE_API_KEY: 'k', APPLE_API_KEY_ID: 'i', APPLE_API_ISSUER: 'u' }); assert.ok(!('identity' in mac.mac) && mac.mac.hardenedRuntime && mac.mac.notarize && mac.extraMetadata.linger.macSigned); assert.ok(fs.existsSync(path.join(__dirname, '..', mac.mac.entitlements)));
  assert.throws(() => make({ AZURE_SIGN_ENDPOINT: 'e' }), /Set all/); assert.equal(make({ AZURE_SIGN_ENDPOINT: 'e', AZURE_SIGN_ACCOUNT: 'a', AZURE_SIGN_PROFILE: 'p', AZURE_SIGN_PUBLISHER: 'Sparktac' }).win.azureSignOptions.publisherName, 'Sparktac'); assert.equal(make({ WIN_CSC_LINK: 'x' }).win.forceCodeSigning, true); assert.equal(make({}).mac.identity, '-', 'the settings in package.json are not changed');
  assert.equal(canInstall({ platform: 'darwin' }), false); assert.equal(canInstall({ platform: 'darwin', macSigned: true }), true); assert.equal(infoFile('linux', 'arm64'), 'latest-linux-arm64.yml');
});

test('updates: only what was signed with the project key is accepted', async () => {
  const { privateKey } = generateKeyPairSync('ed25519'), pem = privateKey.export({ type: 'pkcs8', format: 'pem' }), key = require('../scripts/builder-config.cjs').make({ LINGER_UPDATE_KEY: pem }).extraMetadata.linger.updateKey;
  const yml = "version: 0.5.0\nfiles:\n  - url: Linger-0.5.0-linux-x86_64.AppImage\n    sha512: AAA==\n    size: 1\npath: Linger-0.5.0-linux-x86_64.AppImage\nsha512: AAA==\nreleaseDate: '2026-12-25T00:00:00.000Z'\n"; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linger-sig-')); fs.writeFileSync(path.join(dir, 'latest-linux.yml'), yml);
  execFileSync(process.execPath, [path.join(__dirname, '../scripts/sign-updates.cjs'), dir], { env: { ...process.env, LINGER_UPDATE_KEY: pem } }); const good = { 'latest-linux.yml': yml, 'latest-linux.yml.sig': fs.readFileSync(path.join(dir, 'latest-linux.yml.sig'), 'utf8') };
  const run = (files, info = { version: '0.5.0', files: [{ sha512: 'AAA==' }] }) => checkSigned({ key, info, file: 'latest-linux.yml', fetch: async (url) => { const f = url.split('/').at(-1); return { ok: f in files, text: async () => files[f] }; } }); await run(good);
  await assert.rejects(run({ 'latest-linux.yml': yml }), /missing/); await assert.rejects(run({ ...good, 'latest-linux.yml': yml.replace('AAA', 'BBB') }), /signature/); await assert.rejects(run(good, { version: '0.5.0', files: [{ sha512: 'BBB==' }] }), /not the signed one/); await assert.rejects(run(good, { version: '0.6.0', files: [{ sha512: 'AAA==' }] }), /not the signed one/); await assert.rejects(run(good, { version: '0.5.0', files: [] }), /not the signed one/);
  const other = generateKeyPairSync('ed25519').privateKey; await assert.rejects(run({ ...good, 'latest-linux.yml.sig': sign(null, Buffer.from(yml), other).toString('base64') }), /signature/);
});

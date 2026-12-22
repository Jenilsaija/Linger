import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDb } from '../src/db.js';
import { sign } from '../../deploy/offsite.mjs';
const run = (args, env) => new Promise((r) => execFile(process.execPath, args, { env: { PATH: process.env.PATH, ...env } }, (e, out, err) => r({ code: e ? e.code : 0, out: out + err })));

test('request signing gives the result in the Amazon S3 documentation', () => {
  const bodyHash = createHash('sha256').update('').digest('hex'), date = '20130524T000000Z';
  assert.match(sign({ method: 'GET', path: '/test.txt', region: 'us-east-1', keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', date, bodyHash, headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': bodyHash, 'x-amz-date': date } }), /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test('backup: encrypted copy leaves the server, comes back whole, and tampering is refused', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'linger-bk-')); t.after(() => rmSync(dir, { recursive: true })); const live = join(dir, 'live.db'), store = join(dir, 'b'); const db = await openDb(live, '');
  await db.prepare('INSERT INTO users(id,email,totp_enc,role,created_at) VALUES(?,?,?,?,?)').run('1', 'someone@example.org', 'x', 'admin', 1); const got = []; let refuse = false;
  const srv = http.createServer((q, s) => { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { got.push({ url: q.url, auth: q.headers.authorization, hash: q.headers['x-amz-content-sha256'], body: Buffer.concat(b) }); s.statusCode = refuse ? 403 : 200; s.end(refuse ? '<Error><Code>AccessDenied</Code></Error>' : ''); }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const key = randomBytes(32).toString('base64'), env = { KESTREL_BACKUP_S3_URL: `http://127.0.0.1:${srv.address().port}/bucket/linger`, KESTREL_BACKUP_S3_KEY_ID: 'id', KESTREL_BACKUP_S3_SECRET: 'sec', KESTREL_BACKUP_KEY: key };
  let r = await run(['../deploy/backup.mjs', live, store, '2'], env); assert.equal(r.code, 0, r.out); assert.match(got[0].url, /^\/bucket\/linger\/linger-.*\.db\.enc$/); assert.equal(got[0].hash, createHash('sha256').update(got[0].body).digest('hex')); assert.ok(!got[0].body.includes('someone@example.org') && !got[0].body.includes('SQLite')); assert.deepEqual(readdirSync(store).filter((f) => /enc|part/.test(f)), []); assert.ok(readdirSync(store).includes('offsite-ok'));
  const enc = join(dir, 'x.enc'), back = join(dir, 'back.db'); writeFileSync(enc, got[0].body); r = await run(['../deploy/restore.mjs', enc, back], { KESTREL_BACKUP_KEY: key }); assert.equal(r.code, 0, r.out); const c = new Database(back); assert.equal(c.prepare('SELECT email FROM users').get().email, 'someone@example.org'); c.close();
  assert.equal((await run(['../deploy/restore.mjs', enc, back], { KESTREL_BACKUP_KEY: key })).code, 2, 'never overwrites'); r = await run(['../deploy/restore.mjs', enc, back + '2'], { KESTREL_BACKUP_KEY: randomBytes(32).toString('base64') }); assert.match(r.out, /wrong backup key/);
  const bad = Buffer.from(got[0].body); bad[bad.length >> 1] ^= 1; writeFileSync(enc, bad); assert.equal((await run(['../deploy/restore.mjs', enc, back + '3'], { KESTREL_BACKUP_KEY: key })).code, 1); assert.ok(!readdirSync(dir).some((f) => /back\.db[23]|part/.test(f)));
  rmSync(join(store, 'offsite-ok')); refuse = true; r = await run(['../deploy/backup.mjs', live, store, '1'], env); assert.notEqual(r.code, 0); assert.match(r.out, /403 AccessDenied/); assert.equal(readdirSync(store).filter((f) => f.endsWith('.db')).length, 1, 'the local copy stays, older ones go'); assert.ok(!readdirSync(store).includes('offsite-ok'));
  assert.notEqual((await run(['../deploy/backup.mjs', live, store], { ...env, KESTREL_BACKUP_KEY: '' })).code, 0, 'never uploads without a key'); db.close();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { build } from '../src/server.js';
import { sha256 } from '../src/db.js';

delete process.env.DATABASE_URL;
delete process.env.KESTREL_DATABASE_URL;

test('only admins can browse and search the full submission history', async t => {
  const origin = 'https://example.org';
  const app = await build({ dbPath: ':memory:', origin, staticDir: resolve('../client'),
    masterKey: randomBytes(32).toString('base64'), setupToken: 'test' });
  t.after(() => app.close());
  const get = (url, kst) => app.inject({ url, cookies: kst ? { kst } : {} });
  const api = '/api/admin/inquiries?page=';
  const page = '/admin/contacts';
  for (const role of ['user', 'admin']) {
    await app.db.prepare('INSERT INTO users(id,email,role,created_at,totp_enc) VALUES(?,?,?,?,?)')
      .run(role, role + '@example.org', role, Date.now(), 'unused');
    await app.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)')
      .run(sha256(role), role, Date.now(), Date.now() + 60000, '');
    if (role === 'admin') await app.db.prepare('INSERT INTO passkey_sessions VALUES(?,?)').run(sha256(role), Date.now());
  }
  assert.equal((await get(page)).statusCode, 302);
  assert.equal((await get(page, 'user')).statusCode, 403);
  assert.equal((await get(api + 1)).statusCode, 401);
  assert.equal((await get(api + 1, 'user')).statusCode, 403);
  assert.equal((await get(page, 'admin')).statusCode, 200);
  const payload = { name: 'Test Person', email: 'person@example.org', company: 'Acme',
    country: 'in', plan: 'team', message: 'Need 50% more seats', seats: 12, consent: true };
  assert.equal((await app.inject({ method: 'POST', url: '/api/contact', headers: { origin }, payload })).statusCode, 200);
  for (let i = 0; i < 201; i++) await app.db.prepare(
    'INSERT INTO inquiries(id,created_at,name,email,kind,message,status) VALUES(?,?,?,?,?,?,?)')
    .run(String(i), i, 'Example', 'e@example.org', 'question', 'Example message', 'spam');
  const first = await get(api + 1, 'admin');
  assert.match(first.headers['cache-control'], /no-store/);
  assert.equal(first.json().total, 202);
  assert.equal(first.json().rows.length, 25);
  assert.equal((await get(api + 9, 'admin')).json().rows.at(-1).id, '0');
  const result = (await get(api + '1&q=50%25&status=new', 'admin')).json();
  assert.equal(result.total, 1);
  assert.equal(result.rows[0].message, payload.message);
  assert.equal((await get(api + '1&status=spam', 'admin')).json().total, 201);
  assert.equal((await get('/api/admin/inquiries', 'admin')).json().length, 200);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { generateSync } from 'otplib';
import { build } from '../src/server.js';

delete process.env.DATABASE_URL;
delete process.env.KESTREL_DATABASE_URL;
const origin = 'https://example.org';
const setupToken = randomBytes(24).toString('hex');
const options = { origin, setupToken, masterKey: randomBytes(32).toString('base64'), staticDir: resolve('../client') };

test('only one admin can complete setup, even across restarts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'linger-'));
  const config = { ...options, dbPath: join(dir, 'test.db') };
  let app = await build(config);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true }); });
  const post = (step, payload) => app.inject({ method: 'POST', url: '/api/admin/setup/' + step, headers: { origin }, payload });
  const page = () => app.inject('/admin/setup');
  assert.equal((await page()).statusCode, 200);
  const email = 'owner@example.org';
  assert.equal((await post('start', { email, code: 'wrong' })).statusCode, 403);
  const enroll = async email => {
    const { secret, ticket } = (await post('start', { email, code: setupToken })).json();
    return { ticket, code: generateSync({ secret }) };
  };
  const first = await enroll(email);
  const second = await enroll('other@example.org');
  assert.equal((await post('finish', { ...first, code: 'invalid' })).statusCode, 400);
  const results = await Promise.all([post('finish', first), post('finish', second)]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 404]);
  const cookies = { kst: results.find(r => r.statusCode === 200).cookies[0].value };
  assert.equal((await app.inject({ url: '/api/me', cookies })).json().role, 'admin');
  assert.equal((await app.db.prepare('SELECT count(*) n FROM users').get()).n, 1);
  assert.equal((await page()).headers.location, '/app');
  assert.equal((await post('start', { email, code: setupToken })).statusCode, 404);
  await app.db.prepare('DELETE FROM users').run();
  await app.close();
  app = await build(config);
  assert.equal((await page()).headers.location, '/app');
  assert.equal((await post('finish', first)).statusCode, 404);
});

test('existing disabled admin blocks setup', async t => {
  const app = await build({ ...options, dbPath: ':memory:' });
  t.after(() => app.close());
  await app.db.prepare("INSERT INTO users(id,email,totp_enc,role,disabled,created_at) VALUES('1','admin@example.org','x','admin',1,1)").run();
  assert.equal((await app.inject('/admin/setup')).headers.location, '/app');
});

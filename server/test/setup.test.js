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

test('HTTP-only setup works across instances without loading node-pty', async t => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const dir = mkdtempSync(join(tmpdir(), 'linger-http-'));
  const config = { ...options, staticDir: undefined, dbPath: join(dir, 'http.db'),
    httpOnly: true, allowLocalShell: true, cookieDomain: 'example.org' };
  const apps = [];
  t.after(async () => {
    for (const app of apps) await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const path = '/api/admin/setup';
  const disabled = await build({ ...config, setupToken: undefined });
  apps.push(disabled);
  assert.equal((await disabled.inject(path)).statusCode, 503);
  const first = await build(config);
  apps.push(first);
  const second = await build(config);
  apps.push(second);
  const check = await first.inject({ url: path, headers: { origin } });
  assert.equal(check.headers['access-control-allow-origin'], origin);
  assert.equal(check.json().available, true);
  const post = (app, step, payload) => app.inject({ method: 'POST', url: path + step, headers: { origin }, payload });
  const { secret, ticket } = (await post(first, '/start', { code: setupToken, email: 'owner@example.org' })).json();
  const result = await post(second, '/finish', { ticket, code: generateSync({ secret }) });
  assert.equal(result.statusCode, 200);
  assert.equal((await first.inject(path)).statusCode, 404);
  await first.db.prepare('UPDATE users SET local_shell=1').run();
  const cookies = { kst: result.cookies[0].value };
  const me = await first.inject({ url: '/api/me', cookies });
  assert.equal(me.json().localShell, false);
  assert.equal(require.cache[require.resolve('node-pty')], undefined);
});

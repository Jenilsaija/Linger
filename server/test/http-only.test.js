import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSync } from 'otplib';
import { build } from '../src/server.js';

delete process.env.DATABASE_URL;
delete process.env.KESTREL_DATABASE_URL;
const origin = 'https://example.org';
const setupToken = randomBytes(24).toString('hex');
const options = { origin, setupToken, masterKey: randomBytes(32).toString('base64') };

test('HTTP-only setup works across instances without loading terminal or static plugins', async t => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const dir = mkdtempSync(join(tmpdir(), 'linger-http-'));
  const config = { ...options, dbPath: join(dir, 'http.db'),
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
  for (const name of ['node-pty', '@fastify/static']) {
    assert.equal(require.cache[require.resolve(name)], undefined, name + ' loaded by HTTP-only API');
  }
});

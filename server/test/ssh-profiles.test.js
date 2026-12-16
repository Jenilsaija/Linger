import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, openSync, closeSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../src/server.js';
import { sha256, makeVault } from '../src/db.js';

delete process.env.DATABASE_URL;
delete process.env.KESTREL_DATABASE_URL;

test('HTTP-only hosts persist across instances and keys work in OpenSSH', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'linger-hosts-'));
  const origin = 'https://example.org';
  const options = { origin, httpOnly: true, dbPath: join(dir, 'db'), masterKey: randomBytes(32).toString('base64') };
  const first = await build(options);
  const second = await build(options);
  t.after(async () => { await first.close(); await second.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const id of ['owner', 'other']) {
    await first.db.prepare('INSERT INTO users(id,email,totp_enc,created_at) VALUES(?,?,?,?)').run(id, id+'@example.org', 'unused', Date.now());
    await first.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(id), id, Date.now(), Date.now()+60000, '');
  }
  const url = '/api/ssh/profiles';
  const cookies = { kst: 'owner' };
  const post = (url, payload) => first.inject({ method: 'POST', headers: { origin }, cookies, url, payload });
  assert.equal((await first.inject(url)).statusCode, 401);
  const result = await post(url, { name: 'Test VPS', username: 'ubuntu', host: '8.8.8.8', keyMode: 'generate' });
  assert.equal(result.statusCode, 200, result.body);
  const saved = result.json();
  assert.equal(saved.key_enc, undefined);
  assert.equal(saved.hasKey, true);
  const data = (await second.inject({ url, cookies })).json();
  assert.equal(data.canConnect, true);
  assert.equal(data.serverless, true);
  assert.deepEqual(data.profiles, [saved]);
  assert.deepEqual((await second.inject({ url, cookies: { kst: 'other' } })).json().profiles, []);
  const { key_enc } = first.db.prepare('SELECT key_enc FROM ssh_profiles').get();
  const file = join(dir, 'key');
  writeFileSync(file, makeVault(options.masterKey).open(key_enc), { mode: 0o600 });
  const output = openSync(file + '.pub', 'w');
  try { execFileSync('ssh-keygen', ['-y', '-f', file], { stdio: ['ignore', output, 'inherit'] }); }
  finally { closeSync(output); }
  assert.equal(readFileSync(file + '.pub', 'utf8').trim(), saved.pub);
  const pane = (await post('/api/ssh/connect', { id: saved.id })).json();
  assert.equal(pane.profile, saved.id);
  assert.deepEqual((await second.inject({ url: '/api/panes', cookies })).json(), [pane]);
  assert.deepEqual((await second.inject({ url: '/api/panes', cookies: { kst: 'other' } })).json(), []);
  assert.equal((await second.inject({ url: '/api/panes/' + pane.id, cookies, method: 'DELETE', headers: { origin } })).json().ok, true);
  assert.equal((await post(url + '/' + saved.id + '/delete', {})).json().ok, true);
});

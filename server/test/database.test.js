import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { generateSync } from 'otplib';
import { build } from '../src/server.js';

delete process.env.DATABASE_URL;
delete process.env.KESTREL_DATABASE_URL;
for (const backend of ['SQLite', 'PostgreSQL']) {
  test(backend + ' signup, sessions and rollback', { skip: backend === 'PostgreSQL' && !process.env.TEST_DATABASE_URL }, async t => {
    if (backend === 'PostgreSQL') process.env.KESTREL_DATABASE_URL = process.env.TEST_DATABASE_URL;
    const origin = 'https://example.org';
    const app = await build({ origin, masterKey: randomBytes(32).toString('base64'), dbPath: ':memory:' });
    t.after(() => app.close());
    const email = randomUUID() + '@example.org';
    const invite = await app.createInvite(email);
    const post = (url, payload) => app.inject({ method: 'POST', url, headers: { origin }, payload });
    const { secret } = (await post('/api/signup/start', { invite })).json();
    const result = await post('/api/signup/finish', { invite, secret, code: generateSync({ secret }) });
    assert.equal(result.statusCode, 200, result.body);
    const cookies = { kst: result.cookies[0].value };
    assert.equal((await app.inject({ url: '/api/me', cookies })).json().email, email);
    assert.equal((await post('/api/signup/start', { invite })).statusCode, 400);
    const insert = ['INSERT INTO challenges VALUES(?,?,?)', email, 'test', Date.now()];
    await assert.rejects(async () => app.db.batch([insert, insert]));
    assert.equal((await app.db.prepare('SELECT count(*) n FROM challenges WHERE key=?').get(email)).n, 0);
    const user = await app.db.prepare('SELECT id, created_at FROM users WHERE email=?').get(email);
    assert.equal(typeof user.created_at, 'number');
    assert.equal((await app.db.prepare('DELETE FROM users WHERE id=?').run(user.id)).changes, 1);
    assert.equal((await app.inject({ url: '/api/me', cookies })).statusCode, 401);
  });
}

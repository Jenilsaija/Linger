import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import * as entry from '../api/linger.mjs';
const handler = entry.default;

test('Vercel entry points serve concurrent setup checks without listening', async () => {
  process.env.VERCEL = '1';
  process.env.KESTREL_ORIGIN = 'https://example.org';
  process.env.KESTREL_MASTER_KEY = randomBytes(32).toString('base64');
  process.env.KESTREL_SETUP_TOKEN = randomBytes(32).toString('hex');
  process.env.KESTREL_DB = ':memory:';
  delete process.env.DATABASE_URL;
  delete process.env.KESTREL_DATABASE_URL;
  assert.equal(typeof handler, 'function');
  assert.deepEqual(Object.keys(entry), ['default']);
  await assert.rejects(handler({}, {}), /PostgreSQL/);
  delete process.env.VERCEL;
  async function check() {
    const req = new IncomingMessage(new Socket());
    req.method = 'GET';
    req.url = '/api/admin/setup';
    req.headers.host = 'example.org';
    const res = new ServerResponse(req);
    const body = await new Promise((resolve, reject) => {
      res.end = resolve;
      handler(req, res).catch(reject);
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(body), { available: true });
  }
  await Promise.all([check(), check()]);
});

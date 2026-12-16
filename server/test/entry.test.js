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

test('terminal function forwards rewritten WebSocket upgrades and rejects unauthenticated access', { timeout: 5000 }, async () => {
  const { default: terminal } = await import('../api/terminal.mjs');
  const { duplexPair } = await import('node:stream');
  const { randomUUID } = await import('node:crypto');
  const [socket, browser] = duplexPair();
  const id = randomUUID();
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = '/api/terminal?pane=' + id;
  req.httpVersion = '1.1';
  req.headers = {
    connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13',
    'sec-websocket-key': randomBytes(16).toString('base64'),
    host: 'example.org', origin: process.env.KESTREL_ORIGIN,
  };
  const result = new Promise(resolve => {
    let data = Buffer.alloc(0);
    browser.on('data', chunk => {
      data = Buffer.concat([data, chunk]);
      const end = data.indexOf('\r\n\r\n');
      if (end !== -1 && data.length >= end + 8) resolve(data);
    });
  });
  terminal.emit('upgrade', req, socket, Buffer.alloc(0));
  const reply = await result;
  assert.equal(req.url, '/ws/' + id);
  assert.match(reply.toString(), /^HTTP\/1.1 101 /);
  assert.equal(reply.readUInt16BE(reply.indexOf('\r\n\r\n') + 6), 4401);
  browser.destroy();
  socket.destroy();
});

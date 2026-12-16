import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { openDb, makeVault } from '../src/db.js';
import { attachSession, reserveSession } from '../src/ssh-stream.js';

class Socket extends EventEmitter {
  readyState = 1;
  messages = [];
  send(message) { this.messages.push(JSON.parse(message)); if (this.messages.at(-1).t === 'ssh-auth') this.emit('challenge', this.messages.at(-1)); }
  close(code) { this.code = code; this.readyState = 3; this.emit('close'); }
  input(d) { this.emit('message', JSON.stringify({ t: 'in', d })); }
}
class Client extends EventEmitter {
  connect(options) {
    this.options = options;
    options.hostVerifier('fingerprint', ok => {
      if (!ok) return this.emit('error', new Error('key mismatch'));
      options.authHandler(null, null, method => {
        assert.equal(method, 'none');
        options.authHandler(['password'], false, credentials => {
          this.credentials = credentials;
          this.emit('ready');
        });
      });
    });
  }
  exec(cmd, opts, done) {
    this.cmd = cmd;
    this.channel = Object.assign(new EventEmitter(), {
      setEncoding() {}, writable: true, write: d => { this.data = d; },
      setWindow: (rows, cols) => { this.size = [cols, rows]; },
    });
    done(null, this.channel);
    this.emit('opened');
  }
  destroy() { this.destroyed = true; }
}

async function fixture(t) {
  const db = await openDb(':memory:', '');
  t.after(() => db.close());
  const auth = { user_id: 'u', th: 'h', plan: 'free' };
  db.exec(`INSERT INTO users(id,email,totp_enc,created_at) VALUES('u','a@example.org','-',0);
    INSERT INTO sessions VALUES('h','u',0,9999999999999,'');
    INSERT INTO ssh_profiles(id,user_id,name,host,username,remote,created_at)
    VALUES('p','u','Demo','example.org','demo','tmux',0)`);
  const profile = db.prepare('SELECT * FROM ssh_profiles').get();
  const pane = await reserveSession(db, auth, profile, 1);
  assert.equal(await reserveSession(db, auth, profile, 1), null);
  const socket = new Socket();
  t.after(() => socket.close());
  const deps = { db, vault: makeVault(randomBytes(32).toString('base64')), audit: async () => {}, resolve: async () => '127.0.0.1' };
  return { db, auth, pane, socket, deps };
}

test('stream checks owner and session, verifies host, forwards resize and output', async t => {
  const { db, auth, pane, socket, deps } = await fixture(t);
  const denied = new Socket();
  await attachSession(denied, pane.id, { ...auth, th: 'other' }, deps);
  assert.equal(denied.code, 4404);
  const client = new Client();
  const ready = once(client, 'opened');
  await attachSession(socket, pane.id, auth, { ...deps, clientFactory: () => client });
  const [challenge] = await once(socket, 'challenge');
  socket.input('ignored\r');
  socket.emit('message', JSON.stringify({ t: 'ssh-auth', id: 'stale', answers: ['ignored'] }));
  assert.equal(client.credentials, undefined);
  socket.emit('message', JSON.stringify({ t: 'ssh-auth', id: challenge.id, answers: ['demo-password'] }));
  await ready;
  assert.equal(client.credentials.password, 'demo-password');
  assert.equal(client.cmd, 'tmux new-session -A -s linger');
  socket.emit('message', JSON.stringify({ t: 'resize', cols: 120, rows: 30 }));
  assert.deepEqual(client.size, [120, 30]);
  socket.input('text');
  assert.equal(client.data, 'text');
  client.channel.emit('data', 'output');
  assert.equal(socket.messages.at(-1).d, 'output');
  assert(!JSON.stringify(socket.messages).includes('demo-password'));
  assert.equal(db.prepare('SELECT fingerprint FROM ssh_host_keys').get().fingerprint, 'fingerprint');
  client.channel.emit('close', 0);
  assert(client.destroyed);
  assert.equal(db.prepare('SELECT count(*) n FROM ssh_sessions').get().n, 0);
});

test('host key changes stop authentication', async t => {
  const { db, auth, pane, socket, deps } = await fixture(t);
  db.exec("INSERT INTO ssh_host_keys VALUES('u','example.org',22,'old')");
  const client = new Client();
  await attachSession(socket, pane.id, auth, { ...deps, clientFactory: () => client });
  const ended = once(socket, 'close');
  socket.input('test\r');
  await ended;
  assert.equal(client.channel, undefined);
  assert(socket.messages.some(m => m.d?.includes('IDENTIFICATION HAS CHANGED')));
});

test('real ssh2 client authenticates and opens a PTY against a loopback SSH fixture', { timeout: 12000 }, async t => {
  let ssh2;
  try { ssh2 = (await import('ssh2')).default; }
  catch (error) {
    if (process.env.CI || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return t.skip('Install server dependencies to run the loopback test');
  }
  const { generateSshKey } = await import('../src/ssh-key.js');
  const { db, auth, pane, socket, deps } = await fixture(t);
  const key = await generateSshKey('fixture');
  const server = new ssh2.Server({ hostKeys: [key.priv] }, client => {
    client.on('authentication', ctx => {
      if (ctx.method === 'password' && ctx.username === 'demo' && ctx.password === 'test') ctx.accept();
      else ctx.reject(['password']);
    });
    client.on('ready', () => client.on('session', accept => {
      const session = accept();
      session.on('pty', ok => ok());
      session.on('shell', ok => {
        const channel = ok();
        channel.write('fixture ready');
        channel.exit(0);
        channel.end();
      });
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  db.prepare("UPDATE ssh_profiles SET remote='none',port=?").run(server.address().port);
  await attachSession(socket, pane.id, auth, deps);
  const ended = once(socket, 'close');
  const [challenge] = await once(socket, 'challenge');
  socket.emit('message', JSON.stringify({ t: 'ssh-auth', id: challenge.id, answers: ['test'] }));
  await ended;
  assert(socket.messages.some(m => m.d?.includes('fixture ready')));
});

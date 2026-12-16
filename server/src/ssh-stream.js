import { sshAuth } from './ssh-auth.js';
import { randomUUID } from 'node:crypto';
import { validSize } from './pty-manager.js';
import { PLANS } from './sandbox.js';

const grace = 120000;
const info = (id, profile, label) => ({ id, profile, label, kind: 'ssh', streamed: true });

// The HTTP request and WebSocket can land on different function instances.
// Reserve a numbered slot atomically and bind it to the issuing login.
export async function reserveSession(db, auth, profile, max) {
  const id = randomUUID();
  await db.prepare('DELETE FROM ssh_sessions WHERE user_id=? AND expires_at<=?').run(auth.user_id, Date.now());
  for (let slot = 0; slot < max; slot++) {
    const r = await db.prepare(`INSERT INTO ssh_sessions(id,user_id,profile,session_hash,expires_at,slot)
      VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,slot) DO NOTHING`)
      .run(id, auth.user_id, profile.id, auth.th, Date.now() + grace, slot);
    if (r.changes) return info(id, profile.id, profile.name);
  }
  return null;
}

export async function listSessions(db, auth) {
  const rows = await db.prepare(`SELECT s.id,s.profile,p.name FROM ssh_sessions s
    JOIN ssh_profiles p ON p.id=s.profile AND p.user_id=s.user_id
    WHERE s.session_hash=? AND s.user_id=? AND s.expires_at>? ORDER BY s.slot`).all(auth.th, auth.user_id, Date.now());
  return rows.map(r => info(r.id, r.profile, r.name));
}

export async function closeSession(db, auth, id) {
  return (await db.prepare('DELETE FROM ssh_sessions WHERE id=? AND user_id=? AND session_hash=?')
    .run(id, auth.user_id, auth.th)).changes > 0;
}

async function pinHost(db, profile, fingerprint) {
  const target = [profile.user_id, profile.host, profile.port];
  await db.prepare('INSERT INTO ssh_host_keys(user_id,host,port,fingerprint) VALUES(?,?,?,?) ON CONFLICT DO NOTHING')
    .run(...target, fingerprint);
  const saved = await db.prepare('SELECT fingerprint FROM ssh_host_keys WHERE user_id=? AND host=? AND port=?').get(...target);
  return saved?.fingerprint === fingerprint;
}

async function makeClient() {
  const { default: ssh2 } = await import('ssh2');
  return new ssh2.Client();
}

export async function attachSession(socket, id, auth, { db, vault, audit, resolve, clientFactory = makeClient }) {
  const lease = randomUUID();
  let conn, stream, timer, deadline, closed = false, claimed = false, mismatch = false;
  let cols = 80, rows = 24, pending = null;
  const send = message => {
    if (socket.readyState === 1) socket.send(JSON.stringify(message));
  };
  const output = d => send({ t: 'out', pane: id, d });
  function cleanup() {
    closed = true;
    clearInterval(timer);
    clearTimeout(deadline);
    pending = null;
    conn?.destroy();
  }
  function finish(message, code = 1) {
    if (closed) return;
    if (message) output('\r\n' + message + '\r\n');
    send({ t: 'exit', exitCode: code, reason: message });
    cleanup();
    socket.close(1000);
    if (claimed) db.prepare('DELETE FROM ssh_sessions WHERE id=? AND lease=?').run(id, lease).catch?.(() => {});
  }
  if (socket.readyState !== 1) return;
  socket.once('close', () => { if (!closed) cleanup(); });
  try {
    const profile = await db.prepare(`SELECT p.* FROM ssh_sessions s JOIN ssh_profiles p
      ON p.id=s.profile AND p.user_id=s.user_id WHERE s.id=? AND s.session_hash=? AND s.user_id=? AND s.expires_at>?`)
      .get(id, auth.th, auth.user_id, Date.now());
    if (!profile || profile.via) return socket.close(4404);
    const recent = await db.prepare("SELECT count(*) AS n FROM audit WHERE user_id=? AND event='ssh_connect' AND ts>?")
      .get(auth.user_id, Date.now() - 3600000);
    if (recent.n >= (PLANS[auth.plan] || PLANS.free).sshPerHour) return finish('Hourly SSH connection limit reached.');
    const claim = await db.prepare('UPDATE ssh_sessions SET lease=? WHERE id=? AND session_hash=?').run(lease, id, auth.th);
    if (!claim.changes || closed) return socket.close(4404);
    claimed = true;
    send({ t: 'snapshot', pane: id, d: 'Connecting…\r\n', cols, rows });
    const ip = await resolve(profile.host);
    await audit(auth.user_id, 'ssh_connect', profile.id);
    if (closed) return;
    conn = await clientFactory();
    if (closed) return conn.destroy();
    // Refresh only while this socket still owns the pane and login.
    timer = setInterval(async () => {
      try {
        const now = Date.now();
        const r = await db.prepare(`UPDATE ssh_sessions SET expires_at=? WHERE id=? AND lease=?
          AND EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
          WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0)`).run(now + grace, id, lease, auth.th, now);
        if (!r.changes) finish('Session closed.');
      } catch { finish('Session verification failed.'); }
    }, 15000);
    deadline = setTimeout(() => finish('SSH sign-in timed out.'), 90000);
    const login = sshAuth(profile, (labels, respond) => {
      if (closed) return;
      if (pending || labels.length > 5) return finish('Unsupported SSH sign-in challenge.');
      pending = { id: randomUUID(), count: labels.length, respond };
      send({ t: 'ssh-auth', id: pending.id, labels, username: profile.username, host: profile.host, port: profile.port });
    });
    conn.on('error', err => finish(mismatch ? 'REMOTE HOST IDENTIFICATION HAS CHANGED!' :
      err.level === 'client-authentication' ? login.failure() : 'SSH connection failed. Check the address, port and server availability.'));
    conn.on('close', () => finish('SSH connection closed.'));
    conn.once('ready', () => {
      const pty = { term: 'xterm-256color', cols, rows };
      const opened = (error, channel) => {
        if (error) return finish('Could not open the remote terminal.');
        clearTimeout(deadline);
        stream = channel;
        const forward = data => {
          if (socket.bufferedAmount > 4194304) return finish('Terminal output exceeded the connection buffer.');
          output(data);
        };
        channel.setEncoding('utf8');
        channel.on('data', forward);
        channel.stderr?.setEncoding('utf8').on('data', forward);
        channel.on('error', () => finish('SSH channel failed.'));
        channel.once('close', code => finish('', code ?? 0));
      };
      if (profile.remote === 'tmux') conn.exec('tmux new-session -A -s linger', { pty }, opened);
      else if (profile.remote === 'screen') conn.exec('screen -dR linger', { pty }, opened);
      else conn.shell(pty, opened);
    });
    function connect(credentials) {
      conn.connect({
        host: ip, port: profile.port, username: profile.username, ...credentials,
        authHandler: login.handler, readyTimeout: 90000, keepaliveInterval: 15000, hostHash: 'sha256',
        hostVerifier(hash, done) {
          pinHost(db, profile, hash).then(ok => { mismatch = !ok; done(ok); }, () => done(false));
        },
      });
    }
    socket.on('message', raw => {
      if (closed) return;
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m?.t === 'resize' && validSize(m)) {
        cols = m.cols; rows = m.rows;
        stream?.setWindow(rows, cols, 0, 0);
        send({ t: 'size', cols, rows });
      }
      if (pending) {
        if (m?.t !== 'ssh-auth' || m.id !== pending.id) return;
        if (m.cancel) return finish('SSH sign-in cancelled.');
        if (!Array.isArray(m.answers) || m.answers.length !== pending.count ||
            m.answers.some(v => typeof v !== 'string' || v.length > 4096 || /[\r\n\0]/.test(v)))
          return finish('Invalid SSH sign-in response.');
        const { respond } = pending;
        pending = null;
        try { respond(m.answers); } catch { finish('Could not complete SSH sign-in.'); }
        return;
      }
      if (m?.t !== 'in' || typeof m.d !== 'string' || m.d.length > 65536) return;
      if (stream?.writable) {
        if (stream.writableLength > 1048576) return finish('Terminal input buffer full.');
        stream.write(m.d);
      }
    });
    // Re-send size negotiation after the asynchronous setup above.
    send({ t: 'snapshot', pane: id, d: '', cols, rows });
    connect(profile.key_enc ? { privateKey: vault.open(profile.key_enc) } : {});
  } catch { finish('Could not start SSH. Check the host and API configuration.'); }
}

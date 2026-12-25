// Notifications for the phone apps: a background session rings the bell or ends while nobody is watching it.
// They say which session, never what is on its screen, because they pass through Google's or Apple's servers.
// Off unless the operator adds keys: KESTREL_FCM_FILE (Android) and KESTREL_APNS_* (iPhone, iPad).
import { readFileSync } from 'node:fs';
import { createSign, createPrivateKey, sign } from 'node:crypto';
import http2 from 'node:http2';

const APP_ID = 'app.linger.terminal', QUIET_MS = 60e3;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export function makePush(app, { db, authed, panes, fcmFile = '', apnsKeyFile = '', apnsKeyId = '', apnsTeamId = '', apnsHost = 'https://api.push.apple.com', fetch = globalThis.fetch, senders, every = 4000 }) {
  const fcm = fcmFile ? JSON.parse(readFileSync(fcmFile, 'utf8')) : null; const apnsKey = apnsKeyFile ? createPrivateKey(readFileSync(apnsKeyFile)) : null;
  let access = null, jwt = null;
  // Each sender resolves to 'gone' when the token is no longer valid.
  const send = senders || {
    ...(fcm ? { fcm: async (token, n) => {
      if (!access || access.exp < Date.now()) { const t = Math.floor(Date.now() / 1000); const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: fcm.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 })}`;
        const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${createSign('RSA-SHA256').update(body).sign(fcm.private_key, 'base64url')}` }), signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error('google sign-in ' + r.status); access = { token: (await r.json()).access_token, exp: Date.now() + 50 * 60e3 }; }
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${fcm.project_id}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + access.token, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ message: { token, notification: { title: n.title, body: n.body }, data: { pane: n.pane }, android: { priority: 'high', collapse_key: n.pane, notification: { tag: n.pane } } } }) });
      if (r.status === 404) return 'gone'; if (!r.ok) throw new Error('fcm ' + r.status);
    } } : {}),
    ...(apnsKey && apnsKeyId && apnsTeamId ? { apns: (token, n) => new Promise((res, rej) => {
      if (!jwt || jwt.exp < Date.now()) { const body = `${b64({ alg: 'ES256', kid: apnsKeyId })}.${b64({ iss: apnsTeamId, iat: Math.floor(Date.now() / 1000) })}`; jwt = { token: `${body}.${sign('sha256', Buffer.from(body), { key: apnsKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`, exp: Date.now() + 40 * 60e3 }; }
      const c = http2.connect(apnsHost); c.on('error', rej); c.setTimeout(10000, () => { c.destroy(); rej(new Error('apns timeout')); });
      const r = c.request({ ':method': 'POST', ':path': '/3/device/' + token, authorization: 'bearer ' + jwt.token, 'apns-topic': APP_ID, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-collapse-id': n.pane.slice(0, 64) }); let status = 0; r.on('response', (h) => { status = h[':status']; }); r.resume(); r.on('error', rej);
      r.on('end', () => { c.close(); if (status === 410) res('gone'); else if (status === 200) res(); else rej(new Error('apns ' + status)); }); r.end(JSON.stringify({ aps: { alert: { title: n.title, body: n.body }, sound: 'default' }, pane: n.pane }));
    }) } : {}),
  };
  const on = Object.keys(send).length > 0;
  async function notify(userId, n) {
    for (const t of await db.prepare('SELECT p.* FROM push_tokens p JOIN app_devices d ON d.id=p.device_id WHERE d.user_id=? AND d.expires_at>?').all(userId, Date.now())) {
      try { if (send[t.kind] && await send[t.kind](t.token, n) === 'gone') await db.prepare('DELETE FROM push_tokens WHERE device_id=? AND token=?').run(t.device_id, t.token); } catch (e) { console.error('push not sent:', e.message); }
    }
  }
  if (on) { // follow every session like a silent viewer
    const seen = new Map(); const timer = setInterval(() => {
      for (const [id, w] of seen) if (!panes.panes.has(id)) { seen.delete(id); void w; }
      for (const p of panes.panes.values()) { if (seen.has(p.id) || p.exited) continue; let last = 0;
        const watcher = { send: (m) => {
          const what = m.t === 'exit' ? 'ended' : m.t === 'out' && /\u0007/.test(String(m.d).replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g, '')) ? 'needs your attention' : null; // titles also end with the bell character
          if (!what || [...p.clients].some((c) => c !== watcher) || (m.t !== 'exit' && Date.now() - last < QUIET_MS)) return; last = Date.now();
          notify(p.owner, { title: 'Linger', body: `Session "${String(p.label || 'Terminal').slice(0, 40)}" ${what}.`, pane: p.id }).catch(() => {});
        } }; p.clients.add(watcher); seen.set(p.id, watcher); }
    }, every); timer.unref(); app.addHook('onClose', async () => clearInterval(timer));
  }
  return { on, kinds: Object.keys(send), notify };
}

export function registerPush(app, { db, authed, push }) {
  app.get('/api/app/push', async (req, rep) => { const a = await authed(req); if (!a?.device_id) return rep.code(401).send({ error: 'only for apps' }); return { on: push.kinds.includes(a.platform === 'ios' ? 'apns' : 'fcm') }; });
  app.post('/api/app/push', async (req, rep) => { const a = await authed(req); if (!a?.device_id) return rep.code(401).send({ error: 'only for apps' }); const { token } = req.body || {}; const kind = a.platform === 'ios' ? 'apns' : 'fcm';
    if (token === null) { await db.prepare('DELETE FROM push_tokens WHERE device_id=?').run(a.device_id); return { ok: true }; }
    if (!push.kinds.includes(kind)) return rep.code(409).send({ error: 'this server does not send notifications' }); if (typeof token !== 'string' || !(kind === 'apns' ? /^[0-9a-f]{32,200}$/i : /^[\w:.-]{32,4096}$/).test(token)) return rep.code(400).send({ error: 'bad token' });
    await db.prepare('INSERT INTO push_tokens(device_id,kind,token,created_at) VALUES(?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET kind=excluded.kind, token=excluded.token').run(a.device_id, kind, token, Date.now()); return { ok: true }; });
}

import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { generateSecret, generateURI, verifySync } from 'otplib';
import { openDb, makeVault, sha256 } from './db.js';
import { PaneManager } from './pty-manager.js';
import fastifyStatic from '@fastify/static';
import { registerExtra } from './routes-extra.js';
import { registerSsh } from './ssh.js';
import { registerFeatures } from './features.js';
import { registerContact } from './contact.js';
import { applySize, validSize } from './pty-manager.js';
import { makeHub, registerAgents } from './agents.js';
import { PLANS } from './sandbox.js';
import argon2 from 'argon2';

const now = () => Date.now();
const SESSION_MS = 12 * 3600e3;

export async function build({ dbPath, masterKey, origin, appName = 'Linger', spawnFor, staticDir, ssh, localShellDefault = false, allowLocalShell = false, contactWebhook = '', paneManager, cookieDomain = '' }) {
  // Hard switch: with allowLocalShell=false NOBODY (admins included) can open a shell on the Linger host; only SSH panes exist.
  const canLocal = (a) => allowLocalShell && !!a.local_shell;
  const db = openDb(dbPath), vault = makeVault(masterKey), panes = paneManager || new PaneManager();
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: true });
  await app.register(cookie); await app.register(websocket, { options: { maxPayload: 1 << 20 } });
  // Split hosting (site on Vercel, API on its own host): the session cookie must be valid for both hosts, and clearing it must use the same domain.
  if (cookieDomain) app.addHook('onRequest', async (req, rep) => {
    // Browsers on the site's own origin (e.g. on Vercel) may call this API with cookies. No other origin gets CORS headers.
    if (req.headers.origin === origin) rep.headers({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' });
    if (req.method === 'OPTIONS') { if (req.headers.origin !== origin) return rep.code(403).send(); return rep.code(204).headers({ 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '600' }).send(); }
  });
  if (cookieDomain) app.addHook('onRequest', async (req, rep) => { const orig = rep.clearCookie.bind(rep); rep.clearCookie = (name, o = {}) => orig(name, { ...o, domain: cookieDomain }); });
  const audit = (user_id, event, detail = '') => db.prepare('INSERT INTO audit(ts,user_id,event,detail) VALUES(?,?,?,?)').run(now(), user_id, event, detail);

  app.addHook('onSend', async (req, rep) => {
    rep.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    rep.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
    rep.header('X-Content-Type-Options', 'nosniff'); rep.header('Referrer-Policy', 'no-referrer'); if (!rep.getHeader('Cache-Control')) rep.header('Cache-Control', 'no-store'); // API answers stay no-store; static files set their own policy
  });
  // CSRF defence for state-changing calls: require same Origin + JSON content type.
  app.addHook('preHandler', async (req, rep) => {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      if (req.headers.origin !== origin) return rep.code(403).send({ error: 'bad origin' });
    }
  });
  const throttled = (key) => { const r = db.prepare('SELECT n,until FROM login_fail WHERE key=?').get(key); return r && r.until > now() && r.n >= 5; };
  const fail = (key) => db.prepare(`INSERT INTO login_fail(key,n,until) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=n+1, until=?`).run(key, now() + 15 * 60e3, now() + 15 * 60e3);
  const clearFail = (key) => db.prepare('DELETE FROM login_fail WHERE key=?').run(key);

  function newSession(user_id, ua, rep) {
    const tok = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(tok), user_id, now(), now() + SESSION_MS, (ua || '').slice(0, 200));
    rep.setCookie('kst', tok, { httpOnly: true, secure: origin.startsWith('https'), sameSite: 'strict', path: '/', maxAge: SESSION_MS / 1000, ...(cookieDomain ? { domain: cookieDomain } : {}) });
  }
  function authed(req) {
    const t = req.cookies?.kst; if (!t) return null;
    const s = db.prepare('SELECT s.user_id, s.expires_at, u.role, u.disabled, u.email, u.plan, u.local_shell FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').get(sha256(t));
    return s && s.expires_at > now() && !s.disabled ? { ...s, th: sha256(t) } : null;
  }

  // --- invite-only signup: step 1 verify invite & get TOTP secret, step 2 confirm code
  app.post('/api/signup/start', async (req, rep) => {
    const { invite } = req.body || {}; const inv = typeof invite === 'string' && db.prepare('SELECT * FROM invites WHERE token_hash=? AND used=0 AND expires_at>?').get(sha256(invite), now());
    if (!inv) return rep.code(400).send({ error: 'invalid invite' });
    const secret = generateSecret();
    return { secret, uri: generateURI({ issuer: appName, label: inv.email, secret }), email: inv.email };
  });
  app.post('/api/signup/finish', async (req, rep) => {
    const { invite, secret, code } = req.body || {};
    const inv = typeof invite === 'string' && db.prepare('SELECT * FROM invites WHERE token_hash=? AND used=0 AND expires_at>?').get(sha256(invite), now());
    if (!inv || typeof secret !== 'string' || !verifySync({ token: String(code), secret }).valid) return rep.code(400).send({ error: 'invalid' });
    const id = randomUUID();
    db.transaction(() => {
      db.prepare('INSERT INTO users(id,email,totp_enc,role,created_at,local_shell) VALUES(?,?,?,?,?,?)').run(id, inv.email, vault.seal(secret), 'user', now(), localShellDefault ? 1 : 0);
      db.prepare('UPDATE invites SET used=1 WHERE token_hash=?').run(inv.token_hash);
    })();
    audit(id, 'signup'); newSession(id, req.headers['user-agent'], rep); return { ok: true };
  });
  app.post('/api/login', async (req, rep) => {
    const { email, code, password } = req.body || {}; const key = `${req.ip}|${String(email).toLowerCase()}`;
    if (throttled(key)) return rep.code(429).send({ error: 'too many attempts' });
    const u = db.prepare('SELECT * FROM users WHERE email=? AND disabled=0').get(String(email).toLowerCase());
    const totpOk = u && verifySync({ token: String(code), secret: vault.open(u.totp_enc) }).valid;
    const pwOk = !u?.password_hash || (typeof password === 'string' && password.length <= 200 && await argon2.verify(u.password_hash, password).catch(() => false));
    const ok = totpOk && pwOk;
    if (!ok) { fail(key); audit(u?.id ?? null, 'login_fail', req.ip); return rep.code(401).send({ error: 'invalid credentials' }); }
    clearFail(key); audit(u.id, 'login', req.ip); newSession(u.id, req.headers['user-agent'], rep); return { ok: true };
  });
  app.post('/api/logout', async (req, rep) => { const t = req.cookies?.kst; if (t) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(t)); rep.clearCookie('kst', { path: '/' }); return { ok: true }; });
  app.get('/api/me', async (req, rep) => { const a = authed(req); return a ? { email: a.email, role: a.role, plan: a.plan, localShell: canLocal(a) } : rep.code(401).send({ error: 'unauthenticated' }); });

  app.get('/api/panes', async (req, rep) => { const a = authed(req); return a ? panes.list(a.user_id) : rep.code(401).send({}); });
  app.post('/api/panes', async (req, rep) => {
    const a = authed(req); if (!a) return rep.code(401).send({});
    if (!canLocal(a)) { audit(a.user_id, 'local_shell_denied'); return rep.code(403).send({ error: 'Local shells are disabled for your account. Connect to one of your SSH hosts instead.' }); }
    try { const p = panes.create({ kind: 'local', owner: a.user_id, label: String(req.body?.label || '').slice(0, 60), ...spawnFor(a) }); audit(a.user_id, 'pane_open', p.id); return p.info(); }
    catch (e) { return rep.code(429).send({ error: e.message }); }
  });
  app.delete('/api/panes/:id', async (req, rep) => { const a = authed(req); if (!a) return rep.code(401).send({}); const ok = panes.close(req.params.id, a.user_id); if (ok) audit(a.user_id, 'pane_close', req.params.id); return { ok }; });

  // --- WebSocket: attach to a pane (snapshot first, then live), input & resize.
  app.get('/ws/:id', { websocket: true }, (socket, req) => {
    if (req.headers.origin !== origin) return socket.close(4403, 'bad origin');
    const a = authed(req); if (!a) return socket.close(4401, 'unauthenticated');
    const p = panes.get(req.params.id, a.user_id); if (!p) return socket.close(4404, 'no such pane');
    const client = { send: (m) => socket.readyState === 1 && socket.send(JSON.stringify(m)), size: null, at: 0 };
    client.send({ t: 'snapshot', pane: p.id, d: p.snapshot(), cols: p.cols, rows: p.rows, exited: p.exited });
    p.clients.add(client);
    // The device being used owns the terminal size; see applySize in pty-manager.js.
    const claim = () => { client.at = Date.now(); p.active = client; if (client.size) applySize(p, client.size.cols, client.size.rows); };
    socket.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'in' && typeof m.d === 'string' && m.d.length <= 65536) { client.lastIn = Date.now(); if (p.active !== client) claim(); p.write(m.d); }
      else if (m.t === 'resize' && validSize(m)) { client.size = { cols: m.cols, rows: m.rows }; if (!p.active || p.active === client) claim(); }
      else if (m.t === 'sync') client.send({ t: 'snapshot', pane: p.id, d: p.snapshot(), cols: p.cols, rows: p.rows, exited: p.exited, sync: true }); // a device that shows its own re-wrapped view asks for a fresh copy of the real screen
      else if (m.t === 'focus') {
        // "I'm here" only wins if the other device hasn't been typed on lately; an explicit tap or keystroke always wins.
        const cur = p.active;
        if (m.hard === true || !cur || cur === client || Date.now() - (cur.lastIn || 0) > 20000) claim();
        else client.send({ t: 'size', pane: p.id, cols: p.cols, rows: p.rows });
      }
    });
    socket.on('close', () => {
      p.clients.delete(client);
      if (p.active === client) { p.active = null; const next = [...p.clients].filter((c) => c.size).sort((a, b) => b.at - a.at)[0]; if (next) { p.active = next; applySize(p, next.size.cols, next.size.rows); } }
    });
  });

  registerExtra(app, { db, authed, audit, newSession, origin, panes, appName, allowLocalShell, vault, throttled, fail, clearFail, verifyTotp: (token, secret) => verifySync({ token: String(token), secret }).valid });
  const hub = makeHub();
  registerAgents(app, { db, authed, audit, throttled, fail, clearFail, hub, limitFor: (a) => (PLANS[a.plan] || PLANS.free).connectors });
  if (ssh) registerSsh(app, { db, authed, audit, vault, panes, hub, ...ssh });
  registerFeatures(app, { db, authed, audit, origin, panes, dataDir: ssh?.dataDir, vault, throttled, fail, clearFail, verifyTotp: (token, secret) => verifySync({ token: String(token), secret }).valid });
  registerContact(app, { db, authed, audit, throttled, fail, webhook: /^https:\/\//.test(contactWebhook) ? contactWebhook : '' });
  if (staticDir) {
    // Caching: hashed build files and versioned icons never change (cache for a year); everything else, including the manifest, service worker and pages, must be re-checked
    // every time so that a new icon or name reaches installed apps instead of a stale cached copy.
    await app.register(fastifyStatic, { root: staticDir, index: false, cacheControl: false, setHeaders: (res, path) => {
      res.header('Cache-Control', /[\\/](assets|icons[\\/]v\d+)[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : /\.(woff2?|png|svg|jpg|webp)$/.test(path) ? 'public, max-age=86400' : 'no-cache');
      if (/manifest\.webmanifest$/.test(path)) res.header('Content-Type', 'application/manifest+json'); } });
    app.get('/app', (req, rep) => rep.sendFile('app.html'));
    for (const [route, file] of [['/', 'index.html'], ['/pricing', 'pricing.html'], ['/install', 'install.html'], ['/docs', 'docs.html'], ['/security', 'security.html'], ['/privacy', 'privacy.html'], ['/admin', 'admin.html'], ['/account', 'account.html'], ['/ssh', 'ssh.html'], ['/snippets', 'snippets.html'], ['/contact', 'contact.html']]
  ) app.get(route, (req, rep) => rep.sendFile(file));
    app.get('/s/:token', (req, rep) => rep.header('X-Robots-Tag', 'noindex, nofollow').sendFile('share.html'));
    app.get('/healthz', async () => ({ ok: true }));
  }
  app.decorate('db', db); app.decorate('panes', panes);
  app.decorate('createInvite', (email, ttlMs = 48 * 3600e3) => { const tok = randomBytes(24).toString('base64url'); db.prepare('INSERT INTO invites VALUES(?,?,?,0)').run(sha256(tok), email.toLowerCase(), now() + ttlMs); return tok; });
  return app;
}

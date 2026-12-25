import { registerSetup } from './setup.js';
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
import { reconcileSize, validSize } from './pty-manager.js';
import { makeHub, registerAgents } from './agents.js';
import { makeDevices, registerDevices, bearer, isAppOrigin } from './devices.js';
import { PLANS } from './sandbox.js';
import argon2 from 'argon2';
import { makePlans } from './plans.js';
import { makeMail } from './mail.js';
import { makeRecovery } from './recovery.js';
import { registerTeams } from './teams.js';
import { startUpkeep } from './upkeep.js';
import { registerRdp } from './rdp.js';
import { makeErrors, registerErrors } from './errors.js';
import { makeHealth, registerHealth } from './health.js';
import { makePush, registerPush } from './push.js';
import { readFileSync } from 'node:fs';
import { API_VERSIONS, MIN_WIRE, TOO_OLD, WIRE, decode, encode, pickWire } from './wire.js';
import { deviceOf, makeUsage, registerUsage } from './usage.js';
import { makeRdpUsage } from './rdp-usage.js';

const now = () => Date.now();
const SESSION_MS = 12 * 3600e3;
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export async function build({ dbPath, setupToken, masterKey, oldMasterKeys = '', adminPasskey = true, rdpLimits = {}, origin, appName = 'Linger', spawnFor, staticDir, ssh, localShellDefault = false, allowLocalShell = false, contactWebhook = '', paneManager, mail: mailOptions, push: pushOptions, health: healthOptions, operator = {} }) {
  // Hard switch: with allowLocalShell=false NOBODY (admins included) can open a shell on the Linger host; only SSH panes exist.
  const canLocal = (a) => allowLocalShell && !!a.local_shell;
  const db = await openDb(dbPath), vault = makeVault(masterKey, oldMasterKeys), panes = paneManager || new PaneManager();
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: true,
    rewriteUrl: (req) => req.url.replace(/^\/api\/v1(?=\/)/, '/api') }); // /api/v1/… and the older /api/… are the same; see wire.js
  await app.register(cookie); await app.register(websocket, { options: { maxPayload: 1 << 20 } });
  const audit = async (user_id, event, detail = '', org_id = null) => await db.prepare('INSERT INTO audit(ts,user_id,event,detail,org_id) VALUES(?,?,?,?,?)').run(now(), user_id, event, detail, org_id);
  const plans = makePlans({ db }), mail = makeMail(mailOptions), recovery = makeRecovery({ db });
  const verifyTotp = (token, secret) => /^\d{6}$/.test(String(token)) && verifySync({ token: String(token), secret }).valid;

  const errors = makeErrors({ db, mail, origin, version: VERSION }); app.decorate('recordError', errors.record);
  app.setErrorHandler(async (e, req, rep) => { const code = e.statusCode >= 400 && e.statusCode < 500 ? e.statusCode : 500; if (code === 500) { console.error(req.method, req.routeOptions?.url, e.message); await errors.record(`${req.method} ${req.routeOptions?.url || 'unknown'}`, e); } return rep.code(code).send({ error: code === 500 ? 'Something went wrong on the server. Please try again.' : e.message }); });

  app.setNotFoundHandler((req, rep) => { const v = /^\/api\/v(\d+)\//.exec(req.url); return rep.code(404).send(v ? { error: 'This Linger server does not offer that API version. Update the server or the app.', apis: API_VERSIONS } : { message: `Route ${req.method}:${req.url} not found`, error: 'Not Found', statusCode: 404 }); });
  // The admin area shows and changes other people's accounts, so an authenticator code alone does not open it: a passkey cannot be phished.
  app.addHook('preHandler', async (req, rep) => { // The matched route, not the address as typed: /api/%61dmin/users reaches the same handler.
    if (!adminPasskey || !/^\/api\/admin\/(?!setup(\/|$))/.test(req.routeOptions?.url || '')) return; const a = await identify(req);
    if (a?.role === 'admin' && !a.passkey) return rep.code(403).send({ error: 'The admin area needs a passkey.', needPasskey: true, hasPasskey: !!await db.prepare('SELECT 1 x FROM passkeys WHERE user_id=?').get(a.user_id) }); });
  app.addHook('onSend', async (req, rep) => {
    rep.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    rep.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss: data:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
    rep.header('X-Content-Type-Options', 'nosniff'); rep.header('Referrer-Policy', 'no-referrer'); if (!rep.getHeader('Cache-Control')) rep.header('Cache-Control', 'no-store'); // API answers stay no-store; static files set their own policy
  });
  // The mobile app's pages come from its own fixed origin. It may call the API with its token; it is never allowed to send cookies.
  app.addHook('onRequest', async (req, rep) => {
    if (!isAppOrigin(req.headers.origin) || !req.url.startsWith('/api/')) return;
    rep.headers({ 'Access-Control-Allow-Origin': req.headers.origin, Vary: 'Origin' });
    if (req.method === 'OPTIONS') return rep.code(204).headers({ 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Max-Age': '600' }).send();
  });
  // CSRF defence for state-changing calls: require same Origin + JSON content type.
  // Apps prove themselves with a token in a header, which another website cannot make a browser send, and their requests ignore cookies.
  app.addHook('preHandler', async (req, rep) => {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      const fromApp = !req.headers.origin || isAppOrigin(req.headers.origin);
      if (fromApp && (req.headers.authorization || req.url.split('?')[0] === '/api/app/login' || req.url.split('?')[0] === '/api/app/passkey/token')) return;
      if (req.headers.origin !== origin) return rep.code(403).send({ error: 'bad origin' });
    }
  });
  const throttled = async (key) => { const r = await db.prepare('SELECT n,until FROM login_fail WHERE key=?').get(key); return r && r.until > now() && r.n >= 5; };
  const fail = async (key) => await db.prepare(`INSERT INTO login_fail(key,n,until) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=login_fail.n+1, until=?`).run(key, now() + 15 * 60e3, now() + 15 * 60e3);
  const clearFail = async (key) => await db.prepare('DELETE FROM login_fail WHERE key=?').run(key);

  const markPasskey = (th) => db.prepare('INSERT INTO passkey_sessions VALUES(?,?) ON CONFLICT(token_hash) DO NOTHING').run(th, now());
  async function newSession(user_id, ua, rep, passkey = false) {
    const tok = randomBytes(32).toString('base64url');
    await db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(tok), user_id, now(), now() + SESSION_MS, (ua || '').slice(0, 200)); if (passkey) await markPasskey(sha256(tok));
    rep.setCookie('kst', tok, { httpOnly: true, secure: origin.startsWith('https'), sameSite: 'strict', path: '/', maxAge: SESSION_MS / 1000 });
  }
  const devices = makeDevices({ db });
  const authed = async (req) => plans.enrich(await identify(req));
  async function identify(req) {
    if (req.headers.authorization) { const tok = bearer(req); return tok ? devices.byToken(tok) : null; } // a request with a token never falls back to the cookie
    const t = req.cookies?.kst; if (!t) return null;
    const s = await db.prepare('SELECT s.user_id, s.expires_at, u.role, u.disabled, u.email, u.plan, u.plan_until, u.local_shell, k.at passkey FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN passkey_sessions k ON k.token_hash=s.token_hash WHERE s.token_hash=?').get(sha256(t));
    return s && s.expires_at > now() && !s.disabled ? { ...s, th: sha256(t) } : null;
  }

  await registerSetup(app, { db, vault, staticDir, setupToken, newSession, throttled, fail });
  // --- invite-only signup: step 1 verify invite & get TOTP secret, step 2 confirm code
  app.post('/api/signup/start', async (req, rep) => {
    const { invite } = req.body || {}; const inv = typeof invite === 'string' && await db.prepare('SELECT * FROM invites WHERE token_hash=? AND used=0 AND expires_at>?').get(sha256(invite), now());
    if (!inv) return rep.code(400).send({ error: 'invalid invite' });
    const secret = generateSecret();
    return { secret, uri: generateURI({ issuer: appName, label: inv.email, secret }), email: inv.email };
  });
  app.post('/api/signup/finish', async (req, rep) => {
    const { invite, secret, code } = req.body || {};
    const inv = typeof invite === 'string' && await db.prepare('SELECT * FROM invites WHERE token_hash=? AND used=0 AND expires_at>?').get(sha256(invite), now());
    if (!inv || typeof secret !== 'string' || !verifyTotp(code, secret)) return rep.code(400).send({ error: 'invalid' });
    const id = randomUUID();
    if (await db.prepare('SELECT 1 FROM users WHERE email=?').get(inv.email)) return rep.code(409).send({ error: 'that email already has an account; sign in instead' });
    await db.batch([
      ['INSERT INTO users(id,email,totp_enc,role,created_at,local_shell) VALUES(?,?,?,?,?,?)', id, inv.email, vault.seal(secret), 'user', now(), localShellDefault ? 1 : 0],
      ['UPDATE invites SET used=1 WHERE token_hash=?', inv.token_hash],
    ]);
    await audit(id, 'signup'); const team = await teams.join({ id, email: inv.email }, invite); await newSession(id, req.headers['user-agent'], rep);
    return { ok: true, team: team?.name || null, recoveryCodes: await recovery.create(id) }; // shown once
  });
  // Checks email + authenticator code (+ password when set). Answers the request itself when it fails.
  async function checkLogin(req, rep) {
    const { email, code, password } = req.body || {}; const key = `${req.ip}|${String(email).toLowerCase()}`;
    if (await throttled(key)) { rep.code(429).send({ error: 'too many attempts' }); return null; }
    const u = await db.prepare('SELECT * FROM users WHERE email=? AND disabled=0').get(String(email).toLowerCase());
        const pwOk = !u?.password_hash || (typeof password === 'string' && password.length <= 200 && await argon2.verify(u.password_hash, password).catch(() => false));
    // The password comes first, so a wrong one never uses up a recovery code.
    const ok = !!u && pwOk && (verifyTotp(code, vault.open(u.totp_enc)) || await usedRecovery(u, code));
    if (!ok) { await fail(key); await audit(u?.id ?? null, 'login_fail', req.ip); rep.code(401).send({ error: 'The email, password or code is not right.' }); return null; }
    await clearFail(key); return u;
  }
  async function usedRecovery(u, code) {
    if (!await recovery.use(u.id, code)) return false; const left = await recovery.left(u.id);
    await audit(u.id, 'recovery_code_used', `${left} left`);
    await mail.send(u.email, 'A recovery code was used on your Linger account', [`Someone used one of your recovery codes. ${left} ${left === 1 ? 'is' : 'are'} left.`, `If this was you, replace your authenticator and make new codes: ${origin}/account`, 'If it was not you, use another recovery code to sign in now, sign out all devices and replace your authenticator.']);
    return true;
  }
  // Every sensitive change asks for the current authenticator code, or one recovery code.
  async function reauth(a, code, rep) {
    const key = 'acct|' + a.user_id;
    if (await throttled(key)) { rep.code(429).send({ error: 'too many attempts, try later' }); return null; }
    const u = await db.prepare('SELECT * FROM users WHERE id=?').get(a.user_id);
    if (!u || !(verifyTotp(code, vault.open(u.totp_enc)) || await usedRecovery(u, code))) { await fail(key); await audit(a.user_id, 'reauth_fail'); rep.code(401).send({ error: 'authenticator code is incorrect' }); return null; }
    await clearFail(key); return u;
  }
  app.post('/api/login', async (req, rep) => { const u = await checkLogin(req, rep); if (!u) return; await audit(u.id, 'login', req.ip); await newSession(u.id, req.headers['user-agent'], rep); return { ok: true }; });
  app.post('/api/logout', async (req, rep) => { const t = req.cookies?.kst; if (t) await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(t)); rep.clearCookie('kst', { path: '/' }); return { ok: true }; });
  app.get('/api/me', async (req, rep) => { const a = await authed(req); return a ? { email: a.email, role: a.role, plan: a.plan, localShell: canLocal(a), team: a.org ? { name: a.org.name, role: a.org.role, active: a.org.active } : null, needPasskey: adminPasskey && a.role === 'admin' && !a.passkey } : rep.code(401).send({ error: 'unauthenticated' }); });

  app.get('/api/panes', async (req, rep) => { const a = await authed(req); return a ? panes.list(a.user_id) : rep.code(401).send({}); });
  app.post('/api/panes', async (req, rep) => {
    const a = await authed(req); if (!a) return rep.code(401).send({});
    if (!canLocal(a)) { await audit(a.user_id, 'local_shell_denied'); return rep.code(403).send({ error: 'Local shells are disabled for your account. Connect to one of your SSH hosts instead.' }); }
    try { const p = panes.create({ kind: 'local', owner: a.user_id, label: String(req.body?.label || '').slice(0, 60), ...spawnFor(a) }); await audit(a.user_id, 'pane_open', p.id); await usage.opened(a.user_id); return p.info(); }
    catch (e) { return rep.code(429).send({ error: e.message }); }
  });
  app.delete('/api/panes/:id', async (req, rep) => { const a = await authed(req); if (!a) return rep.code(401).send({}); const ok = panes.close(req.params.id, a.user_id); if (ok) await audit(a.user_id, 'pane_close', req.params.id); return { ok }; });

  // --- WebSocket: attach to a pane (snapshot first, then live), input & resize.
  app.get('/ws/:id', { websocket: true }, async (socket, req) => {
    const viaApp = !!req.query?.ticket || !!bearer(req);
    if (viaApp ? req.headers.origin && !isAppOrigin(req.headers.origin) : req.headers.origin !== origin) return socket.close(4403, 'bad origin');
    const a = req.query?.ticket ? await devices.byTicket(req) : await authed(req); if (a?.device_id) devices.track(a.device_id, socket); if (!a) return socket.close(4401, 'unauthenticated');
    const p = panes.get(req.params.id, a.user_id); if (!p) return socket.close(4404, 'no such pane');
    if (socket.readyState !== 1) return; const v = pickWire(req.query?.v), device = deviceOf(a, req); if (v < MIN_WIRE) return socket.close(TOO_OLD, 'update this app');
    const client = { send: (m) => socket.readyState === 1 && socket.send(encode(m, v)), size: null, at: 0 }; if (v >= 2) client.send({ t: 'hello', v });
    client.send({ t: 'snapshot', pane: p.id, d: p.snapshot(), cols: p.cols, rows: p.rows, exited: p.exited });
    usage.attached(a.user_id, p, device); p.clients.add(client);
    // Size rules live in reconcileSize (pty-manager.js): the widest screen sets the real size, except while a full-screen program runs.
    const claim = () => { client.at = Date.now(); p.active = client; reconcileSize(p); };
    socket.on('message', (raw, bin) => {
      const m = decode(bin ? raw : raw.toString()); if (!m) return;
      if (m.t === 'in' && typeof m.d === 'string' && m.d.length <= 65536) { client.lastIn = Date.now(); if (p.active !== client) claim(); p.write(m.d); }
      else if (m.t === 'resize' && validSize(m)) { client.size = { cols: m.cols, rows: m.rows }; reconcileSize(p); }
      else if (m.t === 'sync') client.send({ t: 'snapshot', pane: p.id, d: p.snapshot(), cols: p.cols, rows: p.rows, exited: p.exited, sync: true }); // a device showing its own re-wrapped view asks for a fresh copy of the real screen
      else if (m.t === 'focus') claim(); // "I'm using this device": only matters while a full-screen program is running
    });
    socket.on('close', () => { p.clients.delete(client); if (p.active === client) p.active = null; usage.left(p, device); reconcileSize(p); });
  });

  app.get('/api/version', async () => ({ version: VERSION, api: API_VERSIONS.at(-1), apis: API_VERSIONS, wire: { min: MIN_WIRE, max: WIRE }, features: { teams: true, rdp: !!ssh, email: mail.on, push: push.on } }));
  // Things that must stop when someone loses access to a team's shared hosts.
  const cutters = []; const cutAccess = async (userId, orgId) => { for (const f of cutters) await f(userId, orgId); };
  cutters.push(async (userId, orgId) => { const shared = new Set((await db.prepare('SELECT id FROM ssh_profiles WHERE org_id=?').all(orgId)).map((r) => r.id)); for (const p of [...panes.panes.values()]) if (p.owner === userId && shared.has(p.profile)) panes.close(p.id, userId); });
  const push = makePush(app, { db, authed, panes, ...pushOptions });
  registerPush(app, { db, authed, push });
  const teams = registerTeams(app, { db, authed, audit, reauth, mail, origin, plans, cutAccess });
  const health = makeHealth({ db, panes, mail, origin, dataDir: ssh?.dataDir, ...healthOptions }); registerHealth(app, { db, authed, audit, health, mail, push, operator, every: healthOptions?.every }); registerErrors(app, { db, authed, errors });
  startUpkeep(app, { db, mail, audit, origin });
  const usage = makeUsage({ db }), rdpUsage = ssh ? makeRdpUsage({ db, limits: rdpLimits }) : null; registerUsage(app, { authed, usage, rdpUsage });
  const { enroll } = registerDevices(app, { db, authed, audit, throttled, fail, clearFail, checkLogin, devices });
  registerExtra(app, { enroll, adminPasskey, markPasskey, reauth, recovery, mail, db, devices, authed, audit, newSession, origin, panes, appName, allowLocalShell, vault, throttled, fail, clearFail, verifyTotp });
  const hub = makeHub();
  registerAgents(app, { db, authed, audit, throttled, fail, clearFail, hub, limitFor: (a) => (PLANS[a.plan] || PLANS.free).connectors });
  if (ssh) { const { target } = registerSsh(app, { db, authed, audit, vault, panes, hub, usage, ...ssh }); registerRdp(app, { db, authed, audit, devices, origin, target, cutters, usage: rdpUsage }); }
  registerFeatures(app, { db, devices, authed, audit, origin, panes, dataDir: ssh?.dataDir, reauth, teams });
  registerContact(app, { mail, origin, db, authed, audit, throttled, fail, webhook: /^https:\/\//.test(contactWebhook) ? contactWebhook : '' });
  if (staticDir) {
    // Caching: hashed build files and versioned icons never change (cache for a year); everything else, including the manifest, service worker and pages, must be re-checked
    // every time so that a new icon or name reaches installed apps instead of a stale cached copy.
    await app.register(fastifyStatic, { root: staticDir, index: false, cacheControl: false, setHeaders: (res, path) => {
      res.header('Cache-Control', /[\\/](assets|icons[\\/]v\d+)[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : /\.(woff2?|png|svg|jpg|webp)$/.test(path) ? 'public, max-age=86400' : 'no-cache');
      if (/manifest\.webmanifest$/.test(path)) res.header('Content-Type', 'application/manifest+json'); } });
    app.get('/admin/contacts', async (req, rep) => {
      rep.header('Cache-Control', 'private, no-store');
      const user = await authed(req);
      if (!user) return rep.redirect('/app');
      if (user.role !== 'admin') return rep.code(403).send({ error: 'Admin access required' });
      return rep.sendFile('contacts.html');
    });
    app.get('/app', (req, rep) => rep.sendFile('app.html'));
    for (const [route, file] of [['/', 'index.html'], ['/pricing', 'pricing.html'], ['/install', 'install.html'], ['/docs', 'docs.html'], ['/security', 'security.html'], ['/privacy', 'privacy.html'], ['/admin', 'admin.html'], ['/account', 'account.html'], ['/ssh', 'ssh.html'], ['/snippets', 'snippets.html'], ['/team', 'team.html'], ['/rdp', 'rdp.html'], ['/contact', 'contact.html'], ['/status', 'status.html'], ['/connect-app', 'connect-app.html'], ['/terms', 'terms.html'], ['/refunds', 'refunds.html']]
  ) app.get(route, (req, rep) => rep.sendFile(file));
    app.get('/s/:token', (req, rep) => rep.header('X-Robots-Tag', 'noindex, nofollow').sendFile('share.html'));
    app.get('/.well-known/security.txt', (req, rep) => rep.type('text/plain; charset=utf-8').send(`Contact: ${mail.support ? 'mailto:' + mail.support : origin + '/contact'}\nPolicy: ${origin}/security\nExpires: ${new Date(Date.now() + 180 * 86400e3).toISOString()}\n`));
  }
  app.addHook('onClose', async () => db.close());
  app.decorate('db', db); app.decorate('panes', panes);
  app.decorate('createInvite', async (email, ttlMs = 48 * 3600e3) => { const tok = randomBytes(24).toString('base64url'); await db.prepare('INSERT INTO invites VALUES(?,?,?,0)').run(sha256(tok), email.toLowerCase(), now() + ttlMs); return tok; });
  return app;
}

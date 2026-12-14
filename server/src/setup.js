import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { generateSecret, verifySync } from 'otplib';
import { sha256 } from './db.js';

export async function registerSetup(app, { httpOnly, db, vault, staticDir, setupToken, newSession, throttled, fail }) {
  const closed = () => db.prepare("SELECT id FROM admin_setup UNION ALL SELECT 1 FROM users WHERE role='admin' LIMIT 1").get();
  const unavailable = rep => rep.code(404).send({ error: 'Setup is closed' });
  if (staticDir) app.get('/admin/setup', async (req, rep) => {
    rep.header('Cache-Control', 'no-store');
    if (await closed()) return rep.redirect('/app');
    return rep.sendFile('setup.html');
  });
  if (await closed()) return;
  // A random per-process code would break enrollment across serverless instances.
  if (httpOnly && !setupToken) {
    app.get('/api/admin/setup', async (_, rep) => rep.code(503).send({
      error: 'Set KESTREL_SETUP_TOKEN in the API deployment and redeploy to enable first-time setup.',
    }));
    return;
  }
  const token = setupToken || randomBytes(24).toString('base64url');
  if (!setupToken) console.log('Linger /admin/setup one-time setup code:', token);

  async function guard(req, rep) {
    rep.header('Cache-Control', 'no-store');
    if (await closed()) return unavailable(rep);
  }
  app.get('/api/admin/setup', { preHandler: guard }, async () => ({ available: true }));

  app.post('/api/admin/setup/start', { preHandler: guard }, async (req, rep) => {
    const key = 'setup|' + req.ip;
    if (await throttled(key)) return rep.code(429).send({ error: 'Try again in 15 minutes.' });
    const { email, code } = req.body || {};
    if (typeof code !== 'string' || !timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(sha256(token)))) {
      await fail(key);
      return rep.code(403).send({ error: 'Check the setup code in your server log.' });
    }
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return rep.code(400).send({ error: 'Enter a valid email address.' });
    const secret = generateSecret();
    const ticket = vault.seal(JSON.stringify({ purpose: 'admin-setup', email: email.toLowerCase(), secret,
      expires: Date.now() + 600000, tokenHash: sha256(token) }));
    return { secret, ticket };
  });

  app.post('/api/admin/setup/finish', { preHandler: guard }, async (req, rep) => {
    const { ticket, code } = req.body || {};
    let data;
    try { data = JSON.parse(vault.open(ticket)); } catch {}
    if (data?.purpose !== 'admin-setup' || data.tokenHash !== sha256(token) || data.expires <= Date.now())
      return rep.code(400).send({ error: 'Setup expired. Reload this page to restart.' });
    if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !verifySync({ token: code, secret: data.secret }).valid)
      return rep.code(400).send({ error: 'Enter the current six-digit authenticator code.' });
    const id = randomUUID();
    try {
      // Competing requests must acquire the same singleton row before creating a user.
      await db.batch([
        ['INSERT INTO admin_setup (id) VALUES (1)'],
        ["INSERT INTO users(id,email,totp_enc,role,created_at) VALUES(?,?,?,'admin',?)", id, data.email, vault.seal(data.secret), Date.now()],
        ["INSERT INTO audit(ts,user_id,event) VALUES(?,?,'admin_setup')", Date.now(), id],
      ]);
    } catch (err) {
      if (await closed()) return unavailable(rep);
      if (['23505', 'SQLITE_CONSTRAINT_UNIQUE'].includes(err.code))
        return rep.code(409).send({ error: 'That email is already registered. Reload to use another.' });
      throw err;
    }
    await newSession(id, req.headers['user-agent'], rep);
    return { ok: true };
  });
}

import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { createHash, randomBytes } from 'node:crypto';
import { PLANS } from './sandbox.js';
import { sha256 } from './db.js';
import { deviceFrom } from './devices.js';
import argon2 from 'argon2';
import { generateSecret, generateURI } from 'otplib';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));

export function registerExtra(app, { enroll, adminPasskey, markPasskey, reauth, recovery, mail, db, devices, authed, audit, newSession, origin, panes, appName, allowLocalShell, vault, throttled, fail, clearFail, verifyTotp }) {
  const rpID = new URL(origin).hostname, now = () => Date.now();
  const saveCh = async (key, challenge) => await db.prepare('INSERT INTO challenges VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET challenge=excluded.challenge, expires_at=excluded.expires_at').run(key, challenge, now() + 5 * 60e3);
  const takeCh = async (key) => { const r = await db.prepare('DELETE FROM challenges WHERE key=? RETURNING *').get(key); return r && r.expires_at > now() ? r.challenge : null; };
  const need = async (req, rep, admin = false) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } if (admin && a.role !== 'admin') { rep.code(403).send({ error: 'forbidden' }); return null; } return a; };

  // ---- passkeys (WebAuthn, user verification required)
  // Someone who only has an admin's authenticator code must not be able to add a passkey of their own, or remove the real one.
  const own = async (a, rep) => { if (a.role !== 'admin' || !adminPasskey || a.passkey || !await db.prepare('SELECT 1 x FROM passkeys WHERE user_id=?').get(a.user_id)) return true; rep.code(403).send({ error: 'sign in with your existing passkey first', needPasskey: true }); return false; };
  app.post('/api/passkey/register/options', async (req, rep) => {
    const a = await need(req, rep); if (!a) return; if (a.device_id) return rep.code(400).send({ error: 'add passkeys on the website' }); if (!await own(a, rep)) return;
    const existing = await db.prepare('SELECT id,transports FROM passkeys WHERE user_id=?').all(a.user_id);
    const opts = await generateRegistrationOptions({ rpName: appName, rpID, userName: a.email, userID: new TextEncoder().encode(a.user_id), attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: existing.map((c) => ({ id: c.id })) });
    await saveCh('reg:' + a.user_id, opts.challenge); return opts;
  });
  app.post('/api/passkey/register/verify', async (req, rep) => {
    const a = await need(req, rep); if (!a) return; if (a.device_id) return rep.code(400).send({ error: 'add passkeys on the website' }); if (!await own(a, rep)) return; const ch = await takeCh('reg:' + a.user_id); if (!ch) return rep.code(400).send({ error: 'expired' });
    try {
      const v = await verifyRegistrationResponse({ response: req.body, expectedChallenge: ch, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
      if (!v.verified) return rep.code(400).send({ error: 'not verified' });
      const c = v.registrationInfo.credential;
      await db.prepare('INSERT INTO passkeys VALUES(?,?,?,?,?,?)').run(c.id, a.user_id, b64u(c.publicKey), c.counter, JSON.stringify(c.transports || []), now());
      await markPasskey(a.th); await audit(a.user_id, 'passkey_add'); return { ok: true };
    } catch (e) { return rep.code(400).send({ error: 'verification failed' }); }
  });
  app.post('/api/passkey/login/options', async () => {
    const opts = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    const chId = randomBytes(16).toString('base64url'); await saveCh('auth:' + chId, opts.challenge); return { opts, chId };
  });
  // Returns the person this passkey belongs to, or answers the request itself.
  async function checkPasskey(req, rep) {
    const { chId, response } = req.body || {}; const ch = typeof chId === 'string' && await takeCh('auth:' + chId);
    if (!ch || !response?.id) { rep.code(400).send({ error: 'invalid' }); return null; }
    const pk = await db.prepare('SELECT p.*, u.disabled, u.email FROM passkeys p JOIN users u ON u.id=p.user_id WHERE p.id=?').get(response.id);
    if (!pk || pk.disabled) { rep.code(401).send({ error: 'That passkey was not accepted.' }); return null; }
    try {
      const v = await verifyAuthenticationResponse({ response, expectedChallenge: ch, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
        credential: { id: pk.id, publicKey: unb64u(pk.pub), counter: pk.counter, transports: JSON.parse(pk.transports || '[]') } });
      if (!v.verified) throw new Error('no');
      await db.prepare('UPDATE passkeys SET counter=? WHERE id=?').run(v.authenticationInfo.newCounter, pk.id);
      return pk;
    } catch { await audit(pk.user_id, 'login_fail_passkey', req.ip); rep.code(401).send({ error: 'That passkey was not accepted.' }); return null; }
  }
  app.post('/api/passkey/login/verify', async (req, rep) => { const pk = await checkPasskey(req, rep); if (!pk) return; await audit(pk.user_id, 'login_passkey', req.ip); await newSession(pk.user_id, req.headers['user-agent'], rep, true); return { ok: true }; });

  // ---- passkey sign-in for the phone app. Passkeys belong to this website's address, so the app opens /connect-app in the phone's browser,
  // the person uses their passkey there, and the page hands the app a code that works once. The app must also show the secret whose hash it
  // sent at the start (PKCE), so a program that catches the code cannot use it, and nobody can be tricked into signing in someone else's app.
  const codes = new Map(), CODE_MS = 120e3;
  app.post('/api/app/passkey/finish', async (req, rep) => {
    const { name, platform, error } = deviceFrom(req.body); if (error) return rep.code(400).send({ error }); const challenge = String(req.body?.challenge || ''); if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return rep.code(400).send({ error: 'open this page from the Linger app' });
    const pk = await checkPasskey(req, rep); if (!pk) return; for (const [k, c] of codes) if (c.exp < now()) codes.delete(k);
    const code = randomBytes(32).toString('base64url'); codes.set(sha256(code), { user: pk.user_id, challenge, name, platform, exp: now() + CODE_MS }); return { code };
  });
  app.post('/api/app/passkey/token', async (req, rep) => {
    const key = 'apppk|' + req.ip; if (await throttled(key)) return rep.code(429).send({ error: 'too many attempts' }); const { code, verifier } = req.body || {}; const k = sha256(String(code || '')), c = codes.get(k); codes.delete(k); // one try for each code, right or wrong
    if (!c || c.exp < now() || typeof verifier !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier) || createHash('sha256').update(verifier).digest('base64url') !== c.challenge) { await fail(key); return rep.code(401).send({ error: 'this sign-in expired; try again' }); }
    const u = await db.prepare('SELECT id,email FROM users WHERE id=? AND disabled=0').get(c.user); if (!u) return rep.code(401).send({ error: 'That passkey was not accepted.' }); await clearFail(key); await audit(u.id, 'login_passkey', req.ip); return enroll(u, c.name, c.platform, rep);
  });

  // ---- account settings
  const okPassword = (pw, email) => typeof pw === 'string' && pw.length >= 12 && pw.length <= 200 && pw.toLowerCase() !== email.toLowerCase();
  app.get('/api/account', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const u = await db.prepare('SELECT email,role,created_at,password_hash,plan_until FROM users WHERE id=?').get(a.user_id);
    return { email: u.email, role: u.role, plan: a.plan, plan_until: a.org && a.org.role !== 'owner' ? null : u.plan_until, team: a.org ? { name: a.org.name, role: a.org.role } : null, recoveryLeft: await recovery.left(a.user_id), created_at: u.created_at, hasPassword: !!u.password_hash,
      passkeys: await db.prepare('SELECT id,created_at FROM passkeys WHERE user_id=? ORDER BY created_at').all(a.user_id),
      sessions: (await db.prepare('SELECT token_hash,created_at,expires_at,ua FROM sessions WHERE user_id=? ORDER BY created_at DESC').all(a.user_id))
        .map((x) => ({ ref: x.token_hash.slice(0, 12), created_at: x.created_at, expires_at: x.expires_at, ua: x.ua, current: x.token_hash === a.th })) }; });
  app.post('/api/account/email', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const email = String(req.body?.email || '').toLowerCase().trim(); if (!/^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,}$/.test(email) || email.length > 200) return rep.code(400).send({ error: 'enter a valid email address' });
    const u = await reauth(a, req.body?.code, rep); if (!u) return; if (u.email === email) return rep.code(400).send({ error: 'that is already your email' });
    try { await db.prepare('UPDATE users SET email=? WHERE id=?').run(email, a.user_id); } catch { return rep.code(409).send({ error: 'that email is already in use' }); }
    await audit(a.user_id, 'email_change', `${u.email} -> ${email}`); return { ok: true, email }; });
  app.post('/api/account/password', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const u = await reauth(a, req.body?.code, rep); if (!u) return; const { password, current } = req.body || {};
    if (u.password_hash && !(typeof current === 'string' && await argon2.verify(u.password_hash, current).catch(() => false))) { await fail('acct|' + a.user_id); return rep.code(401).send({ error: 'current password is incorrect' }); }
    if (!okPassword(password, u.email)) return rep.code(400).send({ error: 'use at least 12 characters, and not your email' });
    await db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await argon2.hash(password, { type: argon2.argon2id }), a.user_id);
    await db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(a.user_id, a.th); await devices.revoke(a.user_id, { except: a.device_id }); await audit(a.user_id, u.password_hash ? 'password_change' : 'password_set'); return { ok: true }; });
  app.post('/api/account/password/remove', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const u = await reauth(a, req.body?.code, rep); if (!u) return;
    if (u.password_hash && !(typeof req.body?.current === 'string' && await argon2.verify(u.password_hash, req.body.current).catch(() => false))) return rep.code(401).send({ error: 'current password is incorrect' });
    await db.prepare('UPDATE users SET password_hash=NULL WHERE id=?').run(a.user_id); await audit(a.user_id, 'password_remove'); return { ok: true }; });
  app.post('/api/account/authenticator/start', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const secret = generateSecret(); return { secret, uri: generateURI({ issuer: appName, label: a.email, secret }) }; });
  app.post('/api/account/authenticator/finish', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const u = await reauth(a, req.body?.code, rep); if (!u) return; const { secret, newCode } = req.body || {};
    if (typeof secret !== 'string' || secret.length > 64 || !verifyTotp(newCode, secret)) return rep.code(400).send({ error: 'the new authenticator code is incorrect' });
    await db.prepare('UPDATE users SET totp_enc=? WHERE id=?').run(vault.seal(secret), a.user_id);
    await db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(a.user_id, a.th); await devices.revoke(a.user_id, { except: a.device_id }); await audit(a.user_id, 'authenticator_replace'); return { ok: true }; });
  app.post('/api/account/recovery', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (!await reauth(a, req.body?.code, rep)) return;
    const codes = await recovery.create(a.user_id); await audit(a.user_id, 'recovery_codes_create'); return { codes }; });
  app.post('/api/account/passkeys/remove', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    if (!await own(a, rep)) return; if (!await reauth(a, req.body?.code, rep)) return; const r = await db.prepare('DELETE FROM passkeys WHERE id=? AND user_id=?').run(String(req.body?.id), a.user_id);
    await audit(a.user_id, 'passkey_remove'); return { ok: r.changes > 0 }; });
  app.post('/api/account/sessions/revoke', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const ref = String(req.body?.ref || ''); if (!/^[A-Za-z0-9_-]{12}$/.test(ref) && !/^[0-9a-f]{12}$/.test(ref)) return rep.code(400).send({ error: 'bad ref' });
    const r = await db.prepare('DELETE FROM sessions WHERE user_id=? AND substr(token_hash,1,12)=? AND token_hash<>?').run(a.user_id, ref, a.th); await audit(a.user_id, 'session_revoke'); return { ok: r.changes > 0 }; });
  app.post('/api/account/sessions/revoke-all', async (req, rep) => { const a = await need(req, rep); if (!a) return; await db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id); await devices.revoke(a.user_id); await audit(a.user_id, 'sessions_revoke_all'); rep.clearCookie('kst', { path: '/' }); return { ok: true }; });

  // ---- appearance settings (synced per account so the look follows you across devices)
  const DEFAULTS = { theme: 'kestrel', fontSize: 14, fontFamily: 'plex', lineHeight: 1.15, cursorStyle: 'block', cursorBlink: true };
  const readSettings = async (id) => { let j = {}; try { j = JSON.parse((await db.prepare('SELECT settings FROM users WHERE id=?').get(id))?.settings || '{}'); } catch {} return { ...DEFAULTS, ...j }; };
  app.get('/api/settings', async (req, rep) => { const a = await need(req, rep); if (!a) return; return await readSettings(a.user_id); });
  app.post('/api/settings', async (req, rep) => { const a = await need(req, rep); if (!a) return; const b = req.body || {}; const cur = await readSettings(a.user_id); const bad = (m) => rep.code(400).send({ error: m });
    if (b.theme !== undefined) { if (!/^[a-z0-9-]{1,32}$/.test(String(b.theme))) return bad('invalid theme'); cur.theme = String(b.theme); }
    if (b.fontSize !== undefined) { const n = Number(b.fontSize); if (!Number.isInteger(n) || n < 10 || n > 28) return bad('font size must be 10-28'); cur.fontSize = n; }
    if (b.fontFamily !== undefined) { if (!['plex', 'system', 'dejavu', 'courier'].includes(b.fontFamily)) return bad('invalid font'); cur.fontFamily = b.fontFamily; }
    if (b.lineHeight !== undefined) { const n = Number(b.lineHeight); if (!(n >= 1 && n <= 1.8)) return bad('line height must be 1.0-1.8'); cur.lineHeight = Math.round(n * 100) / 100; }
    if (b.cursorStyle !== undefined) { if (!['block', 'bar', 'underline'].includes(b.cursorStyle)) return bad('invalid cursor'); cur.cursorStyle = b.cursorStyle; }
    if (b.cursorBlink !== undefined) { if (typeof b.cursorBlink !== 'boolean') return bad('invalid cursor blink'); cur.cursorBlink = b.cursorBlink; }
    await db.prepare('UPDATE users SET settings=? WHERE id=?').run(JSON.stringify(cur), a.user_id); return cur; });

  // ---- admin
  app.get('/api/admin/users', async (req, rep) => { if (!await need(req, rep, true)) return;
    return (await db.prepare('SELECT id,email,role,plan,plan_until,plan_note,seats,disabled,local_shell,created_at FROM users ORDER BY created_at').all()).map((u) => ({ ...u, panes: [...panes.panes.values()].filter((p) => p.owner === u.id && !p.exited).length })); });
  app.post('/api/admin/invite', async (req, rep) => { const a = await need(req, rep, true); if (!a) return;
    const email = String(req.body?.email || '').toLowerCase().trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return rep.code(400).send({ error: 'bad email' });
    const token = await app.createInvite(email); await audit(a.user_id, 'invite_create', email); const url = `${origin}/app#invite=${token}`;
    const sent = await mail.send(email, 'Your invitation to Linger', ['You are invited to create a Linger account. Linger keeps your terminal sessions running so you can continue on any device.', `Open this link within 48 hours: ${url}`, 'If you did not expect this, ignore this message.']);
    return { token, email, url, sent }; });
  app.post('/api/admin/user/:id', async (req, rep) => { const a = await need(req, rep, true); if (!a) return;
    const { disabled, plan, localShell, planUntil, planNote, seats } = req.body || {}; const id = req.params.id; if (!await db.prepare('SELECT 1 FROM users WHERE id=?').get(id)) return rep.code(404).send({ error: 'not found' });
    if (id === a.user_id && disabled) return rep.code(400).send({ error: 'cannot disable yourself' });
    if (plan !== undefined) { if (!PLANS[plan]) return rep.code(400).send({ error: 'bad plan' }); await db.prepare('UPDATE users SET plan=? WHERE id=?').run(plan, id); await audit(a.user_id, 'plan_set', `${id}:${plan}`); }
    // The end date is stored as the last moment of that day (UTC). null means the plan does not end.
    if (planUntil !== undefined) { const t = planUntil === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(planUntil)) ? Date.parse(planUntil + 'T23:59:59Z') : NaN; if (t !== null && !(t > Date.parse('2020-01-01') && t < Date.parse('2100-01-01'))) return rep.code(400).send({ error: 'enter the end date as YYYY-MM-DD' });
      await db.prepare('UPDATE users SET plan_until=?, plan_notice=0 WHERE id=?').run(t, id); await audit(a.user_id, 'plan_until_set', `${id}:${planUntil ?? 'none'}`); }
    if (planNote !== undefined) { await db.prepare('UPDATE users SET plan_note=? WHERE id=?').run(String(planNote).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300), id); await audit(a.user_id, 'plan_note_set', id); }
    if (seats !== undefined) { const n = Number(seats); if (!Number.isInteger(n) || n < 0 || n > 10000) return rep.code(400).send({ error: 'seats must be a whole number' }); await db.prepare('UPDATE users SET seats=? WHERE id=?').run(n, id); await audit(a.user_id, 'seats_set', `${id}:${n}`); }
    if (localShell && !allowLocalShell) return rep.code(400).send({ error: 'Local shells are disabled server-wide' });
    if (localShell !== undefined) { await db.prepare('UPDATE users SET local_shell=? WHERE id=?').run(localShell ? 1 : 0, id);
      if (!localShell) for (const p of [...panes.panes.values()]) if (p.owner === id && p.kind === 'local') panes.close(p.id, id); // SSH sessions are left running
      await audit(a.user_id, localShell ? 'local_shell_grant' : 'local_shell_revoke', id); }
    if (disabled !== undefined) { await db.prepare('UPDATE users SET disabled=? WHERE id=?').run(disabled ? 1 : 0, id); if (disabled) { await devices.revoke(id); await db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
      for (const p of [...panes.panes.values()]) if (p.owner === id) panes.close(p.id, id); } await audit(a.user_id, disabled ? 'user_disable' : 'user_enable', id); }
    return { ok: true }; });
  app.get('/api/admin/audit', async (req, rep) => { if (!await need(req, rep, true)) return; return await db.prepare('SELECT ts,user_id,event,detail FROM audit ORDER BY id DESC LIMIT 200').all(); });
}

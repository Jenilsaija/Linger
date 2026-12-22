// Error tracking on the operator's own server: what failed, where, how often. Never terminal contents, and personal details are removed.
import { sha256 } from './db.js';

const MAX_KINDS = 300;
export const scrub = (s, max) => String(s ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.[^\s@"'<>()]+/g, '[email]').replace(/([?#])[^\s:)"']+/g, '$1…').replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '[ip]').replace(/(?<![\w/-])(?=[\w+/=-]*\d)[A-Za-z0-9_+/=-]{24,}/g, '[secret]').slice(0, max);

export function makeErrors({ db, mail, origin, version }) {
  let quietUntil = 0;
  async function record(place, error) {
    try {
      place = scrub(place, 120); const message = scrub(error?.message ?? error, 300), stack = scrub(error?.stack ?? '', 2000), now = Date.now();
      const id = sha256(`${place}|${message.replace(/\d+/g, '0')}|${stack.split('\n').find((l) => /^\s*at /.test(l)) || ''}`).slice(0, 24);
      const r = await db.prepare('UPDATE app_errors SET n=n+1, last_at=?, version=? WHERE id=?').run(now, version, id); if (r.changes) return;
      if ((await db.prepare('SELECT count(*) n FROM app_errors').get()).n >= MAX_KINDS) return;
      await db.prepare('INSERT INTO app_errors(id,place,message,stack,version,first_at,last_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id, place, message, stack, version, now, now);
      if (mail.support && now > quietUntil) { quietUntil = now + 3600e3; await mail.send(mail.support, 'New error in Linger', [`${place}: ${message}`, `Version ${version}. Further new errors in the next hour are not emailed.`, `Details: ${origin}/admin`]); }
    } catch (e) { console.error('error not recorded:', e.message); }
  }
  return { record };
}

export function registerErrors(app, { db, authed, errors }) {
  const sent = new Map(); // user -> { n, until }
  app.post('/api/client-error', async (req, rep) => {
    const a = await authed(req); if (!a) return rep.code(401).send({ error: 'unauthenticated' }); const now = Date.now(); for (const [k, v] of sent) if (v.until < now) sent.delete(k);
    const s = sent.get(a.user_id) || { n: 0, until: now + 3600e3 }; sent.set(a.user_id, s); if (++s.n > 20) return { ok: true };
    const { page, message, stack } = req.body || {}; if (typeof message !== 'string' || !message) return rep.code(400).send({ error: 'bad report' });
    await errors.record('browser ' + String(page || '').slice(0, 60), { message, stack: typeof stack === 'string' ? stack : '' }); return { ok: true };
  });
  const admin = async (req, rep) => { const a = await authed(req); if (a?.role === 'admin') return a; rep.code(a ? 403 : 401).send({ error: 'forbidden' }); return null; };
  app.get('/api/admin/errors', async (req, rep) => (await admin(req, rep)) && db.prepare('SELECT * FROM app_errors ORDER BY last_at DESC LIMIT 100').all());
  app.post('/api/admin/errors/clear', async (req, rep) => { if (!await admin(req, rep)) return; const id = req.body?.id; if (typeof id === 'string') await db.prepare('DELETE FROM app_errors WHERE id=?').run(id); else await db.prepare('DELETE FROM app_errors').run(); return { ok: true }; });
}

// Plan upgrade / contact requests. Public form + in-app form, stored for the admin to answer.
// No email is sent from here; an optional operator-set webhook (KESTREL_CONTACT_WEBHOOK, https only) can ping a chat/automation tool.
import { randomUUID } from 'node:crypto';
import { PLANS } from './sandbox.js';

const KINDS = ['access', 'pro', 'team', 'enterprise', 'question'];
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const EMAIL = /^[^\s@<>()[\]\\,;:]+@[^\s@<>()[\]\\,;:]+\.[a-z]{2,}$/i;

export function registerContact(app, { mail, origin, db, authed, audit, throttled, fail, webhook }) {
  const now = () => Date.now();
  const adminOnly = async (req, rep) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } if (a.role !== 'admin') { rep.code(403).send({ error: 'forbidden' }); return null; } return a; };

  app.post('/api/contact', async (req, rep) => {
    const b = req.body || {}; const a = await authed(req); const bad = (m) => rep.code(400).send({ error: m });
    if (b.website) return { ok: true }; // honeypot: real people never fill this hidden field, bots do. Pretend it worked.
    const key = 'contact|' + req.ip; if (await throttled(key)) return rep.code(429).send({ error: 'You have sent several requests already. Please wait a little before sending another.' });
    if ((await db.prepare('SELECT count(*) n FROM inquiries WHERE created_at>?').get(now() - 86400e3)).n >= 200) return rep.code(429).send({ error: 'We are receiving a lot of requests right now. Please try again tomorrow.' });
    let name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase(); const company = clean(b.company, 80), message = clean(b.message, 2000), country = /^[A-Za-z]{2}$/.test(String(b.country || '')) ? String(b.country).toUpperCase() : '';
    const kind = String(b.plan || ''); const seats = b.seats === undefined || b.seats === '' ? null : Number(b.seats);
    if (a) { const u = await db.prepare('SELECT email FROM users WHERE id=?').get(a.user_id); email = u.email; if (!name) name = u.email.split('@')[0]; } // signed-in: use the account's own address
    if (name.length < 2) return bad('Please tell us your name.'); if (!EMAIL.test(email)) return bad('Please enter a valid email address so we can reply.');
    if (!KINDS.includes(kind)) return bad('Please choose what you are asking about.'); if (message.length < 10) return bad('Please add a short message (at least 10 characters).');
    if (seats !== null && (!Number.isInteger(seats) || seats < 1 || seats > 10000)) return bad('Seats must be a whole number between 1 and 10,000.');
    if (!a && b.consent !== true) return bad('Please tick the box to let us store your message and reply to you.');
    await fail(key); const id = randomUUID();
    await db.prepare('INSERT INTO inquiries(id,created_at,name,email,company,kind,seats,country,message,source,user_id,status,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, now(), name, email, company, kind, seats, country, message, a ? 'app' : 'web', a?.user_id ?? null, 'new', '');
    await audit(a?.user_id ?? null, 'inquiry', kind);
    if (webhook) { try { const text = `New Linger request (${kind}) from ${name} <${email}>${company ? ' at ' + company : ''}${seats ? ', ' + seats + ' seats' : ''}: ${message.slice(0, 300)}`; fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(5000) }).catch(() => {}); } catch { /* webhook is best-effort */ } }
    if (mail.support) mail.send(mail.support, `New Linger request (${kind}) from ${name}`, [`${name} <${email}>${company ? ', ' + company : ''}${seats ? ', ' + seats + ' seats' : ''}`, message, `Open it: ${origin}/admin/contacts`]);
    return { ok: true };
  });

  app.get('/api/admin/inquiries', async (req, rep) => {
    rep.header('Cache-Control', 'private, no-store');
    if (!await adminOnly(req, rep)) return;
    const { page, status = '', q = '' } = req.query;
    const order = ' ORDER BY created_at DESC, id DESC';
    // Preserve the existing dashboard response.
    if (page === undefined) return db.prepare('SELECT * FROM inquiries' + order + ' LIMIT 200').all();
    if (!Number.isSafeInteger(+page) || +page < 1 || +page > 10000000 ||
        !['', 'new', 'done', 'spam'].includes(status) || typeof q !== 'string' || q.length > 120)
      return rep.code(400).send({ error: 'Invalid filters' });
    const clauses = [], args = [];
    if (status) { clauses.push('status = ?'); args.push(status); }
    if (q.trim()) {
      const fields = ['name', 'email', 'company', 'message', 'kind', 'country', 'note', 'id', 'user_id'];
      clauses.push('(' + fields.map(field => `LOWER(${field}) LIKE LOWER(?) ESCAPE '!'`).join(' OR ') + ')');
      const pattern = '%' + q.trim().replace(/[!%_]/g, '!$&') + '%';
      args.push(...fields.map(() => pattern));
    }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
    const { total } = await db.prepare('SELECT count(*) AS total FROM inquiries' + where).get(...args);
    const size = 25;
    const rows = await db.prepare('SELECT * FROM inquiries' + where + order + ' LIMIT ? OFFSET ?')
      .all(...args, size, (+page - 1) * size);
    return { rows, total, size };
  });
  app.post('/api/admin/inquiries/:id', async (req, rep) => { const a = await adminOnly(req, rep); if (!a) return; const { status, note } = req.body || {};
    if (status !== undefined && !['new', 'done', 'spam'].includes(status)) return rep.code(400).send({ error: 'bad status' });
    const r = await db.prepare('SELECT id FROM inquiries WHERE id=?').get(req.params.id); if (!r) return rep.code(404).send({ error: 'not found' });
    if (status !== undefined) await db.prepare('UPDATE inquiries SET status=? WHERE id=?').run(status, r.id); if (note !== undefined) await db.prepare('UPDATE inquiries SET note=? WHERE id=?').run(clean(note, 500), r.id);
    await audit(a.user_id, 'inquiry_update', `${r.id.slice(0, 8)} ${status ?? ''}`); return { ok: true }; });
  app.post('/api/admin/inquiries/:id/delete', async (req, rep) => { const a = await adminOnly(req, rep); if (!a) return; const r = await db.prepare('DELETE FROM inquiries WHERE id=?').run(req.params.id); if (r.changes) await audit(a.user_id, 'inquiry_delete', req.params.id.slice(0, 8)); return { ok: r.changes > 0 }; });

  // What the signed-in user has used against their plan (drives the Plan section in Account).
  app.get('/api/account/usage', async (req, rep) => { const a = await authed(req); if (!a) return rep.code(401).send({ error: 'unauthenticated' });
    const p = PLANS[a.plan] || PLANS.free; const c = async (q) => (await db.prepare(q).get(a.user_id)).n;
    return { plan: a.plan, limits: { hosts: p.sshProfiles, sessions: p.panes, snippets: p.snippets, shares: p.shares, connectionsPerHour: p.sshPerHour },
      used: { hosts: await c('SELECT count(*) n FROM ssh_profiles WHERE user_id=? AND org_id IS NULL'), snippets: await c('SELECT count(*) n FROM snippets WHERE user_id=? AND org_id IS NULL'), shares: (await db.prepare('SELECT count(*) n FROM shares WHERE user_id=? AND expires_at>?').get(a.user_id, now())).n } }; });
}

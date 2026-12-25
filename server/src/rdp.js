// Windows desktops (RDP) for saved hosts. The protocol itself runs in the user's browser or app (IronRDP); see rdcleanpath.js for our part.
// The Windows password is typed by the user each time and is never stored here.
import { randomBytes } from 'node:crypto';
import { sha256 } from './db.js';
import { PLANS } from './sandbox.js';
import { serveRdp } from './rdcleanpath.js';
import { isAppOrigin } from './devices.js';

const TICKET_MS = 120e3;

export function registerRdp(app, { db, authed, audit, devices, origin, target, cutters, usage }) {
  const now = () => Date.now(); const tickets = new Map(), live = new Set(); // live: { user, org, profile, ws, down, up, counted }
  cutters.push((userId, orgId) => { for (const s of live) if (s.user === userId && s.org === orgId) s.ws.close(4403, 'access ended'); });
  // Also catches disabled or deleted accounts, removed hosts and signed-out devices.
  const check = setInterval(async () => { try { for (const s of live) if (!await db.prepare('SELECT 1 FROM users u JOIN ssh_profiles p ON p.id=? WHERE u.id=? AND u.disabled=0').get(s.profile, s.user)) s.ws.close(4403, 'access ended'); for (const s of live) if (now() - s.counted.at > 60e3) await usage.save(s); } catch { /* try again next time */ } }, 20e3); check.unref(); app.addHook('onClose', async () => { clearInterval(check); for (const s of [...live]) { live.delete(s); await usage.save(s); s.ws.close(1001); } });

  app.post('/api/rdp/connect', async (req, rep) => { const a = await authed(req); if (!a) return rep.code(401).send({ error: 'unauthenticated' }); const p = PLANS[a.plan] || PLANS.free;
    const pr = await target.find(a, req.body?.id); if (!pr || pr.proto !== 'rdp') return rep.code(404).send({ error: 'host not found' });
    const no = await target.refuse(a, pr); if (no) return rep.code(403).send({ error: no });
    if ([...live].filter((s) => s.user === a.user_id).length >= usage.desktops(a.plan)) return rep.code(429).send({ error: `your plan allows ${usage.desktops(a.plan)} open desktops` });
    const full = await usage.refuse(a.user_id, a.plan); if (full) return rep.code(429).send({ error: full });
    if ((await db.prepare("SELECT count(*) n FROM audit WHERE user_id=? AND event IN ('ssh_connect','rdp_connect') AND ts>?").get(a.user_id, now() - 3600e3)).n >= p.sshPerHour) return rep.code(429).send({ error: 'too many connections this hour, try later' });
    let to; try { to = await target.dial(a, pr); } catch (e) { return rep.code(e.status || 400).send({ error: e.message }); }
    for (const [k, t] of tickets) if (t.exp < now()) tickets.delete(k); const ticket = randomBytes(32).toString('base64url');
    tickets.set(sha256(ticket), { exp: now() + TICKET_MS, user: a.user_id, device: a.device_id, pr, to, allowPlain: req.body?.allowPlain === true });
    await db.prepare('UPDATE ssh_profiles SET last_used=? WHERE id=?').run(now(), pr.id); await audit(a.user_id, 'rdp_connect', `${pr.host}:${pr.port}${pr.via ? ' (via connector)' : ''}`, pr.org_id);
    return { ticket, name: pr.name, host: pr.host, username: pr.username, domain: pr.domain }; });

  app.get('/ws/rdp', { websocket: true }, (ws, req) => {
    if (req.headers.origin !== origin && !isAppOrigin(req.headers.origin)) return ws.close(4403, 'bad origin'); let s = null; let alive = true;
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 25000); ws.on('pong', () => { alive = true; }); ws.on('close', () => { clearInterval(beat); if (live.delete(s) && s.counted) usage.save(s); });
    serveRdp(ws, async (token) => {
      const k = sha256(token), t = tickets.get(k); tickets.delete(k); if (!t || t.exp < now()) throw Object.assign(new Error('ticket'), { http: 401 });
      s = { user: t.user, org: t.pr.org_id, profile: t.pr.id, ws, down: 0, up: 0, counted: { down: 0, up: 0, at: now(), first: true } }; live.add(s); if (t.device) devices.track(t.device, ws);
      return { allowPlain: t.allowPlain, host: t.to.host, port: t.to.port, addr: `${t.pr.host}:${t.pr.port}`, checkCert: async (fp) => {
        // Trust the certificate seen first, then refuse a different one until the user says the PC was reinstalled.
        await db.prepare("UPDATE ssh_profiles SET cert_pin=? WHERE id=? AND cert_pin=''").run(fp, t.pr.id);
        if ((await db.prepare('SELECT cert_pin FROM ssh_profiles WHERE id=?').get(t.pr.id))?.cert_pin !== fp) { await audit(t.user, 'rdp_certificate_changed', t.pr.name, t.pr.org_id); throw new Error('certificate changed'); } } };
    }, { count: (up, down) => { if (s) { s.up += up; s.down += down; } } }).catch(() => ws.close(1011));
  });
}

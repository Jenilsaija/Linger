// Snippets, read-only session sharing, account data tools and the admin dashboard.
import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { PLANS } from './sandbox.js';
import { sha256 } from './db.js';
import { manages } from './teams.js';

export function registerFeatures(app, { db, devices, authed, audit, origin, panes, dataDir, reauth, teams }) {
  const now = () => Date.now();
  const need = async (req, rep, admin = false) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } if (admin && a.role !== 'admin') { rep.code(403).send({ error: 'forbidden' }); return null; } return a; };
  const plan = (a) => PLANS[a.plan] || PLANS.free;

  // ---------- snippets (saved commands)
  const sv = (r) => ({ id: r.id, name: r.name, command: r.command, grp: r.grp || '', created_at: r.created_at });
  const parseSnip = (b, rep) => { const name = String(b.name ?? '').trim(), command = String(b.command ?? ''), grp = String(b.grp ?? '').trim(); const bad = (m) => { rep.code(400).send({ error: m }); return null; };
    if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name)) return bad('give the snippet a name (max 60 characters)'); if (!command.trim() || command.length > 4000 || command.includes('\u0000')) return bad('command is empty or too long (max 4000 characters)');
    if (grp.length > 30 || /[\u0000-\u001f]/.test(grp)) return bad('group name is too long'); return { name, command, grp }; };
  const mine = (a) => [a.user_id, a.org?.active ? a.org.id : ''];
  const VISIBLE = '((user_id=? AND org_id IS NULL) OR org_id=?)'; const edits = (a, r) => (r.org_id ? manages(a) : true); // team snippets are read-only for members
  const count = async (a, shared) => (shared ? await db.prepare('SELECT count(*) n FROM snippets WHERE org_id=?').get(a.org.id) : await db.prepare('SELECT count(*) n FROM snippets WHERE user_id=? AND org_id IS NULL').get(a.user_id)).n;
  const show = (a, r) => ({ ...sv(r), shared: !!r.org_id, canEdit: edits(a, r) });
  app.get('/api/snippets', async (req, rep) => { const a = await need(req, rep); if (!a) return; return { limit: plan(a).snippets, canShare: manages(a), snippets: (await db.prepare(`SELECT * FROM snippets WHERE ${VISIBLE} ORDER BY grp, name`).all(...mine(a))).map((r) => show(a, r)) }; });
  app.post('/api/snippets', async (req, rep) => { const a = await need(req, rep); if (!a) return; const shared = req.body?.shared === true; if (shared && !manages(a)) return rep.code(403).send({ error: 'only team admins can share snippets' });
    if (await count(a, shared) >= plan(a).snippets) return rep.code(429).send({ error: `your plan allows ${plan(a).snippets} snippets` });
    const o = parseSnip(req.body || {}, rep); if (!o) return; const id = randomUUID(); await db.prepare('INSERT INTO snippets(id,user_id,name,command,grp,created_at,org_id) VALUES(?,?,?,?,?,?,?)').run(id, a.user_id, o.name, o.command, o.grp, now(), shared ? a.org.id : null);
    if (shared) await audit(a.user_id, 'team_snippet_add', o.name, a.org.id); return show(a, await db.prepare('SELECT * FROM snippets WHERE id=?').get(id)); });
  const snip = async (a, id, rep) => { const r = await db.prepare(`SELECT * FROM snippets WHERE id=? AND ${VISIBLE}`).get(id, ...mine(a)); if (!r) { rep.code(404).send({ error: 'not found' }); return null; } if (!edits(a, r)) { rep.code(403).send({ error: 'only team admins can change shared snippets' }); return null; } return r; };
  app.post('/api/snippets/:id', async (req, rep) => { const a = await need(req, rep); if (!a) return; const cur = await snip(a, req.params.id, rep); if (!cur) return;
    const o = parseSnip({ ...sv(cur), ...(req.body || {}) }, rep); if (!o) return; await db.prepare('UPDATE snippets SET name=?,command=?,grp=? WHERE id=?').run(o.name, o.command, o.grp, cur.id); if (cur.org_id) await audit(a.user_id, 'team_snippet_edit', o.name, cur.org_id); return show(a, await db.prepare('SELECT * FROM snippets WHERE id=?').get(cur.id)); });
  app.post('/api/snippets/:id/delete', async (req, rep) => { const a = await need(req, rep); if (!a) return; const cur = await snip(a, req.params.id, rep); if (!cur) return; await db.prepare('DELETE FROM snippets WHERE id=?').run(cur.id); if (cur.org_id) await audit(a.user_id, 'team_snippet_delete', cur.name, cur.org_id); return { ok: true }; });

  // ---------- read-only live session sharing. The token is random, shown once, stored only as a hash, expires, and is revocable.
  const viewers = new Map(); // share id -> Set<socket>
  const live = async (a) => await db.prepare('SELECT * FROM shares WHERE user_id=? AND expires_at>?').all(a.user_id, now());
  app.post('/api/panes/:id/share', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const p = panes.get(req.params.id, a.user_id); if (!p) return rep.code(404).send({ error: 'session not found' });
    const mins = Number(req.body?.minutes); if (![15, 60, 1440].includes(mins)) return rep.code(400).send({ error: 'choose 15 minutes, 1 hour or 24 hours' });
    await db.prepare('DELETE FROM shares WHERE expires_at<=?').run(now()); if ((await live(a)).length >= plan(a).shares) return rep.code(429).send({ error: `your plan allows ${plan(a).shares} active share link${plan(a).shares > 1 ? 's' : ''}; revoke one first` });
    const token = randomBytes(24).toString('base64url'); const exp = now() + mins * 60e3; await db.prepare('INSERT INTO shares VALUES(?,?,?,?,?,?)').run(sha256(token), p.id, a.user_id, p.label.slice(0, 60), now(), exp);
    await audit(a.user_id, 'share_create', `${p.id} ${mins}m`); return { url: `${origin}/s/${token}`, expires_at: exp }; });
  app.get('/api/shares', async (req, rep) => { const a = await need(req, rep); if (!a) return; return (await live(a)).map((s) => ({ id: s.id.slice(0, 16), label: s.label, created_at: s.created_at, expires_at: s.expires_at, viewers: viewers.get(s.id)?.size || 0 })); });
  app.post('/api/shares/revoke', async (req, rep) => { const a = await need(req, rep); if (!a) return; const ref = String(req.body?.id || ''); const row = (await live(a)).find((s) => s.id.startsWith(ref) && ref.length >= 8);
    if (!row) return rep.code(404).send({ error: 'not found' }); await db.prepare('DELETE FROM shares WHERE id=?').run(row.id); for (const sock of viewers.get(row.id) || []) sock.close(4410, 'revoked'); await audit(a.user_id, 'share_revoke', row.pane_id); return { ok: true }; });
  app.get('/ws/share/:token', { websocket: true }, async (socket, req) => {
    if (req.headers.origin !== origin) return socket.close(4403, 'bad origin');
    const sh = await db.prepare('SELECT * FROM shares WHERE id=? AND expires_at>?').get(sha256(req.params.token), now()); if (!sh) return socket.close(4404, 'link invalid or expired');
    const p = panes.panes.get(sh.pane_id); if (!p || p.owner !== sh.user_id) return socket.close(4404, 'session ended');
    const set = viewers.get(sh.id) || new Set(); if (set.size >= 10) return socket.close(4429, 'too many viewers'); set.add(socket); viewers.set(sh.id, set);
    const client = { send: (m) => socket.readyState === 1 && socket.send(JSON.stringify(m)), close: () => socket.close(4404, 'session ended') };
    client.send({ t: 'snapshot', d: p.snapshot(), cols: p.cols, rows: p.rows, exited: p.exited, label: p.label }); p.clients.add(client);
    const timer = setTimeout(() => socket.close(4410, 'link expired'), Math.min(sh.expires_at - now(), 2 ** 31 - 1));
    socket.on('message', () => {}); // viewers are strictly read-only: all input is ignored
    socket.on('close', () => { clearTimeout(timer); p.clients.delete(client); set.delete(socket); }); });

  // ---------- account data tools
  app.get('/api/account/activity', async (req, rep) => { const a = await need(req, rep); if (!a) return; return await db.prepare('SELECT ts,event,detail FROM audit WHERE user_id=? ORDER BY id DESC LIMIT 100').all(a.user_id); });
  app.get('/api/account/export', async (req, rep) => { const a = await need(req, rep); if (!a) return; const u = await db.prepare('SELECT email,role,plan,created_at,settings FROM users WHERE id=?').get(a.user_id);
    rep.header('Content-Disposition', 'attachment; filename="linger-export.json"');
    return { exported_at: new Date().toISOString(), account: { email: u.email, role: u.role, plan: u.plan, created_at: u.created_at }, settings: JSON.parse(u.settings || '{}'),
      ssh_hosts: await db.prepare('SELECT name,host,port,username,remote,grp,favorite,theme,via,created_at FROM ssh_profiles WHERE user_id=? AND org_id IS NULL').all(a.user_id), // private keys are never exported
      usage: await db.prepare('SELECT day,opened,resumed,moved FROM usage_days WHERE user_id=? ORDER BY day').all(a.user_id), windows_desktops: await db.prepare('SELECT day,sessions,seconds,down_bytes,up_bytes FROM rdp_days WHERE user_id=? ORDER BY day').all(a.user_id),
      devices: await db.prepare('SELECT name,platform,created_at,last_seen FROM app_devices WHERE user_id=?').all(a.user_id),
      connectors: await db.prepare('SELECT id,name,created_at,last_seen FROM connectors WHERE user_id=?').all(a.user_id), // connector tokens are stored hashed and cannot be exported
      snippets: await db.prepare('SELECT name,command,grp,created_at FROM snippets WHERE user_id=? AND org_id IS NULL').all(a.user_id), activity: await db.prepare('SELECT ts,event,detail FROM audit WHERE user_id=? ORDER BY id DESC LIMIT 500').all(a.user_id),
      note: 'Private keys, the authenticator secret and password hashes are intentionally not included.' }; });
  app.post('/api/account/delete', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (req.body?.confirm !== 'DELETE') return rep.code(400).send({ error: 'type DELETE to confirm' });
    if (a.role === 'admin' && (await db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND disabled=0").get()).n <= 1) return rep.code(400).send({ error: 'you are the only admin; promote another admin first' });
    if (!await reauth(a, req.body?.code, rep)) return; await wipeUser(a.user_id); await audit(null, 'account_delete', a.user_id); rep.clearCookie('kst', { path: '/' }); return { ok: true }; });
  async function wipeUser(id) { await teams.userGone(id); await devices.revoke(id); for (const p of [...panes.panes.values()]) if (p.owner === id) panes.close(p.id, id);
    for (const sock of [...viewers.values()].flatMap((s) => [...s])) { /* viewers die with their panes */ void sock; }
    await db.prepare('DELETE FROM users WHERE id=?').run(id); // cascades: sessions, passkeys, ssh profiles, snippets, shares
    if (dataDir) for (const f of [join(dataDir, 'homes', id), join(dataDir, 'homes', id + '.passwd'), join(dataDir, 'ssh', id)]) rmSync(f, { recursive: true, force: true }); }

  // ---------- admin dashboard
  app.get('/api/admin/stats', async (req, rep) => { if (!await need(req, rep, true)) return; const c = async (q) => (await db.prepare(q).get()).n; const all = [...panes.panes.values()].filter((p) => !p.exited);
    return { users: await c('select count(*) n from users'), admins: await c("select count(*) n from users where role='admin'"), disabled: await c('select count(*) n from users where disabled=1'), pro: await c("select count(*) n from users where plan='pro'"),
      sessionsLive: all.length, sshLive: all.filter((p) => p.kind === 'ssh').length, hosts: await c('select count(*) n from ssh_profiles'), snippets: await c('select count(*) n from snippets'), signins24h: await c(`select count(*) n from audit where event like 'login%' and event not like '%fail%' and ts>${now() - 86400e3}`),
      failed24h: await c(`select count(*) n from audit where event like '%fail%' and ts>${now() - 86400e3}`), newRequests: await c("select count(*) n from inquiries where status='new'"), openInvites: await c(`select count(*) n from invites where used=0 and expires_at>${now()}`), activeShares: await c(`select count(*) n from shares where expires_at>${now()}`) }; });
  app.get('/api/admin/invites', async (req, rep) => { if (!await need(req, rep, true)) return; return await db.prepare('SELECT substr(token_hash,1,12) ref, email, expires_at, used FROM invites ORDER BY expires_at DESC LIMIT 100').all(); });
  app.post('/api/admin/invites/revoke', async (req, rep) => { const a = await need(req, rep, true); if (!a) return; const r = await db.prepare('DELETE FROM invites WHERE substr(token_hash,1,12)=? AND used=0').run(String(req.body?.ref || '')); if (r.changes) await audit(a.user_id, 'invite_revoke', String(req.body.ref)); return { ok: r.changes > 0 }; });
  app.post('/api/admin/user/:id/delete', async (req, rep) => { const a = await need(req, rep, true); if (!a) return; if (req.params.id === a.user_id) return rep.code(400).send({ error: 'use Account settings to delete your own account' });
    const t = await db.prepare('SELECT email FROM users WHERE id=?').get(req.params.id); if (!t) return rep.code(404).send({ error: 'not found' }); await wipeUser(req.params.id); await audit(a.user_id, 'user_delete', req.params.id); return { ok: true }; });
}

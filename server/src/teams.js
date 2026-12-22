// Teams: one owner (who pays), admins, members, shared hosts and snippets, and a team activity log.
//  * A person is in at most one team. Personal hosts, keys and sessions stay private: nobody in the team can see them.
//  * Admins manage shared hosts and members. Members can connect to shared hosts but never see a key.
//  * Leaving or being removed ends that person's open sessions on shared hosts at once.
//  * Managing a team needs a browser session: a lost phone cannot invite or remove people.
import { randomBytes, randomUUID } from 'node:crypto';
import { sha256 } from './db.js';
import { planOf } from './plans.js';
import { line } from './mail.js';

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,100}@[^\s@<>()[\]\\,;:"]{1,100}\.[a-z]{2,}$/i;
const INVITE_MS = 7 * 86400e3;
export const manages = (a) => !!a.org?.active && a.org.role !== 'member';

export function registerTeams(app, { db, authed, audit, reauth, mail, origin, plans, cutAccess }) {
  const now = () => Date.now();
  const need = async (req, rep) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } return a; };
  const manager = async (req, rep, { owner = false } = {}) => {
    const a = await need(req, rep); if (!a) return null; const no = (m, c = 403) => { rep.code(c).send({ error: m }); return null; };
    if (a.device_id) return no('Manage your team on the Linger website.'); if (!a.org) return no('you are not in a team', 404);
    if (owner ? a.org.role !== 'owner' : a.org.role === 'member') return no(owner ? 'only the team owner can do that' : 'only team admins can do that');
    return a;
  };
  const log = (a, event, detail = '', org = a.org) => audit(a.user_id, event, detail, org.id);
  const taken = async (orgId) => (await db.prepare('SELECT (SELECT count(*) FROM org_members WHERE org_id=?) + (SELECT count(*) FROM org_invites WHERE org_id=? AND expires_at>?) n').get(orgId, orgId, now())).n;
  const cleanName = (v) => { const n = String(v ?? '').trim(); return n && n.length <= 60 && line(n, 60) === n ? n : null; };

  // Shared things created by someone who leaves belong to the team, so they move to the owner.
  async function detach(userId, org) {
    await db.batch([['UPDATE ssh_profiles SET user_id=? WHERE org_id=? AND user_id=?', org.owner_id, org.id, userId], ['UPDATE snippets SET user_id=? WHERE org_id=? AND user_id=?', org.owner_id, org.id, userId], ['DELETE FROM org_members WHERE user_id=? AND org_id=?', userId, org.id]]);
    await cutAccess(userId, org.id);
  }

  app.get('/api/team', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    if (!a.org) return { team: null, canCreate: a.ownPlan === 'team' && a.plan === 'team' };
    const o = a.org, admin = o.role !== 'member';
    const members = await db.prepare('SELECT m.user_id id, u.email, m.role, m.joined_at, (SELECT count(*) FROM passkeys p WHERE p.user_id=u.id) passkeys FROM org_members m JOIN users u ON u.id=m.user_id WHERE m.org_id=? ORDER BY m.joined_at').all(o.id);
    return { team: { id: o.id, name: o.name, role: o.role, active: o.active, seats: o.seats, used: await taken(o.id), requirePasskey: o.requirePasskey },
      members: members.map((m) => ({ id: m.id, email: m.email, role: m.role, joined_at: m.joined_at, you: m.id === a.user_id, ...(admin ? { passkey: m.passkeys > 0 } : {}) })),
      invites: admin ? (await db.prepare('SELECT token_hash,email,role,expires_at FROM org_invites WHERE org_id=? AND expires_at>? ORDER BY expires_at').all(o.id, now())).map((i) => ({ ref: i.token_hash.slice(0, 16), email: i.email, role: i.role, expires_at: i.expires_at })) : [] }; });

  app.post('/api/team', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (a.device_id) return rep.code(403).send({ error: 'Create your team on the Linger website.' });
    if (a.org) return rep.code(409).send({ error: 'you are already in a team' }); if (a.ownPlan !== 'team' || a.plan !== 'team') return rep.code(403).send({ error: 'creating a team needs the Team plan' });
    const name = cleanName(req.body?.name); if (!name) return rep.code(400).send({ error: 'give the team a name (max 60 characters)' });
    const id = randomUUID(); try { await db.batch([['INSERT INTO orgs(id,name,owner_id,require_passkey,created_at) VALUES(?,?,?,0,?)', id, name, a.user_id, now()], ["INSERT INTO org_members(user_id,org_id,role,joined_at) VALUES(?,?,'owner',?)", a.user_id, id, now()]]); } catch { return rep.code(409).send({ error: 'you already have a team' }); }
    await log(a, 'team_create', name, { id }); return { ok: true }; });

  app.post('/api/team/update', async (req, rep) => { const a = await manager(req, rep); if (!a) return; const b = req.body || {};
    if (b.name !== undefined) { const name = cleanName(b.name); if (!name) return rep.code(400).send({ error: 'give the team a name (max 60 characters)' }); await db.prepare('UPDATE orgs SET name=? WHERE id=?').run(name, a.org.id); await log(a, 'team_rename', name); }
    if (b.requirePasskey !== undefined) { const on = b.requirePasskey === true;
      if (on && !await db.prepare('SELECT 1 FROM passkeys WHERE user_id=?').get(a.user_id)) return rep.code(400).send({ error: 'add a passkey to your own account first' });
      await db.prepare('UPDATE orgs SET require_passkey=? WHERE id=?').run(on ? 1 : 0, a.org.id); await log(a, 'team_require_passkey', on ? 'on' : 'off'); }
    return { ok: true }; });

  // The same code works for someone new (it doubles as the invitation to create an account) and for someone who already has an account,
  // and the answer is identical in both cases, so inviting does not reveal who uses Linger.
  app.post('/api/team/invite', async (req, rep) => { const a = await manager(req, rep); if (!a) return; if (!a.org.active) return rep.code(403).send({ error: 'the Team plan has ended' });
    const email = String(req.body?.email || '').toLowerCase().trim(), role = req.body?.role === 'admin' ? 'admin' : 'member'; if (!EMAIL.test(email)) return rep.code(400).send({ error: 'enter a valid email address' });
    if (role === 'admin' && a.org.role !== 'owner') return rep.code(403).send({ error: 'only the team owner can invite admins' });
    if (await db.prepare('SELECT 1 FROM org_members m JOIN users u ON u.id=m.user_id WHERE m.org_id=? AND u.email=?').get(a.org.id, email)) return rep.code(409).send({ error: 'that person is already in your team' });
    if ((await db.prepare("SELECT count(*) n FROM audit WHERE org_id=? AND event='team_invite' AND ts>?").get(a.org.id, now() - 86400e3)).n >= 50) return rep.code(429).send({ error: 'too many invitations today, try again tomorrow' });
    await db.prepare('DELETE FROM org_invites WHERE org_id=? AND email=?').run(a.org.id, email);
    if (await taken(a.org.id) >= a.org.seats) return rep.code(409).send({ error: `all ${a.org.seats} seats are used (open invitations count); contact us to add more` });
    const token = randomBytes(24).toString('base64url'), h = sha256(token), exp = now() + INVITE_MS;
    await db.batch([['INSERT INTO org_invites(token_hash,org_id,email,role,expires_at) VALUES(?,?,?,?,?)', h, a.org.id, email, role, exp], ['INSERT INTO invites(token_hash,email,expires_at,used) VALUES(?,?,?,0)', h, email, exp]]);
    await log(a, 'team_invite', `${email} (${role})`); const url = `${origin}/team#join=${token}`;
    const sent = await mail.send(email, `Join ${a.org.name} on Linger`, [`${a.email} invited you to the team "${a.org.name}" on Linger, which gives you access to its shared servers.`, `Open this link within 7 days: ${url}`, 'If you did not expect this, ignore this message.']);
    return { url, sent, email }; });
  app.post('/api/team/invite/revoke', async (req, rep) => { const a = await manager(req, rep); if (!a) return; const ref = String(req.body?.ref || '');
    const i = /^[0-9a-f]{16}$/.test(ref) && await db.prepare('SELECT token_hash,email FROM org_invites WHERE org_id=? AND substr(token_hash,1,16)=?').get(a.org.id, ref); if (!i) return rep.code(404).send({ error: 'not found' });
    await db.batch([['DELETE FROM org_invites WHERE token_hash=?', i.token_hash], ['DELETE FROM invites WHERE token_hash=? AND used=0', i.token_hash]]); await log(a, 'team_invite_revoke', i.email); return { ok: true }; });

  // Also used right after sign-up. Deleting the row is what claims the invitation, so it works only once.
  async function join(user, token) {
    if (typeof token !== 'string' || token.length > 100 || await plans.orgOf(user.id)) return null;
    const i = await db.prepare('DELETE FROM org_invites WHERE token_hash=? AND expires_at>? RETURNING *').get(sha256(token), now()); if (!i) return null;
    const o = await db.prepare('SELECT o.*, u.email owner_email FROM orgs o JOIN users u ON u.id=o.owner_id WHERE o.id=?').get(i.org_id); if (!o) return null;
    try { await db.batch([['INSERT INTO org_members(user_id,org_id,role,joined_at) VALUES(?,?,?,?)', user.id, o.id, i.role, now()], ['DELETE FROM invites WHERE token_hash=? AND used=0', i.token_hash]]); } catch { return null; }
    await audit(user.id, 'team_join', user.email, o.id); await mail.send(o.owner_email, `${user.email} joined ${o.name}`, [`${user.email} accepted the invitation to your Linger team "${o.name}".`, `Manage your team: ${origin}/team`]); return o;
  }
  app.post('/api/team/join', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (a.org) return rep.code(409).send({ error: 'you are already in a team; leave it first' });
    const o = await join({ id: a.user_id, email: a.email }, req.body?.token); return o ? { ok: true, name: o.name } : rep.code(400).send({ error: 'this invitation is invalid or has expired' }); });

  app.post('/api/team/members/:id', async (req, rep) => { const a = await manager(req, rep, { owner: true }); if (!a) return; const role = req.body?.role; if (!['admin', 'member'].includes(role)) return rep.code(400).send({ error: 'bad role' });
    const r = await db.prepare("UPDATE org_members SET role=? WHERE user_id=? AND org_id=? AND role<>'owner'").run(role, req.params.id, a.org.id); if (!r.changes) return rep.code(404).send({ error: 'not found' }); await log(a, 'team_role', `${req.params.id}: ${role}`); return { ok: true }; });
  app.post('/api/team/members/:id/remove', async (req, rep) => { const a = await manager(req, rep); if (!a) return;
    const m = await db.prepare('SELECT m.user_id, m.role, u.email FROM org_members m JOIN users u ON u.id=m.user_id WHERE m.user_id=? AND m.org_id=?').get(req.params.id, a.org.id); if (!m) return rep.code(404).send({ error: 'not found' });
    if (m.role === 'owner' || m.user_id === a.user_id || (m.role === 'admin' && a.org.role !== 'owner')) return rep.code(403).send({ error: m.user_id === a.user_id ? 'use Leave team instead' : 'only the team owner can remove an admin' });
    await detach(m.user_id, a.org); await log(a, 'team_remove', m.email); await mail.send(m.email, `You were removed from ${a.org.name}`, [`You no longer have access to the shared servers of the team "${a.org.name}" on Linger. Your own account and hosts are unchanged.`]); return { ok: true }; });
  app.post('/api/team/leave', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (!a.org) return rep.code(404).send({ error: 'you are not in a team' }); if (a.org.role === 'owner') return rep.code(400).send({ error: 'the owner cannot leave; delete the team instead' });
    await detach(a.user_id, a.org); await log(a, 'team_leave', a.email); return { ok: true }; });
  // Shared hosts go back to the owner as personal hosts, so no server access is lost by accident.
  app.post('/api/team/delete', async (req, rep) => { const a = await manager(req, rep, { owner: true }); if (!a) return; if (!await reauth(a, req.body?.code, rep)) return; const id = a.org.id;
    const members = await db.prepare('SELECT user_id FROM org_members WHERE org_id=? AND user_id<>?').all(id, a.user_id);
    await db.batch([['DELETE FROM org_members WHERE org_id=?', id], ['DELETE FROM orgs WHERE id=?', id]]); for (const m of members) await cutAccess(m.user_id, id);
    await db.batch([['UPDATE ssh_profiles SET user_id=?, org_id=NULL WHERE org_id=?', a.user_id, id], ['UPDATE snippets SET user_id=?, org_id=NULL WHERE org_id=?', a.user_id, id]]); await audit(a.user_id, 'team_delete', a.org.name); return { ok: true }; });

  app.get('/api/team/activity', async (req, rep) => { const a = await manager(req, rep); if (!a) return;
    const rows = await db.prepare('SELECT a.ts, a.event, a.detail, u.email FROM audit a LEFT JOIN users u ON u.id=a.user_id WHERE a.org_id=? ORDER BY a.id DESC LIMIT ?').all(a.org.id, req.query?.format === 'csv' ? 10000 : 200);
    if (req.query?.format !== 'csv') return rows;
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; // a leading = would run as a formula in a spreadsheet
    rep.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="linger-team-activity.csv"');
    return ['time,person,event,detail', ...rows.map((r) => [new Date(r.ts).toISOString(), r.email || 'deleted account', r.event, r.detail].map(cell).join(','))].join('\n') + '\n'; });

  return {
    join,
    // Before an account is deleted: a team owner's team ends with it, a member's shared hosts stay with the team.
    async userGone(userId) { const o = await plans.orgOf(userId); if (!o) return; if (o.owner_id !== userId) return detach(userId, o);
      const members = await db.prepare('SELECT user_id FROM org_members WHERE org_id=?').all(o.id); for (const m of members) await cutAccess(m.user_id, o.id);
      await db.batch([['DELETE FROM ssh_profiles WHERE org_id=?', o.id], ['DELETE FROM snippets WHERE org_id=?', o.id]]); },
  };
}

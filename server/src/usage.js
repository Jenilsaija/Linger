// How Linger is used, counted on the operator's own server: who opened a session on which day, and whether they came back to one.
// No terminal contents, addresses or third parties. Rows disappear with the account and after 400 days.
import { sha256 } from './db.js';
import { planOf } from './plans.js';

const DAY = 86400e3, AWAY_MS = 30e3; export const KEEP_MS = 400 * DAY;
export const PRICES = { pro: 9, team: 19 }; // US dollars a month, as on the pricing page; a team pays per person, for at least 3
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
export const deviceOf = (a, req) => (a.device_id ? 'app|' + a.device_id : 'web|' + sha256(String(req.headers['user-agent'] || '')).slice(0, 16));

export function makeUsage({ db, now = () => Date.now() }) {
  const add = async (user, { opened = 0, resumed = 0, moved = 0 }) => { try {
    await db.prepare('INSERT INTO usage_days(user_id,day,opened,resumed,moved) VALUES(?,?,?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET opened=usage_days.opened+?, resumed=usage_days.resumed+?, moved=usage_days.moved+?').run(user, dayOf(now()), opened, resumed, moved, opened, resumed, moved);
  } catch (e) { console.error('usage not counted:', e.message); } }; // counting must never get in the way of a terminal
  return {
    opened: (user) => add(user, { opened: 1 }),
    // Coming back = nobody was looking at this session for 30 seconds or more. Moved = the last look was on another device.
    // The server forgets the last look when it restarts, so these numbers are a little low rather than too high.
    async attached(user, pane, device) { const was = pane.lastLook; pane.lastLook = { device, at: null }; if (!was) return add(user, {}); const moved = was.device !== device ? 1 : 0; const back = was.at !== null && now() - was.at >= AWAY_MS ? 1 : 0; await add(user, { resumed: back, moved }); },
    left(pane, device) { if (!pane.clients.size) pane.lastLook = { device, at: now() }; },
    async report(weeks = 12) {
      const t = now(), users = await db.prepare('SELECT id,plan,plan_until,seats,disabled,created_at FROM users').all(), rows = await db.prepare('SELECT user_id,day,resumed,moved FROM usage_days WHERE day>?').all(dayOf(t - weeks * 7 * DAY));
      const active = Array.from({ length: weeks }, () => new Set()), last7 = new Set(), movedOn = new Map(); let resumed = 0;
      for (const r of rows) { const ago = Math.floor((Date.parse(dayOf(t)) - Date.parse(r.day)) / DAY), w = Math.floor(ago / 7); if (active[w]) active[w].add(r.user_id); if (w === 0) { last7.add(r.user_id); resumed += r.resumed; } if (r.moved && (!movedOn.has(r.user_id) || r.day < movedOn.get(r.user_id))) movedOn.set(r.user_id, r.day); }
      const on = users.filter((u) => !u.disabled), old = on.filter((u) => u.created_at < t - 28 * DAY), fresh = on.filter((u) => u.created_at < t - 7 * DAY && u.created_at > t - weeks * 7 * DAY);
      const paying = on.map((u) => ({ plan: planOf(u, t), seats: Math.max(3, u.seats || 0) })).filter((u) => PRICES[u.plan]);
      return { weeks: active.map((s, i) => ({ from: dayOf(t - (i * 7 + 6) * DAY), users: s.size })).reverse(), activeNow: last7.size, resumedThisWeek: resumed,
        stayed: { of: old.length, n: old.filter((u) => last7.has(u.id)).length }, secondDevice: { of: fresh.length, n: fresh.filter((u) => movedOn.has(u.id) && Date.parse(movedOn.get(u.id)) <= u.created_at + 7 * DAY).length },
        paying: { pro: paying.filter((u) => u.plan === 'pro').length, team: paying.filter((u) => u.plan === 'team').length, monthly: paying.reduce((s, u) => s + (u.plan === 'team' ? PRICES.team * u.seats : PRICES.pro), 0) } };
    },
  };
}

export function registerUsage(app, { authed, usage, rdpUsage }) {
  app.get('/api/admin/usage', async (req, rep) => { const a = await authed(req); if (a?.role !== 'admin') return rep.code(a ? 403 : 401).send({ error: 'forbidden' }); return { ...await usage.report(), rdp: rdpUsage ? await rdpUsage.report() : null }; });
}

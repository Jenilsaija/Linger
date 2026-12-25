// How much data Windows desktops use, so that limits and prices can follow from real numbers. One row for each person and day.
// Limits are off until the operator sets them (see limitsFromEnv). A limit refuses the next connection; it never cuts an open desktop.
import { PLANS } from './sandbox.js';

const DAY = 86400e3, GB = 1e9; const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
// KESTREL_RDP_DESKTOPS_FREE=1 (open at once) and KESTREL_RDP_GB_FREE=5 (a calendar month, UTC), and the same for _PRO and _TEAM.
export function limitsFromEnv(env) { const out = {}; for (const p of Object.keys(PLANS)) { const read = (k) => { const s = env[`KESTREL_RDP_${k}_${p.toUpperCase()}`]; if (s === undefined || s === '') return null; const n = Number(s); if (!(n >= 0)) throw new Error(`KESTREL_RDP_${k}_${p.toUpperCase()} must be a number`); return n; }; out[p] = { desktops: read('DESKTOPS'), gb: read('GB') }; } return out; }

export function makeRdpUsage({ db, limits = {}, now = () => Date.now() }) {
  const of = (plan) => limits[plan] || {};
  return {
    desktops: (plan) => of(plan).desktops ?? (PLANS[plan] || PLANS.free).panes,
    async refuse(user, plan) { const gb = of(plan).gb ?? null; if (gb === null) return ''; return await this.month(user) >= gb * GB ? `You have used the ${gb} GB for Windows desktops that your plan includes this month. It starts again on the 1st.` : ''; },
    async month(user) { const r = await db.prepare('SELECT SUM(down_bytes+up_bytes) n FROM rdp_days WHERE user_id=? AND day>=?').get(user, dayOf(now()).slice(0, 8) + '01'); return Number(r?.n || 0); },
    limitBytes: (plan) => (of(plan).gb ?? null) === null ? null : of(plan).gb * GB,
    // s: { user, opened, down, up, counted: {down, up, at} }. Adds what happened since the last time.
    async save(s) { const t = now(), c = s.counted, d = s.down - c.down, u = s.up - c.up, secs = Math.round((t - c.at) / 1000), first = c.first ? 1 : 0; if (!d && !u && !first && secs < 1) return; s.counted = { down: s.down, up: s.up, at: t, first: false };
      try { await db.prepare('INSERT INTO rdp_days(user_id,day,sessions,seconds,down_bytes,up_bytes) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET sessions=rdp_days.sessions+?, seconds=rdp_days.seconds+?, down_bytes=rdp_days.down_bytes+?, up_bytes=rdp_days.up_bytes+?').run(s.user, dayOf(t), first, secs, d, u, first, secs, d, u); } catch (e) { console.error('RDP use not counted:', e.message); } },
    async report() {
      const from = dayOf(now() - 29 * DAY), r = await db.prepare('SELECT COUNT(DISTINCT user_id) users, SUM(sessions) sessions, SUM(seconds) seconds, SUM(down_bytes) down, SUM(up_bytes) up FROM rdp_days WHERE day>=?').get(from), n = (x) => Number(x || 0), bytes = n(r.down) + n(r.up);
      const top = await db.prepare('SELECT u.email, u.plan, SUM(d.sessions) sessions, SUM(d.seconds) seconds, SUM(d.down_bytes+d.up_bytes) bytes FROM rdp_days d JOIN users u ON u.id=d.user_id WHERE d.day>=? GROUP BY u.id, u.email, u.plan ORDER BY SUM(d.down_bytes+d.up_bytes) DESC LIMIT 10').all(from);
      return { days: 30, users: n(r.users), sessions: n(r.sessions), seconds: n(r.seconds), bytes, perHour: n(r.seconds) ? Math.round(bytes / (n(r.seconds) / 3600)) : 0, perSession: n(r.sessions) ? Math.round(bytes / n(r.sessions)) : 0, top: top.map((x) => ({ email: x.email, plan: x.plan, sessions: n(x.sessions), seconds: n(x.seconds), bytes: n(x.bytes) })), limits };
    },
  };
}

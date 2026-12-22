// What an account may use right now. A plan can have an end date; after it there are 7 days of grace, then the account counts as Free.
// Nothing is deleted when a plan ends: the limits only stop people from adding or opening more.
// A team is active while its OWNER has the Team plan. Everyone in an active team gets Team limits.
import { PLANS } from './sandbox.js';

export const GRACE_MS = 7 * 86400e3;
export const planOf = (u, at = Date.now()) => (PLANS[u.plan] && !(u.plan_until && u.plan_until + GRACE_MS < at) ? u.plan : 'free');

export function makePlans({ db }) {
  async function orgOf(userId) {
    const o = await db.prepare(`SELECT o.id, o.name, o.owner_id, o.require_passkey, m.role, w.plan, w.plan_until, w.seats, w.disabled
      FROM org_members m JOIN orgs o ON o.id=m.org_id JOIN users w ON w.id=o.owner_id WHERE m.user_id=?`).get(userId);
    return o ? { id: o.id, name: o.name, owner_id: o.owner_id, role: o.role, requirePasskey: !!o.require_passkey, seats: Math.max(3, o.seats || 0), active: !o.disabled && planOf(o) === 'team' } : null;
  }
  // Adds the team and the plan that really applies to a signed-in user's row.
  async function enrich(a) {
    if (!a) return a; const org = await orgOf(a.user_id);
    return { ...a, ownPlan: a.plan, plan: org?.active ? 'team' : planOf(a), org };
  }
  return { orgOf, enrich };
}

// Hourly housekeeping: plan reminders, the return to Free, and expired rows.
import { GRACE_MS } from './plans.js';
import { KEEP_MS } from './usage.js';

const DAY = 86400e3;
// plan_notice remembers the last message sent for this end date, so nobody gets the same one twice. Setting a new end date resets it.
const STEPS = [[14 * DAY, 1], [3 * DAY, 2], [0, 3]];

export async function runUpkeep({ db, mail, audit, origin, now = Date.now() }) {
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  for (const u of await db.prepare("SELECT id,email,plan,plan_until,plan_notice FROM users WHERE plan<>'free' AND plan_until IS NOT NULL AND disabled=0 AND plan_until<=?").all(now + 14 * DAY)) {
    const name = u.plan[0].toUpperCase() + u.plan.slice(1);
    if (u.plan_until + GRACE_MS < now) {
      // The end date is part of the condition: an admin may have extended the plan a moment ago.
      const r = await db.prepare("UPDATE users SET plan='free', plan_until=NULL, plan_notice=0 WHERE id=? AND plan_until=?").run(u.id, u.plan_until);
      if (r.changes) { await audit(u.id, 'plan_ended', u.plan); await mail.send(u.email, `Your Linger ${name} plan has ended`, [`Your account is now on the Free plan. Nothing was deleted. You cannot add more than the Free plan allows until you renew.`, `To renew: ${origin}/contact`]); }
      continue;
    }
    const step = STEPS.filter(([before]) => u.plan_until - before <= now).at(-1)?.[1]; if (!step || step <= u.plan_notice) continue;
    if ((await db.prepare('UPDATE users SET plan_notice=? WHERE id=? AND plan_until=? AND plan_notice<?').run(step, u.id, u.plan_until, step)).changes)
      await mail.send(u.email, step === 3 ? `Your Linger ${name} plan ended on ${day(u.plan_until)}` : `Your Linger ${name} plan ends on ${day(u.plan_until)}`,
        [step === 3 ? `You can keep using it until ${day(u.plan_until + GRACE_MS)}. After that your account returns to the Free plan. Nothing will be deleted.` : `After that you have 7 more days before your account returns to the Free plan. Nothing will be deleted.`, `To renew: ${origin}/contact`]);
  }
  await db.prepare('DELETE FROM app_errors WHERE last_at<?').run(now - 30 * DAY); await db.prepare('DELETE FROM status_days WHERE day<?').run(day(now - 100 * DAY)); for (const t of ['usage_days', 'rdp_days']) await db.prepare(`DELETE FROM ${t} WHERE day<?`).run(day(now - KEEP_MS));
  for (const [t, col] of [['sessions', 'expires_at'], ['challenges', 'expires_at'], ['org_invites', 'expires_at'], ['app_devices', 'expires_at'], ['shares', 'expires_at'], ['login_fail', 'until']]) await db.prepare(`DELETE FROM ${t} WHERE ${col}<?`).run(now);
}

export function startUpkeep(app, deps) {
  let busy = false; const go = async () => { if (busy) return; busy = true; try { await runUpkeep(deps); } catch (e) { console.error('upkeep failed:', e.message); } finally { busy = false; } };
  const first = setTimeout(go, 30e3), every = setInterval(go, 3600e3); first.unref(); every.unref();
  app.addHook('onClose', async () => { clearTimeout(first); clearInterval(every); });
}

// One-time recovery codes for people who lost their authenticator. Each has 60 random bits, is stored only as a hash and works once.
// A code replaces the authenticator code, never the password: an account with a password still needs it.
import { randomInt } from 'node:crypto';
import { sha256 } from './db.js';

const ABC = 'abcdefghjkmnpqrstuvwxyz23456789', COUNT = 10; // no 0/o, 1/l/i
const norm = (c) => String(c ?? '').toLowerCase().replace(/[\s-]/g, '');
export const looksLikeRecovery = (c) => { const n = norm(c); return n.length === 13 && [...n].every((x) => ABC.includes(x)); };
const hash = (userId, c) => sha256(`recovery|${userId}|${norm(c)}`);

export function makeRecovery({ db }) {
  return {
    left: async (userId) => (await db.prepare('SELECT count(*) n FROM recovery_codes WHERE user_id=? AND used_at IS NULL').get(userId)).n,
    // Makes a new set. The old codes stop working.
    async create(userId) {
      const codes = Array.from({ length: COUNT }, () => { const c = Array.from({ length: 13 }, () => ABC[randomInt(ABC.length)]).join(''); return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`; });
      await db.batch([['DELETE FROM recovery_codes WHERE user_id=?', userId], ...codes.map((c) => ['INSERT INTO recovery_codes(code_hash,user_id,created_at) VALUES(?,?,?)', hash(userId, c), userId, Date.now()])]);
      return codes;
    },
    // The single UPDATE makes sure two requests cannot both use the same code.
    async use(userId, c) { return looksLikeRecovery(c) && (await db.prepare('UPDATE recovery_codes SET used_at=? WHERE code_hash=? AND user_id=? AND used_at IS NULL').run(Date.now(), hash(userId, c), userId)).changes === 1; },
  };
}

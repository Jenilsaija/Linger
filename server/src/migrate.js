// Numbered database changes. init.sql is the starting point; everything after it is a step here, applied once, in order, in a transaction.
// Rules: never edit or renumber a released step. Only add tables, columns with defaults, and indexes, so the version before still runs on
// the changed database and `install.sh --rollback` stays safe. Statements must work on both SQLite and PostgreSQL.
export const STEPS = [
  { id: 2, name: 'errors, daily status and incidents', sql: [
    "CREATE TABLE app_errors (id TEXT PRIMARY KEY, place TEXT NOT NULL, message TEXT NOT NULL, stack TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 1, first_at BIGINT NOT NULL, last_at BIGINT NOT NULL)",
    'CREATE TABLE status_days (day TEXT PRIMARY KEY, first_at BIGINT NOT NULL, good INTEGER NOT NULL DEFAULT 0, bad INTEGER NOT NULL DEFAULT 0)',
    "CREATE TABLE incidents (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)",
  ] },
  { id: 3, name: 'passkey sign-ins, usage and RDP traffic', sql: [
    // A table of its own, because the version before adds sessions without naming the columns.
    'CREATE TABLE passkey_sessions (token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE, at BIGINT NOT NULL)',
    'CREATE TABLE usage_days (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, opened INTEGER NOT NULL DEFAULT 0, resumed INTEGER NOT NULL DEFAULT 0, moved INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day))',
    'CREATE INDEX usage_days_day ON usage_days(day)',
    'CREATE TABLE rdp_days (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, sessions INTEGER NOT NULL DEFAULT 0, seconds BIGINT NOT NULL DEFAULT 0, down_bytes BIGINT NOT NULL DEFAULT 0, up_bytes BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day))',
    'CREATE INDEX rdp_days_day ON rdp_days(day)',
  ] },
];
const TABLE = 'CREATE TABLE IF NOT EXISTS schema_steps (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)';
const newer = (ids, steps) => { const last = Math.max(1, ...steps.map((s) => s.id)); if (ids.some((i) => i > last)) console.log('note: this database was used by a newer version of Linger'); };

export function migrateSqlite(db, steps = STEPS) {
  db.transaction(() => {
    db.exec(TABLE); const done = db.prepare('SELECT id FROM schema_steps').all().map((r) => r.id); newer(done, steps);
    for (const s of steps) if (!done.includes(s.id)) { for (const q of s.sql) db.exec(q); db.prepare('INSERT INTO schema_steps VALUES(?,?,?)').run(s.id, s.name, Date.now()); }
  }).immediate(); // takes the write lock first, so two processes starting together cannot both apply a step
}
export async function migratePostgres(tx, steps = STEPS) { // tx already holds the advisory lock
  await tx.unsafe(TABLE); const done = (await tx.unsafe('SELECT id FROM schema_steps')).map((r) => r.id); newer(done, steps);
  for (const s of steps) if (!done.includes(s.id)) { for (const q of s.sql) await tx.unsafe(q); await tx.unsafe('INSERT INTO schema_steps VALUES($1,$2,$3)', [s.id, s.name, Date.now()]); }
}

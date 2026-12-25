import { readFileSync } from 'node:fs';
import { migrateSqlite, migratePostgres } from './migrate.js';
import Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';

const postgresSchema = readFileSync(new URL('../init.sql', import.meta.url), 'utf8');
const sqliteSchema = postgresSchema.replace('BIGSERIAL PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT');

// Columns added before numbered steps existed. New changes go in migrate.js.
// Columns added after the first release. CREATE TABLE IF NOT EXISTS does not change an existing table, so both databases get them here.
const COLUMNS = [
  ['users', 'plan_until BIGINT'], ['users', "plan_note TEXT NOT NULL DEFAULT ''"], ['users', 'plan_notice INTEGER NOT NULL DEFAULT 0'], ['users', 'seats INTEGER NOT NULL DEFAULT 0'],
  ['ssh_profiles', 'org_id TEXT'], ['ssh_profiles', "proto TEXT NOT NULL DEFAULT 'ssh'"], ['ssh_profiles', "domain TEXT NOT NULL DEFAULT ''"], ['ssh_profiles', "cert_pin TEXT NOT NULL DEFAULT ''"],
  ['snippets', 'org_id TEXT'], ['audit', 'org_id TEXT'],
];
const INDEXES = ['CREATE INDEX IF NOT EXISTS ssh_profiles_org ON ssh_profiles(org_id)', 'CREATE INDEX IF NOT EXISTS snippets_org ON snippets(org_id)', 'CREATE INDEX IF NOT EXISTS audit_org ON audit(org_id)', 'CREATE INDEX IF NOT EXISTS audit_user ON audit(user_id)'];

export async function openDb(path, url = process.env.KESTREL_DATABASE_URL || process.env.DATABASE_URL) {
  if (url) return openPostgres(url);
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(sqliteSchema);
  for (const ddl of ["ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'", 'ALTER TABLE users ADD COLUMN password_hash TEXT', "ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'"]) { try { db.exec(ddl); } catch {} }
  // Local shells on the Linger host are an admin-granted permission (default off). Existing admins keep access once, at migration.
  let addedLocal = false; try { db.exec('ALTER TABLE users ADD COLUMN local_shell INTEGER NOT NULL DEFAULT 0'); addedLocal = true; } catch {}
  if (addedLocal) db.exec("UPDATE users SET local_shell=1 WHERE role='admin'");
  for (const ddl of ["ALTER TABLE ssh_profiles ADD COLUMN grp TEXT NOT NULL DEFAULT ''", 'ALTER TABLE ssh_profiles ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0', "ALTER TABLE ssh_profiles ADD COLUMN theme TEXT NOT NULL DEFAULT ''", "ALTER TABLE ssh_profiles ADD COLUMN via TEXT NOT NULL DEFAULT ''"]) { try { db.exec(ddl); } catch {} }
  const has = (t, c) => db.prepare(`SELECT 1 FROM pragma_table_info('${t}') WHERE name=?`).get(c);
  for (const [t, c] of COLUMNS) if (!has(t, c.split(' ')[0])) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`);
  for (const ddl of INDEXES) db.exec(ddl);
  migrateSqlite(db);
  db.batch = db.transaction(statements => {
    for (const [query, ...args] of statements) db.prepare(query).run(...args);
  });
  return db;
}

// Linger queries use ? exclusively for bound values.
function execute(sql, query, args) {
  let index = 0;
  return sql.unsafe(query.replace(/\?/g, () => '$' + ++index), args);
}

async function openPostgres(url) {
  if (!/^postgres(ql)?:\/\//i.test(url)) throw new Error('Expected a PostgreSQL connection URL');
  const { default: postgres } = await import('postgres');
  const sql = postgres(url, {
    // Millisecond timestamps and COUNT results must match SQLite's numeric values.
    types: { int8: { to: 20, from: [20], serialize: String, parse: Number } },
  });
  try {
    await sql.begin(async tx => {
      await tx.unsafe('SELECT pg_advisory_xact_lock(7236451)'); // one process at a time
      for (const ddl of postgresSchema.split(';')) if (ddl.trim()) await tx.unsafe(ddl);
      for (const [t, c] of COLUMNS) await tx.unsafe(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c}`);
      for (const ddl of INDEXES) await tx.unsafe(ddl);
      await migratePostgres(tx);
    });
  } catch (error) {
    await sql.end();
    throw error;
  }
  return {
    prepare(query) {
      return {
        async get(...args) { return (await execute(sql, query, args))[0]; },
        async all(...args) { return await execute(sql, query, args); },
        async run(...args) { return { changes: (await execute(sql, query, args)).count }; },
      };
    },
    batch(statements) {
      return sql.begin(async tx => {
        for (const [query, ...args] of statements) await execute(tx, query, args);
      });
    },
    close: () => sql.end(),
  };
}
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
// AES-256-GCM for secrets at rest. Key comes from env (32 bytes, base64), never from the repo.
// oldKeys are only for reading: they are used while the master key is being changed (see rotate.js). What is written always uses the current key.
export function makeVault(keyB64, oldKeys = '') {
  const parse = (b64, name) => { const k = Buffer.from(b64 || '', 'base64'); if (k.length !== 32) throw new Error(`${name} must be 32 bytes base64 (openssl rand -base64 32)`); return k; };
  const key = parse(keyB64, 'KESTREL_MASTER_KEY'), old = String(oldKeys || '').split(',').map((k) => k.trim()).filter(Boolean).map((k) => parse(k, 'KESTREL_MASTER_KEY_OLD'));
  const read = (b64, k) => { const b = Buffer.from(b64, 'base64'); const d = createDecipheriv('aes-256-gcm', k, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  return {
    seal(txt) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(txt, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); },
    // Every value carries a check, so a wrong key fails instead of returning nonsense.
    open(b64) { try { return read(b64, key); } catch (e) { for (const k of old) try { return read(b64, k); } catch { /* not this one */ } throw e; } },
    isCurrent(b64) { try { read(b64, key); return true; } catch { return false; } },
  };
}

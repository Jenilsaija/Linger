import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';

const postgresSchema = readFileSync(new URL('../init.sql', import.meta.url), 'utf8');
const sqliteSchema = postgresSchema.replace('BIGSERIAL PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT');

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
    // One catalog lookup per cold start. Only bootstrap a missing table or index.
    const relations = [...postgresSchema.matchAll(/CREATE (?:TABLE|INDEX) IF NOT EXISTS (\w+)/gi)].map(m => m[1]);
    const [schema] = await sql`
      SELECT bool_and(to_regclass(name) IS NOT NULL) AS ready
      FROM unnest(string_to_array(${relations.join(',')}, ',')) AS expected(name)`;
    if (!schema.ready) {
      await sql.begin(async tx => {
        await tx`SELECT pg_advisory_xact_lock(873150624)`;
        await tx`SET LOCAL client_min_messages = warning`;
        for (const ddl of postgresSchema.split(';')) if (ddl.trim()) await tx.unsafe(ddl);
      });
    }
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
export function makeVault(keyB64) {
  const key = Buffer.from(keyB64 || '', 'base64');
  if (key.length !== 32) throw new Error('KESTREL_MASTER_KEY must be 32 bytes base64 (openssl rand -base64 32)');
  return {
    seal(txt) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(txt, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); },
    open(b64) { const b = Buffer.from(b64, 'base64'); const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); },
  };
}

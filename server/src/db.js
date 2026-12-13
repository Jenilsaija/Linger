import Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';

export function openDb(path) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON');
  db.exec(`
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, totp_enc TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user', disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS invites(token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, ua TEXT);
  CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, event TEXT NOT NULL, detail TEXT);
  CREATE TABLE IF NOT EXISTS login_fail(key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
  `);
  for (const ddl of ["ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'", 'ALTER TABLE users ADD COLUMN password_hash TEXT', "ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'", "ALTER TABLE ssh_profiles ADD COLUMN grp TEXT NOT NULL DEFAULT ''", 'ALTER TABLE ssh_profiles ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0', "ALTER TABLE ssh_profiles ADD COLUMN theme TEXT NOT NULL DEFAULT ''"]) { try { db.exec(ddl); } catch {} }
  // Local shells on the Linger host are an admin-granted permission (default off). Existing admins keep access once, at migration.
  let addedLocal = false; try { db.exec('ALTER TABLE users ADD COLUMN local_shell INTEGER NOT NULL DEFAULT 0'); addedLocal = true; } catch {}
  if (addedLocal) db.exec("UPDATE users SET local_shell=1 WHERE role='admin'");
  db.exec(`CREATE TABLE IF NOT EXISTS ssh_profiles(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL DEFAULT 22,
  username TEXT NOT NULL, key_enc TEXT, pub TEXT, remote TEXT NOT NULL DEFAULT 'none', created_at INTEGER NOT NULL, last_used INTEGER);
  CREATE INDEX IF NOT EXISTS ssh_profiles_user ON ssh_profiles(user_id);
  CREATE TABLE IF NOT EXISTS connectors(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen INTEGER);
  CREATE INDEX IF NOT EXISTS connectors_user ON connectors(user_id);
  CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, pub TEXT NOT NULL, counter INTEGER NOT NULL, transports TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS challenges(key TEXT PRIMARY KEY, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL);`);
  for (const ddl of ["ALTER TABLE ssh_profiles ADD COLUMN grp TEXT NOT NULL DEFAULT ''", 'ALTER TABLE ssh_profiles ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0', "ALTER TABLE ssh_profiles ADD COLUMN theme TEXT NOT NULL DEFAULT ''", "ALTER TABLE ssh_profiles ADD COLUMN via TEXT NOT NULL DEFAULT ''"]) { try { db.exec(ddl); } catch {} }
  db.exec(`CREATE TABLE IF NOT EXISTS snippets(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, command TEXT NOT NULL, grp TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS snippets_user ON snippets(user_id);
  CREATE TABLE IF NOT EXISTS inquiries(id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, seats INTEGER, country TEXT NOT NULL DEFAULT '', message TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'web', user_id TEXT, status TEXT NOT NULL DEFAULT 'new', note TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS inquiries_time ON inquiries(created_at);
  CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY, pane_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, label TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
  return db;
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

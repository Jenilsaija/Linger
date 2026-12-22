// Daily copy of the database, checked after writing. Run by linger-backup.service from the server folder.
// SQLite by default; PostgreSQL (with pg_dump) when KESTREL_DATABASE_URL is set. With KESTREL_BACKUP_S3_URL an encrypted copy also goes off this server.
// The master key is deliberately NOT included: keep it somewhere else, because without it saved keys cannot be read.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { encryptFile, settings, upload } from './offsite.mjs';

const [src, dir, keep = '14'] = process.argv.slice(2);
if (!src || !dir || !(+keep >= 1)) { console.error('usage: node backup.mjs <database> <backup folder> [copies to keep]'); process.exit(2); }
process.umask(0o077); mkdirSync(dir, { recursive: true });
const pg = process.env.KESTREL_DATABASE_URL || process.env.DATABASE_URL, away = settings();
const name = `linger-${new Date().toISOString().replace(/[:.]/g, '-')}.${pg ? 'dump' : 'db'}`, file = join(dir, name), part = file + '.part';
try {
  if (pg) {
    // The address holds a password, so it is passed in the environment and not on the command line, where every user could see it.
    const u = new URL(pg), q = u.searchParams, env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)), ...(q.get('sslmode') && { PGSSLMODE: q.get('sslmode') }) };
    execFileSync('pg_dump', ['--format=custom', '--no-owner', '--file', part], { env, stdio: ['ignore', 'inherit', 'inherit'] });
    if (!/TABLE DATA \S+ users /.test(execFileSync('pg_restore', ['--list', part], { encoding: 'utf8' }))) throw new Error('the copy has no accounts table');
    renameSync(part, file); console.log(`saved ${name}: ${statSync(file).size} bytes`);
  } else {
    const Database = createRequire(resolve('package.json'))('better-sqlite3'); const live = new Database(src, { readonly: true, fileMustExist: true });
    try {
      await live.backup(part); const copy = new Database(part); copy.pragma('journal_mode = DELETE'); // one self-contained file
      const ok = copy.pragma('integrity_check', { simple: true }), users = copy.prepare('SELECT COUNT(*) c FROM users').get().c; copy.close(); if (ok !== 'ok') throw new Error('integrity check failed: ' + ok);
      renameSync(part, file); console.log(`saved ${name}: ${statSync(file).size} bytes, ${users} account(s)`);
    } finally { live.close(); }
  }
} catch (e) { rmSync(part, { force: true }); throw e; }
for (const old of readdirSync(dir).filter((f) => /^linger-.*\.(db|dump)$/.test(f)).sort().slice(0, -keep)) rmSync(join(dir, old));
if (away) {
  const sealed = join(dir, name + '.enc');
  try {
    await encryptFile(file, sealed, away.key);
    for (let i = 1; ; i++) try { await upload(sealed, name + '.enc', away); break; } catch (e) { if (i === 3) throw e; console.error(`off-site copy, attempt ${i}: ${e.message}`); await new Promise((r) => setTimeout(r, i * 5000)); }
    writeFileSync(join(dir, 'offsite-ok'), name + '\n'); console.log('off-site copy stored'); // the server reads this file's date for its alerts
  } finally { rmSync(sealed, { force: true }); }
}

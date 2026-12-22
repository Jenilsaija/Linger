// Daily copy of the SQLite database, checked by opening it again. Run by linger-backup.service.
// The master key is deliberately NOT included: keep it somewhere else, because without it saved keys cannot be read.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [src, dir, keep = '14'] = process.argv.slice(2);
if (!src || !dir || !(+keep >= 1)) { console.error('usage: node backup.mjs <database> <backup folder> [copies to keep]'); process.exit(2); }
const Database = createRequire(resolve('package.json'))('better-sqlite3'); // run from the server folder
process.umask(0o077);
mkdirSync(dir, { recursive: true });
const name = `linger-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
const part = join(dir, name + '.part');
const live = new Database(src, { readonly: true, fileMustExist: true });
try {
  await live.backup(part);
  const copy = new Database(part);
  copy.pragma('journal_mode = DELETE'); // one self-contained file
  const ok = copy.pragma('integrity_check', { simple: true });
  const users = copy.prepare('SELECT COUNT(*) c FROM users').get().c;
  copy.close();
  if (ok !== 'ok') throw new Error('integrity check failed: ' + ok);
  renameSync(part, join(dir, name));
  console.log(`saved ${name}: ${statSync(join(dir, name)).size} bytes, ${users} account(s)`);
} catch (e) { rmSync(part, { force: true }); throw e; } finally { live.close(); }
for (const old of readdirSync(dir).filter((f) => /^linger-.*\.db$/.test(f)).sort().slice(0, -keep)) rmSync(join(dir, old));

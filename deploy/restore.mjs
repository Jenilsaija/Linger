// Opens an encrypted off-site backup:  KESTREL_BACKUP_KEY=... node restore.mjs linger-….db.enc restored.db
// Practise this once before you need it. deploy/README.md explains how to put the result in place.
import { existsSync, readSync, openSync, closeSync } from 'node:fs';
import { backupKey, decryptFile } from './offsite.mjs';
const [from, to] = process.argv.slice(2); if (!from || !to) { console.error('usage: KESTREL_BACKUP_KEY=... node restore.mjs <file.enc> <new file>'); process.exit(2); }
if (existsSync(to)) { console.error(`${to} already exists; choose a new name`); process.exit(2); }
try { await decryptFile(from, to, backupKey(process.env.KESTREL_BACKUP_KEY)); } catch (e) { console.error('error: ' + e.message); process.exit(1); }
const fd = openSync(to, 'r'), b = Buffer.alloc(16); readSync(fd, b, 0, 16, 0); closeSync(fd); const kind = b.toString('latin1');
console.log(`${to}: ${kind.startsWith('SQLite format 3') ? 'SQLite database' : kind.startsWith('PGDMP') ? 'PostgreSQL copy, for pg_restore' : 'opened, but it is not a database'}`);

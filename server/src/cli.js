// Usage: node src/cli.js create-admin you@example.com   -> prints a one-time TOTP secret
import { openDb, makeVault } from './db.js';
import { generateSecret, generateURI } from 'otplib';
import { randomUUID } from 'node:crypto';
const [cmd, email] = process.argv.slice(2);
const db = await openDb(process.env.KESTREL_DB || `${process.env.KESTREL_DATA || './data'}/kestrel.db`);
if (cmd === 'create-admin' && email) {
  const vault = makeVault(process.env.KESTREL_MASTER_KEY); const secret = generateSecret();
  await db.batch([
    ['INSERT INTO admin_setup (id) VALUES (1) ON CONFLICT (id) DO NOTHING'],
    ['INSERT INTO users(id,email,totp_enc,role,created_at,local_shell) VALUES(?,?,?,?,?,1)', randomUUID(), email.toLowerCase(), vault.seal(secret), 'admin', Date.now()],
  ]);
  console.log('Admin created. Add to an authenticator app:\n  secret:', secret, '\n  uri:   ', generateURI({ issuer: 'Linger', label: email, secret }));
} else { console.log('usage: node src/cli.js create-admin <email>'); process.exit(1); }
await db.close();

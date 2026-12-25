// node src/cli.js create-admin you@example.com     prints a one-time TOTP secret
// node src/cli.js reset-passkeys you@example.com   for an admin who lost every passkey: removes them and signs the account out
// node src/cli.js rotate-key | check-key           writes every secret again with KESTREL_MASTER_KEY | says whether that is still needed
import { openDb, makeVault } from './db.js';
import { generateSecret, generateURI } from 'otplib';
import { randomUUID } from 'node:crypto';
import { rotateSecrets } from './rotate.js';
const [cmd, email] = process.argv.slice(2);
const db = await openDb(process.env.KESTREL_DB || `${process.env.KESTREL_DATA || './data'}/kestrel.db`);
if (cmd === 'create-admin' && email) {
  const vault = makeVault(process.env.KESTREL_MASTER_KEY); const secret = generateSecret();
  await db.batch([
    ['INSERT INTO admin_setup (id) VALUES (1) ON CONFLICT (id) DO NOTHING'],
    ['INSERT INTO users(id,email,totp_enc,role,created_at,local_shell) VALUES(?,?,?,?,?,1)', randomUUID(), email.toLowerCase(), vault.seal(secret), 'admin', Date.now()],
  ]);
  console.log('Admin created. Add to an authenticator app:\n  secret:', secret, '\n  uri:   ', generateURI({ issuer: 'Linger', label: email, secret }));
} else if (cmd === 'reset-passkeys' && email) {
  const u = await db.prepare('SELECT id FROM users WHERE email=?').get(email.toLowerCase()); if (!u) { console.log('There is no account with that email.'); process.exit(1); }
  await db.batch([['DELETE FROM passkeys WHERE user_id=?', u.id], ['DELETE FROM sessions WHERE user_id=?', u.id], ["INSERT INTO audit(ts,user_id,event) VALUES(?,?,'passkeys_reset_cli')", Date.now(), u.id]]);
  console.log('Passkeys removed and the account signed out. Sign in with the authenticator and add a new passkey.');
} else if (cmd === 'rotate-key' || cmd === 'check-key') {
  const n = await rotateSecrets({ db, dry: cmd === 'check-key', vault: makeVault(process.env.KESTREL_MASTER_KEY, process.env.KESTREL_MASTER_KEY_OLD) });
  console.log(`${n.current} already use the current key, ${n.changed} written again, ${n.old} still use an old key, ${n.unreadable} cannot be read with any key given.`);
  if (n.unreadable) console.log('Do not remove any old key yet. Add the missing one to KESTREL_MASTER_KEY_OLD (separate keys with a comma) and run this again.');
  if (n.unreadable || n.old) process.exitCode = 1;
} else { console.log('usage: node src/cli.js create-admin <email> | reset-passkeys <email> | rotate-key | check-key'); process.exit(1); }
await db.close();

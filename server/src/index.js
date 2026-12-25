import { build } from './server.js';
import { buildSpawn, PLANS } from './sandbox.js';
import { fileURLToPath } from 'node:url';
import { RemotePaneManager } from './remote-panes.js';
import { existsSync } from 'node:fs';
import { limitsFromEnv } from './rdp-usage.js';
const origin = process.env.KESTREL_ORIGIN; // exact public origin, e.g. https://linger.sparktac.in
if (!origin) throw new Error('KESTREL_ORIGIN required');
const dataDir = process.env.KESTREL_DATA || './data';
const bwrap = process.env.KESTREL_BWRAP || '/usr/bin/bwrap';
const unsafe = process.env.KESTREL_UNSAFE_NO_SANDBOX === 'yes';
if (!unsafe && !existsSync(bwrap)) throw new Error(`bubblewrap not found at ${bwrap}; install it or set KESTREL_UNSAFE_NO_SANDBOX=yes (dev only)`);
// Shells live in a separate session host (ptyd.js) so deploying/restarting this server never ends a session.
// KESTREL_PTYD=off keeps them in this process (development only).
const paneManager = process.env.KESTREL_PTYD === 'off' ? undefined : new RemotePaneManager({ socketPath: process.env.KESTREL_PTYD_SOCKET || `${dataDir}/ptyd.sock` });
const app = await build({
  setupToken: process.env.KESTREL_SETUP_TOKEN,
  paneManager,
  allowLocalShell: process.env.KESTREL_ALLOW_LOCAL_SHELL === 'yes', // default OFF: no shell on this server for anyone
  localShellDefault: process.env.KESTREL_LOCAL_SHELL_DEFAULT === 'yes', // new accounts: SSH-only unless an admin grants a local shell
  contactWebhook: process.env.KESTREL_CONTACT_WEBHOOK || '', // optional https URL pinged when someone asks about a plan
  mail: { url: process.env.KESTREL_SMTP_URL || '', from: process.env.KESTREL_MAIL_FROM || '', support: process.env.KESTREL_SUPPORT_EMAIL || '' }, // smtps://user:password@host:465
  push: { fcmFile: process.env.KESTREL_FCM_FILE || '', apnsKeyFile: process.env.KESTREL_APNS_KEY_FILE || '', apnsKeyId: process.env.KESTREL_APNS_KEY_ID || '', apnsTeamId: process.env.KESTREL_APNS_TEAM_ID || '' },
  operator: { name: process.env.KESTREL_OPERATOR_NAME, address: process.env.KESTREL_OPERATOR_ADDRESS, law: process.env.KESTREL_OPERATOR_LAW }, // shown on /terms and /refunds
  health: { backupDir: process.env.KESTREL_BACKUPS || '', offsite: !!process.env.KESTREL_BACKUP_S3_URL, heartbeatUrl: /^https:\/\//.test(process.env.KESTREL_HEARTBEAT_URL || '') ? process.env.KESTREL_HEARTBEAT_URL : '', maxAccounts: +process.env.KESTREL_MAX_ACCOUNTS || 0, maxSessions: +process.env.KESTREL_MAX_SESSIONS || 0, minFreeMB: +(process.env.KESTREL_MIN_FREE_MB ?? 100) || 0 },
  dbPath: process.env.KESTREL_DB || `${dataDir}/kestrel.db`, masterKey: process.env.KESTREL_MASTER_KEY, oldMasterKeys: process.env.KESTREL_MASTER_KEY_OLD || '', origin,
  adminPasskey: process.env.KESTREL_ADMIN_PASSKEY !== 'off', // off only where passkeys cannot work, such as a test server without HTTPS
  rdpLimits: limitsFromEnv(process.env),
  staticDir: fileURLToPath(new URL('../../client/dist', import.meta.url)),
  ssh: { dataDir, bwrap, sandboxed: !unsafe, allowPrivate: process.env.KESTREL_SSH_ALLOW_PRIVATE === 'yes' },
  spawnFor: (u) => {
    const max = (PLANS[u.plan] || PLANS.free).panes;
    if (unsafe) return { max, shell: '/bin/bash', args: ['--norc'], cwd: process.env.HOME, env: { PATH: process.env.PATH, TERM: 'xterm-256color', HOME: process.env.HOME } };
    return { max, ...buildSpawn({ userId: u.user_id, plan: u.plan, dataDir, bwrap }) };
  },
});
// A crash is recorded, then the process ends and the service manager starts a clean one. Terminals keep running in the session host.
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { console.error(ev, e); setTimeout(() => process.exit(1), 3000).unref(); app.recordError('server crash', e).finally(() => process.exit(1)); });
await app.listen({ port: +(process.env.PORT || 4100), host: process.env.KESTREL_LISTEN || '127.0.0.1' }); // anything but loopback must sit behind your own HTTPS proxy
console.log('linger listening on 127.0.0.1:' + (process.env.PORT || 4100));

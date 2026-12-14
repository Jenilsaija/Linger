import { build } from './server.js';
import { buildSpawn, PLANS } from './sandbox.js';
import { fileURLToPath } from 'node:url';
import { RemotePaneManager } from './remote-panes.js';
import { existsSync } from 'node:fs';
const origin = process.env.KESTREL_ORIGIN; // exact public origin, e.g. https://linger.sparktac.in
if (!origin) throw new Error('KESTREL_ORIGIN required');
const httpOnly = process.env.VERCEL === '1';
if (httpOnly && !(process.env.KESTREL_DATABASE_URL || process.env.DATABASE_URL))
  throw new Error('Set KESTREL_DATABASE_URL or DATABASE_URL for PostgreSQL on Vercel');
const dataDir = process.env.KESTREL_DATA || './data';
const bwrap = process.env.KESTREL_BWRAP || '/usr/bin/bwrap';
const unsafe = process.env.KESTREL_UNSAFE_NO_SANDBOX === 'yes';
if (!httpOnly && !unsafe && !existsSync(bwrap)) throw new Error(`bubblewrap not found at ${bwrap}; install it or set KESTREL_UNSAFE_NO_SANDBOX=yes (dev only)`);
// Shells live in a separate session host (ptyd.js) so deploying/restarting this server never ends a session.
// KESTREL_PTYD=off keeps them in this process (development only).
const paneManager = httpOnly || process.env.KESTREL_PTYD === 'off' ? undefined : new RemotePaneManager({ socketPath: process.env.KESTREL_PTYD_SOCKET || `${dataDir}/ptyd.sock` });
const app = await build({
  httpOnly,
  setupToken: process.env.KESTREL_SETUP_TOKEN,
  paneManager,
  cookieDomain: process.env.KESTREL_COOKIE_DOMAIN || '', // e.g. linger.sparktac.in when the site (Vercel) and the API (api.linger.sparktac.in) are on different hosts; see VERCEL.md
  allowLocalShell: process.env.KESTREL_ALLOW_LOCAL_SHELL === 'yes', // default OFF: no shell on this server for anyone
  localShellDefault: process.env.KESTREL_LOCAL_SHELL_DEFAULT === 'yes', // new accounts: SSH-only unless an admin grants a local shell
  contactWebhook: process.env.KESTREL_CONTACT_WEBHOOK || '', // optional https URL pinged when someone asks about a plan
  dbPath: process.env.KESTREL_DB || `${dataDir}/kestrel.db`, masterKey: process.env.KESTREL_MASTER_KEY, origin,
  staticDir: httpOnly ? undefined : fileURLToPath(new URL('../../client/dist', import.meta.url)),
  ssh: httpOnly ? undefined : { dataDir, bwrap, sandboxed: !unsafe, allowPrivate: process.env.KESTREL_SSH_ALLOW_PRIVATE === 'yes' },
  spawnFor: (u) => {
    const max = (PLANS[u.plan] || PLANS.free).panes;
    if (unsafe) return { max, shell: '/bin/bash', args: ['--norc'], cwd: process.env.HOME, env: { PATH: process.env.PATH, TERM: 'xterm-256color', HOME: process.env.HOME } };
    return { max, ...buildSpawn({ userId: u.user_id, plan: u.plan, dataDir, bwrap }) };
  },
});
await app.listen({ port: +(process.env.PORT || 4100), host: '127.0.0.1' });
console.log('linger listening on 127.0.0.1:' + (process.env.PORT || 4100));

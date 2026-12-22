import { spawnSync } from 'node:child_process';
import electron from 'electron';
process.exit(spawnSync(electron, ['test/electron-tls.mjs'], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 60000 }).status ?? 1);

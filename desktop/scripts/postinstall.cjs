'use strict';
// node-pty ships its macOS helper without the executable bit, and every terminal then fails with "posix_spawnp failed".
const fs = require('node:fs'), path = require('node:path');
for (const arch of ['arm64', 'x64']) { const f = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds', 'darwin-' + arch, 'spawn-helper'); if (fs.existsSync(f)) fs.chmodSync(f, 0o755); }

// Builds the small RDP connection helper (rdptls/) for this system, for both processor types, into bin/. Needs Go: https://go.dev/dl/
import { spawnSync, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const here = join(import.meta.dirname, '..'), [os, goos] = { win32: ['win', 'windows'], darwin: ['mac', 'darwin'], linux: ['linux', 'linux'] }[process.platform];
for (const arch of process.argv.includes('--this') ? [process.arch] : ['x64', 'arm64']) {
  const out = join(here, 'bin', `${os}-${arch}`); mkdirSync(out, { recursive: true });
  const r = spawnSync('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', join(out, os === 'win' ? 'rdptls.exe' : 'rdptls'), '.'], { cwd: join(here, 'rdptls'), stdio: 'inherit', env: { ...process.env, CGO_ENABLED: '0', GOOS: goos, GOARCH: arch === 'x64' ? 'amd64' : 'arm64' } });
  if (r.error || r.status) { console.error('could not build the RDP helper; is Go installed?'); process.exit(1); }
  const license = [join(execFileSync('go', ['env', 'GOROOT'], { encoding: 'utf8' }).trim(), 'LICENSE'), '/usr/share/licenses/go/LICENSE'].find(existsSync); if (!license) throw new Error("Go's license file was not found; it must be shipped with the helper"); copyFileSync(license, join(out, 'rdptls-LICENSE.txt'));
}

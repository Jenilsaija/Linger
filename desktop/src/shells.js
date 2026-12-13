'use strict';
// Which local shells exist. Only absolute, fixed locations are considered (never a PATH search), so a planted "powershell.exe" in a
// download folder or the current directory cannot be launched. The UI chooses by id; it never supplies a path or arguments.
const fs = require('node:fs');
const path = require('node:path');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const first = (list) => list.find(isFile);

function detect(platform = process.platform, env = process.env) {
  const out = [];
  if (platform === 'win32') {
    const root = env.SystemRoot || 'C:\\Windows'; const pf = env.ProgramFiles || 'C:\\Program Files';
    const add = (id, label, p, args = []) => { if (p) out.push({ id, label, file: p, args }); };
    add('pwsh', 'PowerShell 7', first([path.join(pf, 'PowerShell', '7', 'pwsh.exe')]), ['-NoLogo']);
    add('powershell', 'Windows PowerShell', first([path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')]), ['-NoLogo']);
    add('cmd', 'Command Prompt', first([path.join(root, 'System32', 'cmd.exe')]));
    add('wsl', 'WSL (Linux)', first([path.join(root, 'System32', 'wsl.exe')]));
    add('gitbash', 'Git Bash', first([path.join(pf, 'Git', 'bin', 'bash.exe')]), ['--login', '-i']);
  } else {
    let listed = []; try { listed = fs.readFileSync('/etc/shells', 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/') && !l.includes('nologin') && !l.endsWith('/false')); } catch { /* no /etc/shells */ }
    const seen = new Set(); const mine = env.SHELL && listed.includes(env.SHELL) ? [env.SHELL] : [];
    for (const p of [...mine, ...listed]) { const base = path.basename(p); if (seen.has(base) || !isFile(p) || /^(sh|dash|rbash)$/.test(base) && out.length) continue; seen.add(base); out.push({ id: 'sh-' + base, label: base, file: p, args: platform === 'darwin' ? ['-l'] : [] }); }
  }
  return out;
}

function sshBinary(platform = process.platform, env = process.env) {
  const c = platform === 'win32' ? [path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')] : ['/usr/bin/ssh', '/opt/homebrew/bin/ssh', '/usr/local/bin/ssh', '/bin/ssh'];
  const ssh = first(c); const kg = ssh && first([path.join(path.dirname(ssh), platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen')]);
  return { ssh, keygen: kg };
}

// Environment for a local shell: the user's own, minus anything that could re-enter Electron/Node with different behaviour.
function shellEnv(env = process.env) {
  const e = {}; for (const [k, v] of Object.entries(env)) { if (/^(ELECTRON_|NODE_OPTIONS$|NODE_PATH$|NODE_EXTRA_CA_CERTS$|LD_PRELOAD$|DYLD_)/i.test(k) || v === undefined) continue; e[k] = v; }
  return { ...e, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Linger' };
}

module.exports = { detect, sshBinary, shellEnv };

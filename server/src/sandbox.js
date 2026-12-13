// Builds the command that runs a user's shell inside a bubblewrap sandbox:
// read-only system dirs, private /tmp and /proc, a private writable home, no network
// unless the plan allows it, and file-size/fd caps. Dies with the server process.
// NOTE: RLIMIT_NPROC is deliberately NOT used: it counts every thread of the shared service uid, not per shell.
// Total tasks are capped by the service's cgroup (TasksMax) instead.
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PLANS = {
  free: { panes: 2, net: false, fsizeMB: 512, sshProfiles: 3, sshPerHour: 20, snippets: 15, shares: 1, connectors: 1 },
  pro: { panes: 8, net: true, fsizeMB: 4096, sshProfiles: 20, sshPerHour: 100, snippets: 200, shares: 10, connectors: 5 },
  team: { panes: 20, net: true, fsizeMB: 8192, sshProfiles: 100, sshPerHour: 300, snippets: 1000, shares: 30, connectors: 20 },
};

export function passwdFile(dataDir, userId) {
  mkdirSync(join(dataDir, 'homes'), { recursive: true, mode: 0o700 });
  const f = join(dataDir, 'homes', userId + '.passwd');
  writeFileSync(f, `user:x:${process.getuid()}:${process.getgid()}:user:/home/user:/bin/bash\n`, { mode: 0o600 });
  return f;
}

export function buildSpawn({ userId, plan = 'free', dataDir, bwrap = '/usr/bin/bwrap', allowNet }) {
  const p = PLANS[plan] || PLANS.free;
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error('bad user id');
  const home = join(dataDir, 'homes', userId);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const passwd = join(dataDir, 'homes', userId + '.passwd');
  // --unshare-user maps our real uid straight through, so the passwd entry must use that uid for the name to resolve.
  writeFileSync(passwd, `user:x:${process.getuid()}:${process.getgid()}:user:/home/user:/bin/bash\n`, { mode: 0o600 });
  const net = allowNet ?? p.net;
  const bw = ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', ...(net ? [] : ['--unshare-net']),
    '--die-with-parent', '--cap-drop', 'ALL', // no --new-session: it breaks job control; the pty is the user's own, so TIOCSTI exposure is moot (and disabled on modern kernels)
   
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/sbin', '/sbin',
    '--ro-bind', '/etc/alternatives', '/etc/alternatives', '--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache', '--ro-bind-try', '/etc/localtime', '/etc/localtime',
    '--ro-bind', passwd, '/etc/passwd', '--ro-bind-try', '/etc/terminfo', '/etc/terminfo',
    ...(net ? ['--ro-bind-try', '/etc/ssl', '/etc/ssl', '--ro-bind-try', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind-try', '/etc/hosts', '/etc/hosts', '--ro-bind-try', '/etc/ca-certificates', '/etc/ca-certificates'] : []),
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--bind', home, '/home/user', '--chdir', '/home/user',
    '--clearenv', '--setenv', 'HOME', '/home/user', '--setenv', 'USER', 'user', '--setenv', 'TERM', 'xterm-256color', '--setenv', 'LANG', 'C.UTF-8',
    '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin', '--setenv', 'PS1', '\\u@linger:\\w\\$ ',
    '/bin/bash', '--noprofile', '--norc'];
  return {
    shell: '/usr/bin/prlimit',
    args: ['--nofile=1024', `--fsize=${p.fsizeMB * 1048576}`, '--core=0', '--', bwrap, ...bw],
    cwd: dataDir, env: { PATH: '/usr/bin:/bin' },
  };
}

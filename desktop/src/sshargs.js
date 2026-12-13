'use strict';
// Builds the ssh command line. Same hardening as the Linger server, plus: the server's identity is confirmed by YOU (the fingerprint is
// shown in the terminal and you must type "yes"), and a changed key is always refused.
const path = require('node:path');

const q = (p) => { if (/["\r\n\0]/.test(p)) throw new Error('unsafe path'); return `"${p}"`; };

function sshArgs(p, { knownHosts, keyFile, platform = process.platform }) {
  if (!path.isAbsolute(knownHosts) || (keyFile && !path.isAbsolute(keyFile))) throw new Error('paths must be absolute');
  const remote = p.remote === 'tmux' ? ['tmux new-session -A -s linger'] : p.remote === 'screen' ? ['screen -dR linger'] : [];
  return ['-F', platform === 'win32' ? 'NUL' : '/dev/null', '-tt', '-e', 'none', '-p', String(p.port), '-l', p.username,
    '-o', `UserKnownHostsFile=${q(knownHosts)}`, '-o', 'GlobalKnownHostsFile=' + (platform === 'win32' ? 'NUL' : '/dev/null'),
    '-o', `HostKeyAlias=${p.host}:${p.port}`, '-o', 'StrictHostKeyChecking=ask', '-o', 'UpdateHostKeys=no', '-o', 'VerifyHostKeyDNS=no',
    '-o', 'CheckHostIP=no', '-o', 'HashKnownHosts=yes',
    '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=6', '-o', 'ConnectTimeout=15',
    '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'ForwardX11Trusted=no', '-o', 'ClearAllForwardings=yes', '-o', 'GatewayPorts=no',
    '-o', 'PermitLocalCommand=no', '-o', 'ProxyCommand=none', '-o', 'ProxyJump=none', '-o', 'KnownHostsCommand=none', '-o', 'Tunnel=no',
    '-o', 'NumberOfPasswordPrompts=3', '-o', 'SendEnv=', '-o', 'SetEnv=',
    ...(p.useAgent ? [] : ['-o', 'IdentityAgent=none']),
    ...(keyFile ? ['-i', keyFile, '-o', 'IdentitiesOnly=yes'] : []),
    '--', p.host, ...remote];
}

// ssh gets a tiny environment: it is a connection tool, not a place to leak your shell's secrets (tokens in env vars, etc.).
function sshEnv(runDir, platform = process.platform, env = process.env) {
  const e = { HOME: runDir, TERM: 'xterm-256color', LANG: env.LANG || 'C.UTF-8', PATH: platform === 'win32' ? `${env.SystemRoot || 'C:\\Windows'}\\System32` : '/usr/bin:/bin' };
  if (platform === 'win32') Object.assign(e, { USERPROFILE: runDir, SystemRoot: env.SystemRoot || 'C:\\Windows', TEMP: runDir, TMP: runDir });
  return e;
}

module.exports = { sshArgs, sshEnv, q };

// SSH profiles: users save hosts they own and open them as persistent panes.
// Threat model: the Linger server is the SSH *client*, so it must not be usable to probe its own network,
// leak a user's key, or let one user reach another's profile. Hence: public-address-only targets (resolved once and
// pinned), keys sealed at rest, per-user pinned host keys, no forwarding/agent, no escape char, sandboxed client, rate limits.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { PLANS, passwdFile } from './sandbox.js';
import { manages } from './teams.js';
const run = promisify(execFile);

export function isPublicIp(ip) {
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51) || (a === 203 && b === 0) || a >= 224);
  }
  if (isIP(ip) === 6) { const l = ip.toLowerCase(); return !(l === '::' || l === '::1' || l.startsWith('fc') || l.startsWith('fd') || /^fe[89ab]/.test(l) || l.startsWith('ff') || l.startsWith('2001:db8')); }
  return false;
}
const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const USER_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
const WIN_USER_RE = /^[^\u0000-\u001f"/\\[\]:;|=,+*?<>]{0,104}$/; // may be empty: the user types it when connecting
const KEY_RE = /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]+-----END [A-Z0-9 ]*PRIVATE KEY-----\s*$/;

export function registerSsh(app, { db, authed, audit, vault, panes, dataDir, bwrap, sandboxed, allowPrivate = false, hub = null, usage = null }) {
  const now = () => Date.now();
  const need = async (req, rep) => { const a = await authed(req); if (!a) { rep.code(401).send({ error: 'unauthenticated' }); return null; } return a; };
  const plan = (a) => PLANS[a.plan] || PLANS.free;
  // A host is visible to its owner, or to everyone in the team it is shared with while that team is active.
  const VISIBLE = '((user_id=? AND org_id IS NULL) OR org_id=?)', mine = (a) => [a.user_id, a.org?.active ? a.org.id : ''];
  const find = (a, id) => db.prepare(`SELECT * FROM ssh_profiles WHERE id=? AND ${VISIBLE}`).get(String(id), ...mine(a));
  const edits = (a, r) => !r.org_id || manages(a);
  const editable = async (a, id, rep) => { const r = await find(a, id); if (!r) { rep.code(404).send({ error: 'not found' }); return null; } if (!edits(a, r)) { rep.code(403).send({ error: 'only team admins can change shared hosts' }); return null; } return r; };
  const used = async (a, shared) => (shared ? await db.prepare('SELECT count(*) n FROM ssh_profiles WHERE org_id=?').get(a.org.id) : await db.prepare('SELECT count(*) n FROM ssh_profiles WHERE user_id=? AND org_id IS NULL').get(a.user_id)).n;
  const refuse = async (a, r) => (r.org_id && a.org.requirePasskey && !await db.prepare('SELECT 1 FROM passkeys WHERE user_id=?').get(a.user_id) ? 'Your team requires a passkey for shared hosts. Add one in Account settings on the website.' : '');
  const show = (a, r) => ({ ...view(r), shared: !!r.org_id, canEdit: edits(a, r) });
  const view = (r) => ({ id: r.id, proto: r.proto || 'ssh', domain: r.domain || '', name: r.name, host: r.host, port: r.port, username: r.username, remote: r.remote, grp: r.grp || '', favorite: !!r.favorite, theme: r.theme || '', via: r.via || '', hasKey: !!r.key_enc, pub: r.pub || null, created_at: r.created_at, last_used: r.last_used });

  // Never let a user SSH into the Linger host itself: its interface addresses plus its public IP(s) (NAT'd clouds don't list them locally).
  const selfIps = () => new Set([...Object.values(networkInterfaces()).flat().map((i) => i.address), ...(process.env.KESTREL_SELF_IPS || '').split(',').map((x) => x.trim()).filter(Boolean)]);
  // Cloudflare's orange-cloud proxy only carries web traffic, so SSH to a proxied name can never work. Say so instead of timing out.
  const CF4 = [['103.21.244.0', 22], ['103.22.200.0', 22], ['103.31.4.0', 22], ['104.16.0.0', 13], ['108.162.192.0', 18], ['131.0.72.0', 22], ['141.101.64.0', 18], ['162.158.0.0', 15], ['172.64.0.0', 13], ['173.245.48.0', 20], ['188.114.96.0', 20], ['190.93.240.0', 20], ['197.234.240.0', 22], ['198.41.128.0', 17]];
  const ip4n = (ip) => ip.split('.').reduce((n, x) => (n << 8) + Number(x), 0) >>> 0;
  const isCloudflare = (ip) => { if (ip.includes(':')) return /^(2606:4700|2803:f800|2405:b500|2405:8100|2a06:98c[0-7]|2c0f:f248)/i.test(ip); if (!isIP(ip)) return false; const n = ip4n(ip); return CF4.some(([b, bits]) => (n >>> (32 - bits)) === (ip4n(b) >>> (32 - bits))); };
  // Only an admin (the operator) may connect to the Linger server's own *public* address, with their own credentials.
  // Loopback and internal addresses stay blocked for everyone, so nothing on the host's private side is reachable.
  async function resolvePublic(host, { allowSelf = false } = {}) {
    let addrs;
    if (isIP(host)) addrs = [{ address: host }]; else { try { addrs = await lookup(host, { all: true }); } catch { throw new Error('could not resolve that host name'); } }
    if (!addrs.length) throw new Error('could not resolve that host name');
    if (!allowPrivate && addrs.some((x) => !isPublicIp(x.address))) throw new Error('that address is private or internal; only public hosts are allowed');
    if (!allowPrivate && addrs.some((x) => isCloudflare(x.address))) throw new Error('that name points to Cloudflare\'s proxy, which only carries web traffic, so SSH cannot pass through it. Use the server\'s real IP address, or a DNS-only (grey cloud) host name.');
    if (!allowPrivate && !allowSelf && addrs.some((x) => selfIps().has(x.address))) throw new Error('that is the Linger server itself; connect to your own servers instead');
    return addrs[0].address;
  }
  async function generateKey(label) {
    const dir = join(dataDir, 'run', 'gen-' + randomUUID()); mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { await run('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `linger:${label}`.slice(0, 60), '-f', join(dir, 'k')], { timeout: 15000 });
      return { priv: readFileSync(join(dir, 'k'), 'utf8'), pub: readFileSync(join(dir, 'k.pub'), 'utf8').trim() }; }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // Where to connect for a saved host: its public address, or a one-shot local port that leads through a connector.
  async function dial(a, pr, onFail = () => {}) {
    const no = (m, status = 409) => Object.assign(new Error(m), { status });
    if (!pr.via) { try { return { host: await resolvePublic(pr.host, { allowSelf: a.role === 'admin' && !pr.org_id }), port: pr.port }; } catch (e) { throw no(e.message, 400); } }
    // The connector must belong to the host's owner or, for a shared host, to someone who is still in that team.
    const cn = pr.org_id ? await db.prepare('SELECT c.* FROM connectors c JOIN org_members m ON m.user_id=c.user_id WHERE c.id=? AND m.org_id=?').get(pr.via, pr.org_id) : await db.prepare('SELECT * FROM connectors WHERE id=? AND user_id=?').get(pr.via, a.user_id);
    if (!cn) throw no('The connector for this host was removed. Edit the host and choose another one.');
    if (!hub?.online(cn.id)) throw no(`The connector "${cn.name}" is offline. Start it on its computer, then connect again.`);
    try { const t = await hub.openTunnel(cn.id, pr.host, pr.port, { onFail: (m) => onFail(cn.name, m) }); return { host: '127.0.0.1', port: t.port }; } catch { throw no(`The connector "${cn.name}" just went offline. Start it again and retry.`); }
  }
  async function parse(body, { partial = false, admin = false, userId = null, cur = null } = {}) {
    const o = {}, proto = cur ? cur.proto || 'ssh' : body.proto === 'rdp' ? 'rdp' : 'ssh'; o.proto = proto; const err = (m) => { throw Object.assign(new Error(m), { code: 400 }); };
    if (!partial || body.name !== undefined) { o.name = String(body.name ?? '').trim(); if (!o.name || o.name.length > 40 || /[\u0000-\u001f]/.test(o.name)) err('give the profile a name (max 40 characters)'); }
    // "Connect through": '' = Linger's servers (public hosts only) or one of the user's own connectors (addresses on their own network).
    if (body.via !== undefined) { o.via = String(body.via || ''); if (o.via && o.via !== cur?.via && !(userId && await db.prepare('SELECT 1 FROM connectors WHERE id=? AND user_id=?').get(o.via, userId))) err('choose one of your own connectors'); }
    const via = o.via !== undefined ? o.via : (cur?.via || '');
    if (!partial || body.host !== undefined) { o.host = String(body.host ?? '').trim().toLowerCase(); if (!(isIP(o.host) || HOST_RE.test(o.host))) err('enter a valid host name or IP address');
      if (!via) await resolvePublic(o.host, { allowSelf: admin }).catch((e) => err(e.message)); }
    else if (partial && o.via === '' && cur?.via) await resolvePublic(cur.host, { allowSelf: admin }).catch((e) => err('that host is on your own network, so it needs a connector: ' + e.message));
    if (!partial || body.port !== undefined) { o.port = Number(body.port ?? (proto === 'rdp' ? 3389 : 22)); if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) err('port must be 1-65535'); }
    if (!partial || body.username !== undefined) { o.username = String(body.username ?? '').trim(); if (!(proto === 'rdp' ? WIN_USER_RE : USER_RE).test(o.username)) err('enter a valid username'); }
    if (body.domain !== undefined) { o.domain = String(body.domain).trim(); if (!/^[A-Za-z0-9.-]{0,64}$/.test(o.domain)) err('enter a valid domain, or leave it empty'); }
    if (!partial || body.remote !== undefined) { o.remote = String(body.remote ?? 'none'); if (!['none', 'tmux', 'screen'].includes(o.remote)) err('invalid remote session mode'); }
    if (!partial || body.grp !== undefined) { o.grp = String(body.grp ?? '').trim(); if (o.grp.length > 30 || /[\u0000-\u001f]/.test(o.grp)) err('group name is too long (max 30 characters)'); }
    if (body.favorite !== undefined) o.favorite = body.favorite ? 1 : 0;
    if (body.theme !== undefined) { o.theme = String(body.theme); if (!/^[a-z0-9-]{0,32}$/.test(o.theme)) err('invalid theme'); }
    return o;
  }

  app.get('/api/ssh/profiles', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    return { limit: plan(a).sshProfiles, used: await used(a, false), canShare: manages(a), profiles: (await db.prepare(`SELECT * FROM ssh_profiles WHERE ${VISIBLE} ORDER BY name`).all(...mine(a))).map((r) => show(a, r)) }; });

  app.post('/api/ssh/profiles', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const shared = req.body?.shared === true; if (shared && !manages(a)) return rep.code(403).send({ error: 'only team admins can share hosts' });
    const max = plan(a).sshProfiles * (shared ? 5 : 1); if (await used(a, shared) >= max) return rep.code(429).send({ error: `your plan allows ${max} ${shared ? 'shared' : 'saved'} hosts` });
    try {
      const o = await parse(req.body || {}, { admin: a.role === 'admin', userId: a.user_id }); let key_enc = null, pub = null; const b = o.proto === 'rdp' ? {} : req.body || {}; if (o.proto === 'rdp') o.remote = 'none';
      if (b.keyMode === 'generate') { const k = await generateKey(o.name); key_enc = vault.seal(k.priv); pub = k.pub; }
      else if (b.keyMode === 'paste') { const k = String(b.privateKey || '').trim(); if (k.length > 16000 || !KEY_RE.test(k)) return rep.code(400).send({ error: 'that does not look like a private key' }); key_enc = vault.seal(k + '\n'); }
      const id = randomUUID(); await db.prepare('INSERT INTO ssh_profiles(id,user_id,name,host,port,username,key_enc,pub,remote,created_at,grp,favorite,theme,via,org_id,proto,domain) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, a.user_id, o.name, o.host, o.port, o.username, key_enc, pub, o.remote, now(), o.grp ?? '', o.favorite ?? 0, o.theme ?? '', o.via ?? '', shared ? a.org.id : null, o.proto, o.domain ?? '');
      await audit(a.user_id, shared ? 'team_host_add' : 'ssh_profile_add', `${o.name}: ${o.username ? o.username + '@' : ''}${o.host}:${o.port}`, shared ? a.org.id : null); return show(a, await db.prepare('SELECT * FROM ssh_profiles WHERE id=?').get(id));
    } catch (e) { return rep.code(e.code === 400 ? 400 : 500).send({ error: e.code === 400 ? e.message : 'could not save profile' }); } });

  app.post('/api/ssh/profiles/:id', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const cur = await editable(a, req.params.id, rep); if (!cur) return;
    try {
      const o = await parse(req.body || {}, { partial: true, admin: a.role === 'admin', userId: a.user_id, cur }); const b = o.proto === 'rdp' ? {} : req.body || {}; if (o.proto === 'rdp') o.remote = 'none'; const moved = (o.host && o.host !== cur.host) || (o.port && o.port !== cur.port) || (o.via !== undefined && o.via !== cur.via); let key_enc = cur.key_enc, pub = cur.pub;
      if (b.keyMode === 'generate') { const k = await generateKey(o.name || cur.name); key_enc = vault.seal(k.priv); pub = k.pub; }
      else if (b.keyMode === 'paste') { const k = String(b.privateKey || '').trim(); if (k.length > 16000 || !KEY_RE.test(k)) return rep.code(400).send({ error: 'that does not look like a private key' }); key_enc = vault.seal(k + '\n'); pub = null; }
      else if (b.keyMode === 'none') { key_enc = null; pub = null; }
      const n = { ...cur, ...o, key_enc, pub };
      await db.prepare('UPDATE ssh_profiles SET name=?,host=?,port=?,username=?,remote=?,key_enc=?,pub=?,grp=?,favorite=?,theme=?,via=?,domain=?,cert_pin=? WHERE id=?').run(n.name, n.host, n.port, n.username, n.remote, n.key_enc, n.pub, n.grp ?? '', n.favorite ? 1 : 0, n.theme ?? '', n.via ?? '', n.domain ?? '', moved ? '' : cur.cert_pin, cur.id);
      await audit(a.user_id, cur.org_id ? 'team_host_edit' : 'ssh_profile_edit', cur.org_id ? n.name : cur.id, cur.org_id); return show(a, await db.prepare('SELECT * FROM ssh_profiles WHERE id=?').get(cur.id));
    } catch (e) { return rep.code(e.code === 400 ? 400 : 500).send({ error: e.code === 400 ? e.message : 'could not save profile' }); } });

  app.post('/api/ssh/profiles/:id/delete', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const cur = await editable(a, req.params.id, rep); if (!cur) return; await db.prepare('DELETE FROM ssh_profiles WHERE id=?').run(cur.id); await audit(a.user_id, cur.org_id ? 'team_host_delete' : 'ssh_profile_delete', cur.org_id ? cur.name : cur.id, cur.org_id); return { ok: true }; });
  // Give one of your own hosts to the team. Its key moves with it and stays unreadable for everyone.
  app.post('/api/ssh/profiles/:id/share', async (req, rep) => { const a = await need(req, rep); if (!a) return; if (!manages(a)) return rep.code(403).send({ error: 'only team admins can share hosts' });
    if (await used(a, true) >= plan(a).sshProfiles * 5) return rep.code(429).send({ error: 'your team has reached its limit of shared hosts' });
    const r = await db.prepare('UPDATE ssh_profiles SET org_id=? WHERE id=? AND user_id=? AND org_id IS NULL').run(a.org.id, req.params.id, a.user_id); if (!r.changes) return rep.code(404).send({ error: 'not found' });
    const cur = await find(a, req.params.id); await audit(a.user_id, 'team_host_add', `${cur.name}: ${cur.host}:${cur.port}`, a.org.id); return show(a, cur); });

  // Import hosts from pasted ~/.ssh/config text. Keys are never imported (IdentityFile is ignored); every host goes through the same validation.
  function parseSshConfig(text) {
    const hosts = []; let cur = null;
    for (const raw of String(text).split(/\r?\n/)) { const line = raw.trim(); if (!line || line.startsWith('#')) continue; const m = line.match(/^(\w+)\s*(?:=|\s)\s*(.+)$/); if (!m) continue; const k = m[1].toLowerCase(), v = m[2].trim().replace(/^"|"$/g, '');
      if (k === 'host') { cur = null; const names = v.split(/\s+/).filter((n) => !/[*?!]/.test(n)); if (names.length) { cur = { alias: names[0], host: '', user: '', port: 22 }; hosts.push(cur); } }
      else if (k === 'match') cur = null; else if (cur) { if (k === 'hostname') cur.host = v; else if (k === 'user') cur.user = v; else if (k === 'port') cur.port = Number(v) || 22; } }
    return hosts.slice(0, 100);
  }
  app.post('/api/ssh/import', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const text = String(req.body?.text || ''); if (!text.trim() || text.length > 100000) return rep.code(400).send({ error: 'paste the contents of your ~/.ssh/config' });
    const dry = !!req.body?.dryRun; const found = parseSshConfig(text); if (!found.length) return rep.code(400).send({ error: 'no importable hosts found (wildcard entries are skipped)' });
    let room = plan(a).sshProfiles - await used(a, false); const results = []; let created = 0;
    for (const h of found) { const r = { alias: h.alias, host: h.host || h.alias, user: h.user, port: h.port, ok: false, reason: '' };
      try { if (!h.user) throw Object.assign(new Error('no User set in the config'), { code: 400 });
        const o = await parse({ name: h.alias.slice(0, 40), host: r.host, port: h.port, username: h.user, remote: 'none' }, { admin: a.role === 'admin' });
        if (room <= 0) throw Object.assign(new Error('plan limit reached'), { code: 400 });
        if (!dry) { await db.prepare('INSERT INTO ssh_profiles(id,user_id,name,host,port,username,key_enc,pub,remote,created_at,grp,favorite,theme) VALUES(?,?,?,?,?,?,NULL,NULL,?,?,?,0,?)').run(randomUUID(), a.user_id, o.name, o.host, o.port, o.username, o.remote, now(), 'Imported', ''); created++; }
        room--; r.ok = true;
      } catch (e) { r.reason = e.code === 400 ? e.message : 'could not import'; }
      results.push(r); }
    if (!dry) await audit(a.user_id, 'ssh_import', `${created}/${found.length}`); return { dryRun: dry, created, results }; });

  // Forget the pinned host key for one saved host, so the next connection trusts whatever key the server now presents.
  // Needed after a legitimate server reinstall; the UI makes the user confirm and explains the risk.
  app.post('/api/ssh/profiles/:id/forget-host-key', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const pr = await find(a, req.params.id); if (!pr) return rep.code(404).send({ error: 'profile not found' });
    if (pr.proto === 'rdp') { if (!edits(a, pr)) return rep.code(403).send({ error: 'only team admins can do that for shared hosts' }); await db.prepare("UPDATE ssh_profiles SET cert_pin='' WHERE id=?").run(pr.id); await audit(a.user_id, 'rdp_forget_certificate', pr.name, pr.org_id); return { ok: true, removed: !!pr.cert_pin }; }
    const kh = join(dataDir, 'ssh', a.user_id, 'known_hosts'); if (!existsSync(kh)) return { ok: true, removed: false };
    const before = readFileSync(kh, 'utf8'); try { await run('/usr/bin/ssh-keygen', ['-q', '-R', `${pr.host}:${pr.port}`, '-f', kh], { timeout: 10000 }); } catch { return rep.code(500).send({ error: 'could not update the known hosts file' }); }
    rmSync(kh + '.old', { force: true }); const removed = readFileSync(kh, 'utf8') !== before; await audit(a.user_id, 'ssh_forget_hostkey', `${pr.host}:${pr.port}`); return { ok: true, removed }; });

  // Open a pane running ssh for a saved profile.
  app.post('/api/ssh/connect', async (req, rep) => { const a = await need(req, rep); if (!a) return;
    const pr = await find(a, req.body?.id); if (!pr) return rep.code(404).send({ error: 'profile not found' }); if (pr.proto === 'rdp') return rep.code(400).send({ error: 'this is a Windows desktop; open it as a desktop' });
    const no = await refuse(a, pr); if (no) return rep.code(403).send({ error: no });
    const recent = (await db.prepare("SELECT count(*) n FROM audit WHERE user_id=? AND event IN ('ssh_connect','rdp_connect') AND ts>?").get(a.user_id, now() - 3600e3)).n;
    if (recent >= plan(a).sshPerHour) return rep.code(429).send({ error: 'too many SSH connections this hour, try later' });
    let ip, sshPort = pr.port, paneRef = null; const notePane = (txt) => { if (!paneRef) return; if (paneRef.feed) paneRef.feed(txt); else { paneRef.term.write(txt); for (const c of paneRef.clients) c.send({ t: 'out', pane: paneRef.id, d: txt }); } };
    try { const t = await dial(a, pr, (name, m) => notePane(`\r\n[connector ${name}] ${m}\r\n`)); ip = t.host; sshPort = t.port; } catch (e) { return rep.code(e.status || 400).send({ error: e.message }); }
    const id = randomUUID(); const runDir = join(dataDir, 'run', id); mkdirSync(runDir, { recursive: true, mode: 0o700 });
    const khDir = join(dataDir, 'ssh', a.user_id); mkdirSync(khDir, { recursive: true, mode: 0o700 }); const kh = join(khDir, 'known_hosts'); if (!existsSync(kh)) writeFileSync(kh, '', { mode: 0o600 });
    let keyFile = null; if (pr.key_enc) { keyFile = join(runDir, 'id'); writeFileSync(keyFile, vault.open(pr.key_enc), { mode: 0o600 }); }
    const remoteCmd = pr.remote === 'tmux' ? ['tmux new-session -A -s linger'] : pr.remote === 'screen' ? ['screen -dR linger'] : [];
    const sshArgs = (khPath, keyPath) => ['-F', '/dev/null', '-tt', '-e', 'none', '-p', String(sshPort), '-l', pr.username,
      '-o', `UserKnownHostsFile=${khPath}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', `HostKeyAlias=${pr.host}:${pr.port}`, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'UpdateHostKeys=no',
      '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=6', '-o', 'ConnectTimeout=15', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'ClearAllForwardings=yes',
      '-o', 'PermitLocalCommand=no', '-o', 'ProxyCommand=none', '-o', 'ProxyJump=none', '-o', 'IdentityAgent=none', '-o', 'NumberOfPasswordPrompts=3',
      ...(keyPath ? ['-i', keyPath, '-o', 'IdentitiesOnly=yes'] : []), ip, ...remoteCmd];
    let spawn;
    if (!sandboxed) spawn = { shell: '/usr/bin/ssh', args: sshArgs(kh, keyFile), cwd: runDir, env: { PATH: '/usr/bin:/bin', HOME: runDir, TERM: 'xterm-256color' } };
    else {
      const bw = ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--die-with-parent', '--cap-drop', 'ALL',
        '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64', '--ro-bind-try', '/etc/alternatives', '/etc/alternatives', '--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache',
        '--ro-bind', passwdFile(dataDir, a.user_id), '/etc/passwd', '--ro-bind-try', '/etc/terminfo', '/etc/terminfo', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', '/home/user', '--dir', '/home/user/.ssh',
        '--bind', kh, '/home/user/.ssh/known_hosts', ...(keyFile ? ['--ro-bind', keyFile, '/home/user/.ssh/id'] : []),
        '--clearenv', '--setenv', 'HOME', '/home/user', '--setenv', 'USER', 'user', '--setenv', 'TERM', 'xterm-256color', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'PATH', '/usr/bin:/bin', '--chdir', '/home/user'];
      spawn = { shell: '/usr/bin/prlimit', args: ['--nofile=256', '--core=0', '--', bwrap, ...bw, '/usr/bin/ssh', ...sshArgs('/home/user/.ssh/known_hosts', keyFile && '/home/user/.ssh/id')], cwd: dataDir, env: { PATH: '/usr/bin:/bin' } };
    }
    try {
      const p = paneRef = panes.create({ id, kind: 'ssh', profile: pr.id, owner: a.user_id, label: pr.name, max: plan(a).panes, ...spawn, cleanup: runDir, onDispose: () => rmSync(runDir, { recursive: true, force: true }) });
      await db.prepare('UPDATE ssh_profiles SET last_used=? WHERE id=?').run(now(), pr.id); await audit(a.user_id, 'ssh_connect', `${pr.username}@${pr.host}:${pr.port}${pr.via ? ' (via connector)' : ''}`, pr.org_id); await usage?.opened(a.user_id); return p.info();
    } catch (e) { rmSync(runDir, { recursive: true, force: true }); return rep.code(429).send({ error: e.message }); } });
  return { target: { find, refuse, dial } };
}

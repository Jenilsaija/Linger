// SSH from the phone itself, straight to a server on the same network or the internet. Nothing passes through Linger.
// `dial(host, port)` opens a TCP connection: { onData, onClose, write(bytes) -> Promise, close() }. The phone app gives a native one.
// Only modern algorithms are offered: ECDH, AES-256 (GCM or CTR), SHA-2. No CBC and no "-etm" MACs, so the Terrapin attack does not apply.
import * as ssh from '@microsoft/dev-tunnels-ssh';
import { exportPublicKey, exportPrivateKey, importKey } from '@microsoft/dev-tunnels-ssh-keys';
import { Buffer } from 'buffer';

const A = ssh.SshAlgorithms; const only = (list, ...keep) => list.splice(0, list.length, ...keep);
const PKCS8 = 5, SSH = 1;
export const newKey = async () => { const k = await A.publicKey.ecdsaSha2Nistp256.generateKeyPair(); k.comment = 'linger-phone'; return { priv: await exportPrivateKey(k, null, PKCS8), pub: (await exportPublicKey(k, SSH)).trim() }; };
const fingerprint = async (key) => 'SHA256:' + Buffer.from(await crypto.subtle.digest('SHA-256', await key.getPublicKeyBytes())).toString('base64').replace(/=+$/, '');

class Wire extends ssh.BaseStream {
  constructor(c) { super(); this.c = c; c.onData = (b) => { if (!this.disposed) this.onData(Buffer.from(b)); }; c.onClose = (why) => { if (this.disposed) return; if (why) this.onError(new Error(why)); else this.onEnd(); this.fireOnClose(why ? new Error(why) : undefined); }; }
  async write(d) { if (this.disposed) throw new Error('closed'); if (d.length) await this.c.write(d); }
  async close() { this.dispose(); }
  dispose() { if (!this.disposed) { this.c.close(); super.dispose(); this.fireOnClose(); } }
}
class Pty extends ssh.ChannelRequestMessage {
  constructor(cols, rows) { super('pty-req', true); this.size = [cols, rows]; }
  onWrite(w) { super.onWrite(w); w.writeString('xterm-256color', 'ascii'); w.writeUInt32(this.size[0]); w.writeUInt32(this.size[1]); w.writeUInt32(0); w.writeUInt32(0); w.writeBinary(Buffer.from([0])); }
}
class Resize extends ssh.ChannelRequestMessage {
  constructor(cols, rows) { super('window-change', false); this.size = [cols, rows]; }
  onWrite(w) { super.onWrite(w); w.writeUInt32(this.size[0]); w.writeUInt32(this.size[1]); w.writeUInt32(0); w.writeUInt32(0); }
}
const within = (p, ms, text) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(text)), ms); })]).finally(() => clearTimeout(t)); };

// host: { host, port, username, pin, keep }.  trust(fingerprint, changed) -> boolean.  secret: { key } or { password }.
export async function openSsh({ dial, host, secret, trust, cols = 80, rows = 24, h }) {
  const cfg = new ssh.SshSessionConfiguration(true); only(cfg.keyExchangeAlgorithms, A.keyExchange.ecdhNistp384Sha384, A.keyExchange.ecdhNistp256Sha256, A.keyExchange.ecdhNistp521Sha512); only(cfg.encryptionAlgorithms, A.encryption.aes256Gcm, A.encryption.aes256Ctr); only(cfg.hmacAlgorithms, A.hmac.hmacSha512, A.hmac.hmacSha256);
  only(cfg.publicKeyAlgorithms, A.publicKey.ecdsaSha2Nistp256, A.publicKey.ecdsaSha2Nistp384, A.publicKey.ecdsaSha2Nistp521, A.publicKey.rsaWithSha512, A.publicKey.rsaWithSha256);
  const conn = await dial(host.host, host.port); const s = new ssh.SshClientSession(cfg); let refused = '', seen = '', over = false, ch = null; const dec = new TextDecoder(), dec2 = new TextDecoder();
  const end = (code) => { if (over) return; over = true; clearInterval(beat); h.exit(code); try { s.dispose(); } catch { /* closed */ } conn.close(); };
  s.onAuthenticating((e) => { if (e.authenticationType !== ssh.SshAuthenticationType.serverPublicKey) return; e.authenticationPromise = (async () => { seen = await fingerprint(e.publicKey); if (host.pin === seen) return {}; const ok = await trust(seen, !!host.pin); if (!ok) { refused = host.pin ? 'The server\'s identity has changed, so Linger did not connect.' : 'You did not confirm this server.'; return null; } return {}; })(); });
  let beat = 0;
  try {
    await within(s.connect(new Wire(conn)), 20000, 'The server did not answer like an SSH server.').catch((e) => { throw new Error(/algorithm|negotiat/i.test(e.message) ? 'This server only offers encryption that the phone app does not support. Connect to it through Linger or the desktop app.' : e.message); });
    if (!await s.authenticateServer()) throw new Error(refused || 'The server could not prove its identity.');
    const cred = secret.key ? { username: host.username, publicKeys: [await importKey(secret.key, null, PKCS8)] } : { username: host.username, password: secret.password };
    if (!await within(s.authenticateClient(cred), 30000, 'Signing in took too long.')) throw new Error(secret.key ? 'The server refused this phone\'s key. Add the public key to ~/.ssh/authorized_keys on the server.' : 'The username or password is wrong, or the server does not allow passwords.');
    ch = await s.openChannel('session'); let code = 0;
    ch.onRequest((e) => { if (e.request.requestType === 'exit-status') { const m = e.request.convertTo ? e.request.convertTo(new ssh.ChannelSignalMessage()) : e.request; code = m.exitStatus ?? 0; } });
    ch.onDataReceived((d) => { const n = d.length; h.data(dec.decode(d, { stream: true }), () => { try { ch.adjustWindow(n); } catch { /* closed */ } }); }); // the window opens again once the screen has drawn it
    ch.onExtendedDataReceived((e) => { const n = e.data.length; h.data(dec2.decode(e.data, { stream: true }), () => { try { ch.adjustWindow(n); } catch { /* closed */ } }); });
    ch.onClosed((e) => end(e.exitStatus ?? code)); s.onClosed(() => end(0));
    if (!await ch.request(new Pty(cols, rows))) throw new Error('The server did not open a terminal.');
    let start; if (host.keep) { start = new ssh.CommandRequestMessage(); start.command = 'tmux new-session -A -s linger 2>/dev/null || exec "$SHELL" -l'; start.wantReply = true; } else start = new ssh.ChannelRequestMessage('shell', true);
    if (!await ch.request(start)) throw new Error('The server did not start a shell.');
  } catch (e) { over = true; try { s.dispose(); } catch { /* closed */ } conn.close(); throw new Error(refused || e.message || 'Could not connect.'); }
  // One write at a time, in order.
  let tail = Promise.resolve(); const put = (f) => { tail = tail.then(() => (over ? null : f())).catch(() => end(0)); }; const enc = (d) => Buffer.from(d, 'utf8');
  return { fingerprint: seen, write: (d) => { const b = enc(d); for (let i = 0; i < b.length; i += 16384) put(() => ch.send(b.subarray(i, i + 16384))); }, resize: (c, r) => put(() => ch.request(new Resize(c, r))), focus() {}, wake() {}, detach: () => { over = true; try { s.dispose(); } catch { /* closed */ } conn.close(); }, kill: () => end(0) };
}

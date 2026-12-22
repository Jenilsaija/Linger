// End-to-end encrypted channel between two of the same user's devices. The Linger server only relays these bytes.
// Used by the desktop app (main process) and the mobile app (WebView), so it relies on WebCrypto alone.
//
// Handshake (A = the device asking to connect, B = the computer being reached):
//   1. A -> B  commitment = SHA-256(A ephemeral key, A identity key, random nonce)
//   2. B -> A  B ephemeral key, B identity key
//   3. A -> B  A ephemeral key, A identity key, nonce, signature over the transcript
//   4. B -> A  signature over the transcript
// Keys come from ephemeral ECDH (P-256) through HKDF-SHA-256, salted with the transcript hash; frames use AES-256-GCM with one key per
// direction and a counter as nonce, so frames cannot be replayed, reordered or dropped unnoticed.
// The six-digit code is derived from the transcript. Because A commits before seeing B's key, a relay that swaps keys gets one blind
// guess in a million per attempt, and every attempt is visible to the person at the computer.
// This design has NOT had an outside review yet: see desktop/SECURITY.md.
const subtle = globalThis.crypto.subtle;
const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true });
const PROTO = te.encode('linger-computers-v1');
const MAX_FRAME = 1 << 20;

export class ChannelError extends Error { constructor(m) { super(m); this.name = 'ChannelError'; } }
const need = (ok, m) => { if (!ok) throw new ChannelError(m); };

export const b64u = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64u = (s) => { need(typeof s === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(s), 'bad encoding'); const r = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
// Length-prefixed concatenation, so two different lists of fields can never produce the same bytes.
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + 4 + p.length, 0)); const dv = new DataView(out.buffer); let at = 0; for (const p of parts) { dv.setUint32(at, p.length); out.set(p, at + 4); at += 4 + p.length; } return out; };
const sha = async (...parts) => new Uint8Array(await subtle.digest('SHA-256', join(...parts)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };

const SIGN = { name: 'ECDSA', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', hash: 'SHA-256' }, DH = { name: 'ECDH', namedCurve: 'P-256' };

// An identity is { privateKey, pub }. pub is the raw public key, base64url: that string is what gets approved and pinned.
export async function createIdentity({ extractable = false } = {}) {
  const k = await subtle.generateKey(SIGN, extractable, ['sign', 'verify']);
  return { privateKey: k.privateKey, pub: b64u(await subtle.exportKey('raw', k.publicKey)) };
}
export const exportIdentity = async (id) => ({ pub: id.pub, jwk: await subtle.exportKey('jwk', id.privateKey) });
export const importIdentity = async ({ pub, jwk }) => ({ pub, privateKey: await subtle.importKey('jwk', jwk, SIGN, false, ['sign']) });
export const validPub = (s) => typeof s === 'string' && /^B[A-Za-z0-9_-]{86}$/.test(s); // 65-byte uncompressed point: first byte 0x04

const sign = async (id, role, t) => b64u(await subtle.sign(SIG, id.privateKey, join(PROTO, te.encode(role), t)));
async function verify(pub, role, t, sig) {
  const key = await subtle.importKey('raw', unb64u(pub), SIGN, false, ['verify']);
  need(await subtle.verify(SIG, key, unb64u(sig), join(PROTO, te.encode(role), t)), 'the other device could not prove its identity');
}

// Turns { send(bytes), close(), onmessage, onclose } into an awaitable queue with a time limit.
function reader(wire) {
  const q = [], waiting = []; let ended = false;
  wire.onmessage = (d) => { const w = waiting.shift(); if (w) w.ok(d); else if (q.length < 64) q.push(d); else wire.close(); };
  wire.onclose = () => { ended = true; for (const w of waiting.splice(0)) w.no(new ChannelError('the connection was closed')); };
  return { q, next: (ms = 20000) => {
    if (q.length) return Promise.resolve(q.shift()); if (ended) return Promise.reject(new ChannelError('the connection was closed'));
    return new Promise((ok, no) => { const w = { ok: (d) => { clearTimeout(t); ok(d); }, no: (e) => { clearTimeout(t); no(e); } }; const t = setTimeout(() => { waiting.splice(waiting.indexOf(w), 1); no(new ChannelError('the other device did not answer')); }, ms); waiting.push(w); });
  }, get ended() { return ended; } };
}
const parse = (d) => { need(d.length <= 4096, 'unexpected message'); let m; try { m = JSON.parse(td.decode(d)); } catch { throw new ChannelError('unexpected message'); } need(m && typeof m === 'object', 'unexpected message'); return m; };

async function finish(wire, rd, { eph, peerEph, t, role, peerPub }) {
  const theirs = await subtle.importKey('raw', unb64u(peerEph), DH, false, []);
  const base = await subtle.importKey('raw', await subtle.deriveBits({ name: 'ECDH', public: theirs }, eph.privateKey, 256), 'HKDF', false, ['deriveKey']);
  const key = (info, use) => subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: t, info: join(PROTO, te.encode(info)) }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
  const [out, inn] = role === 'a' ? ['a2b', 'b2a'] : ['b2a', 'a2b'];
  const ko = await key(out, 'encrypt'), ki = await key(inn, 'decrypt');
  const c = await sha(PROTO, te.encode('code'), t);
  const code = String(new DataView(c.buffer).getUint32(0) % 1000000).padStart(6, '0');
  return channel(wire, rd, ko, ki, { peerPub, code });
}

const nonce = (n) => { const b = new Uint8Array(12); new DataView(b.buffer).setBigUint64(4, BigInt(n)); return b; };
// Frame plaintext: one kind byte, then the payload. Kind 0 is a JSON message. Other kinds are reserved for binary streams (for example RDP).
function channel(wire, rd, ko, ki, info) {
  let sent = 0, got = 0, tx = Promise.resolve(), rx = Promise.resolve(), closed = false;
  const ch = { ...info, onmessage: null, onclose: null,
    send(m) { if (closed) return tx; const body = te.encode(JSON.stringify(m)); need(body.length < MAX_FRAME - 64, 'message too large'); const pt = new Uint8Array(1 + body.length); pt.set(body, 1); const iv = nonce(sent++);
      return (tx = tx.then(async () => { const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, ko, pt); if (!closed) wire.send(new Uint8Array(ct)); }).catch(() => ch.close())); },
    close() { if (closed) return; closed = true; wire.close(); ch.onclose?.(); } };
  const take = (d) => { rx = rx.then(async () => { if (closed) return;
    const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce(got++) }, ki, d)); if (pt[0] !== 0) return; ch.onmessage?.(JSON.parse(td.decode(pt.subarray(1)))); }).catch(() => ch.close()); };
  // Hand over any frames that arrived early, once the caller has set onmessage.
  ch.start = () => { const early = rd.q.splice(0); wire.onmessage = take; wire.onclose = () => { rx = rx.then(() => { if (!closed) { closed = true; ch.onclose?.(); } }); }; for (const d of early) take(d); if (rd.ended) wire.onclose(); return ch; };
  return ch;
}

// Run by the device that wants to connect. `pinned` is the computer's identity from the first approved connection.
export async function connectTo(wire, { identity, pinned = null }) {
  const rd = reader(wire);
  try {
    const eph = await subtle.generateKey(DH, false, ['deriveBits']); const e = b64u(await subtle.exportKey('raw', eph.publicKey));
    const n = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
    const m1 = te.encode(JSON.stringify({ v: 1, c: b64u(await sha(te.encode(e), te.encode(identity.pub), te.encode(n))) })); wire.send(m1);
    const m2 = await rd.next(); const b = parse(m2); need(validPub(b.i) && validPub(b.e), 'unexpected message');
    need(!pinned || b.i === pinned, 'This computer\'s identity has changed. Do not continue unless you reinstalled Linger on it. To pair again, forget the computer first.');
    const t = await sha(PROTO, m1, m2, te.encode(e), te.encode(identity.pub), te.encode(n));
    wire.send(te.encode(JSON.stringify({ e, i: identity.pub, n, s: await sign(identity, 'a', t) })));
    const m4 = parse(await rd.next()); await verify(b.i, 'b', t, m4.s);
    return await finish(wire, rd, { eph, peerEph: b.e, t, role: 'a', peerPub: b.i });
  } catch (err) { wire.close(); throw err instanceof ChannelError ? err : new ChannelError('could not make a secure connection'); }
}

// Run by the computer being reached. The caller must check peerPub against its approved list before giving access to anything.
export async function acceptFrom(wire, { identity }) {
  const rd = reader(wire);
  try {
    const m1 = await rd.next(); const a = parse(m1); need(a.v === 1, 'update Linger on both devices'); const commit = unb64u(a.c);
    const eph = await subtle.generateKey(DH, false, ['deriveBits']); const e = b64u(await subtle.exportKey('raw', eph.publicKey));
    const m2 = te.encode(JSON.stringify({ e, i: identity.pub })); wire.send(m2);
    const m3 = parse(await rd.next()); need(validPub(m3.i) && validPub(m3.e) && typeof m3.n === 'string', 'unexpected message');
    need(same(await sha(te.encode(m3.e), te.encode(m3.i), te.encode(m3.n)), commit), 'the other device changed its keys');
    const t = await sha(PROTO, m1, m2, te.encode(m3.e), te.encode(m3.i), te.encode(m3.n)); await verify(m3.i, 'a', t, m3.s);
    wire.send(te.encode(JSON.stringify({ s: await sign(identity, 'b', t) })));
    return await finish(wire, rd, { eph, peerEph: m3.e, t, role: 'b', peerPub: m3.i });
  } catch (err) { wire.close(); throw err instanceof ChannelError ? err : new ChannelError('could not make a secure connection'); }
}

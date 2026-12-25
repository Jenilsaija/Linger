// The language between a terminal on screen and the Linger server: which versions exist, and how messages look in each.
// This file is used by the server (server/src/wire.js) and by every app (desktop/src/wire.mjs). Keep the two copies identical.
//
// API version: part of the address, /api/v1/…  The old address without a number means version 1 for good, so apps from before 0.4 keep working.
// Session messages (WebSocket /ws/:id?v=N): the app says the newest version it knows, the server answers with the one to use.
//   1  every message is JSON text. An app that sends no number gets this one, and a server that does not answer speaks it.
//   2  the server starts with {t:'hello',v:2}. Terminal output and typing are binary: one byte for the kind, then UTF-8 text. The rest stays JSON.
// To change something: add a version, keep the old one for as long as apps in use need it, then raise MIN_WIRE or remove the API version.
export const API_VERSIONS = [1], WIRE = 2, MIN_WIRE = 1, TOO_OLD = 4426; // TOO_OLD: the close code for "update this app"

const OUT = 1, IN = 2, enc = new TextEncoder(), dec = new TextDecoder();
export const pickWire = (asked) => { if (asked === undefined) return 1; const n = Number(asked); return Number.isInteger(n) && n > 0 ? Math.min(n, WIRE) : 1; };

export function encode(m, v = 1) {
  const kind = v >= 2 && typeof m.d === 'string' ? (m.t === 'out' ? OUT : m.t === 'in' ? IN : 0) : 0; if (!kind) return JSON.stringify(m);
  const body = enc.encode(m.d), b = new Uint8Array(body.length + 1); b[0] = kind; b.set(body, 1); return b;
}
// data: a string, or the bytes of a binary message. Returns null for anything that is not a message.
export function decode(data) {
  if (typeof data === 'string') { try { const m = JSON.parse(data); return m && typeof m === 'object' ? m : null; } catch { return null; } }
  const b = data instanceof Uint8Array ? data : new Uint8Array(data); const t = b[0] === OUT ? 'out' : b[0] === IN ? 'in' : ''; return t ? { t, d: dec.decode(b.subarray(1)) } : null;
}
// Splits long input without cutting a character (such as an emoji) in half.
export function* pieces(d, max = 32768) { for (let i = 0; i < d.length;) { let n = Math.min(max, d.length - i); if (i + n < d.length && /[\ud800-\udbff]/.test(d[i + n - 1])) n--; yield d.slice(i, i + n); i += n; } }

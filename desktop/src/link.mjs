// How every app talks to a Linger server: which API address to use, and one terminal connection that finds its way back after a drop.
// Used by the website (client/src/app), the phone app (client/src/mobile-net.js) and the desktop app (desktop/src/cloud.js).
import { API_VERSIONS, TOO_OLD, WIRE, decode, encode, pieces } from './wire.mjs';

export const UPDATE = 'This version of Linger is too old for your Linger server. Update the app.';
// Servers before 0.4 have no numbered address; version 1 is what they speak. The answer is remembered while the app runs.
export function apiPaths(get) { // get(url) -> parsed JSON, or null for an answer that is not OK; throws when the server cannot be reached
  const known = new Map();
  return async (site) => { if (known.has(site)) return known.get(site); const v = await get(site + '/api/version'); const list = v?.apis; if (Array.isArray(list) && !list.some((n) => API_VERSIONS.includes(n))) throw new Error(UPDATE);
    const p = site + (Array.isArray(list) ? '/api/v' + Math.max(...list.filter((n) => API_VERSIONS.includes(n))) : '/api'); known.set(site, p); return p; };
}
export const paneUrl = (site, id, extra = {}) => `${site.replace(/^http/, 'ws')}/ws/${encodeURIComponent(id)}?${new URLSearchParams({ v: WIRE, ...extra })}`;

// open() gives a new WebSocket (or a promise of one). on.message gets decoded messages. on.end(why) is called once, when trying again makes
// no sense: 'gone' (the session does not exist any more), 'signed-out' or 'too-old'. on.up / on.down tell the screen what to show.
export function connectPane({ open, on, maxDelay = 15000, timers = globalThis }) {
  let ws = null, v = 1, over = false, timer = 0, delay = 500, turn = 0;
  const stop = () => { over = true; turn++; timers.clearTimeout(timer); const w = ws; ws = null; w?.close(); };
  const end = (why) => { if (over) return; stop(); on.end?.(why); };
  const again = () => { if (over) return; ws = null; on.down?.(); if (over) return; timers.clearTimeout(timer); timer = timers.setTimeout(go, delay); delay = Math.min(delay * 2, maxDelay); };
  async function go() {
    timers.clearTimeout(timer); if (over) return; const mine = ++turn; const old = ws; ws = null; old?.close(); v = 1; let w;
    try { w = await open(); } catch (e) { if (mine === turn) { if (e?.end) end(e.end); else again(); } return; }
    if (mine !== turn) return w.close(); w.binaryType = 'arraybuffer'; ws = w;
    const up = () => { if (mine !== turn) return; delay = 500; on.up?.(); };
    w.onmessage = (e) => { if (mine !== turn) return; const m = decode(e.data); if (!m) return; if (m.t === 'hello') { v = m.v; return; } on.message(m); };
    w.onerror = () => {}; w.onclose = (e) => { if (mine !== turn) return; if (e.code === 4404) end('gone'); else if (e.code === 4401 && !on.retrySignedOut) end('signed-out'); else if (e.code === TOO_OLD) end('too-old'); else again(); };
    if (w.readyState === 1) up(); else w.onopen = up;
  }
  const send = (m) => { if (ws?.readyState !== 1) return false; ws.send(encode(m, v)); return true; };
  Promise.resolve().then(go); // after the caller has the returned object in hand
  return { send, write(d) { for (const d1 of pieces(d)) if (!send({ t: 'in', d: d1 })) return; }, get live() { return ws?.readyState === 1; }, get version() { return v; }, wake() { if (!over && ws?.readyState !== 1) { delay = 500; go(); } }, close: stop };
}

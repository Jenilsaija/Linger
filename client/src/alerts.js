// Session alerts: the terminal bell, "this command looks finished" and "this session ended".
// Preferences live on this device (your phone and your laptop may want different things).
const KEY = 'kestrel.alerts';
const DEFAULTS = { sound: true, popup: true, finished: true, minSecs: 10, copyOnSelect: true };
export const getPrefs = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; } };
export const setPrefs = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage blocked */ } };

let ctx = null, lastBeep = 0;
const audio = () => { try { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch { /* no audio */ } return ctx; };
addEventListener('pointerdown', audio, { once: true }); addEventListener('keydown', audio, { once: true }); // browsers only allow sound after a first tap or key
export function beep(kind = 'bell') {
  const now = Date.now(); if (now - lastBeep < 700) return; lastBeep = now;
  const c = audio(); if (!c || c.state !== 'running') return;
  const tones = kind === 'bell' ? [[880, 0, 0.12]] : kind === 'ended' ? [[440, 0, 0.14], [330, 0.16, 0.2]] : [[660, 0, 0.1], [880, 0.12, 0.16]];
  for (const [f, at, len] of tones) { const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, c.currentTime + at); g.gain.exponentialRampToValueAtTime(0.18, c.currentTime + at + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + at + len); o.connect(g).connect(c.destination); o.start(c.currentTime + at); o.stop(c.currentTime + at + len + 0.02); }
}
export const permission = () => ('Notification' in window ? Notification.permission : 'unsupported');
export const askPermission = async () => { if (!('Notification' in window)) return 'unsupported'; try { return await Notification.requestPermission(); } catch { return Notification.permission; } };
export function popup(title, body, tag, onclick) {
  if (permission() !== 'granted') return;
  try { const n = new Notification(title, { body, tag, icon: '/icons/v2/icon-192.png', silent: true }); n.onclick = () => { focus(); onclick?.(); n.close(); }; setTimeout(() => n.close(), 10000); } catch { /* some mobile browsers need a service worker; fall back to the in-page alert */ }
}
const base = document.title; let unseen = 0;
export const badge = (n) => { unseen = n; document.title = n ? `(${n}) ${base}` : base; };
export const unseenCount = () => unseen;

// Copy-on-select: whatever you highlight in the terminal lands on the clipboard.
// Call this straight from a click/touch handler (no await before it): browsers only allow clipboard writes during the gesture.
export function copyText(t, after) {
  const done = (ok) => after?.(ok);
  const legacy = () => { const keep = document.activeElement; try { const a = document.createElement('textarea'); a.value = t; a.setAttribute('readonly', ''); a.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.append(a); a.select(); const ok = document.execCommand('copy'); a.remove(); keep?.focus?.({ preventScroll: true }); return ok; } catch { return false; } };
  if (navigator.clipboard?.writeText) { try { navigator.clipboard.writeText(t).then(() => done(true), () => done(legacy())); return; } catch { /* fall through */ } }
  done(legacy());
}

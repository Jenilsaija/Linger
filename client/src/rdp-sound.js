// Plays the sound of a Windows desktop. The RDP library hands over short blocks of 16-bit samples; they are queued one after another a
// little ahead of time, so an uneven connection does not crackle, and dropped when too many pile up, so sound never runs behind the picture.
const AHEAD = 0.12, MAX_BEHIND = 0.6;
// Windows sends its volume on a logarithmic scale (MS-RDPEA); this turns 0…1 into a loudness that sounds even.
export const gainOf = (level) => (level > 0 ? Math.min(1, level) ** 2 : 0);
export function samples(data, channels) { // interleaved little-endian 16-bit -> one Float32Array for each channel
  const n = Math.floor(data.byteLength / 2 / channels), view = new DataView(data.buffer, data.byteOffset, data.byteLength), out = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) out[c][i] = view.getInt16((i * channels + c) * 2, true) / 32768; return out;
}
export function createSound(Ctx = globalThis.AudioContext || globalThis.webkitAudioContext) {
  let ctx = null, out = null, next = 0, muted = false, level = 1; const playing = new Set();
  const apply = () => { if (out) out.gain.value = muted ? 0 : gainOf(level); }; const hush = () => { for (const s of playing) try { s.stop(); } catch { /* already over */ } playing.clear(); next = 0; };
  return {
    // Browsers allow sound only after a tap or key press, so this runs when the person presses Connect.
    unlock() { if (!Ctx) return; try { if (!ctx) { ctx = new Ctx(); out = ctx.createGain(); out.connect(ctx.destination); apply(); } if (ctx.state === 'suspended') ctx.resume()?.catch?.(() => {}); } catch { ctx = null; /* no sound on this device */ } },
    message(m) {
      if (m?.type === 'close') return hush(); if (m?.type === 'volume') { level = Math.max(Number(m.left) || 0, Number(m.right) || 0); return apply(); }
      if (m?.type !== 'wave' || !ctx || muted || ctx.state !== 'running') return; const ch = Number(m.channels), rate = Number(m.sampleRate); if (!(ch >= 1 && ch <= 8) || !(rate >= 8000 && rate <= 192000) || !(m.data?.byteLength >= ch * 2)) return;
      const parts = samples(m.data, ch), b = ctx.createBuffer(ch, parts[0].length, rate); parts.forEach((p, i) => b.copyToChannel(p, i)); const t = ctx.currentTime;
      if (next - t > MAX_BEHIND) return; if (next < t + 0.01) next = t + AHEAD; const s = ctx.createBufferSource(); s.buffer = b; s.connect(out); s.onended = () => playing.delete(s); playing.add(s); s.start(next); next += b.duration;
    },
    get muted() { return muted; }, mute(on) { muted = !!on; if (muted) hush(); apply(); }, stop: hush, close() { hush(); ctx?.close?.()?.catch?.(() => {}); ctx = out = null; Ctx = null; },
  };
}

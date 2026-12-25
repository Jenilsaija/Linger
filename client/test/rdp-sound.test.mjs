import test from 'node:test';
import assert from 'node:assert/strict';
import { createSound, gainOf, samples } from '../src/rdp-sound.js';

class Ctx { constructor() { this.state = 'running'; this.currentTime = 10; this.started = []; Ctx.last = this; } createGain() { return (this.gain = { gain: { value: 1 }, connect() {} }); } createBuffer(channels, length, rate) { return { channels, length, rate, duration: length / rate, data: [], copyToChannel(p, i) { this.data[i] = p; } }; } createBufferSource() { const c = this; return { connect() {}, start(t) { c.started.push({ t, b: this.buffer }); }, stop() { this.stopped = true; c.stopped = (c.stopped || 0) + 1; } }; } resume() { this.state = 'running'; } close() { this.closed = true; } }
const wave = (frames, channels = 2, sampleRate = 48000) => ({ type: 'wave', channels, sampleRate, data: new Uint8Array(frames * channels * 2) });

test('samples: two channels, negative values, and data that starts in the middle of a buffer', () => {
  const all = new Uint8Array([9, 0x00, 0x40, 0x00, 0x80, 0xff, 0x7f, 0x00, 0x00]); const [l, r] = samples(all.subarray(1), 2); assert.deepEqual([...l], [0.5, 32767 / 32768].map(Math.fround)); assert.deepEqual([...r], [-1, 0]); assert.equal(gainOf(0), 0); assert.equal(gainOf(1), 1); assert.ok(gainOf(0.5) < 0.5);
});

test('playing: blocks follow each other, never fall far behind, and stop on mute and close', () => {
  const s = createSound(Ctx); s.message(wave(480)); s.unlock(); const c = Ctx.last; for (let i = 0; i < 3; i++) s.message(wave(4800)); assert.deepEqual(c.started.map((x) => +x.t.toFixed(3)), [10.12, 10.22, 10.32]);
  for (let i = 0; i < 20; i++) s.message(wave(4800)); assert.ok(c.started.length < 9, 'the queue is limited'); s.message({ type: 'volume', left: 0.5, right: 0.25 }); assert.equal(c.gain.gain.value, 0.25); s.mute(true); assert.equal(c.gain.gain.value, 0); assert.equal(c.stopped, c.started.length); const n = c.started.length; s.message(wave(480)); assert.equal(c.started.length, n); s.mute(false); assert.equal(c.gain.gain.value, 0.25);
  c.currentTime = 20; s.message(wave(480)); assert.equal(+c.started.at(-1).t.toFixed(2), 20.12, 'after a pause it starts fresh'); for (const bad of [null, {}, { ...wave(4), channels: 0 }, { ...wave(4), sampleRate: 5 }, { ...wave(0) }, { type: 'wave', channels: 2, sampleRate: 48000 }]) s.message(bad); assert.equal(c.started.length, n + 1);
  s.message({ type: 'close' }); s.close(); assert.ok(c.closed); s.unlock(); s.message(wave(480)); assert.equal(c.started.length, n + 1); const none = createSound(null); none.unlock(); none.message(wave(10)); none.close();
});

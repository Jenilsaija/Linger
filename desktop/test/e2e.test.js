'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const lib = import('../src/e2e.mjs');
// Two ends of an in-memory connection. `tap` can change or drop what passes through, like a hostile relay would.
function pair(tap = (d) => d) {
  const mk = () => ({ onmessage: null, onclose: null, open: true }); const a = mk(), b = mk(); const q = (to, d) => setImmediate(() => to.open && to.onmessage?.(d));
  const link = (x, y, dir) => { x.send = (d) => { const r = tap(d, dir); if (r) q(y, r); }; x.close = () => { if (!x.open) return; x.open = false; x.onclose?.(); setImmediate(() => { if (y.open) { y.open = false; y.onclose?.(); } }); }; };
  link(a, b, 'a'); link(b, a, 'b'); return [a, b];
}
const next = (c) => new Promise((ok) => { c.onmessage = ok; });

test('both ends agree on the code and can talk; identities survive export', async () => {
  const l = await lib; const A = await l.createIdentity(); const orig = await l.createIdentity({ extractable: true }); const B = await l.importIdentity(await l.exportIdentity(orig)); assert.equal(B.pub, orig.pub);
  const [wa, wb] = pair(); const [a, b] = await Promise.all([l.connectTo(wa, { identity: A }), l.acceptFrom(wb, { identity: B })]);
  assert.match(a.code, /^\d{6}$/); assert.equal(a.code, b.code); assert.equal(a.peerPub, B.pub); assert.equal(b.peerPub, A.pub);
  const got = []; b.onmessage = (m) => got.push(m.n); a.start(); b.start(); for (let n = 0; n < 50; n++) a.send({ n }); await a.send({ n: 50 }); await new Promise((r) => setTimeout(r, 50)); assert.deepEqual(got, [...Array(51).keys()]);
  const p = next(a); b.send({ hi: 'ünï' }); assert.deepEqual(await p, { hi: 'ünï' });
});
test('a relay that swaps itself in shows different codes on each side', async () => {
  const l = await lib; const [A, B, M] = await Promise.all([l.createIdentity(), l.createIdentity(), l.createIdentity()]); let differ = 0;
  for (let i = 0; i < 5; i++) { const [wa, m1] = pair(), [m2, wb] = pair(); const [a, , , b] = await Promise.all([l.connectTo(wa, { identity: A }), l.acceptFrom(m1, { identity: M }), l.connectTo(m2, { identity: M }), l.acceptFrom(wb, { identity: B })]); if (a.code !== b.code) differ++; }
  assert.equal(differ, 5);
});
test('a pinned computer whose identity changed is refused', async () => { const l = await lib; const [A, B, X] = await Promise.all([l.createIdentity(), l.createIdentity(), l.createIdentity()]); const [wa, wb] = pair(); const r = await Promise.allSettled([l.connectTo(wa, { identity: A, pinned: X.pub }), l.acceptFrom(wb, { identity: B })]); assert.match(r[0].reason.message, /identity has changed/); assert.equal(r[1].status, 'rejected'); });
test('claiming someone else\'s identity fails', async () => { const l = await lib; const [A, B, M] = await Promise.all([l.createIdentity(), l.createIdentity(), l.createIdentity()]); const [wa, wb] = pair(); const r = await Promise.allSettled([l.connectTo(wa, { identity: { pub: A.pub, privateKey: M.privateKey } }), l.acceptFrom(wb, { identity: B })]); assert.match(r[1].reason.message, /could not prove/); });
for (const [name, evil] of [['changed', (d) => { const c = d.slice(); c[c.length - 1] ^= 1; return c; }], ['dropped', () => null]]) test(`a ${name} frame closes the channel`, async () => {
  const l = await lib; const [A, B] = await Promise.all([l.createIdentity(), l.createIdentity()]); let on = false, n = 0; const [wa, wb] = pair((d) => (on && ++n === 1 ? evil(d) : d));
  const [a, b] = await Promise.all([l.connectTo(wa, { identity: A }), l.acceptFrom(wb, { identity: B })]); const got = []; b.onmessage = (m) => got.push(m); const closed = new Promise((r) => { b.onclose = r; }); a.start(); b.start(); on = true; a.send({ x: 1 }); a.send({ x: 2 }); await closed; assert.deepEqual(got, []);
});

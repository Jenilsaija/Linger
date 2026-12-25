// Touch scrolling: the terminal library only reacts to a mouse wheel, so a finger swipe is turned into wheel events. That keeps scrollback,
// full-screen programs like vim and less, and tmux mouse mode working, with a little momentum after you lift your finger.
// pan(dx, dy) may take the movement instead, for a screen that is bigger than the window. start and hold tell the caller about a finger.
export function touchScroll(host, term, { pan = () => false, start = () => {}, moved = () => {} } = {}) {
  host.style.touchAction = 'none'; // the browser hands the gesture to us instead of trying to pan the page
  let x0 = 0, y0 = 0, lx = 0, last = 0, lastT = 0, vel = 0, moving = false, raf = 0, id = null;
  const wheel = (dy, e) => { const root = term.element; if (!root) return; const t = root.querySelector('.xterm-screen') || root; const r = t.getBoundingClientRect(); t.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true, clientX: e?.clientX ?? r.left + r.width / 2, clientY: e?.clientY ?? r.top + r.height / 2 })); };
  host.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; cancelAnimationFrame(raf); if (id !== null) { id = null; moved(); return; } id = e.pointerId; x0 = lx = e.clientX; y0 = last = e.clientY; lastT = e.timeStamp; vel = 0; moving = false; start(e); });
  host.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; const y = e.clientY;
    if (!moving) { if (Math.hypot(e.clientX - x0, y - y0) < 8 || term.hasSelection()) return; moving = true; last = y; moved(); try { host.setPointerCapture(id); } catch { /* gone */ } }
    if (pan(lx - e.clientX, last - y)) { lx = e.clientX; last = y; e.preventDefault(); return; }
    const dy = last - y; last = y; lx = e.clientX; const dt = Math.max(1, e.timeStamp - lastT); lastT = e.timeStamp; vel = 0.8 * vel + 0.2 * (dy / dt); if (dy) wheel(dy * 1.4, e); e.preventDefault(); });
  const end = (e) => { if (e.pointerId !== id) return; id = null; moved(); if (!moving) return; moving = false; let v = vel * 16 * 1.4; const step = () => { if (Math.abs(v) < 0.6) return; wheel(v); v *= 0.94; raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); };
  host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end);
}
// Tells the layout how much of the screen is really visible, so an open phone keyboard does not cover the terminal or a form.
export function watchKeyboard() {
  if (!window.visualViewport) return; const vv = visualViewport;
  const upd = () => { document.documentElement.style.setProperty('--vvh', vv.height + 'px'); const open = innerHeight - vv.height > 140; document.body.classList.toggle('kbd', open); if (open) scrollTo(0, 0); }; vv.addEventListener('resize', upd); vv.addEventListener('scroll', upd); upd();
}

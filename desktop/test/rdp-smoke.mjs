// Opens a real Windows desktop (or xrdp on Linux) in the real app. Run by CI, which sets RDP_USER and RDP_PASS for a throwaway account.
import { _electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
mkdirSync('smoke', { recursive: true }); const { RDP_USER, RDP_PASS, RDP_EXPECT_PLAIN } = process.env;
const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'linger-')), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
app.process().stderr?.on('data', (d) => { const m = /remote desktop:.*/.exec(String(d)); if (m) console.error('app:', m[0]); }); app.on('console', (m) => { if (/remote desktop/.test(m.text())) console.error('app:', m.text()); });
const page = await app.firstWindow(); page.on('pageerror', (e) => console.error('page error:', e)); page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text().slice(0, 1500)); }); const shot = (n) => page.screenshot({ path: `smoke/rdp-${n}.png` }).catch(() => {});
const connect = async (pass) => { await page.fill('#rdp-u', RDP_USER); await page.fill('#rdp-p', pass); await page.click('.rdp-panel button[type=submit]'); };
const outcome = async () => { const h = await page.waitForFunction(() => { if (document.querySelector('.rdp-stage:not([hidden])')) return 'open'; if (document.querySelector('.rdp-warn')) return 'warned'; return document.querySelector('.rdp-err')?.textContent || false; }, null, { timeout: 60000 }); return h.jsonValue(); };
const colours = () => page.evaluate(() => { const c = document.querySelector('.rdp-c'); const o = new OffscreenCanvas(160, 100), x = o.getContext('2d'); x.drawImage(c, 0, 0, 160, 100); const d = x.getImageData(0, 0, 160, 100).data; const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`); return s.size; });
try {
  await page.waitForSelector('.xterm-rows', { timeout: 30000 }); const r = await page.evaluate(() => window.linger.hosts.add({ proto: 'rdp', name: 'Test PC', host: '127.0.0.1', port: 3389, username: '' }, 'none')); if (!r.ok) throw new Error(r.error);
  await page.reload(); await page.waitForSelector('.xterm-rows', { timeout: 30000 }); await page.click('#hostsbtn'); await page.click('#hostsmenu button:has-text("Test PC")');
  if (!RDP_EXPECT_PLAIN) { await connect('wrong-' + RDP_PASS); const w = await outcome(); if (!/username or password is wrong|did not accept/.test(w)) { process.exitCode = 1; console.error('FAILED a wrong password gave: ' + w); } else console.log('ok   a wrong password is refused:', w); }
  await connect(RDP_PASS); let got = await outcome(); if (got === 'warned') { if (!RDP_EXPECT_PLAIN) throw new Error('unexpected warning'); console.log('ok   warned about the missing Network Level Authentication'); await shot('warning'); await connect(RDP_PASS); await page.waitForSelector('.rdp-stage:not([hidden])', { timeout: 60000 }); got = 'open'; } if (got !== 'open') throw new Error('not connected: ' + got);
  let n = 0; for (let i = 0; i < 60 && n < 5; i++) { await page.waitForTimeout(1000); n = await colours(); } await shot('desktop'); if (n < 5) throw new Error(`the desktop stayed blank (${n} colours)`); console.log(`ok   the desktop is drawn (${n} colours)`);
  const fit = await page.evaluate(() => { const c = document.querySelector('.rdp-c'), r = c.getBoundingClientRect(), s = document.querySelector('.rdp-stage'); return { ratio: (r.width / r.height) / (c.width / c.height), fills: Math.max(r.width / s.clientWidth, r.height / s.clientHeight) }; }); if (Math.abs(fit.ratio - 1) > 0.02 || fit.fills < 0.9) throw new Error('the desktop has the wrong size on screen: ' + JSON.stringify(fit)); console.log('ok   it fills the window, undistorted');
  await page.click('.rdp-c', { position: { x: 200, y: 200 } }); await page.keyboard.type('a'); await page.waitForTimeout(3000); await shot('typed'); if (!await page.isVisible('.rdp-c')) throw new Error('input ended the connection');
  await page.click('.rdp-bar button:text-is("Disconnect")'); await page.waitForSelector('.rdp-panel:not([hidden])', { timeout: 20000 }); console.log('ok   disconnected');
} catch (e) { console.error(e); process.exitCode = 1; await shot('failed'); console.error('screen says:', await page.textContent('.rdp-panel').catch(() => '')); }
app.process().kill(); process.exit();

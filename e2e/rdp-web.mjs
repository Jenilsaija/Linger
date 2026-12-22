// Opens a real Windows desktop through the website: a real browser, the real server, and Remote Desktop on this Windows machine.
// Run by CI on Windows, which sets RDP_USER and RDP_PASS for a throwaway account. The phone apps use the same server code.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = join(import.meta.dirname, '..'), dir = mkdtempSync(join(tmpdir(), 'linger-rdp-')), { RDP_USER, RDP_PASS } = process.env, port = 4177, base = `http://localhost:${port}`; mkdirSync('shots', { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), { openDb, sha256 } = await import(pathToFileURL(join(root, 'server/src/db.js')).href);
const web = spawn(process.execPath, ['src/index.js'], { cwd: join(root, 'server'), stdio: 'inherit', env: { ...process.env, KESTREL_DATA: dir, KESTREL_ORIGIN: base, PORT: port, KESTREL_MASTER_KEY: randomBytes(32).toString('base64'), KESTREL_PTYD: 'off', KESTREL_UNSAFE_NO_SANDBOX: 'yes', KESTREL_SSH_ALLOW_PRIVATE: 'yes' } }); let browser, page;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* starting */ } await wait(500); }
  const db = await openDb(join(dir, 'kestrel.db'), ''), id = randomUUID(), tok = randomUUID(); await db.prepare("INSERT INTO users(id,email,totp_enc,role,created_at) VALUES(?,?,'x','user',?)").run(id, 'rdp@example.org', Date.now()); await db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sha256(tok), id, Date.now(), Date.now() + 1e7, ''); await db.close();
  browser = await chromium.launch({ channel: 'msedge' }); const c = await browser.newContext(); await c.addCookies([{ name: 'kst', value: tok, url: base }]); page = await c.newPage(); page.on('pageerror', (e) => console.error('page error:', e.message)); page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text().slice(0, 600)));
  await page.goto(base + '/ssh'); const host = await page.evaluate(async () => (await fetch('/api/ssh/profiles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proto: 'rdp', name: 'Test PC', host: '127.0.0.1', port: 3389, username: '' }) })).json()); if (!host.id) throw new Error('host not saved: ' + JSON.stringify(host));
  await page.goto(`${base}/rdp?host=${host.id}`); const go = async (pass) => { await page.fill('#rdp-u', RDP_USER); await page.fill('#rdp-p', pass); await page.click('.rdp-panel button[type=submit]'); return (await page.waitForFunction(() => (document.querySelector('.rdp-stage:not([hidden])') ? 'open' : document.querySelector('.rdp-warn') ? 'warned' : document.querySelector('.rdp-err')?.textContent || false), null, { timeout: 60000 })).jsonValue(); };
  const wrong = await go('wrong-' + RDP_PASS); if (!/did not accept|password is wrong/.test(wrong)) throw new Error('a wrong password gave: ' + wrong); console.log('ok   website: a wrong password is refused');
  const right = await go(RDP_PASS); if (right !== 'open') throw new Error('not connected: ' + right); let n = 0;
  for (let i = 0; i < 60 && n < 5; i++) { await wait(1000); n = await page.evaluate(() => { const o = new OffscreenCanvas(160, 100), x = o.getContext('2d'); x.drawImage(document.querySelector('.rdp-c'), 0, 0, 160, 100); const d = x.getImageData(0, 0, 160, 100).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`); return s.size; }); }
  await page.screenshot({ path: 'shots/rdp-web.png' }); if (n < 5) throw new Error('the desktop stayed blank'); console.log(`ok   website: the desktop is drawn (${n} colours)`);
} catch (e) { console.error('FAILED', e.message); process.exitCode = 1; await page?.screenshot({ path: 'shots/rdp-web-failed.png' }).catch(() => {}); }
await browser?.close().catch(() => {}); web.kill(); process.exit();

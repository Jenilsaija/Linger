// Starts the real desktop app and checks that every shell found on this machine opens and answers. Run by CI on Windows, macOS and Linux.
import { _electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
mkdirSync('smoke', { recursive: true });
const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'linger-')), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...(process.env.SMOKE_ARGS || '').split(' ').filter(Boolean)], timeout: 60000 });
const page = await app.firstWindow(); page.on('pageerror', (e) => { console.error('page error:', e); process.exitCode = 1; });
try {
  await page.waitForSelector('.xterm-rows', { timeout: 30000 }); const info = await page.evaluate(() => window.linger.info());
  console.log('shells:', info.shells.map((s) => s.label).join(', ') || 'none'); if (!info.shells.length) throw new Error('no shell was found');
  if (process.platform === 'win32' && !info.shells.some((s) => s.id === 'powershell')) throw new Error('Windows PowerShell was not found');
  for (const s of info.shells) {
    if (s.id === 'wsl') { console.log('skip', s.label, '(needs an installed distribution)'); continue; }
    await page.click('#new'); await page.click(`#newmenu button:text-is("${s.label}")`); await page.waitForTimeout(1500);
    if (s.id.endsWith('screen')) { await page.keyboard.press('Enter'); await page.waitForTimeout(1500); } // GNU screen opens with a welcome page that takes the first key
    // Typing before the prompt appears can get lost: a cold PowerShell takes a while.
    await page.waitForFunction(() => [...document.querySelectorAll('.pane:not([hidden]) .xterm-rows > div')].some((r) => /[$#%>]\s*$/.test(r.textContent.trimEnd())), null, { timeout: 60000 }); await page.waitForTimeout(500);
    // The answer must differ from what was typed, so an echo of the input does not count.
    const type = s.id === 'cmd' ? 'set /a 40000+2024' : s.id === 'pwsh' || s.id === 'powershell' ? '40000+2024' : 'expr 40000 + 2024';
    await page.keyboard.type(type); await page.keyboard.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.pane:not([hidden]) .xterm-rows > div')].some((r) => r.textContent.includes('42024')), null, { timeout: 30000 });
    await page.screenshot({ path: `smoke/${s.id.replace(/\W/g, '_')}.png` }); console.log('ok  ', s.label);
  }
} catch (e) { console.error(e); process.exitCode = 1; await page.screenshot({ path: 'smoke/failed.png' }).catch(() => {}); }
app.process().kill(); process.exit();

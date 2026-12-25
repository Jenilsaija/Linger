// The whole promise of Linger in one run, with nothing faked: real browser, real web server and session host, real sandbox, real OpenSSH.
// First admin → invitation → sign-up → add a server → connect → start work → close the browser → update the server → sign in elsewhere → still there.
// Needs Linux with sshd and bubblewrap, and a built client (cd client && npm run build). E2E_CHROMIUM may point at a browser that is already installed.
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
const root = join(import.meta.dirname, '..'), { generateSync } = createRequire(join(root, 'server/package.json'))('otplib');
const dir = mkdtempSync(join(tmpdir(), 'linger-e2e-')), shots = join(import.meta.dirname, 'shots'); mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), kids = new Set(), ok = (m) => console.log('ok  ', m, `(${Math.round((Date.now() - t0) / 1000)} s)`), must = (v, m) => { if (!v) throw new Error(m); };
const free = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const run = (cmd, args, env) => { const k = spawn(cmd, args, { cwd: join(root, 'server'), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); k.log = ''; for (const s of [k.stdout, k.stderr]) s.on('data', (d) => { k.log += d; }); kids.add(k); return k; };
const until = async (f, what, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(200)) { const v = await f(); if (v) return v; } throw new Error('timed out: ' + what); };
const code = (secret) => generateSync({ secret });
let page, web, browser; const t0 = Date.now(); process.on('SIGTERM', () => { for (const k of kids) k.kill(); process.exit(1); });
try {
  const [port, sshPort] = [await free(), await free()], base = `http://localhost:${port}`, me = userInfo().username;
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'host')]); writeFileSync(join(dir, 'auth'), '', { mode: 0o600 });
  writeFileSync(join(dir, 'sshd'), `ListenAddress 127.0.0.1\nPort ${sshPort}\nHostKey ${dir}/host\nAuthorizedKeysFile ${dir}/auth\nStrictModes no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nPidFile none\n`);
  const sshd = run('/usr/sbin/sshd', ['-D', '-e', '-f', join(dir, 'sshd')]); await until(() => sshd.log.includes('listening'), 'sshd');
  const env = { KESTREL_DATA: join(dir, 'data'), KESTREL_ORIGIN: base, PORT: port, KESTREL_MASTER_KEY: randomBytes(32).toString('base64'), KESTREL_SETUP_TOKEN: 'e2e-setup-code', KESTREL_SSH_ALLOW_PRIVATE: 'yes', KESTREL_MIN_FREE_MB: '0', KESTREL_DATABASE_URL: '', DATABASE_URL: '' }; mkdirSync(env.KESTREL_DATA, { mode: 0o700 });
  run(process.execPath, ['src/ptyd.js'], env); const start = async () => { web = run(process.execPath, ['src/index.js'], env); await until(() => /session host connected/.test(web.log) && /listening/.test(web.log), 'the web server', 60000); }; await wait(1000); await start();

  browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || undefined }); const crashes = [];
  const open = async (options) => { const c = await browser.newContext({ baseURL: base, ...options }); c.setDefaultTimeout(15000); page = await c.newPage(); page.on('pageerror', (e) => crashes.push(String(e))); page.on('dialog', (d) => { crashes.push('dialog: ' + d.message()); d.dismiss(); }); return page; };
  const screen = () => page.evaluate(() => [...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent).join('\n')), type = async (t) => { await page.click('.xterm-screen'); await page.keyboard.type(t); await page.keyboard.press('Enter'); };

  // A fingerprint reader made of software, so passkeys work in the test browser.
  const reader = async () => { const cdp = await page.context().newCDPSession(page); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } }); };

  await open(); await reader(); await page.goto('/admin/setup'); await page.fill('#start [name=email]', 'admin@example.org'); await page.fill('#start [name=code]', 'e2e-setup-code'); await page.click('#start button'); await page.waitForSelector('#finish:not([hidden])');
  await page.fill('#finish [name=code]', code(await page.textContent('#secret'))); await page.click('#finish button'); await page.waitForURL('**/admin'); await page.waitForSelector('#pk-go'); must((await page.evaluate(() => fetch('/api/v1/admin/users').then((r) => r.status))) === 403, 'the admin area opened without a passkey'); await page.click('#pk-go'); await page.waitForSelector('#health table'); await page.waitForSelector('#usage .weeks'); await page.waitForSelector('#rdpuse table'); await page.waitForSelector('#todo li'); ok('the first admin is created, must add a passkey, and then sees health and usage');
  await page.fill('#email', 'user@example.org'); await page.click('#inv button'); const invite = (await until(async () => /https?:\S+#invite=\S+/.exec(await page.textContent('#invout')), 'the invitation link'))[0]; await page.screenshot({ path: join(shots, 'admin.png'), fullPage: true }); await page.context().close(); ok('an invitation is made');

  await open(); await reader();
  await page.goto(invite); if (await page.isVisible('#auth form button[type=submit]')) await page.click('#auth form button[type=submit]'); await page.waitForSelector('#auth code.secret'); const secret = (await page.textContent('#auth code.secret')).trim(); await page.fill('#auth input[inputmode=numeric]', code(secret)); await page.keyboard.press('Enter');
  await page.click('button:text-is("I have saved them")'); await page.waitForSelector('.guide'); must(/1 of 5/.test(await page.textContent('.guide')), 'the guide should show the saved recovery codes: ' + await page.textContent('.guide')); await page.screenshot({ path: join(shots, 'first-run.png') }); ok('the person signs up and gets the first-steps guide');

  await page.goto('/ssh'); const form = page.locator('#root form').filter({ has: page.locator('button:text-is("Add host")') }); await form.getByLabel('Name', { exact: true }).fill('Test server'); await form.getByLabel('Host or IP address').fill('127.0.0.1'); await form.getByLabel('Port').fill(String(sshPort)); await form.getByLabel('Username').fill(me); await form.locator('button:text-is("Add host")').click();
  const pub = await until(async () => (await page.locator('code.secret').allTextContents()).find((t) => t.startsWith('ssh-')), 'the generated key'); appendFileSync(join(dir, 'auth'), pub.trim() + '\n'); ok('a server is saved and Linger makes a key for it');

  await page.goto('/app'); await page.click('#empty .host'); await page.waitForSelector('.xterm-rows'); await until(async () => /yes\/no|\$|#|%/.test(await screen()), 'the terminal'); if (/yes\/no/.test(await screen())) await type('yes'); await wait(1500);
  await page.click('#mbtn'); await page.click('#appr-btn'); must(await page.evaluate(() => [...document.querySelectorAll('.theme .sw')].every((x) => x.offsetHeight > 30)), 'the theme previews are missing'); await page.keyboard.press('Escape'); must(!await page.isVisible('#appr'), 'Escape should close Appearance'); ok('Appearance opens with previews and closes with Escape');
  await type('echo $((40000+2024))'); await until(async () => (await screen()).includes('42024'), 'an answer from the server'); ok('SSH works through the sandbox');
  await type('sh -c \'i=0; while [ $i -lt 400 ]; do i=$((i+1)); echo tick-$i; sleep 0.2; done\''); await until(async () => /tick-5\b/.test(await screen()), 'the running job'); const before = Math.max(...[...(await screen()).matchAll(/tick-(\d+)/g)].map((m) => +m[1])); await page.screenshot({ path: join(shots, 'working.png') });
  await page.goto('/account'); await page.locator('button:has-text("passkey")').first().click(); await until(async () => (await page.evaluate(() => fetch('/api/account').then((r) => r.json()))).passkeys.length === 1, 'the passkey'); ok('a passkey is added');
  const verifier = randomBytes(32).toString('base64url'), ask = new URLSearchParams({ challenge: createHash('sha256').update(verifier).digest('base64url'), state: 'state-0123456789abcdef', name: 'Test phone', platform: 'android', app: '2' }); await page.goto('/connect-app#' + ask); await page.click('button:text-is("Continue with a passkey")'); const back = new URL(await page.getAttribute('#back', 'href')); must(back.protocol === 'app.linger.terminal:' && back.searchParams.get('state') === 'state-0123456789abcdef', 'the way back to the app is wrong: ' + back);
  const app = await fetch(base + '/api/v1/app/passkey/token', { method: 'POST', headers: { origin: 'https://localhost', 'content-type': 'application/json' }, body: JSON.stringify({ code: back.searchParams.get('code'), verifier }) }).then((r) => r.json()); must(/^lga_/.test(app.token) && app.email === 'user@example.org', 'the phone app got no token: ' + JSON.stringify(app)); ok('the phone app signs in with that passkey');
  await page.context().close(); web.kill(); await wait(1500); await start(); ok('the browser is closed and the web server restarted, as in an update');

  await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }); await page.goto('/app'); await page.fill('#auth input[type=email]', 'user@example.org'); await page.fill('#auth input[autocomplete=one-time-code]', code(secret)); await page.keyboard.press('Enter'); await page.waitForSelector('.xterm-rows');
  const now = await until(async () => { const n = Math.max(0, ...[...(await screen()).matchAll(/tick-(\d+)/g)].map((m) => +m[1])); return n > before + 10 && n; }, 'the job to be still running'); must(web.log.includes('1 session(s) resumed'), 'the session host did not hand the session back'); const gap = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.xterm-rows span')].map((x) => Math.abs(parseFloat(x.style.letterSpacing) || 0)))); must(gap < 0.6, `letters are squeezed by ${gap}px on the phone`); await page.screenshot({ path: join(shots, 'phone.png') }); ok(`on a phone-sized screen the same job is still running (${before} → ${now})`);
  await page.click('.xterm-screen'); await page.keyboard.press('Control+C'); await type('echo $((50000+2024))'); await until(async () => (await screen()).includes('52024'), 'typing after coming back'); ok('and it can be used');

  await page.goto('/status'); await until(async () => /Everything is working/.test(await page.textContent('#st-now')), 'the status page'); await page.screenshot({ path: join(shots, 'status.png'), fullPage: true }); for (const p of ['/terms', '/refunds', '/privacy']) { await page.goto(p); await page.waitForSelector('h1'); must(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), p + ' is wider than a phone'); } await page.goto('/terms'); await page.screenshot({ path: join(shots, 'terms.png') }); ok('status, terms, refund and privacy pages open');
  must(!crashes.length, 'problems in the page: ' + crashes.join(' | ')); ok('no errors in any page');
} catch (e) { console.error('screen:', await Promise.race([page?.evaluate(() => document.body.innerText.slice(0, 1200)).catch(String), wait(5000)])); console.error('FAILED', e.message, '\n--- web server\n' + (web?.log || '').slice(-1500)); process.exitCode = 1; await page?.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); }
finally { await browser?.close().catch(() => {}); for (const k of kids) k.kill(); await wait(500); rmSync(dir, { recursive: true, force: true }); }
process.exit();

// Makes the copy of the public website for GitHub Pages: plain files, no server. Pages that need the server (sign-in, contact form) are links
// to the running app instead. Run after site-gen.mjs; the result is in client/pages-dist. Used by .github/workflows/pages.yml.
//   SITE_URL  where the website will be, for example https://jenilsaija.github.io/Linger
//   APP_URL   where Linger itself runs, for example https://linger.example.com
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const clean = (name, fallback) => { const u = new URL(process.env[name]?.trim() || fallback); if (u.protocol === 'http:' && u.hostname !== 'localhost') u.protocol = 'https:'; return u; };
const site = clean('SITE_URL', 'https://jenilsaija.github.io/Linger'), app = clean('APP_URL', 'https://rex.jenilsaija.in'), base = site.pathname.replace(/\/$/, ''), home = site.origin + base;
const here = import.meta.dirname, out = join(here, 'pages-dist'), REPO = 'https://github.com/Jenilsaija/Linger';
const PAGES = ['index', 'pricing', 'install', 'docs', 'security', 'privacy', 'terms', 'refunds'], ASSETS = ['site.css', 'site.js', 'fonts.css', 'fonts', 'icons', 'img'];
if (existsSync(out)) throw new Error('client/pages-dist is already there; move it away first, so nothing old is published');

mkdirSync(out); for (const a of ASSETS) cpSync(join(here, 'public', a), join(out, a), { recursive: true });
const inPages = (path) => path === '/' || PAGES.includes(path.slice(1)), isAsset = (path) => ASSETS.includes(path.split('/')[1]);
function link(url) { // url starts with "/"
  const path = url.split(/[?#]/)[0]; if (inPages(path)) return (base || '') + url; if (isAsset(path)) { if (!existsSync(join(out, path))) throw new Error('missing file ' + path); return base + url; }
  if (path === '/.well-known/security.txt') return REPO + '/blob/main/SECURITY.md'; return app.origin + url;
}
function convert(html, name) {
  html = html.replace(/<link rel="manifest"[^>]*>/, '').replace(/<script src="\/legal\.js"[^>]*><\/script>/, '') // installing and the operator's name need the server
    .replace(/<a href="\/status">Status<\/a>/g, `<a href="${REPO}">Source code</a>`).replace(/<a href="\/status">([^<]*)<\/a>/g, '$1').replaceAll('https://linger.sparktac.in', home).replaceAll('linger.sparktac.in', app.host)
    .replace(/\b(href|src)="(\/[^"]*)"/g, (_, k, u) => `${k}="${link(u)}"`);
  if (name === 'privacy') { const at = html.indexOf('</p>', html.indexOf('class="lead"')) + 4; html = html.slice(0, at) + '<p>This website is hosted by GitHub Pages, so GitHub receives the address (IP) of visitors. The rest of this page is about Linger itself, which runs on our own server.</p>' + html.slice(at); }
  return html;
}
for (const p of PAGES) writeFileSync(join(out, p + '.html'), convert(readFileSync(join(here, p + '.html'), 'utf8'), p));
const css = join(out, 'fonts.css'); writeFileSync(css, readFileSync(css, 'utf8').replace(/url\((\/[^)]*)\)/g, (_, u) => `url(${link(u)})`));
writeFileSync(join(out, '404.html'), convert(readFileSync(join(here, 'terms.html'), 'utf8'), '404').replace(/<title>[^<]*/, '<title>Page not found | Linger').replace(/<link rel="canonical"[^>]*>/, '<meta name="robots" content="noindex">').replace(/<main[\s\S]*<\/main>/, `<main class="wrap" style="padding:120px 20px;text-align:center"><h1>Page not found</h1><p><a class="btn" href="${base}/">Go to the start page</a></p></main>`));
writeFileSync(join(out, '.nojekyll'), ''); writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${PAGES.map((p) => `<url><loc>${home}/${p === 'index' ? '' : p}</loc></url>`).join('')}</urlset>\n`);
if (!readFileSync(join(out, '404.html'), 'utf8').includes('Page not found</h1>')) throw new Error('the 404 page was not made');
const count = (d) => readdirSync(d).reduce((n, f) => n + (statSync(join(d, f)).isDirectory() ? count(join(d, f)) : 1), 0); console.log(`${count(out)} files in client/pages-dist for ${home}/ ; the app is at ${app.origin}`);

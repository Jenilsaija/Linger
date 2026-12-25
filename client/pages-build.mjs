// Makes the public website for GitHub Pages: it explains what Linger does and how it works. No sign-in, no contact form, no prices; those
// belong to a running Linger server. It starts from the pages made by site-gen.mjs, so the look stays the same. Every change below must find
// its place, and every link must lead to a page or file that is here, otherwise the build stops. The result is in client/pages-dist.
//   SITE_URL  where the website will be, for example https://jenilsaija.github.io/Linger
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { icon } from './src/icons.js';

const site = new URL(process.env.SITE_URL?.trim() || 'https://jenilsaija.github.io/Linger'); if (site.protocol === 'http:' && site.hostname !== 'localhost') site.protocol = 'https:';
const base = site.pathname.replace(/\/$/, ''), home = site.origin + base, here = import.meta.dirname, out = join(here, 'pages-dist'), REPO = 'https://github.com/Jenilsaija/Linger';
const PAGES = ['index', 'docs', 'security'], ASSETS = ['site.css', 'site.js', 'fonts.css', 'fonts', 'icons', 'img'];
if (existsSync(out)) throw new Error('client/pages-dist is already there; move it away first, so nothing old is published');
mkdirSync(out); for (const a of ASSETS) cpSync(join(here, 'public', a), join(out, a), { recursive: true });

function link(url) { // url starts with "/"
  const path = url.split(/[?#]/)[0]; if (path !== '/' && !PAGES.includes(path.slice(1)) && !(ASSETS.includes(path.split('/')[1]) && existsSync(join(out, path)))) throw new Error('this link leads nowhere on the website: ' + url); return base + url;
}
const swap = (html, find, put, what) => { const n = html.split(find).length - 1; if (typeof find === 'string' ? n !== 1 : !find.test(html)) throw new Error('could not find ' + what); return html.replace(find, () => put); };

// ---------- texts that exist only here
const NAV = [['/#how', 'How it works'], ['/#features', 'Features'], ['/#next', 'What\'s next'], ['/docs', 'Docs'], ['/security', 'Security']];
const card = (i, title, text) => `<div class="wc"><span class="ico">${icon(i, 28, 1.6)}</span><h3 style="margin-top:12px">${title}</h3><p>${text}</p></div>`;
const section = (id, pill, title, text, cards) => `<section class="sec" id="${id}"><div class="wrap"><div class="sec-h"><span class="pill">${pill}</span><h2>${title}</h2><p>${text}</p></div><div class="how">${cards.join('')}</div></div></section>`;
const HOW = section('how', 'How it works', 'The connection lives on the server, not in your tab', 'A normal terminal ends when the window closes or the network drops. Linger keeps it open for you.', [
  card('server', '1. Add your server', 'Enter its address and username. Linger makes an SSH key and shows you one line to add on your server.'),
  card('terminal', '2. Open a session', 'The Linger server connects over SSH, in its own sandbox, and shows you the terminal in the browser or in an app.'),
  card('clock', '3. Walk away', 'Close the tab, lose the Wi-Fi, let the laptop sleep. Your command keeps running, and Linger remembers the screen.'),
  card('phone', '4. Carry on anywhere', 'Open Linger on another computer or your phone. You are back at the same prompt, with the history.'),
]) + section('ways', 'Ways to connect', 'One list for every session', 'The desktop and phone apps show all of them together.', [
  card('globe', 'Through a Linger server', 'For servers on the internet. Sessions keep running with all your devices switched off. A small connector reaches machines on a private network.'),
  card('key', 'Straight from the app', 'The desktop and phone apps can also connect to a server directly, for example on your home network. Nothing passes through Linger.'),
  card('lock', 'My computers', 'Open PowerShell or a shell of your own PC from your phone. You approve each device on the PC, and the traffic is encrypted between the two.'),
  card('share', 'Windows desktops', 'See and use a Windows PC in the browser or an app, with sound. Your programs keep running when you disconnect.'),
]);
const NEXT = section('next', 'What\'s next', 'How it will work', 'What we want to do next. Plans can change.', [
  card('shield', 'Signed apps', 'Installers for Windows and Mac without a warning, and the phone apps in the app stores.'),
  card('bolt', 'Phone notifications', 'A message on your phone when a session needs you or has ended. The code is there; it still has to be switched on.'),
  card('layers', 'Files to and from Windows', 'Copy files between your device and a Windows desktop.'),
  card('lock', 'An outside security review', 'Independent experts check My computers before we call it finished.'),
]);

// ---------- the changes
function common(html, name) {
  const here = name === 'index' ? '' : '/' + name; const items = NAV.map(([h, t]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ''}>${t}</a>`).join('');
  html = swap(html, /<link rel="manifest"[^>]*>/, '', 'the manifest link'); html = swap(html, /<nav id="menu"[\s\S]*?<\/nav>/, `<nav id="menu" class="links" aria-label="Main">${items}<a class="btn btn-sm only-m" href="${REPO}">Source code</a></nav>`, 'the menu');
  html = swap(html, /<div class="nav-r hide-m">[\s\S]*?<\/div>/, `<div class="nav-r hide-m"><a class="btn btn-sm" href="${REPO}">Source code</a></div>`, 'the buttons in the header');
  html = swap(html, /<div class="foot-links">[\s\S]*?<\/div>/, `<div class="foot-links">${items}<a href="${REPO}">Source code</a></div>`, 'the links in the footer'); return swap(html, /(?<=other terminal product\.<\/span>)<span>[\s\S]*?<\/span>/, `<span><a href="${REPO}/blob/main/LICENSE">AGPL-3.0</a></span>`, 'the legal links');
}
const CHANGE = {
  index: (h) => {
    h = swap(h, /<div class="cta">[\s\S]*?<\/div><p class="fine">[\s\S]*?<\/p>/, `<div class="cta"><a class="btn btn-lg" href="#how">See how it works</a><a class="btn btn-lg btn-ghost" href="/docs">Read the docs</a></div><p class="fine">Open source. No tracking.</p>`, 'the buttons at the top');
    h = swap(h, '<section class="sec" id="features">', HOW + '\n<section class="sec" id="features">', 'the features'); return swap(h, /<section class="sec" id="pricing">[\s\S]*?<\/section>/, NEXT, 'the prices');
  },
  docs: (h) => { h = swap(h, /<h2>Limits<\/h2><table>[\s\S]*?<\/table>\s*/, '', 'the plan limits'); return swap(h, 'With the Team plan, open', 'Open', 'the team text'); },
  security: (h) => swap(h, /<h2>Report a problem<\/h2><p>[\s\S]*?<\/p>/, `<h2>Report a problem</h2><p>Please report security problems privately, not in a public issue. <a href="${REPO}/blob/main/SECURITY.md">How to do that</a>.</p>`, 'the security contact'),
};
const finish = (html, path) => html.replace('<link rel="icon"', path === null ? '<meta name="robots" content="noindex"><link rel="icon"' : `<link rel="canonical" href="${home}/${path}"><link rel="icon"`).replace(/\b(href|src)="(\/[^"]*)"/g, (_, k, u) => `${k}="${link(u)}"`)
  .replace('</head>', '<style>.how{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px;margin-top:40px}</style></head>');
const read = (name) => readFileSync(join(here, name + '.html'), 'utf8');

for (const p of PAGES) {
  const html = finish(CHANGE[p](common(read(p), p)), p === 'index' ? '' : p); const bad = /href="[^"]*\/(app|contact|pricing)\b|sparktac|request access|class="price"|>\s*sign in\s*</i.exec(html); if (bad) throw new Error(`${p}.html still has "${bad[0]}"`); writeFileSync(join(out, p + '.html'), html);
}
writeFileSync(join(out, '404.html'), finish(swap(swap(common(read('docs'), '404'), /<title>[^<]*/, '<title>Page not found | Linger', 'the title'), /<main[\s\S]*<\/main>/, '<main class="wrap" style="padding:120px 20px;text-align:center"><h1>Page not found</h1><p><a class="btn" href="/">Go to the start page</a></p></main>', 'the text'), null));
const css = join(out, 'fonts.css'); writeFileSync(css, readFileSync(css, 'utf8').replace(/url\((\/[^)]*)\)/g, (_, u) => `url(${link(u)})`));
writeFileSync(join(out, '.nojekyll'), ''); writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${PAGES.map((p) => `<url><loc>${home}/${p === 'index' ? '' : p}</loc></url>`).join('')}</urlset>\n`);
const count = (d) => readdirSync(d).reduce((n, f) => n + (statSync(join(d, f)).isDirectory() ? count(join(d, f)) : 1), 0); console.log(`${count(out)} files in client/pages-dist for ${home}/`);

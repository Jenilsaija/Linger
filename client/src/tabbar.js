// Bottom tab bar for the settings pages on phones (the terminal screen has its own, wired to sheets). One source of truth for the links.
import { icon } from './icons.js';
const ITEMS = [['/app', 'terminal', 'Terminal'], ['/ssh', 'server', 'Hosts'], ['/snippets', 'bolt', 'Snippets'], ['/account', 'user', 'Account']];
const here = location.pathname.replace(/\/$/, '') || '/';
const nav = document.createElement('nav'); nav.className = 'tabbar'; nav.setAttribute('aria-label', 'Sections');
nav.innerHTML = ITEMS.map(([h, i, t]) => `<a href="${h}"${h === here || (here === '/admin' && h === '/account') ? ' aria-current="page"' : ''}>${icon(i, 23)}<span>${t}</span></a>`).join('');
document.body.append(nav);

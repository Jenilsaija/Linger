import { Terminal } from '@xterm/xterm'; import { FitAddon } from '@xterm/addon-fit'; import '@xterm/xterm/css/xterm.css';
import { themeById, xtermTheme, applyChrome, FONTS } from './themes.js';
const t = themeById('kestrel'); applyChrome(t);
const token = location.pathname.split('/').pop(); const state = document.getElementById('sh-state'), msg = document.getElementById('sh-msg');
const term = new Terminal({ disableStdin: true, cursorBlink: false, fontFamily: FONTS.system.css, fontSize: 14, scrollback: 3000, theme: xtermTheme(t) }); const fit = new FitAddon(); term.loadAddon(fit); term.open(document.getElementById('sh-term'));
const REASON = { 4404: 'This link is invalid, expired, or the session has ended.', 4410: 'The owner revoked this link or it has expired.', 4403: 'Blocked: unexpected origin.', 4429: 'Too many people are watching this session.' };
const end = (c) => { state.textContent = 'disconnected'; state.className = 'sh-pill off'; msg.hidden = false; msg.textContent = REASON[c] || 'Connection lost.'; };
const API = import.meta.env.VITE_API_BASE || '';
const WS_BASE = import.meta.env.VITE_WS_BASE || (API ? API.replace(/^http/, 'ws') : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
function go(delay = 500) { const ws = new WebSocket(`${WS_BASE}/ws/share/${token}`);
  ws.onopen = () => { state.textContent = 'live'; state.className = 'sh-pill on'; msg.hidden = true; };
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.t === 'snapshot') { if (m.label) document.getElementById('sh-title').textContent = m.label; term.resize(m.cols || 80, m.rows || 24); term.reset(); term.write(m.d); if (m.exited) term.write('\r\n[session ended]\r\n'); } else if (m.t === 'out') term.write(m.d); else if (m.t === 'exit') term.write('\r\n[session ended]\r\n'); else if (m.t === 'size') term.resize(m.cols, m.rows); };
  ws.onclose = (ev) => { if (REASON[ev.code]) return end(ev.code); state.textContent = 'reconnecting…'; state.className = 'sh-pill'; setTimeout(() => go(Math.min(delay * 2, 8000)), delay); }; }
go();

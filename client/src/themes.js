// Terminal color schemes (16 ANSI colors + base). `ansi` = black,red,green,yellow,blue,magenta,cyan,white, then the 8 bright variants.
const T = (id, name, dark, bg, fg, cursor, sel, ansi, accent) => ({ id, name, dark, bg, fg, cursor, sel, ansi, accent });
export const THEMES = [
  T('kestrel', 'Linger', false, '#f5f9ff', '#17233b', '#2563eb', '#cfe1ff', ['#1b2740', '#d1344a', '#1f8a4c', '#a86a00', '#2563eb', '#7c4dde', '#0e8aa8', '#5b6b86', '#44546f', '#e5484d', '#2da05a', '#c98200', '#3b82f6', '#9468f0', '#13a3c4', '#0f1b33'], '#2563eb'),
  T('linger-night', 'Linger Night', true, '#0f172a', '#dbe6fb', '#60a5fa', '#1e3a6e', ['#1e293b', '#f87171', '#4ade80', '#fbbf24', '#60a5fa', '#a78bfa', '#22d3ee', '#cbd5e1', '#475569', '#fca5a5', '#86efac', '#fcd34d', '#93c5fd', '#c4b5fd', '#67e8f9', '#f1f5f9'], '#60a5fa'),  T('tokyo-night', 'Tokyo Night', true, '#1a1b26', '#c0caf5', '#c0caf5', '#33467c', ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6', '#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5'], '#7aa2f7'),
  T('dracula', 'Dracula', true, '#282a36', '#f8f8f2', '#f8f8f2', '#44475a', ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2', '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff'], '#bd93f9'),
  T('nord', 'Nord', true, '#2e3440', '#d8dee9', '#d8dee9', '#434c5e', ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4'], '#88c0d0'),
  T('catppuccin', 'Catppuccin Mocha', true, '#1e1e2e', '#cdd6f4', '#f5e0dc', '#45475a', ['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de', '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8'], '#89b4fa'),
  T('one-dark', 'One Dark', true, '#282c34', '#abb2bf', '#528bff', '#3e4451', ['#282c34', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#abb2bf', '#5c6370', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff'], '#61afef'),
  T('gruvbox', 'Gruvbox Dark', true, '#282828', '#ebdbb2', '#ebdbb2', '#504945', ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2'], '#fabd2f'),
  T('monokai', 'Monokai', true, '#272822', '#f8f8f2', '#f8f8f0', '#49483e', ['#272822', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f8f8f2', '#75715e', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f9f8f5'], '#a6e22e'),
  T('solarized-dark', 'Solarized Dark', true, '#002b36', '#839496', '#93a1a1', '#073642', ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'], '#2aa198'),
  T('solarized-light', 'Solarized Light', false, '#fdf6e3', '#586e75', '#586e75', '#eee8d5', ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'], '#268bd2'),
  T('github-light', 'GitHub Light', false, '#ffffff', '#24292f', '#0969da', '#b6d6ff', ['#24292f', '#cf222e', '#116329', '#4d2d00', '#0969da', '#8250df', '#1b7c83', '#6e7781', '#57606a', '#a40e26', '#1a7f37', '#633c01', '#218bff', '#a475f9', '#3192aa', '#8c959f'], '#0969da'),
];
export const FONTS = {
  plex: { label: 'IBM Plex Mono (bundled)', css: '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace' },
  system: { label: 'System mono', css: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace' },
  dejavu: { label: 'DejaVu Sans Mono', css: '"DejaVu Sans Mono", "Bitstream Vera Sans Mono", Menlo, Consolas, monospace' },
  courier: { label: 'Courier', css: '"Courier New", Courier, "Liberation Mono", monospace' },
};
export const DEFAULTS = { theme: 'kestrel', fontSize: 14, fontFamily: 'plex', lineHeight: 1.15, cursorStyle: 'block', cursorBlink: true };
export const themeById = (id) => THEMES.find((t) => t.id === id) || THEMES[0];

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

// xterm.js theme object
export const xtermTheme = (t) => ({ background: t.bg, foreground: t.fg, cursor: t.cursor, cursorAccent: t.bg, selectionBackground: t.sel,
  black: t.ansi[0], red: t.ansi[1], green: t.ansi[2], yellow: t.ansi[3], blue: t.ansi[4], magenta: t.ansi[5], cyan: t.ansi[6], white: t.ansi[7],
  brightBlack: t.ansi[8], brightRed: t.ansi[9], brightGreen: t.ansi[10], brightYellow: t.ansi[11], brightBlue: t.ansi[12], brightMagenta: t.ansi[13], brightCyan: t.ansi[14], brightWhite: t.ansi[15] });

// Re-colour the whole interface (header, menus, cards, forms) from the terminal theme so everything feels like one product.
export function applyChrome(t, root = document.documentElement) {
  const toward = t.dark ? '#ffffff' : '#000000'; const set = (k, v) => root.style.setProperty(k, v);
  set('--bg', t.bg);
  if (t.dark) { set('--bg2', mix(t.bg, toward, 0.045)); set('--card', mix(t.bg, toward, 0.07)); set('--line', mix(t.bg, toward, 0.16)); set('--hov', mix(t.bg, toward, 0.11)); set('--chip', mix(t.bg, toward, 0.08)); }
  else { const tint = (k) => mix(t.bg, t.accent, k); set('--bg2', tint(0.05)); set('--card', '#ffffff'); set('--line', mix(tint(0.1), toward, 0.05)); set('--hov', tint(0.12)); set('--chip', tint(0.07)); } // white cards with a tint of the theme's own colour
  set('--fg', t.fg); set('--mut', mix(t.fg, t.bg, 0.42)); set('--acc', t.accent); set('--acc2', t.ansi[5]); set('--ok', t.ansi[2]); set('--bad', t.ansi[1]);
  set('--on-acc', lum(t.accent) > 0.4 ? '#04121c' : '#ffffff'); root.style.colorScheme = t.dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.bg);
}
const KEY = 'kestrel.appearance';
export const cached = (base = {}) => { try { return { ...DEFAULTS, ...base, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS, ...base }; } };
export const cache = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } };
// Apply instantly from this device's cache (no flash), then reconcile with the account's saved settings.
export async function bootAppearance(onChange) {
  let s = cached(); applyChrome(themeById(s.theme)); onChange?.(s);
  try { const r = await fetch('/api/v1/settings', { credentials: 'include' }); if (r.ok) { s = { ...DEFAULTS, ...(await r.json()) }; cache(s); applyChrome(themeById(s.theme)); onChange?.(s); } } catch { /* offline: keep cache */ }
  return s;
}

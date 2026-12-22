// Builds the phone app's pages into ../mobile/www. Everything is bundled; the app never loads code from the network.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { browserSsh } from './browser-ssh.mjs';
import { cpSync, mkdirSync, renameSync } from 'node:fs';
export default defineConfig({
  publicDir: false,
  // The native plugins are installed with the phone app, not with the website.
  resolve: { alias: [{ find: /^(@(?:capacitor|aparajita)\/[^/]+)$/, replacement: fileURLToPath(new URL('../mobile/node_modules/', import.meta.url)) + '$1' }] },
  build: { outDir: '../mobile/www', emptyOutDir: true, rollupOptions: { input: { mobile: 'mobile.html' } } },
  // The SSH library picks WebCrypto in a browser; its other half needs Node and is left out.
  plugins: [browserSsh(), { name: 'copy-static', closeBundle() { const out = '../mobile/www'; mkdirSync(out + '/icons/v2', { recursive: true }); cpSync('public/fonts', out + '/fonts', { recursive: true }); cpSync('public/fonts.css', out + '/fonts.css'); cpSync('public/icons/v2/icon-192.png', out + '/icons/v2/icon-192.png'); renameSync(out + '/mobile.html', out + '/index.html'); } }],
});

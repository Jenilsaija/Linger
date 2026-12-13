// Builds the shared terminal UI for the desktop app into ../desktop/ui. Everything is bundled: the app's UI never loads anything from the network.
import { defineConfig } from 'vite';
import { cpSync, mkdirSync } from 'node:fs';
export default defineConfig({
  publicDir: false,
  build: { outDir: '../desktop/ui', emptyOutDir: true, rollupOptions: { input: { desktop: 'desktop.html' }, output: { entryFileNames: 'assets/[name]-[hash].js', chunkFileNames: 'assets/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } } },
  plugins: [{ name: 'copy-static', closeBundle() { const out = '../desktop/ui'; mkdirSync(out + '/icons', { recursive: true }); cpSync('public/fonts', out + '/fonts', { recursive: true }); cpSync('public/fonts.css', out + '/fonts.css'); cpSync('public/icons/v2', out + '/icons/v2', { recursive: true }); } }],
});

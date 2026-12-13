import { defineConfig } from 'vite';
const BUILD = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
export default defineConfig({ define: { __BUILD__: JSON.stringify(BUILD) }, build: { outDir: 'dist', emptyOutDir: true, rollupOptions: { input: { app: 'app.html', admin: 'admin.html', contacts: 'contacts.html', setup: 'setup.html', account: 'account.html', ssh: 'ssh.html', snippets: 'snippets.html', contact: 'contact.html', install: 'install.html', share: 'share.html', index: 'index.html', pricing: 'pricing.html', docs: 'docs.html', security: 'security.html', privacy: 'privacy.html' },
  output: { entryFileNames: 'assets/[name]-[hash].js', assetFileNames: (a) => ('assets/[name]-[hash][extname]'), chunkFileNames: 'assets/[name]-[hash].js' } } } });

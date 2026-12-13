// App-shell cache only. API, WebSocket and anything authenticated are never cached.
const V = 'linger-shell-v6';
const SHELL = ['/app', '/manifest.webmanifest', '/icons/v2/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/ws/')) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok && (SHELL.includes(u.pathname) || u.pathname.startsWith('/assets/'))) caches.open(V).then((c) => c.put(e.request, r.clone())); return r; })
    .catch(() => caches.match(e.request).then((m) => m || caches.match('/app'))));
});

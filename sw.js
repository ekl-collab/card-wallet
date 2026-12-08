// Keeps the app working offline at the till: caches every file on install.
const CACHE = 'cardwallet-v2';
const FILES = ['./', 'index.html', 'app.js', 'detect.js', 'lib/bwip-js.min.js', 'lib/html5-qrcode.min.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== 'cardwallet-logos').map((k) => caches.delete(k)))));
  self.clients.claim();
});
// Network first so updates arrive, cache when offline.
const LOGO_HOSTS = ['www.google.com', 'icons.duckduckgo.com', 't0.gstatic.com', 't1.gstatic.com', 't2.gstatic.com', 't3.gstatic.com'];
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  // Shop logos: keep a copy so cards still show their logo offline
  if (LOGO_HOSTS.includes(u.hostname)) {
    e.respondWith(caches.open('cardwallet-logos').then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { c.put(e.request, r.clone()); return r; }))));
    return;
  }
  if (u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// Minimal network-first Service Worker for PWA installability (Chrome / Edge / Mobile).
// Always prefers live network responses so ledger updates appear immediately.
const CACHE_NAME = 'smd-mbs-24-shell-v2';
const SHELL_URLS = ['./', './index.html', './manifest.webmanifest', './public/icon-192.png', './public/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.search) return;
  if (/\/(firebase-config|version)\.json$/i.test(url.pathname)) return;
  event.respondWith(
    fetch(req)
      .then(res => {
        const cc = (res && res.headers && res.headers.get('cache-control')) || '';
        if (res && res.status === 200 && res.type === 'basic' && !/no-store/i.test(cc)) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

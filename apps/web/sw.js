// Store only the offline screen and the app icon. Never intercept streams, API requests or account links.
const cacheName = 'banana-offline-v2';
const offline = '/offline.html';
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll([offline, '/icon-180.png'])));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('banana-offline-') && name !== cacheName) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
  if (url.pathname === '/icon-180.png') {
    event.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match(req)) || fetch(req)));
  } else if (req.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(req).catch(async () => (await caches.open(cacheName)).match(offline)));
  }
});

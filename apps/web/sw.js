// Only the independent player shell. Never cache API responses, streams or account links.
const cacheName = 'banana-offline-v4';
const offline = '/offline.html';
const shell = [offline, '/page-fullscreen.css', '/page-fullscreen.mjs', '/icon-180.png', '/local-player.mjs', '/offline.mjs', '/hls.js'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(shell)));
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
  if (shell.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match(req)) || fetch(req)));
  } else if (req.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(req, { signal: AbortSignal.timeout(4500) }).then(async (response) => {
      if (response.status < 500) return response;
      return (await caches.open(cacheName)).match(offline);
    }).catch(async () => (await caches.open(cacheName)).match(offline)));
  }
});

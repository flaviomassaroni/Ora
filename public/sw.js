const cacheName = 'ora-17';
const assets = '/assets/9';
const shell = [
  '/', `${assets}/styles.css?v=4`, `${assets}/dashboard-tools.css?v=4`, `${assets}/focus-ui.mjs?v=3`,
  `${assets}/timer.mjs`, `${assets}/account-ui.mjs`, `${assets}/tools-ui.mjs`, `${assets}/workspace-ui.mjs`,
  `${assets}/manifest.webmanifest`,
  '/montagne.webp', '/icon-192.png', '/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map((path) => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('ora-') && name !== cacheName)
      .map((name) => caches.delete(name)));
  })());
});

async function cached(request) {
  const cache = await caches.open(cacheName);
  return cache.match(request);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        return (await cached('/')) ?? Response.error();
      }
    })());
  } else if (shell.includes(url.pathname + url.search)) {
    event.respondWith((async () => (await cached(request)) ?? fetch(request))());
  }
});

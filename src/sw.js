// Keeps the whole app on the phone. Files listed here are fetched once, at
// install, and every later launch is served from the phone: no signal needed.
const V = '__VERSION__', SHELL = 'shell-' + V, WORLD = 'world-__WORLD__';
const FILES = __FILES__, WORLD_FILES = __WORLD_FILES__;
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(SHELL); await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))); await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL && !k.startsWith('world-')) await caches.delete(k);
  const w = await caches.open(WORLD); // drop an older world pack only once the new one is complete
  if ((await Promise.all(WORLD_FILES.map(f => w.match(f)))).every(Boolean)) for (const k of await caches.keys()) if (k.startsWith('world-') && k !== WORLD) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (u.origin !== location.origin || e.request.method !== 'GET') return;
  e.respondWith((async () => {
    const hit = await caches.match(e.request.mode === 'navigate' ? '/' : e.request, { ignoreSearch: true }); if (hit) return hit;
    return fetch(e.request);
  })());
});

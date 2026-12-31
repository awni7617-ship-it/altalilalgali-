// Keeps the whole app on the phone. Files listed here are fetched once, at
// install, and every later launch is served from the phone: no signal needed.
const V = '__VERSION__', SHELL = 'shell-' + V;
const FILES = __FILES__, WORLD_FILES = __WORLD_FILES__;
self.addEventListener('install', e => e.waitUntil((async () => {
  const had = (await caches.keys()).some(k => k.startsWith('shell-') && k !== SHELL); // on a first visit the page fetches the world and shows progress
  const c = await caches.open(SHELL); await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
  if (had) { // an update: bring the world pack up to date before taking over, so the phone is never without one
    const w = await caches.open('world');
    for (const f of WORLD_FILES) if (!await w.match(f)) { const old = f.includes('/map.') && await (await caches.open('world-__OLD__')).match('/world/map.bin'); if (old && '__SAMEMAP__' === 'yes') await w.put(f, old); else await w.add(new Request(f, { cache: 'reload' })); }
  }
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL && k !== 'world') await caches.delete(k);
  const w = await caches.open('world'); for (const r of await w.keys()) if (!WORLD_FILES.includes(new URL(r.url).pathname)) await w.delete(r);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (u.origin !== location.origin || e.request.method !== 'GET') return;
  e.respondWith((async () => {
    const hit = await caches.match(e.request.mode === 'navigate' ? '/' : e.request, { ignoreSearch: true }); if (hit) return hit;
    return fetch(e.request);
  })());
});

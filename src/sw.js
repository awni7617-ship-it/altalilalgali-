// Keeps the whole app on the phone. Files listed here are fetched once, at
// install, and every later launch is served from the phone: no signal needed.
const V = '__VERSION__', SHELL = 'shell-' + V;
const FILES = __FILES__, WORLD_FILES = __WORLD_FILES__; // FILES: every address, with the fingerprint of its contents
const fingerprint = async b => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), x => x.toString(16).padStart(2, '0')).join('').slice(0, 16);
// For a minute after an update is published the network still hands out files of the version before. So each
// file is compared with its fingerprint and asked for again until it is right: a mix is never stored. What is
// right stays, also when this stops halfway, and the next launch carries on from there.
async function keep(c, f, print) {
  for (let n = 0; !await c.match(f); n++) {
    let why; try {
      const r = await fetch(n ? `${f}?${n}` : f, { cache: 'reload' }); if (r.ok && !print) return await c.put(f, r);
      const b = await r.arrayBuffer(); if (r.ok && await fingerprint(b) === print) { const h = new Headers(r.headers); h.delete('content-encoding'); h.delete('content-length'); return await c.put(f, new Response(b, { headers: h })); }
      why = new Error(`${f} is not of this version yet (${r.status})`);
    } catch (e) { why = e; }
    if (n > 5) throw why; await new Promise(ok => setTimeout(ok, __PAUSE__ * 2 ** n));
  }
}
self.addEventListener('install', e => e.waitUntil((async () => {
  const had = (await caches.keys()).some(k => k.startsWith('shell-') && k !== SHELL); // on a first visit the page fetches the world and shows progress
  const c = await caches.open(SHELL); await Promise.all(Object.entries(FILES).map(([f, print]) => keep(c, f, print)));
  if (had) { // an update: bring the world pack up to date before taking over, so the phone is never without one
    const w = await caches.open('world');
    for (const f of WORLD_FILES) if (!await w.match(f)) { const old = f.includes('/map.') && await (await caches.open('world-__OLD__')).match('/world/map.bin'); if (old && '__SAMEMAP__' === 'yes') await w.put(f, old); else await keep(w, f); }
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
  e.respondWith((async () => { // only from this version's own files: the next one may be halfway in
    const q = e.request.mode === 'navigate' ? '/' : e.request; for (const k of [SHELL, 'world']) { const hit = await (await caches.open(k)).match(q, { ignoreSearch: true }); if (hit) return hit; }
    return fetch(e.request);
  })());
});

// Background worker: hands stored map tiles to the map view.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Reader } from 'pbf';
import * as S from './store.js';
import { gunzip } from './save.js';
import { encodeTile } from './mvt.js';
import { PMTiles } from 'pmtiles';
import { latestRelease, urlOf } from './live.js';
import { trimTile } from './save.js';

let world;
const openWorld = () => world ??= (async () => {
  const r = await caches.match('__MAP__'); if (!r) { world = null; return null; }
  const blob = await r.blob(), n = new Uint32Array(await blob.slice(0, 8).arrayBuffer())[1], ix = new Uint32Array(await blob.slice(8, 8 + n * 20).arrayBuffer()), m = new Map();
  for (let i = 0; i < n; i++) m.set(`${ix[5 * i]}/${ix[5 * i + 1]}/${ix[5 * i + 2]}`, [8 + n * 20 + ix[5 * i + 3], ix[5 * i + 4]]);
  return { blob, m };
})();
async function read(k) { const b = await S.get('tiles', k); return b ? gunzip(b) : null; }

// Between street zoom levels, stitch four saved tiles into the one the map asked for.
async function stitch(kind, x, y) {
  const out = {}; let any = false;
  await Promise.all([0, 1, 2, 3].map(async i => {
    const dx = i & 1, dy = i >> 1, b = await read(`${kind}/14/${2 * x + dx}/${2 * y + dy}`); if (!b) return; any = true;
    const L = new VectorTile(new Reader(b)).layers;
    for (const n in L) for (let j = 0; j < L[n].length; j++) {
      const f = L[n].feature(j); if (n === 'road' && f.properties.c >= 9) continue;
      (out[n] ??= []).push({ type: f.type, tags: f.properties, geom: f.loadGeometry().map(r => r.flatMap(p => [p.x + dx * 4096, p.y + dy * 4096])) });
    }
  }));
  if (!any) return null; out.road?.sort((a, b) => b.tags.c - a.tags.c); return encodeTile(out, 8192);
}

// With a connection, streets outside the saved areas are fetched as you look at them.
// They are kept in memory only: saving an area is still what makes it work offline.
const LIVE = { r: 'transportation', h: 'buildings', p: 'places', b: 'base' }, seen = new Map(), packs = new Map(); let release = null, allow = false, running = 0; const line = [];
const turn = () => new Promise(ok => { const go = () => { running++; ok(); }; running < 6 ? go() : line.push(go); }), free = () => { running--; line.pop()?.(); };
async function live(kind, z, x, y, signal) {
  const layer = LIVE[kind], id = `${layer}/${x}/${y}`; if (!allow || !navigator.onLine || !layer || z !== (kind === 'b' ? 13 : 14)) return null;
  if (!seen.has(id)) { await turn(); try { if (signal.aborted) return null; if (!seen.has(id)) {
    release ??= latestRelease().catch(e => { release = null; throw e; }); const u = urlOf(await release, layer); let a = packs.get(u); if (!a) packs.set(u, a = new PMTiles(u));
    let t; for (let n = 0; ; n++) try { t = await a.getZxy(z, x, y, signal); break; } catch (e) { if (signal.aborted || n > 2) throw e; await new Promise(r => setTimeout(r, 400 * 2 ** n)); } seen.set(id, t ? new Map(trimTile(layer, new Uint8Array(t.data), x, y)) : new Map()); while (seen.size > 90) seen.delete(seen.keys().next().value);
  } } finally { free(); } }
  return seen.get(id)?.get(`${kind}/${z}/${x}/${y}`) || null;
}
const going = new Map();
onmessage = async ({ data: m }) => {
  if (m.type === 'reload') { world = null; return; }
  if (m.type === 'live') { allow = m.on; return; }
  if (m.type === 'cancel') { going.get(m.id)?.abort(); return; }
  let r = null; const c = new AbortController(); going.set(m.id, c);
  try {
    const [kind, z, x, y] = m.key.split('/');
    if (kind === 'v') { const w = await openWorld(), e = w?.m.get(`${z}/${x}/${y}`); if (e) r = await gunzip(new Uint8Array(await w.blob.slice(e[0], e[0] + e[1]).arrayBuffer())); }
    else if (kind === 'r' && z === '13') r = await stitch('r', +x, +y);
    else r = await read(m.key) || await live(kind, +z, +x, +y, c.signal);
  } catch (e) { if (!c.signal.aborted) console.warn('tile', m.key, e.message); }
  going.delete(m.id);
  const b = r ? r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength) : new ArrayBuffer(0);
  postMessage({ id: m.id, b }, [b]);
};

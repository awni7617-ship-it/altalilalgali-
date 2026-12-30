// Background worker: hands stored map tiles to the map view.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Reader } from 'pbf';
import * as S from './store.js';
import { gunzip } from './save.js';
import { encodeTile } from './mvt.js';

let world;
const openWorld = () => world ??= (async () => {
  const r = await caches.match('/world/map.bin'); if (!r) { world = null; return null; }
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
onmessage = async ({ data: m }) => {
  if (m.type === 'reload') { world = null; return; }
  let r = null;
  try {
    const [kind, z, x, y] = m.key.split('/');
    if (kind === 'v') { const w = await openWorld(), e = w?.m.get(`${z}/${x}/${y}`); if (e) r = await gunzip(new Uint8Array(await w.blob.slice(e[0], e[0] + e[1]).arrayBuffer())); }
    else if (kind === 'r' && z === '13') r = await stitch('r', +x, +y);
    else r = await read(m.key);
  } catch (e) { console.warn('tile', m.key, e.message); }
  const b = r ? r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength) : new ArrayBuffer(0);
  postMessage({ id: m.id, b }, [b]);
};

// Background worker: hands stored map tiles to the map view.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Reader } from 'pbf';
import * as S from './store.js';
import { gunzip } from './save.js';
import { encodeTile } from './mvt.js';
import { latestRelease, urlOf, open, find, bundle } from './live.js';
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

// With a connection, streets outside the saved areas are fetched as you look at them, and what is around you as you search.
// They are kept in memory only: saving an area is still what makes it work offline.
const LIVE = { r: 'transportation', h: 'buildings', p: 'places', b: 'base' }, seen = new Map(); let release = null, allow = false, running = 0, held = 0; const line = [];
const turn = () => new Promise(ok => { const go = () => { running++; ok(); }; running < 6 ? go() : line.push(go); }), free = () => { running--; line.pop()?.(); };
const flying = new Map(); // on their way: whoever else wants the same one waits for it, and it only stops when nobody does any more
function grab(layer, x, y, signal) { // -> everything made from one live tile
  const id = `${layer}/${x}/${y}`, had = seen.get(id); if (had) { seen.delete(id); seen.set(id, had); return had; } if (signal?.aborted) return null;
  let f = flying.get(id); if (!f) { const c = new AbortController(); f = { c, n: 0 }; flying.set(id, f); f.p = bring(id, layer, x, y, c.signal).finally(() => { if (flying.get(id) === f) flying.delete(id); }); f.p.catch(() => {}); }
  f.n++; signal?.addEventListener('abort', () => { if (--f.n) return; if (flying.get(id) === f) flying.delete(id); f.c.abort(); }, { once: true }); return f.p;
}
const newest = () => release ??= latestRelease().catch(e => { release = null; throw e; }), pause = ms => new Promise(r => setTimeout(r, ms));
function keep(id, layer, x, y, raw) { // raw: the square as it is on the server, or null when nothing is there
  const m = raw ? new Map(trimTile(layer, raw, x, y)) : new Map(); m.kept = [...m.values()].reduce((n, b) => n + b.length, 0); held += m.kept; seen.set(id, m);
  while (seen.size > 900 || (held > 7e7 && seen.size > 1)) { const [k, v] = seen.entries().next().value; seen.delete(k); held -= v.kept; } return m;
}
async function bring(id, layer, x, y, signal) {
  await turn();
  try {
    if (signal.aborted) return null; const a = open(await newest(), layer);
    let t; for (let n = 0; ; n++) try { t = await a.getZxy(layer === 'base' ? 13 : 14, x, y, signal); break; } catch (e) { if (signal.aborted || n > 2) throw e; await pause(400 * 2 ** n); }
    return keep(id, layer, x, y, t ? new Uint8Array(t.data) : null);
  } finally { free(); }
}
async function live(kind, z, x, y, signal) { const layer = LIVE[kind]; if (!allow || !navigator.onLine || !layer || z !== (kind === 'b' ? 13 : 14)) return null; return (await grab(layer, x, y, signal))?.get(`${kind}/${z}/${x}/${y}`) || null; }
// The search worker asks here for places, streets and roads around you that are not saved
const FROM = { t: 'places', s: 'transportation', g: 'transportation', a: 'addresses', w: 'base' };
// It goes through many squares, from near to far. Where little is in them they lie next to each other in the file, so one
// request brings dozens. l: [kind, x, y] -> { n: how many of them are here or on their way, bytes: what those cost }
async function ahead(l, lot, max) {
  const rel = await newest(), ids = l.map(([k, x, y]) => `${FROM[k]}/${x}/${y}`), miss = {}, at = new Map(), get = {}; let n = 0, bytes = 0;
  ids.forEach((id, i) => { if (!seen.has(id) && !flying.has(id)) (miss[FROM[l[i][0]]] ??= new Map()).set(id, [l[i][1], l[i][2]]); });
  await Promise.all(Object.keys(miss).map(async y => { for (const t of await find(rel, y, [...miss[y].values()])) at.set(`${y}/${t.x}/${t.y}`, t); }));
  for (const [i, id] of ids.entries()) { const y = FROM[l[i][0]], t = at.get(id); if (t) { if (n && bytes + t.l > Math.min(lot, max)) break; bytes += t.l; (get[y] ??= []).push(t); at.delete(id); } else if (miss[y]?.has(id) && !seen.has(id) && !get[y]?.some(t => id === `${y}/${t.x}/${t.y}`)) keep(id, y, l[i][1], l[i][2], null); n++; }
  for (const y in get) for (const j of bundle(y, get[y], 2e4, 1.5e6)) lift(rel, y, j); return { n, bytes };
}
function lift(rel, layer, j) { // one request, many squares
  const all = (async () => { await turn(); try { for (let n = 0; ; n++) { const c = new AbortController(), timer = setTimeout(() => c.abort(), 15000 + j.len / 20); try { const r = await fetch(urlOf(rel, layer), { headers: { Range: `bytes=${j.off}-${j.off + j.len - 1}` }, signal: c.signal }); if (r.status !== 206) throw new Error('Map server answered ' + r.status); const b = new Uint8Array(await r.arrayBuffer()); if (b.length !== j.len) throw new Error('Connection dropped'); return b; } catch (e) { if (n > 1) throw e; await pause(500 * 2 ** n); } finally { clearTimeout(timer); } } } finally { free(); } })();
  for (const [x, y, o, l] of j.t) { const id = `${layer}/${x}/${y}`, f = { c: new AbortController(), n: 1 }; f.p = all.then(b => gunzip(b.subarray(o, o + l))).then(raw => keep(id, layer, x, y, raw)).finally(() => { if (flying.get(id) === f) flying.delete(id); }); f.p.catch(() => {}); flying.set(id, f); }
}
function serve(port) { // want: 'seen' only takes what is already in memory
  port.onmessage = async ({ data: m }) => {
    let b = null, state = 'ok', r = {}; const on = allow && navigator.onLine;
    try {
      if (m.list) { if (on) r = await ahead(m.list, m.lot, m.max); else state = 'off'; }
      else { const layer = FROM[m.kind], k = `${m.kind}/${layer === 'base' ? 13 : 14}/${m.x}/${m.y}`; if (m.want === 'seen') { const had = seen.get(`${layer}/${m.x}/${m.y}`); if (had) b = had.get(k); else state = 'none'; } else if (!on) state = 'off'; else b = (await grab(layer, m.x, m.y))?.get(k); }
    } catch (e) { state = 'failed'; console.warn('around you', m.kind || m.list?.length, e.message); }
    port.postMessage({ id: m.id, b: b || null, state, ...r });
  };
}
const going = new Map();
onmessage = async ({ data: m }) => {
  if (m.type === 'reload') { world = null; return; }
  if (m.type === 'live') { allow = m.on; return; }
  if (m.type === 'port') { serve(m.port); return; }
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

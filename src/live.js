// Reads the live Overture Maps release straight from its public bucket.
// Works out which byte ranges cover an area, so nothing else is downloaded.
import { PMTiles, zxyToTileId } from 'pmtiles';
export const BUCKET = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com/';

export async function latestRelease() {
  const r = await fetch(BUCKET + '?list-type=2&prefix=tiles/&delimiter=/', { cache: 'no-store' });
  if (!r.ok) throw new Error('Map server answered ' + r.status);
  const all = [...(await r.text()).matchAll(/<Prefix>tiles\/(\d{4}-\d\d-\d\d\.\d+)\/<\/Prefix>/g)].map(m => m[1]).sort();
  if (!all.length) throw new Error('No map release found');
  return all[all.length - 1];
}

// [archive, zoom, what it holds]
export const LAYERS = { base: 13, transportation: 14, buildings: 14, places: 14, addresses: 14 };
const archives = new Map();
export const open = (release, name) => { const u = `${BUCKET}tiles/${release}/${name}.pmtiles`; let a = archives.get(u); if (!a) archives.set(u, a = new PMTiles(u)); return a; };
export const urlOf = (release, name) => `${BUCKET}tiles/${release}/${name}.pmtiles`;

// range: {x0,x1,y0,y1} at z14, inclusive, aligned to z13 tiles
export function alignRange(r) { return { x0: r.x0 & ~1, y0: r.y0 & ~1, x1: r.x1 | 1, y1: r.y1 | 1 }; }

export async function plan(release, range, layers = Object.keys(LAYERS), signal) {
  const out = await Promise.all(layers.map(n => planLayer(release, n, range, signal)));
  const jobs = out.flat();
  return { release, jobs, bytes: jobs.reduce((s, j) => s + j.len, 0) };
}

const planLayer = async (release, name, range, signal) => bundle(name, await find(release, name, range, signal));
export async function find(release, name, range, signal) { // -> where each square is in the file: [{ x, y, o, l }]
  const z = LAYERS[name], sh = 14 - z, a = open(release, name), h = await a.getHeader();
  const want = []; if (Array.isArray(range)) for (const [x, y] of range) want.push([zxyToTileId(z, x, y), x, y]); // a list of squares, or all of a frame
  else for (let x = range.x0 >> sh; x <= range.x1 >> sh; x++) for (let y = range.y0 >> sh; y <= range.y1 >> sh; y++) want.push([zxyToTileId(z, x, y), x, y]);
  want.sort((p, q) => p[0] - q[0]);
  const found = [];
  const dir = (o, l) => a.cache.getDirectory(a.source, o, l, h);
  async function walk(off, len, ids) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const es = await dir(off, len); let i = 0; const leaves = [];
    for (let k = 0; k < es.length && i < ids.length; k++) {
      const e = es[k], next = k + 1 < es.length ? es[k + 1].tileId : Infinity;
      while (i < ids.length && ids[i][0] < e.tileId) i++;
      const s = i; while (i < ids.length && ids[i][0] < next) i++;
      if (s === i) continue;
      if (e.runLength === 0) leaves.push([h.leafDirectoryOffset + e.offset, e.length, ids.slice(s, i)]);
      else for (let q = s; q < i; q++) if (ids[q][0] < e.tileId + e.runLength) found.push({ x: ids[q][1], y: ids[q][2], o: e.offset, l: e.length });
    }
    for (let k = 0; k < leaves.length; k += 6) await Promise.all(leaves.slice(k, k + 6).map(l => walk(...l)));
  }
  await walk(h.rootDirectoryOffset, h.rootDirectoryLength, want); for (const t of found) t.o += h.tileDataOffset; return found;
}
// Squares that lie close together in the file travel in one request
export function bundle(name, found, gap = 60000, most = 4e6) {
  found.sort((p, q) => p.o - q.o);
  const jobs = []; let j = null;
  for (const t of found) {
    const end = j && j.off + j.len, start = t.o;
    if (j && start - end < gap && start + t.l - j.off < most) j.len = Math.max(j.len, start + t.l - j.off);
    else jobs.push(j = { name, off: start, len: t.l, t: [] });
    j.t.push([t.x, t.y, start - j.off, t.l]);
  }
  return jobs;
}

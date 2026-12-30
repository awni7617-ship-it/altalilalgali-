// One download job: fetch a byte range, trim every tile in it, hand records to `put`.
import { urlOf } from './live.js';
import * as T from './trim.js';

export async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
export const gzip = b => pipe(b, new CompressionStream('gzip'));
export const gunzip = b => pipe(b, new DecompressionStream('gzip'));

const enc = new TextEncoder();
export function trimTile(name, raw, x, y) { // -> [[key, bytes]]
  const o = [];
  if (name === 'transportation') { const r = T.trimRoads(raw, y); o.push([`r/14/${x}/${y}`, r.tile], [`g/14/${x}/${y}`, r.graph], [`m/14/${x}/${y}`, r.major], [`s/14/${x}/${y}`, enc.encode(r.text)]); }
  else if (name === 'buildings') o.push([`h/14/${x}/${y}`, T.trimBuildings(raw)]);
  else if (name === 'places') { const r = T.trimPlaces(raw); o.push([`p/14/${x}/${y}`, r.tile], [`t/14/${x}/${y}`, enc.encode(r.text)]); }
  else if (name === 'addresses') o.push([`a/14/${x}/${y}`, enc.encode(T.trimAddresses(raw))]);
  else if (name === 'base') { const r = T.trimBase(raw); o.push([`b/13/${x}/${y}`, r.tile], [`o/13/${x}/${y}`, r.over], [`w/13/${x}/${y}`, enc.encode(r.text)]); }
  return o.filter(r => r[1] && r[1].length);
}

export async function runJob(release, job, put, signal, onBytes) {
  let buf;
  for (let n = 0; ; n++) {
    try {
      const r = await fetch(urlOf(release, job.name), { headers: { Range: `bytes=${job.off}-${job.off + job.len - 1}` }, signal, cache: 'no-store' });
      if (r.status !== 206) { const e = new Error('Map server answered ' + r.status); e.gone = r.status === 404; throw e; }
      buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length !== job.len) throw new Error('Connection dropped');
      break;
    } catch (e) { if (signal?.aborted || e.gone || n >= 5) throw e; await new Promise(r => setTimeout(r, 800 * 2 ** n)); }
  }
  onBytes?.(job.len);
  let saved = 0, recs = [], size = 0;
  for (const [x, y, o, l] of job.t) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const raw = await gunzip(buf.subarray(o, o + l));
    for (const [k, b] of trimTile(job.name, raw, x, y)) { const g = await gzip(b); recs.push([k, g.buffer]); saved += g.length; size += g.length; }
    if (size > 2e6) { await put(recs); recs = []; size = 0; }
  }
  if (recs.length) await put(recs);
  return saved;
}

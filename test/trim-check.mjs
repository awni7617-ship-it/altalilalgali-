import fs from 'fs'; import zlib from 'zlib'; import * as T from '../src/trim.js';
const D = process.argv[2], gz = b => b ? (zlib.gzipSync(b).length / 1e3).toFixed(0) + 'K' : '-';
for (const f of fs.readdirSync(D).filter(f => f.endsWith('.mvt'))) {
  const m = f.match(/(\w+)-(\w+)-(\d+)-(\d+)-(\d+)/), raw = new Uint8Array(fs.readFileSync(`${D}/${f}`)), t0 = performance.now(); let s = '';
  if (m[2] === 'transportation') { const r = T.trimRoads(raw, +m[5]), g = T.unpack(r.graph);
    const k = [0, 0, 0, 0, 0, 0]; g.k.forEach(v => k[v]++); s = `tile ${gz(r.tile)} graph ${gz(r.graph)} major ${gz(r.major)} text ${gz(r.text)} nodes ${g.id.length} edges ${g.a.length} kinds(con,W,E,N,S,dead) ${k} restr ${g.rest.length}`; }
  if (m[2] === 'buildings') s = gz(T.trimBuildings(raw)); if (m[2] === 'places') { const r = T.trimPlaces(raw); s = `tile ${gz(r.tile)} text ${gz(r.text)} n ${r.text.split('\n').length}`; }
  if (m[2] === 'addresses') s = gz(T.trimAddresses(raw)); if (m[2] === 'base') { const r = T.trimBase(raw); s = `tile ${gz(r.tile)} over ${gz(r.over)} text ${gz(r.text)}`; }
  console.log(f.padEnd(40), gz(raw).padStart(7), '->', s, (performance.now() - t0).toFixed(0) + 'ms');
}

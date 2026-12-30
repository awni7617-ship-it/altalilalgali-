// Builds the world overview that ships with the app: public/world/map.bin
// (vector tiles z0-6) and public/world/places.bin (search index).
// Usage: node tools/build-world.mjs <dir with ne_*.json and places.json>
import fs from 'fs'; import zlib from 'zlib';
import GeoJSONVT from "geojson-vt";
import { encodeTile } from '../src/mvt.js';
const D = process.argv[2], MAXZ = 6;
const ne = n => JSON.parse(fs.readFileSync(`${D}/ne_${n}.json`)).features.filter(f => f.geometry);
const P = JSON.parse(fs.readFileSync(`${D}/places.json`));
const lc = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k.toLowerCase(), v]));
const fc = (features) => ({ type: 'FeatureCollection', features });
const prep = (feats, props) => fc(feats.map(f => { const t = props(lc(f.properties)); return t && { type: 'Feature', geometry: f.geometry, properties: t }; }).filter(Boolean));

// layer, zoom range, data, tag filter by zoom
const line = { tolerance: 3, buffer: 64 }, sets = [];
const add = (layer, zmin, zmax, data, keep, opt = {}) => sets.push({ layer, zmin, zmax, keep,
  idx: new GeoJSONVT(data, { maxZoom: MAXZ, indexMaxZoom: 4, indexMaxPoints: 2000, extent: 4096, buffer: 64, tolerance: 3, ...opt }) });

add('land', 0, 3, prep(ne('50m_land'), () => ({})));
add('land', 4, 6, prep([...ne('10m_land'), ...ne('10m_minor_islands')], () => ({})), null, { tolerance: 2 });
add('ice', 3, 6, prep(ne('10m_glaciated_areas'), p => ({ mz: Math.min(6, p.min_zoom || 5) })), (t, z) => t.mz <= z);
add('urban', 4, 6, prep(ne('10m_urban_areas'), p => ({ mz: Math.min(6, p.min_zoom) })), (t, z) => t.mz <= z + 1, { tolerance: 4 });
add('lake', 1, 3, prep(ne('50m_lakes'), p => ({ mz: p.min_zoom })), (t, z) => t.mz <= z + 1);
add('lake', 4, 6, prep(ne('10m_lakes'), p => ({ mz: Math.min(6, p.min_zoom), n: p.name })), (t, z) => t.mz <= z + 1);
add('river', 2, 3, prep(ne('50m_rivers_lake_centerlines'), p => ({ mz: p.min_zoom, r: 1 })), (t, z) => t.mz <= z + 1, line);
add('river', 4, 6, prep(ne('10m_rivers_lake_centerlines'), p => ({ mz: Math.min(6, p.min_zoom), n: p.name_en || p.name, r: Math.max(1, 7 - Math.round(p.scalerank)) })), (t, z) => t.mz <= z + 1, line);
add('border', 0, 3, prep(ne('50m_admin_0_boundary_lines_land'), p => ({ l: 0 })), null, line);
add('border', 4, 6, prep(ne('10m_admin_0_boundary_lines_land'), p => ({ l: 0 })), null, line);
add('border', 4, 6, prep(ne('10m_admin_0_boundary_lines_disputed_areas'), p => ({ l: 1 })), null, line);
add('border', 3, 6, prep(ne('10m_admin_1_states_provinces_lines'), p => ({ l: 2, mz: p.min_zoom })), (t, z) => t.mz <= z + 2, line);
const rc = { 'Major Highway': 1, 'Beltway': 1, 'Bypass': 1, 'Secondary Highway': 2, 'Road': 3, 'Unknown': 3, 'Track': 3 };
add('road', 3, 6, prep(ne('10m_roads'), p => rc[p.type] && ({ c: p.expressway ? 1 : rc[p.type], mz: p.min_zoom ?? p.scalerank, ref: p.label || p.name })), (t, z) => t.mz <= z + 1.5, line);
add('rail', 5, 6, prep(ne('10m_railroads'), p => p.scalerank <= 9 ? {} : null), null, line);

const pt = (lon, lat, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
const nm = (n, en) => en && en !== n ? { n, en } : { n };
add('country', 0, 6, fc(P.countries.map(c => pt(c[3], c[4], { ...nm(c[1], c[2]), pop: Math.round((c[5] || 0) / 1e5), cc: c[0] }))));
add('region', 4, 6, fc(P.regions.map(r => pt(r[4], r[5], nm(r[1], r[2])))));
// rank: lower shows earlier
const rank = p => { const pop = p[6], v = p[9] ? Math.max(pop, 1.5e6) : pop; return v > 5e6 ? 2 : v > 1.5e6 ? 3 : v > 5e5 ? 4 : v > 1.5e5 ? 5 : v > 5e4 ? 6 : v > 2e4 ? 7 : v > 8000 ? 8 : v > 0 ? 9 : p[7] === 'city' ? 7 : 10; };
add('place', 2, 6, fc(P.places.map(p => pt(p[4], p[5], { ...nm(p[0], p[1]), r: rank(p), cap: p[9] ? 1 : undefined }))), (t, z) => z === 6 || t.r <= z + 1, { tolerance: 0 });

const index = [], blobs = []; let off = 0, stats = {};
for (let z = 0; z <= MAXZ; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) {
  const layers = {};
  for (const s of sets) {
    if (z < s.zmin || z > s.zmax) continue;
    const t = s.idx.getTile(z, x, y); if (!t) continue;
    for (const f of t.features) {
      if (s.keep && !s.keep(f.tags, z)) continue;
      const { mz, ...tags } = f.tags;
      const geom = f.type === 1 ? [f.geometry.flat()] : f.geometry.map(r => r.flat());
      (layers[s.layer] ??= []).push({ type: f.type, geom, tags });
    }
  }
  const raw = encodeTile(layers); if (!raw.length) continue;
  for (const l in layers) stats[l] = (stats[l] || 0) + layers[l].length;
  const gz = zlib.gzipSync(raw, { level: 9 });
  index.push(z, x, y, off, gz.length); blobs.push(gz); off += gz.length;
}
const head = Buffer.from(new Uint32Array([0x4e424d31, index.length / 5, ...index]).buffer);
fs.mkdirSync('public/world', { recursive: true });
fs.writeFileSync('public/world/map.bin', Buffer.concat([head, ...blobs]));

// search index: section headers then one place per line, biggest first
const regionIdx = new Map(P.regions.map((r, i) => [r[0], i]));
const clean = s => (s || '').replace(/[\t\n]/g, ' ');
const lines = [
  P.release,
  P.countries.map(c => [c[0], clean(c[2] || c[1]), c[6] || 'right', c[3].toFixed(3), c[4].toFixed(3), clean(c[1])].join('|')).join('\t'),
  P.regions.map(r => clean(r[2] || r[1])).join('\t'),
  ...P.places.map(p => [clean(p[0]), p[1] && p[1] !== p[0] ? clean(p[1]) : '', p[2], regionIdx.get(p[3]) ?? '', p[4], p[5], p[6] || ''].join('\t')),
];
fs.writeFileSync('public/world/places.bin', zlib.gzipSync(lines.join('\n'), { level: 9 }));
console.log('tiles', blobs.length, (off / 1e6).toFixed(1) + 'MB', stats, 'places', (fs.statSync('public/world/places.bin').size / 1e6).toFixed(1) + 'MB');

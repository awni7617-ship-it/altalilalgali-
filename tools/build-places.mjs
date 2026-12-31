// Builds public/world/places.bin, the offline list of every city, town, well-known
// district and airport with the other names people use for them.
// Usage: node tools/build-places.mjs <dir with places.json from world-places.py>
import fs from 'fs'; import zlib from 'zlib'; import { fold } from '../src/geo.js';
const P = JSON.parse(fs.readFileSync(`${process.argv[2]}/places.json`)), regionIdx = new Map(P.regions.map((r, i) => [r[0], i]));
const clean = s => (s || '').replace(/[\t\n/|]/g, ' ').trim();
const others = (alts, name, en, max) => { const seen = new Set([fold(name), fold(en || '')]), o = []; for (const a of (alts || [])) { const v = clean(a); if (!v || v.length > 40) continue; const f = fold(v); if (!f || seen.has(f)) continue; seen.add(f); o.push(f); if (o.length >= max) break; } return o.join('/'); };
const box = (b, x, y) => b && b[0] != null && b[2] - b[0] < 3 && b[3] - b[1] < 3 && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] ? [x - b[0], y - b[1], b[2] - x, b[3] - y].map(v => Math.max(1, Math.round(v * 100))).join(',') : '';
const trimEnd = a => { while (a.length && a[a.length - 1] === '') a.pop(); return a.join('\t'); };
const has = new Set(P.places.map(p => p[2] + fold(p[1] || p[0]) + Math.round(p[4] * 10) + ',' + Math.round(p[5] * 10)));
const lines = [
  P.release,
  P.countries.map(c => [c[0], clean(c[2] || c[1]), c[6] || 'right', c[3].toFixed(3), c[4].toFixed(3), clean(c[1])].join('|')).join('\t'),
  P.regions.map(r => [clean(r[2] || r[1]), r[3], r[4], r[5], clean(r[1]), (r[8] || '').split('-')[1] || '', r[6] || ''].join('|')).join('\t'),
  ...P.places.map(p => trimEnd([clean(p[0]), p[1] && p[1] !== p[0] ? clean(p[1]) : '', p[2], regionIdx.get(p[3]) ?? '', p[4], p[5], p[6] || '', others(p[10], p[0], p[1], p[6] >= 150000 ? 60 : 6), box(p[11], p[4], p[5])])),
  ...P.airports.map(a => trimEnd([clean(a[1] || a[0]), '', '', '', a[3], a[4], '', [a[2], clean(a[6]), clean(a[0])].filter(Boolean).map(fold).join('/'), '', 'a', a[2]])),
  ...P.hoods.filter(h => !has.has(h[2] + fold(h[1] || h[0]) + Math.round(h[4] * 10) + ',' + Math.round(h[5] * 10))).map(h => trimEnd([clean(h[0]), h[1] && h[1] !== h[0] ? clean(h[1]) : '', h[2], regionIdx.get(h[3]) ?? '', h[4], h[5], h[6] || '', others(h[8], h[0], h[1], 4), '', 'h', clean(h[7])])),
];
fs.writeFileSync('public/world/places.bin', zlib.gzipSync(lines.join('\n'), { level: 9 }));
console.log(lines.length - 3, 'places,', (fs.statSync('public/world/places.bin').size / 1e6).toFixed(1), 'MB packed,', (lines.join('\n').length / 1e6).toFixed(1), 'M characters');

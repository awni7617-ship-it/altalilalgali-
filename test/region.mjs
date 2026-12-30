// End-to-end engine check: plan + download + trim a real area, then route in it.
// Usage: node test/region.mjs name lon lat kmHalf cacheDir
import fs from 'fs'; import { plan, alignRange, latestRelease } from '../src/live.js'; import { runJob } from '../src/save.js'; import { lon2x, lat2y, fmtBytes } from '../src/geo.js';
const [name, lon, lat, km, dir] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5], process.argv[6]];
const dLa = km / 111.3, dLo = dLa / Math.cos(lat * Math.PI / 180), t0 = Date.now();
const rel = await latestRelease(), r = alignRange({ x0: Math.floor(lon2x(lon - dLo, 14)), x1: Math.floor(lon2x(lon + dLo, 14)), y0: Math.floor(lat2y(lat + dLa, 14)), y1: Math.floor(lat2y(lat - dLa, 14)) });
const p = await plan(rel, r); const per = {}; for (const j of p.jobs) per[j.name] = (per[j.name] || 0) + j.len;
console.log(name, rel, 'tiles', (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1), 'requests', p.jobs.length, 'download', fmtBytes(p.bytes), Object.entries(per).map(([k, v]) => k + ' ' + fmtBytes(v)).join(', '), 'plan', Date.now() - t0, 'ms');
const store = new Map(); let i = 0, saved = 0;
await Promise.all([...Array(6)].map(async () => { while (i < p.jobs.length) { const n = await runJob(rel, p.jobs[i++], async rs => rs.forEach(([k, b]) => store.set(k, Buffer.from(b)))); })); saved += n; }
const by = {}; for (const [k, b] of store) by[k[0]] = (by[k[0]] || 0) + b.length;
console.log(name, 'kept', fmtBytes(saved), Object.entries(by).map(([k, v]) => k + ' ' + fmtBytes(v)).join(', '), ((Date.now() - t0) / 1e3).toFixed(0) + 's');
fs.mkdirSync(dir, { recursive: true }); const idx = [], bufs = []; let o = 0; for (const [k, b] of store) { idx.push([k, o, b.length]); bufs.push(b); o += b.length; }
fs.writeFileSync(`${dir}/${name}.bin`, Buffer.concat(bufs)); fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify(idx));

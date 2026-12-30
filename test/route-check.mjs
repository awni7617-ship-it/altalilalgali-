import fs from 'fs'; import zlib from 'zlib'; import { unpack } from '../src/trim.js'; import { route, indexGraph } from '../src/route.js'; import { dist, fmtDist, fmtTime } from '../src/geo.js';
const dir = process.argv[2];
export function loader(name) { const b = fs.readFileSync(`${dir}/${name}.bin`), m = new Map(JSON.parse(fs.readFileSync(`${dir}/${name}.json`)).map(([k, o, l]) => [k, [o, l]])); let n = 0;
  const f = async (x, y) => { const r = m.get(`g/14/${x}/${y}`); if (!r) return null; f.n++; return indexGraph(unpack(new Uint8Array(zlib.gunzipSync(b.subarray(r[0], r[0] + r[1])))), x, y); }; f.n = 0; return f; }
const T = [
  ['london', 'Trafalgar Sq → Tower of London', [-0.1281, 51.5080], [-0.0759, 51.5081]],
  ['london', "King's Cross → Battersea Power Stn", [-0.1240, 51.5308], [-0.1445, 51.4822]],
  ['riyadh', 'Kingdom Centre → Al Masmak', [46.6744, 24.7113], [46.7134, 24.6312]],
  ['riyadh', 'Kingdom Centre → King Saud Univ', [46.6744, 24.7113], [46.6219, 24.7224]],
];
const out = [];
for (const [c, n, a, b] of T) for (const mode of ['drive', 'walk']) {
  const L = loader(c), t = performance.now(), r = await route(a, b, mode, L);
  console.log(`\n${n} [${mode}] ` + (r.error ? 'ERROR ' + r.error : `${fmtDist(r.dist)} (straight ${fmtDist(dist(a, b))}) ${fmtTime(r.time)}, ${r.steps.length} steps, ${(performance.now() - t).toFixed(0)}ms, ${L.n} tiles, ${r.pops} explored`));
  if (!r.error) { out.push(r); let jump = 0; for (let i = 1; i < r.line.length; i++) jump = Math.max(jump, dist(r.line[i - 1], r.line[i])); let len = 0; for (let i = 1; i < r.line.length; i++) len += dist(r.line[i - 1], r.line[i]); console.log('  geometry length', fmtDist(len), 'step total', fmtDist(r.steps.reduce((s, x) => s + x.dist, 0)));
    if (mode === 'drive') console.log(r.steps.map(s => `   ${s.type} ${s.mod || ''}${s.exit ? ' exit ' + s.exit : ''} | ${s.name.split('\t').filter(Boolean).join(' / ')} | ${fmtDist(s.dist)}`).join('\n')); }
}

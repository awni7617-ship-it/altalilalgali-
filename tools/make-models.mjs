// Sculpts the figures shown on the map (three cars and a walker) and writes public/models.bin.
// Layout: "NBM1", header length, JSON header, then for each part 24-byte points and 16-bit triangles.
//   node tools/make-models.mjs [part ...]     only those parts (for trying things out)
import fs from 'fs'; import os from 'os'; import { Worker, isMainThread, parentPort, workerData } from 'worker_threads'; import { fileURLToPath } from 'url';
import { mesh, lighten, gradient, openness, clamp } from './models/shape.mjs'; import { car, wheel, KINDS } from './models/car.mjs'; import { parts as person, J, B } from './models/person.mjs';

// f: the solid; scene: everything that can shade it; hide(p): inside something else, so never seen
function build({ f, lo, hi, h, tris, finish = () => [0, 0, 0, 0], mat = 0, bones = () => [0, 0, 1], scene = f, reach = .5, hide, err, we = 1, wn }) {
  const m = mesh(f, lo, hi, h), n = m.P.length / 3, N = new Float32Array(n * 3), E = new Float32Array(n * 4), P = m.P;
  for (let i = 0; i < n; i++) { const g = gradient(f, P[3 * i], P[3 * i + 1], P[3 * i + 2], h * .3); N.set(g.slice(0, 3), 3 * i); E.set(finish(P[3 * i], P[3 * i + 1], P[3 * i + 2], g), 4 * i); }
  if (hide) { const gone = new Uint8Array(n); for (let i = 0; i < n; i++) gone[i] = hide(P[3 * i], P[3 * i + 1], P[3 * i + 2]) ? 1 : 0; const T = []; for (let i = 0; i < m.T.length; i += 3) if (!(gone[m.T[i]] && gone[m.T[i + 1]] && gone[m.T[i + 2]])) T.push(m.T[i], m.T[i + 1], m.T[i + 2]); m.T = new Uint32Array(T); }
  const { I, e } = lighten(m, N, E, 4, tris, err, wn, we), map = new Map(), idx = new Uint16Array(I.length); I.forEach((v, i) => { if (!map.has(v)) map.set(v, map.size); idx[i] = map.get(v); }); if (map.size > 65535) throw new Error('too many points');
  const buf = Buffer.alloc(map.size * 24);
  for (const [v, k] of map) {
    const p = [P[3 * v], P[3 * v + 1], P[3 * v + 2]], q = [N[3 * v], N[3 * v + 1], N[3 * v + 2]], o = openness(scene, p, q, reach), b = bones(...p, q);
    for (let j = 0; j < 3; j++) { buf.writeInt16LE(clamp(Math.round(p[j] * 8000), -32767, 32767), k * 24 + 2 * j); buf.writeInt8(Math.round(clamp(q[j], -1, 1) * 127), k * 24 + 8 + j); }
    buf.writeUInt8(mat, k * 24 + 6); buf.writeUInt8(Math.round(clamp(o) * 255), k * 24 + 7); buf.writeInt8(Math.round(clamp(b[2]) * 254 - 127), k * 24 + 11); buf.writeUInt8(b[0], k * 24 + 12); buf.writeUInt8(b[1], k * 24 + 13);
    for (let j = 0; j < 4; j++) buf.writeInt16LE(Math.round(clamp(E[4 * v + j], -3, 3) * 10000), k * 24 + 16 + 2 * j);
  }
  return { points: map.size, tris: idx.length / 3, blobs: [buf, Buffer.from(idx.buffer)], note: `${n} points -> ${map.size} points, ${idx.length / 3} triangles, off by ${(e * 1000).toFixed(1)} mm` };
}
const cars = Object.fromEntries(KINDS.map(k => [k, car(k)]));
function recipe(name) {
  if (person[name]) return person[name];
  if (name === 'wheel') { const o = wheel(.345); return { f: o.f, lo: o.lo, hi: o.hi, h: .008, tris: 2400, err: .006, finish: o.finish, mat: 1, reach: .15 }; } // every car uses it, sized to fit
  const c = cars[name], w = c.wheels, wf = wheel(w.R).f, all = (x, y, z) => { let d = c.shell(x, y, z); for (const s of [1, -1]) for (const a of [w.front, w.rear]) if (hyp(y - a, z - w.R) < w.R + .4) d = Math.min(d, wf(s * (x - s * w.x), y - a, z - w.R)); return d; }; return { f: c.shell, lo: c.lo, hi: c.hi, h: .02, tris: 7600, finish: c.finish, scene: all, reach: .6, err: .003 };
}
const hyp = Math.hypot;
if (!isMainThread) { const t = Date.now(), r = build(recipe(workerData)); parentPort.postMessage({ ...r, ms: Date.now() - t }); }
else {
  const want = process.argv.slice(2), names = [...KINDS, 'wheel', ...Object.keys(person)].filter(n => !want.length || want.includes(n)), done = {}, queue = [...names].sort((a, b) => KINDS.includes(b) - KINDS.includes(a));
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, os.cpus().length)) }, async () => { for (let n; n = queue.shift();) done[n] = await new Promise((ok, no) => new Worker(fileURLToPath(import.meta.url), { workerData: n }).on('message', ok).on('error', no)); }));
  const about = { cars: Object.fromEntries(KINDS.map(k => { const { wheels, lamp, size, cuts } = cars[k]; return [k, { wheels, lamp, size, cuts }]; })), person: { J, B }, parts: names.map(n => ({ name: n, points: done[n].points, tris: done[n].tris })) };
  for (const n of names) console.log(n.padEnd(9), done[n].note, (done[n].ms / 1000).toFixed(1) + 's');
  const head = Buffer.from(JSON.stringify(about)), pad = n => Buffer.alloc((4 - n % 4) % 4, 32), out = [Buffer.from('NBM1'), Buffer.alloc(4), head, pad(head.length)]; out[1].writeUInt32LE(head.length + pad(head.length).length); for (const n of names) for (const b of done[n].blobs) out.push(Buffer.from(b), pad(b.length));
  const all = Buffer.concat(out), file = process.env.OUT_MODELS || 'public/models.bin'; fs.writeFileSync(file, all); console.log(file, (all.length / 1024).toFixed(0), 'KB');
}

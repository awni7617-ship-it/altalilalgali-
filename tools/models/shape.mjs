// A small sculpting kit: solids are functions of space (negative inside), blended smoothly,
// then turned into a light triangle mesh with soft shading baked in.
import { MeshoptSimplifier } from 'meshoptimizer';
await MeshoptSimplifier.ready;
export const { min, max, abs, sqrt, hypot, exp, cos, sin, PI } = Math;
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, mix = (a, b, t) => a + (b - a) * t, step = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * .25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
export const bump = (x, at, w) => exp(-(((x - at) / w) ** 2));

// Smooth curve through points [x, y], x rising, that never overshoots them. c(x) -> y, c.d(x) -> slope
export function curve(...p) {
  if (p[0][0] > p[p.length - 1][0]) p = p.slice().reverse(); const n = p.length, s = [], m = [];
  for (let i = 0; i < n - 1; i++) s.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? s[0] : i === n - 1 ? s[n - 2] : s[i - 1] * s[i] <= 0 ? 0 : 2 * s[i - 1] * s[i] / (s[i - 1] + s[i]));
  const find = x => { let i = 0; while (i < n - 2 && x > p[i + 1][0]) i++; return i; };
  const c = x => { if (x <= p[0][0]) return p[0][1]; if (x >= p[n - 1][0]) return p[n - 1][1]; const i = find(x), h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, u = 1 - t; return (1 + 2 * t) * u * u * p[i][1] + t * u * u * h * m[i] + t * t * (3 - 2 * t) * p[i + 1][1] - t * t * u * h * m[i + 1]; };
  c.d = x => (c(x + .004) - c(x - .004)) / .008; return c;
}
// --- solids
export const ball = (x, y, z, cx, cy, cz, rx, ry = rx, rz = rx) => { const a = (x - cx) / rx, b = (y - cy) / ry, c = (z - cz) / rz, k = hypot(a, b, c), g = hypot(a / rx, b / ry, c / rz); return g < 1e-9 ? -min(rx, ry, rz) : k * (k - 1) / g; };
export const box = (x, y, z, cx, cy, cz, hx, hy, hz, r) => { const a = abs(x - cx) - hx + r, b = abs(y - cy) - hy + r, c = abs(z - cz) - hz + r; return hypot(max(a, 0), max(b, 0), max(c, 0)) + min(max(a, b, c), 0) - r; };
export function limb(x, y, z, a, b, ra, rb = ra) { // a rod between two points, thicker at one end
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2], t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)); return hypot(px - bx * t, py - by * t, pz - bz * t) - mix(ra, rb, t);
}
export const along = (x, y, z, a, b) => { const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2]; return ((x - a[0]) * bx + (y - a[1]) * by + (z - a[2]) * bz) / (bx * bx + by * by + bz * bz); };

export function gradient(f, x, y, z, e) { const gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e), l = hypot(gx, gy, gz) || 1; return [gx / l, gy / l, gz / l, l / (2 * e)]; }

// Turns a solid into triangles on a grid of size h, with the points pulled exactly onto the surface
export function mesh(f, lo, hi, h) {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1, v = new Float32Array(nx * ny * nz), at = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[at(i, j, k)] = f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  const id = new Int32Array(nx * ny * nz).fill(-1), P = [], T = [];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, n = 0; const c = [v[at(i, j, k)], v[at(i + 1, j, k)], v[at(i, j + 1, k)], v[at(i + 1, j + 1, k)], v[at(i, j, k + 1)], v[at(i + 1, j, k + 1)], v[at(i, j + 1, k + 1)], v[at(i + 1, j + 1, k + 1)]];
    for (const [a, b] of EDGES) if ((c[a] < 0) !== (c[b] < 0)) { const t = c[a] / (c[a] - c[b]); sx += mix(a & 1, b & 1, t); sy += mix(a >> 1 & 1, b >> 1 & 1, t); sz += mix(a >> 2, b >> 2, t); n++; }
    if (!n) continue; let x = lo[0] + (i + sx / n) * h, y = lo[1] + (j + sy / n) * h, z = lo[2] + (k + sz / n) * h; const o = [x, y, z];
    for (let r = 0; r < 4; r++) { const g = gradient(f, x, y, z, h * .2), d = clamp(f(x, y, z) / max(g[3], .3), -h * .6, h * .6); x -= g[0] * d; y -= g[1] * d; z -= g[2] * d; }
    if (hypot(x - o[0], y - o[1], z - o[2]) > h) [x, y, z] = o; id[at(i, j, k)] = P.length / 3; P.push(x, y, z);
  }
  const quad = (a, b, c, d, flip) => { if (min(a, b, c, d) < 0) return; flip ? T.push(a, c, b, a, d, c) : T.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = v[at(i, j, k)] < 0;
    if (s !== v[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== v[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== v[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  return { P: new Float32Array(P), T: new Uint32Array(T) };
}
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

// Fewer triangles, same look. extra: per-point values (paint edges) worth keeping sharp
export function lighten({ P, T }, N, extra, k, tris, err = .004, wn = .35, we = 1) {
  const n = P.length / 3, A = new Float32Array(n * (3 + k)); for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) A[i * (3 + k) + j] = N[i * 3 + j]; for (let j = 0; j < k; j++) A[i * (3 + k) + 3 + j] = extra[i * k + j]; }
  const [I, e] = MeshoptSimplifier.simplifyWithAttributes(T, P, 3, A, 3 + k, [...Array(3).fill(wn), ...Array(k).fill(we)], null, tris * 3, err, ['ErrorAbsolute']); return { I, e };
}

// How much open sky each point sees, for soft shadows in folds, arches and under the car
const DIRS = Array.from({ length: 72 }, (_, i) => { const t = (i + .5) / 72, r = sqrt(1 - t * t), a = i * 2.399963; return [r * cos(a), r * sin(a), t]; });
export function openness(f, p, n, reach, ground = true) {
  const [nx, ny, nz] = n, s = abs(nz) < .9 ? [ny, -nx, 0] : [0, nz, -ny], sl = hypot(...s), t = s.map(v => v / sl), b = [ny * t[2] - nz * t[1], nz * t[0] - nx * t[2], nx * t[1] - ny * t[0]]; let open = 0, all = 0;
  for (const [u, v, w] of DIRS) {
    const dx = u * t[0] + v * b[0] + w * nx, dy = u * t[1] + v * b[1] + w * ny, dz = u * t[2] + v * b[2] + w * nz; all += w; let q = .012, vis = 1;
    for (let i = 0; i < 28 && q < reach; i++) { const x = p[0] + nx * .006 + dx * q, y = p[1] + ny * .006 + dy * q, z = p[2] + nz * .006 + dz * q; if (ground && z < 0) { vis = min(vis, .35 + .65 * clamp(q / reach)); break; } const d = f(x, y, z); if (d < .002) { vis *= clamp(q / reach) ** 2; break; } q += clamp(d * .8, .008, .12); }
    open += w * vis;
  } return open / all;
}

// Where every part is, and what touches what: a grid of 16-stud cells for finding parts near a
// spot, rays against every shape, and how far a ball or a box is into a part.

import { CFrame, Vector3 } from './datatypes';
import type { Part } from './instance';

const CELL = 16;
const MANY = 96;
export type Shape = 'box' | 'ball' | 'cyl' | 'wedge' | 'corner';

export function shapeOf(p: Part): Shape {
  switch (p.cls.name) {
    case 'WedgePart': return 'wedge';
    case 'CornerWedgePart': return 'corner';
    case 'Part': {
      const s = (p.p.Shape as { name: string } | undefined)?.name;
      return s === 'Ball' ? 'ball' : s === 'Cylinder' ? 'cyl' : s === 'Wedge' ? 'wedge' : s === 'CornerWedge' ? 'corner' : 'box';
    }
  }
  return 'box';
}

export interface Hit {
  part: Part;
  /** How far along the ray, in studs. */
  dist: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Flat faces of a wedge (the slope faces the front, -Z) or corner wedge, as [normal, distance]. */
function planes(shape: Shape, h: Vector3): [number, number, number, number][] {
  const out: [number, number, number, number][] = [
    [0, -1, 0, h.y],
    [1, 0, 0, h.x],
    [-1, 0, 0, h.x],
  ];
  if (shape === 'wedge') {
    const l = Math.hypot(h.z, h.y) || 1;
    out.push([0, 0, 1, h.z], [0, h.z / l, -h.y / l, 0]);
    return out;
  }
  // The tip is above the right front corner (+X, -Z).
  out.pop();
  const a = Math.hypot(h.x, h.y) || 1;
  const b = Math.hypot(h.z, h.y) || 1;
  out.push([0, 0, -1, h.z], [-h.y / a, h.x / a, 0, 0], [0, h.z / b, h.y / b, 0]);
  return out;
}

export class Space {
  private grid = new Map<number, Part[]>();
  private large: Part[] = [];
  private stamp = 0;
  readonly parts = new Set<Part>();

  private key(x: number, y: number, z: number) {
    return ((x & 1023) << 20) | ((y & 1023) << 10) | (z & 1023);
  }

  static box(p: Part) {
    const m = p.cf;
    const x = p.size.x / 2;
    const y = p.size.y / 2;
    const z = p.size.z / 2;
    const ex = Math.abs(m.a) * x + Math.abs(m.b) * y + Math.abs(m.c) * z;
    const ey = Math.abs(m.d) * x + Math.abs(m.e) * y + Math.abs(m.f) * z;
    const ez = Math.abs(m.g) * x + Math.abs(m.h) * y + Math.abs(m.i) * z;
    p.min[0] = m.x - ex; p.min[1] = m.y - ey; p.min[2] = m.z - ez;
    p.max[0] = m.x + ex; p.max[1] = m.y + ey; p.max[2] = m.z + ez;
  }

  add(p: Part) {
    if (this.parts.has(p)) return;
    this.parts.add(p);
    Space.box(p);
    this.place(p);
  }
  remove(p: Part) {
    if (!this.parts.delete(p)) return;
    this.lift(p);
  }
  /** After it moved or changed size. */
  update(p: Part) {
    if (!this.parts.has(p)) return;
    Space.box(p);
    const c = p.cells!;
    const f = Math.floor;
    if (c.length === 6 && c[0] === f(p.min[0] / CELL) && c[1] === f(p.min[1] / CELL) && c[2] === f(p.min[2] / CELL) && c[3] === f(p.max[0] / CELL) && c[4] === f(p.max[1] / CELL) && c[5] === f(p.max[2] / CELL)) return;
    this.lift(p);
    this.place(p);
  }
  private place(p: Part) {
    const f = Math.floor;
    const c = [f(p.min[0] / CELL), f(p.min[1] / CELL), f(p.min[2] / CELL), f(p.max[0] / CELL), f(p.max[1] / CELL), f(p.max[2] / CELL)];
    const n = (c[3] - c[0] + 1) * (c[4] - c[1] + 1) * (c[5] - c[2] + 1);
    if (!(n <= MANY)) {
      this.large.push(p);
      p.cells = [];
      return;
    }
    p.cells = c;
    for (let x = c[0]; x <= c[3]; x++)
      for (let y = c[1]; y <= c[4]; y++)
        for (let z = c[2]; z <= c[5]; z++) {
          const k = this.key(x, y, z);
          const l = this.grid.get(k);
          if (l) l.push(p);
          else this.grid.set(k, [p]);
        }
  }
  private lift(p: Part) {
    const c = p.cells;
    if (!c) return;
    p.cells = null;
    if (!c.length) {
      const i = this.large.indexOf(p);
      if (i >= 0) this.large.splice(i, 1);
      return;
    }
    for (let x = c[0]; x <= c[3]; x++)
      for (let y = c[1]; y <= c[4]; y++)
        for (let z = c[2]; z <= c[5]; z++) {
          const k = this.key(x, y, z);
          const l = this.grid.get(k);
          if (!l) continue;
          const i = l.indexOf(p);
          if (i >= 0) {
            l[i] = l[l.length - 1];
            l.pop();
          }
          if (!l.length) this.grid.delete(k);
        }
  }

  /** Every part whose box meets this one. */
  near(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, out: Part[] = []): Part[] {
    out.length = 0;
    const st = ++this.stamp;
    const take = (p: Part) => {
      if (p.stamp === st) return;
      p.stamp = st;
      if (p.min[0] <= x1 && p.max[0] >= x0 && p.min[1] <= y1 && p.max[1] >= y0 && p.min[2] <= z1 && p.max[2] >= z0) out.push(p);
    };
    const f = Math.floor;
    const [cx0, cy0, cz0, cx1, cy1, cz1] = [f(x0 / CELL), f(y0 / CELL), f(z0 / CELL), f(x1 / CELL), f(y1 / CELL), f(z1 / CELL)];
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) * (cz1 - cz0 + 1) > 4096) {
      for (const p of this.parts) take(p);
      return out;
    }
    for (const p of this.large) take(p);
    for (let x = cx0; x <= cx1; x++)
      for (let y = cy0; y <= cy1; y++)
        for (let z = cz0; z <= cz1; z++) {
          const l = this.grid.get(this.key(x, y, z));
          if (l) for (let i = 0; i < l.length; i++) take(l[i]);
        }
    return out;
  }

  /** The first part a ray hits. `ok` says which parts count. */
  ray(o: Vector3, d: Vector3, ok: (p: Part) => boolean): Hit | undefined {
    const len = d.mag;
    if (!(len > 0)) return undefined;
    const u = d.scale(1 / len);
    const st = ++this.stamp;
    let best: Hit | undefined;
    const test = (p: Part) => {
      if (p.stamp === st) return;
      p.stamp = st;
      const far = best ? best.dist : len;
      if (!slab(p.min, p.max, o, u, far)) return;
      const h = rayPart(p, o, u, far);
      if (h && ok(p)) best = h;
    };
    for (const p of this.large) test(p);
    // Walk the cells the ray goes through.
    const c = [Math.floor(o.x / CELL), Math.floor(o.y / CELL), Math.floor(o.z / CELL)];
    const dir = [u.x, u.y, u.z];
    const org = [o.x, o.y, o.z];
    const step = dir.map(Math.sign);
    const next = dir.map((v, i) => (v ? ((c[i] + (v > 0 ? 1 : 0)) * CELL - org[i]) / v : Infinity));
    const gap = dir.map((v) => (v ? CELL / Math.abs(v) : Infinity));
    let t = 0;
    for (let n = 0; n < 4000 && t <= (best ? (best as Hit).dist : len); n++) {
      const l = this.grid.get(this.key(c[0], c[1], c[2]));
      if (l) for (let i = 0; i < l.length; i++) test(l[i]);
      const a = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2;
      t = next[a];
      next[a] += gap[a];
      c[a] += step[a];
    }
    return best;
  }
}

function slab(min: number[], max: number[], o: Vector3, u: Vector3, far: number): boolean {
  let t0 = 0;
  let t1 = far;
  const go = (lo: number, hi: number, p: number, d: number) => {
    if (Math.abs(d) < 1e-12) return p >= lo && p <= hi;
    let a = (lo - p) / d;
    let b = (hi - p) / d;
    if (a > b) [a, b] = [b, a];
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    return t0 <= t1;
  };
  return go(min[0], max[0], o.x, u.x) && go(min[1], max[1], o.y, u.y) && go(min[2], max[2], o.z, u.z);
}

/** A ray (unit direction) against one part. Like Roblox's, a ray that starts inside doesn't hit. */
export function rayPart(p: Part, o: Vector3, u: Vector3, far: number): Hit | undefined {
  const lo = p.cf.pointToObject(o);
  const ld = p.cf.dirToObject(u);
  const h = p.size.scale(0.5);
  let t = -1;
  let n: Vector3 | undefined;
  const shape = shapeOf(p);
  if (shape === 'ball') {
    const r = Math.min(h.x, h.y, h.z);
    const b = lo.dot(ld);
    const q = lo.dot(lo) - r * r;
    if (q < 0) return undefined;
    const k = b * b - q;
    if (k < 0) return undefined;
    t = -b - Math.sqrt(k);
    n = lo.add(ld.scale(t)).scale(1 / r);
  } else if (shape === 'cyl') {
    const r = Math.min(h.y, h.z);
    let t0 = -Infinity;
    let t1 = Infinity;
    if (Math.abs(ld.x) > 1e-12) {
      const a = (-h.x - lo.x) / ld.x;
      const b = (h.x - lo.x) / ld.x;
      t0 = Math.min(a, b);
      t1 = Math.max(a, b);
      n = new Vector3(-Math.sign(ld.x), 0, 0);
    } else if (Math.abs(lo.x) > h.x) return undefined;
    const a = ld.y * ld.y + ld.z * ld.z;
    const b = lo.y * ld.y + lo.z * ld.z;
    const c = lo.y * lo.y + lo.z * lo.z - r * r;
    if (a > 1e-12) {
      const k = b * b - a * c;
      if (k < 0) return undefined;
      const s = Math.sqrt(k);
      const near = (-b - s) / a;
      if (near > t0) {
        t0 = near;
        n = new Vector3(0, (lo.y + ld.y * near) / r, (lo.z + ld.z * near) / r);
      }
      t1 = Math.min(t1, (-b + s) / a);
    } else if (c > 0) return undefined;
    if (t0 > t1) return undefined;
    t = t0;
  } else if (shape === 'box') {
    let t0 = -Infinity;
    let t1 = Infinity;
    const axis = (lo1: number, d: number, e: number, nx: number, ny: number, nz: number) => {
      if (Math.abs(d) < 1e-12) return Math.abs(lo1) <= e;
      const s = Math.sign(d);
      const a = (-e * s - lo1) / d;
      const b = (e * s - lo1) / d;
      if (a > t0) {
        t0 = a;
        n = new Vector3(-s * nx, -s * ny, -s * nz);
      }
      if (b < t1) t1 = b;
      return t0 <= t1;
    };
    if (!axis(lo.x, ld.x, h.x, 1, 0, 0) || !axis(lo.y, ld.y, h.y, 0, 1, 0) || !axis(lo.z, ld.z, h.z, 0, 0, 1)) return undefined;
    t = t0;
  } else {
    let t0 = -Infinity;
    let t1 = Infinity;
    for (const [nx, ny, nz, d] of planes(shape, h)) {
      const dn = nx * ld.x + ny * ld.y + nz * ld.z;
      const on = nx * lo.x + ny * lo.y + nz * lo.z - d;
      if (Math.abs(dn) < 1e-12) {
        if (on > 0) return undefined;
        continue;
      }
      const s = -on / dn;
      if (dn < 0) {
        if (s > t0) {
          t0 = s;
          n = new Vector3(nx, ny, nz);
        }
      } else if (s < t1) t1 = s;
    }
    if (t0 > t1) return undefined;
    t = t0;
  }
  if (!(t >= 0) || t > far || !n) return undefined;
  const w = p.cf.dir(n);
  return { part: p, dist: t, x: o.x + u.x * t, y: o.y + u.y * t, z: o.z + u.z * t, nx: w.x, ny: w.y, nz: w.z };
}

/** How far a ball is into a part: the way out and how far, or undefined when it isn't. */
export const push = { x: 0, y: 0, z: 0, depth: 0 };
export function ballIn(p: Part, x: number, y: number, z: number, r: number): boolean {
  if (x + r < p.min[0] || x - r > p.max[0] || y + r < p.min[1] || y - r > p.max[1] || z + r < p.min[2] || z - r > p.max[2]) return false;
  const m = p.cf;
  const dx = x - m.x;
  const dy = y - m.y;
  const dz = z - m.z;
  // The ball's middle in the part's own space.
  const lx = m.a * dx + m.d * dy + m.g * dz;
  const ly = m.b * dx + m.e * dy + m.h * dz;
  const lz = m.c * dx + m.f * dy + m.i * dz;
  const hx = p.size.x / 2;
  const hy = p.size.y / 2;
  const hz = p.size.z / 2;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let depth = 0;
  const shape = shapeOf(p);
  const out = (cx: number, cy: number, cz: number) => {
    nx = lx - cx;
    ny = ly - cy;
    nz = lz - cz;
    const d = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (d >= r) return false;
    if (d > 1e-6) {
      nx /= d;
      ny /= d;
      nz /= d;
      depth = r - d;
      return true;
    }
    depth = -1;
    return true;
  };
  if (shape === 'ball') {
    const R = Math.min(hx, hy, hz);
    const d = Math.sqrt(lx * lx + ly * ly + lz * lz);
    if (d >= R + r) return false;
    depth = R + r - d;
    if (d > 1e-6) {
      nx = lx / d;
      ny = ly / d;
      nz = lz / d;
    } else ny = 1;
  } else if (shape === 'cyl') {
    const R = Math.min(hy, hz);
    const d = Math.hypot(ly, lz);
    const k = d > R ? R / d : 1;
    if (!out(Math.max(-hx, Math.min(hx, lx)), ly * k, lz * k)) return false;
    if (depth < 0) {
      const side = R - d;
      const end = hx - Math.abs(lx);
      [nx, ny, nz] = end < side ? [Math.sign(lx) || 1, 0, 0] : d > 1e-6 ? [0, ly / d, lz / d] : [0, 1, 0];
      depth = Math.min(side, end) + r;
    }
  } else if (shape === 'box') {
    if (!out(Math.max(-hx, Math.min(hx, lx)), Math.max(-hy, Math.min(hy, ly)), Math.max(-hz, Math.min(hz, lz)))) return false;
    if (depth < 0) {
      const ax = hx - Math.abs(lx);
      const ay = hy - Math.abs(ly);
      const az = hz - Math.abs(lz);
      if (ay <= ax && ay <= az) [nx, ny, nz, depth] = [0, Math.sign(ly) || 1, 0, ay + r];
      else if (ax <= az) [nx, ny, nz, depth] = [Math.sign(lx) || 1, 0, 0, ax + r];
      else [nx, ny, nz, depth] = [0, 0, Math.sign(lz) || 1, az + r];
    }
  } else {
    // Inside every face: out through the nearest. Outside: step onto the faces it's past until it's on the shape.
    const f = planes(shape, new Vector3(hx, hy, hz));
    let worst = -Infinity;
    let wi = 0;
    f.forEach(([a, b, c, d], i) => {
      const s = a * lx + b * ly + c * lz - d;
      if (s > worst) {
        worst = s;
        wi = i;
      }
    });
    if (worst >= r) return false;
    if (worst <= 0) {
      [nx, ny, nz] = f[wi];
      depth = r - worst;
    } else {
      let [cx, cy, cz] = [lx, ly, lz];
      const fix = f.map(() => [0, 0, 0]);
      for (let k = 0; k < 14; k++)
        f.forEach(([a, b, c, d], i) => {
          const [px, py, pz] = [cx + fix[i][0], cy + fix[i][1], cz + fix[i][2]];
          const s = Math.max(0, a * px + b * py + c * pz - d);
          cx = px - a * s;
          cy = py - b * s;
          cz = pz - c * s;
          fix[i] = [px - cx, py - cy, pz - cz];
        });
      if (!out(cx, cy, cz)) return false;
      if (depth < 0) {
        [nx, ny, nz] = f[wi];
        depth = r;
      }
    }
  }
  push.x = m.a * nx + m.b * ny + m.c * nz;
  push.y = m.d * nx + m.e * ny + m.f * nz;
  push.z = m.g * nx + m.h * ny + m.i * nz;
  push.depth = depth;
  return true;
}

/** Do two boxes overlap (or come within `gap`)? */
export function boxesMeet(a: CFrame, ah: Vector3, b: CFrame, bh: Vector3, gap = 0): boolean {
  const A = [a.right, a.up, a.look];
  const B = [b.right, b.up, b.look];
  const ea = [ah.x + gap, ah.y + gap, ah.z + gap];
  const eb = [bh.x, bh.y, bh.z];
  const T = new Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const R: number[][] = [];
  const Q: number[][] = [];
  for (let i = 0; i < 3; i++) {
    R.push([A[i].dot(B[0]), A[i].dot(B[1]), A[i].dot(B[2])]);
    Q.push(R[i].map((v) => Math.abs(v) + 1e-6));
  }
  const t = [T.dot(A[0]), T.dot(A[1]), T.dot(A[2])];
  for (let i = 0; i < 3; i++) if (Math.abs(t[i]) > ea[i] + eb[0] * Q[i][0] + eb[1] * Q[i][1] + eb[2] * Q[i][2]) return false;
  for (let j = 0; j < 3; j++) if (Math.abs(t[0] * R[0][j] + t[1] * R[1][j] + t[2] * R[2][j]) > ea[0] * Q[0][j] + ea[1] * Q[1][j] + ea[2] * Q[2][j] + eb[j]) return false;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const i1 = (i + 1) % 3;
      const i2 = (i + 2) % 3;
      const j1 = (j + 1) % 3;
      const j2 = (j + 2) % 3;
      if (Math.abs(t[i2] * R[i1][j] - t[i1] * R[i2][j]) > ea[i1] * Q[i2][j] + ea[i2] * Q[i1][j] + eb[j1] * Q[i][j2] + eb[j2] * Q[i][j1]) return false;
    }
  return true;
}

/** Do two parts touch? */
export function partsMeet(a: Part, b: Part, gap = 0.05): boolean {
  if (a.min[0] - gap > b.max[0] || a.max[0] + gap < b.min[0] || a.min[1] - gap > b.max[1] || a.max[1] + gap < b.min[1] || a.min[2] - gap > b.max[2] || a.max[2] + gap < b.min[2]) return false;
  if (shapeOf(a) === 'ball') return ballIn(b, a.cf.x, a.cf.y, a.cf.z, Math.min(a.size.x, a.size.y, a.size.z) / 2 + gap);
  if (shapeOf(b) === 'ball') return ballIn(a, b.cf.x, b.cf.y, b.cf.z, Math.min(b.size.x, b.size.y, b.size.z) / 2 + gap);
  return boxesMeet(a.cf, a.size.scale(0.5), b.cf, b.size.scale(0.5), gap);
}

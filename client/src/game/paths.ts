// PathfindingService: finds a way over the ground between two points, a grid of squares at a time.

import { optNum } from '@shared/luau/lualib';
import { LuaTable } from '@shared/luau/value';
import { enumItem, v3, Vector3, waypoint } from './datatypes';
import type { Game } from './game';
import { Instance, type Part } from './instance';
import { methods, prop } from './reflect';
import { later } from './services';

interface Agent {
  radius: number;
  height: number;
  jump: boolean;
  gap: number;
}
interface Node {
  i: number;
  j: number;
  y: number;
  g: number;
  f: number;
  from: Node | null;
  jump: boolean;
  done: boolean;
}
const CELL = 2;
const STEP = 2.2;
const LEAP = 7;
const LIMIT = 9000;

/** The ground under a point: the nearest floor below `from` with room to stand on. */
function floor(g: Game, x: number, z: number, from: number, a: Agent, skip: (p: Part) => boolean): number | undefined {
  const w = g.m.world.space;
  let y = from;
  for (let n = 0; n < 6; n++) {
    const h = w.ray(new Vector3(x, y, z), new Vector3(0, -60, 0), (p) => p.p.CanCollide !== false && !skip(p));
    if (!h) return undefined;
    const up = w.ray(new Vector3(x, h.y + 0.1, z), new Vector3(0, a.height - 0.2, 0), (p) => p.p.CanCollide !== false && !skip(p));
    if (!up && h.ny > 0.5) return h.y;
    y = h.y - 0.2;
  }
  return undefined;
}
/** Nothing in the way at body height between two standing places. */
function open(g: Game, a: Vector3, b: Vector3, ag: Agent, skip: (p: Part) => boolean): boolean {
  const s = g.m.world.space;
  const d = b.sub(a);
  const n = new Vector3(-d.z, 0, d.x).unit().scale(ag.radius * 0.8);
  const base = Math.max(a.y, b.y);
  for (const side of [-1, 0, 1])
    for (const h of [STEP + 0.2, ag.height * 0.85]) {
      const o = new Vector3(a.x + n.x * side, base + h, a.z + n.z * side);
      if (s.ray(o, new Vector3(d.x, 0, d.z), (p) => p.p.CanCollide !== false && !skip(p))) return false;
    }
  return true;
}

export function findPath(g: Game, from: Vector3, to: Vector3, a: Agent): { at: Vector3; jump: boolean }[] | undefined {
  // Characters aren't walls.
  const skip = (p: Part) => !!p.limb;
  const y0 = floor(g, from.x, from.z, from.y + 1, a, skip);
  const y1 = floor(g, to.x, to.z, to.y + 2, a, skip);
  if (y0 === undefined || y1 === undefined) return undefined;
  const goal = [Math.round((to.x - from.x) / CELL), Math.round((to.z - from.z) / CELL)];
  const key = (i: number, j: number, y: number) => `${i},${j},${Math.round(y / 3)}`;
  const at = (n: { i: number; j: number; y: number }) => new Vector3(from.x + n.i * CELL, n.y, from.z + n.j * CELL);
  const h = (i: number, j: number) => {
    const [x, z] = [Math.abs(i - goal[0]), Math.abs(j - goal[1])];
    return Math.max(x, z) + 0.414 * Math.min(x, z);
  };
  const start: Node = { i: 0, j: 0, y: y0, g: 0, f: h(0, 0), from: null, jump: false, done: false };
  const all = new Map<string, Node>([[key(0, 0, y0), start]]);
  const heap: Node[] = [start];
  const push = (n: Node) => {
    let c = heap.push(n) - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p].f <= heap[c].f) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const l = heap.pop()!;
    if (heap.length) {
      heap[0] = l;
      for (let c = 0; ; ) {
        let m = c * 2 + 1;
        if (m >= heap.length) break;
        if (m + 1 < heap.length && heap[m + 1].f < heap[m].f) m++;
        if (heap[c].f <= heap[m].f) break;
        [heap[c], heap[m]] = [heap[m], heap[c]];
        c = m;
      }
    }
    return top;
  };
  let end: Node | undefined;
  let n = 0;
  while (heap.length && n < LIMIT) {
    const c = pop();
    if (c.done) continue;
    c.done = true;
    n++;
    if (c.i === goal[0] && c.j === goal[1] && Math.abs(c.y - y1) < 4) {
      end = c;
      break;
    }
    const here = at(c);
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const [i, j] = [c.i + di, c.j + dj];
        const y = floor(g, from.x + i * CELL, from.z + j * CELL, c.y + (a.jump ? LEAP : STEP) + 0.3, a, skip);
        if (y === undefined || c.y - y > 12) continue;
        const jump = y - c.y > STEP;
        const p = new Vector3(here.x + di * CELL, y, here.z + dj * CELL);
        if (!open(g, here, p, a, skip)) continue;
        const cost = c.g + (di && dj ? 1.414 : 1) * (jump ? 2 : 1);
        const k = key(i, j, y);
        const old = all.get(k);
        if (old && old.g <= cost) continue;
        const nn: Node = { i, j, y, g: cost, f: cost + h(i, j) * 1.05, from: c, jump, done: false };
        all.set(k, nn);
        push(nn);
      }
  }
  if (!end) return undefined;
  const row: Node[] = [];
  for (let c: Node | null = end; c; c = c.from) row.unshift(c);
  // Straight where nothing's in the way.
  const pts = row.map((r) => ({ at: at(r), jump: r.jump }));
  pts[pts.length - 1].at = new Vector3(to.x, y1, to.z);
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let k = Math.min(pts.length - 1, i + 12);
    while (k > i + 1 && !(pts.slice(i + 1, k + 1).every((p) => !p.jump && Math.abs(p.at.y - pts[i].at.y) < 0.6) && open(g, pts[i].at, pts[k].at, a, skip) && solid(g, pts[i].at, pts[k].at, a, skip))) k--;
    const d = pts[k].at.sub(pts[i].at);
    const parts = Math.max(1, Math.floor(d.mag / a.gap));
    for (let q = 1; q < parts; q++) out.push({ at: pts[i].at.add(d.scale(q / parts)), jump: false });
    out.push(pts[k]);
    i = k;
  }
  return out;
}
/** Ground all the way along a straight line. */
function solid(g: Game, a: Vector3, b: Vector3, ag: Agent, skip: (p: Part) => boolean) {
  const d = b.sub(a);
  const n = Math.ceil(d.mag / CELL);
  for (let i = 1; i < n; i++) {
    const p = a.add(d.scale(i / n));
    const y = floor(g, p.x, p.z, p.y + STEP, ag, skip);
    if (y === undefined || Math.abs(y - p.y) > 0.8) return false;
  }
  return true;
}

prop('Path', 'Status', { get: (p) => enumItem('PathStatus', (p.x?.status as string) ?? 'NoPath') });
const agent = (t: unknown): Agent => {
  const s = (k: string, d: number) => (t instanceof LuaTable ? optNum(t.getStr(k), d, 1, 'CreatePath') : d);
  return { radius: s('AgentRadius', 2), height: s('AgentHeight', 5), jump: !(t instanceof LuaTable) || t.getStr('AgentCanJump') !== false, gap: Math.min(1e6, Math.max(1, s('WaypointSpacing', 4))) };
};
const solve = (p: Instance, a: unknown, b: unknown) => {
  const [from, to] = [v3(a, 1, 'ComputeAsync'), v3(b, 2, 'ComputeAsync')];
  return later(p.g, 1 / 60, () => {
    const r = findPath(p.g, from, to, p.x.agent as Agent);
    p.x.status = r ? 'Success' : 'NoPath';
    p.x.points = r ?? [];
    p.changed('Status');
    return [];
  });
};
methods('PathfindingService', {
  CreatePath: (s, t) => {
    const p = s.g.make('Path');
    p.x = { agent: agent(t), points: [], status: 'NoPath' };
    return p;
  },
  FindPathAsync: (s, a, b) => {
    const p = s.g.make('Path');
    p.x = { agent: agent(undefined), points: [], status: 'NoPath' };
    const [from, to] = [v3(a, 1, 'FindPathAsync'), v3(b, 2, 'FindPathAsync')];
    return later(s.g, 1 / 60, () => {
      const r = findPath(s.g, from, to, p.x.agent as Agent);
      p.x.status = r ? 'Success' : 'NoPath';
      p.x.points = r ?? [];
      return [p];
    });
  },
});
methods('Path', {
  ComputeAsync: solve,
  GetWaypoints: (p) => LuaTable.from((p.x.points as { at: Vector3; jump: boolean }[]).map((w) => waypoint(w.at, w.jump ? 'Jump' : 'Walk'))),
  CheckOcclusionAsync: () => -1,
});

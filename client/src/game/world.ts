// The 3D world as scripts see it: parts and what's joined to them, models, attachments, the
// camera, and questions like "what does this ray hit?".

import { num, optNum, str } from '@shared/luau/lualib';
import { LuaError, LuaTable } from '@shared/luau/value';
import { BrickColor, CFrame, cf, Color3, EnumItem, enumItem, fromDegrees, ray, Rec, toDegrees, v3, Vector2, Vector3, normalOf } from './datatypes';
import { addModule, type Game } from './game';
import { inst, Instance, Part, same } from './instance';
import { hooks, methods, prop } from './reflect';
import { ballIn, boxesMeet, type Hit, partsMeet, push, Space } from './space';

declare module './game' {
  interface Modules {
    world: World;
    camera: Instance;
  }
}

/** Parts joined by welds: they move as one. */
export class Assembly {
  anchored = false;
  /** Where each part sits, seen from the root. */
  rel: CFrame[] = [];
  /** How each part hangs on one before it: [which, the joint, is it the joint's second part?]. */
  via: ([number, Instance, boolean] | null)[] = [null];
  /** Who moves it: a character's controller (humanoid.ts) or the physics (physics.ts). */
  driver: Driver | null = null;
  mass = 0;
  dead = false;
  constructor(
    public root: Part,
    readonly parts: Part[],
  ) {}
}
export interface Driver {
  /** A script put it somewhere else. */
  placed(): void;
  getVel(): Vector3;
  setVel(v: Vector3): void;
  getSpin(): Vector3;
  setSpin(v: Vector3): void;
  gone(): void;
}

const JOINTS = ['Weld', 'Motor6D', 'Motor', 'ManualWeld', 'Snap'];
const DENSITY: Record<string, number> = { Wood: 0.35, WoodPlanks: 0.35, Metal: 7.85, DiamondPlate: 7.85, CorrodedMetal: 7.85, Foil: 2.7, Concrete: 2.4, Brick: 1.92, Granite: 2.69, Marble: 2.56, Slate: 2.69, Glass: 2.4, Ice: 0.92, Fabric: 0.7, Grass: 0.9, Sand: 1.6, Neon: 0.7 };

export class World {
  readonly space = new Space();
  private joined = new Map<Part, Set<Instance>>();
  /** Parts whose group has to be worked out again before the next physics step. */
  readonly fresh = new Set<Part>();
  /** Which collision groups pass through each other: "a|b". */
  readonly ghosts = new Set<string>();
  constructor(readonly g: Game) {}

  // ---- moving things ---------------------------------------------------------------------------

  /** Put one part somewhere, on its own. */
  slide(p: Part, m: CFrame) {
    p.cf = m;
    if (p.zone === this.g.workspace) {
      this.space.update(p);
      if (p.p.Anchored && this.g.m.phys.loose.size) this.nudge(p);
    }
    if (p.zone) this.g.slid.add(p);
  }
  /** A script moved a part: what's welded to it comes along. */
  place(p: Part, m: CFrame) {
    const old = p.cf;
    if (same(old, m)) return;
    const a = this.asm(p);
    if (a && a.parts.length > 1) {
      const by = m.mul(old.inverse());
      const list = a.anchored ? this.loose(p) : a.parts;
      for (const q of list) if (q !== p) this.slide(q, by.mul(q.cf).clean());
    }
    this.slide(p, m);
    a?.driver?.placed();
    if (p.sigs || p.limb) this.told(p);
  }
  private nudge(p: Part) {
    this.g.m.phys.nudged.push([...p.min, ...p.max]);
  }
  told(p: Part) {
    p.changed('CFrame');
    p.changed('Position');
    p.changed('Orientation');
  }
  /** Unanchored parts that hang on this one. */
  private loose(p: Part): Part[] {
    const out = [p];
    for (let i = 0; i < out.length; i++)
      for (const j of this.joined.get(out[i]) ?? []) {
        const o = this.other(j, out[i]);
        if (o && !o.p.Anchored && !out.includes(o)) out.push(o);
      }
    return out;
  }
  /** Put a whole assembly where its root is. */
  pose(a: Assembly, root: CFrame) {
    for (let i = 0; i < a.parts.length; i++) this.slide(a.parts[i], i === 0 ? root : root.mul(a.rel[i]));
  }

  // ---- joints ----------------------------------------------------------------------------------

  private other(j: Instance, p: Part): Part | undefined {
    const [a, b] = this.ends(j);
    return a === p ? b : a;
  }
  ends(j: Instance): [Part | undefined, Part | undefined] {
    if (j.cls.name === 'RigidConstraint') {
      const at = (n: string) => (j.p[n] as Instance | undefined)?.parent;
      const [a, b] = [at('Attachment0'), at('Attachment1')];
      return [a instanceof Part ? a : undefined, b instanceof Part ? b : undefined];
    }
    const [a, b] = [j.p.Part0, j.p.Part1];
    return [a instanceof Part ? a : undefined, b instanceof Part ? b : undefined];
  }
  /** Where the second part sits, seen from the first. */
  private offset(j: Instance): CFrame {
    switch (j.cls.name) {
      case 'WeldConstraint': return (j.x?.rel as CFrame) ?? CFrame.identity;
      case 'RigidConstraint': return ((j.p.Attachment0 as Instance).get('CFrame') as CFrame).mul(((j.p.Attachment1 as Instance).get('CFrame') as CFrame).inverse());
      default: {
        const t = j.p.Transform as CFrame | undefined;
        const c0 = j.get('C0') as CFrame;
        return (t ? c0.mul(t) : c0).mul((j.get('C1') as CFrame).inverse());
      }
    }
  }
  /** Joints with a part that isn't in the world (yet). */
  private pending = new Set<Instance>();
  private retry = false;
  /** Take a joint apart. */
  unjoin(j: Instance) {
    this.pending.delete(j);
    const was = j.x?.ends as [Part, Part] | undefined;
    if (!was) return;
    j.x.ends = undefined;
    j.x.rel = undefined;
    for (const p of was) {
      this.joined.get(p)?.delete(j);
      this.stale(p);
    }
  }
  /** A joint appeared or changed. */
  joint(j: Instance) {
    this.unjoin(j);
    if (j.destroyed) return;
    this.pending.add(j);
    this.retry = true;
  }
  /** A part left the world. */
  drop(p: Part) {
    for (const j of this.jointsOf(p)) {
      this.unjoin(j);
      this.pending.add(j);
    }
    this.joined.delete(p);
    this.stale(p);
    if (this.g.m.phys.loose.size) this.nudge(p);
    this.space.remove(p);
    this.fresh.delete(p);
    p.asm = null;
  }
  arrive(p: Part) {
    this.space.add(p);
    if (!p.p.Anchored) this.fresh.add(p);
    if (this.pending.size) this.retry = true;
  }
  /** Join what can be joined now. */
  join() {
    if (!this.retry) return;
    this.retry = false;
    for (const j of [...this.pending]) if (this.tryJoin(j)) this.pending.delete(j);
  }
  private tryJoin(j: Instance): boolean {
    const [a, b] = this.ends(j);
    const ws = this.g.workspace;
    if (!a || !b || a === b || !j.zone || a.zone !== ws || b.zone !== ws) return false;
    if (j.cls.prop('Enabled') && !j.get('Enabled')) return false;
    (j.x ??= {}).ends = [a, b];
    if (j.cls.name === 'WeldConstraint' && !j.x.rel) j.x.rel = a.cf.toObject(b.cf);
    for (const p of [a, b]) {
      let s = this.joined.get(p);
      if (!s) this.joined.set(p, (s = new Set()));
      s.add(j);
      this.stale(p);
    }
    return true;
  }
  jointsOf(p: Part): Instance[] {
    return [...(this.joined.get(p) ?? [])];
  }
  /** Only this part moved: its glue takes the new distance. */
  reglue(p: Part) {
    for (const j of this.joined.get(p) ?? [])
      if (j.cls.name === 'WeldConstraint') {
        const [a, b] = this.ends(j);
        if (a && b) j.x.rel = a.cf.toObject(b.cf);
      }
    this.stale(p);
  }
  stale(p: Part) {
    const a = p.asm as Assembly | null;
    if (a) {
      a.dead = true;
      a.driver?.gone();
      for (const q of a.parts) {
        if (q.asm === a) q.asm = null;
        if (q.zone === this.g.workspace) this.fresh.add(q);
      }
    }
    if (p.zone === this.g.workspace) this.fresh.add(p);
  }

  /** The group a part moves with. Worked out when it's needed. */
  asm(p: Part): Assembly | null {
    this.join();
    if (p.asm) return p.asm as Assembly;
    if (p.zone !== this.g.workspace) return null;
    if (p.p.Anchored && !this.joined.get(p)?.size) return null;
    // Everything it's joined to, in any way.
    const all = [p];
    const seen = new Set(all);
    for (let i = 0; i < all.length; i++)
      for (const j of this.joined.get(all[i]) ?? []) {
        const o = this.other(j, all[i]);
        if (o && !seen.has(o)) {
          seen.add(o);
          all.push(o);
        }
      }
    let root = all[0];
    const rank = (q: Part) => (q.p.Anchored ? 1e12 : 0) + (q.name === 'HumanoidRootPart' && !(q.limb?.p.Sit === true) ? 1e9 : 0) + (Number(q.p.RootPriority) || 0) * 1e6 + (q.limb ? 0 : this.mass(q));
    for (const q of all) if (rank(q) > rank(root)) root = q;
    // From the root outwards, so welds put each part in its place.
    const order = [root];
    const placed = new Set(order);
    const a = new Assembly(root, order);
    for (let i = 0; i < order.length; i++) {
      const from = order[i];
      for (const j of this.joined.get(from) ?? []) {
        const o = this.other(j, from);
        if (!o || placed.has(o)) continue;
        placed.add(o);
        order.push(o);
        a.via.push([i, j, this.ends(j)[0] === from]);
      }
    }
    this.settle(a);
    a.anchored = order.some((q) => q.p.Anchored === true);
    a.mass = order.reduce((s, q) => s + (q.p.Massless && q !== root ? 0 : this.mass(q)), 0);
    for (const q of order) q.asm = a;
    return a;
  }

  /** Work out where each part of a group sits, and put it there. */
  private settle(a: Assembly) {
    const inv = a.root.cf.inverse();
    a.rel[0] = CFrame.identity;
    for (let i = 1; i < a.parts.length; i++) {
      const p = a.parts[i];
      const [k, j, second] = a.via[i]!;
      if (p.p.Anchored) {
        a.rel[i] = inv.mul(p.cf);
        continue;
      }
      const off = this.offset(j);
      a.rel[i] = a.rel[k].mul(second ? off : off.inverse());
      const m = a.root.cf.mul(a.rel[i]);
      if (!close(m, p.cf)) this.slide(p, m);
    }
  }
  /** A joint's angle changed (an animation): move what hangs on it. */
  bend(j: Instance) {
    const a = (j.x?.ends as [Part, Part] | undefined)?.[0].asm as Assembly | null | undefined;
    if (!a || a.dead || (a.driver && a.root.name !== 'HumanoidRootPart')) return void (j.zone && this.joint(j));
    this.settle(a);
  }

  mass(p: Part): number {
    const c = p.p.CustomPhysicalProperties;
    const d = c instanceof Rec ? (c.f.Density as number) : (DENSITY[(p.p.Material as EnumItem | undefined)?.name ?? 'Plastic'] ?? 0.7);
    const s = p.size;
    const shape = (p.p.Shape as EnumItem | undefined)?.name;
    const v = s.x * s.y * s.z * (shape === 'Ball' ? Math.PI / 6 : shape === 'Cylinder' ? Math.PI / 4 : p.cls.name === 'WedgePart' ? 0.5 : p.cls.name === 'CornerWedgePart' ? 1 / 3 : 1);
    return Math.max(0.001, v * d);
  }
  vel(p: Part): Vector3 {
    const a = this.asm(p);
    return a?.driver ? a.driver.getVel() : p.vel;
  }
  setVel(p: Part, v: Vector3) {
    p.vel = v;
    const a = this.asm(p);
    if (a) {
      if (!a.anchored) for (const q of a.parts) q.vel = v;
      a.driver?.setVel(v);
    }
  }
  spin(p: Part): Vector3 {
    const a = this.asm(p);
    return a?.driver ? a.driver.getSpin() : p.spin;
  }
  setSpin(p: Part, v: Vector3) {
    p.spin = v;
    const a = this.asm(p);
    if (a) {
      if (!a.anchored) for (const q of a.parts) q.spin = v;
      a.driver?.setSpin(v);
    }
  }
  /** Do these two bump into each other? */
  solid(a: Part, b: Part): boolean {
    if (a.p.CanCollide === false || b.p.CanCollide === false) return false;
    return !this.ghosts.size || !this.passes(a, b);
  }
  /** Does this stop a character (whichever of its limbs collide)? */
  blocks(root: Part, b: Part): boolean {
    return b.p.CanCollide !== false && (!this.ghosts.size || !this.passes(root, b));
  }
  private passes(a: Part, b: Part) {
    const [x, y] = [String(a.p.CollisionGroup ?? 'Default'), String(b.p.CollisionGroup ?? 'Default')];
    return this.ghosts.has(`${x}|${y}`);
  }

  // ---- questions -------------------------------------------------------------------------------

  /** Which parts a query looks at, from RaycastParams or OverlapParams. */
  filter(params: unknown): (p: Part) => boolean {
    if (!(params instanceof Rec)) return (p) => p.p.CanQuery !== false;
    const f = params.f;
    const list = f.FilterDescendantsInstances as LuaTable;
    const set = new Set((list?.arr ?? []).filter((x) => x instanceof Instance));
    const include = (f.FilterType as EnumItem).name === 'Include' || (f.FilterType as EnumItem).name === 'Whitelist';
    const solidOnly = f.RespectCanCollide === true;
    return (p) => {
      if (p.p.CanQuery === false || (solidOnly && p.p.CanCollide === false)) return false;
      if (!set.size) return !include;
      for (let i: Instance | null = p; i; i = i.parent) if (set.has(i)) return include;
      return !include;
    };
  }
  ray(o: Vector3, d: Vector3, params?: unknown): Hit | undefined {
    return this.space.ray(o, d, this.filter(params));
  }
  /** A ball (or a box) sent along a line: where it first touches something. */
  sweep(o: CFrame, half: Vector3 | number, d: Vector3, params: unknown): { part: Part; dist: number; at: Vector3; normal: Vector3 } | undefined {
    const ok = this.filter(params);
    const r = typeof half === 'number' ? half : half.mag;
    const e = d;
    const x = [Math.min(o.x, o.x + e.x) - r, Math.min(o.y, o.y + e.y) - r, Math.min(o.z, o.z + e.z) - r, Math.max(o.x, o.x + e.x) + r, Math.max(o.y, o.y + e.y) + r, Math.max(o.z, o.z + e.z) + r];
    const near = this.space.near(x[0], x[1], x[2], x[3], x[4], x[5]).filter(ok);
    const meets = (p: Part, t: number) => {
      const c = o.shift(d.scale(t));
      return typeof half === 'number' ? ballIn(p, c.x, c.y, c.z, half) : boxesMeet(c, half, p.cf, p.size.scale(0.5));
    };
    const steps = Math.min(400, Math.max(8, Math.ceil(d.mag / Math.max(0.25, r / 2))));
    // Parts it already overlaps at the start don't count.
    const list = near.filter((p) => !meets(p, 0));
    for (let i = 1; i <= steps; i++) {
      const hit = list.find((p) => meets(p, i / steps));
      if (!hit) continue;
      let [a, b] = [(i - 1) / steps, i / steps];
      for (let k = 0; k < 12; k++) {
        const m = (a + b) / 2;
        if (meets(hit, m)) b = m;
        else a = m;
      }
      const c = o.pos.add(d.scale(b));
      let n = d.unit().scale(-1);
      let at = c;
      if (ballIn(hit, c.x, c.y, c.z, typeof half === 'number' ? half + 0.01 : r)) {
        n = new Vector3(push.x, push.y, push.z);
        at = c.sub(n.scale((typeof half === 'number' ? half : r) - push.depth));
      }
      return { part: hit, dist: d.mag * a, at, normal: n };
    }
    return undefined;
  }
  inBox(m: CFrame, size: Vector3, params?: unknown): Part[] {
    const h = size.scale(0.5);
    const [ex, ey, ez] = [Math.abs(m.a) * h.x + Math.abs(m.b) * h.y + Math.abs(m.c) * h.z, Math.abs(m.d) * h.x + Math.abs(m.e) * h.y + Math.abs(m.f) * h.z, Math.abs(m.g) * h.x + Math.abs(m.h) * h.y + Math.abs(m.i) * h.z];
    const ok = this.filter(params);
    return this.cap(this.space.near(m.x - ex, m.y - ey, m.z - ez, m.x + ex, m.y + ey, m.z + ez).filter((p) => ok(p) && boxesMeet(m, h, p.cf, p.size.scale(0.5))), params);
  }
  inBall(c: Vector3, r: number, params?: unknown): Part[] {
    const ok = this.filter(params);
    return this.cap(this.space.near(c.x - r, c.y - r, c.z - r, c.x + r, c.y + r, c.z + r).filter((p) => ok(p) && ballIn(p, c.x, c.y, c.z, r)), params);
  }
  private cap(l: Part[], params: unknown) {
    const n = params instanceof Rec ? (params.f.MaxParts as number) : 0;
    return n > 0 ? l.slice(0, n) : l;
  }
  touching(p: Part): Part[] {
    const a = this.asm(p);
    return this.space.near(p.min[0] - 0.05, p.min[1] - 0.05, p.min[2] - 0.05, p.max[0] + 0.05, p.max[1] + 0.05, p.max[2] + 0.05).filter((q) => q !== p && (!a || q.asm !== a) && partsMeet(p, q));
  }

  // ---- models ----------------------------------------------------------------------------------

  partsIn(i: Instance): Part[] {
    const out: Part[] = [];
    for (const d of i.below()) if (d instanceof Part) out.push(d);
    return out;
  }
  bounds(parts: Part[], facing: CFrame): { cf: CFrame; size: Vector3 } {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const rot = facing.rot();
    for (const p of parts) {
      const m = rot.toObject(p.cf);
      const h = p.size.scale(0.5);
      const e = [Math.abs(m.a) * h.x + Math.abs(m.b) * h.y + Math.abs(m.c) * h.z, Math.abs(m.d) * h.x + Math.abs(m.e) * h.y + Math.abs(m.f) * h.z, Math.abs(m.g) * h.x + Math.abs(m.h) * h.y + Math.abs(m.i) * h.z];
      [m.x, m.y, m.z].forEach((c, i) => {
        lo[i] = Math.min(lo[i], c - e[i]);
        hi[i] = Math.max(hi[i], c + e[i]);
      });
    }
    if (!parts.length) return { cf: facing, size: Vector3.zero };
    return { cf: rot.mul(CFrame.at((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2)), size: new Vector3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
  }
  pivot(i: Instance): CFrame {
    if (i instanceof Part) return i.p.PivotOffset ? i.cf.mul(i.p.PivotOffset as CFrame) : i.cf;
    if (i.cls.name === 'Camera') return i.get('CFrame') as CFrame;
    const pp = i.p.PrimaryPart;
    if (pp instanceof Part) return this.pivot(pp);
    if (i.p.WorldPivot) return i.p.WorldPivot as CFrame;
    const parts = this.partsIn(i);
    return parts.length ? CFrame.of(this.bounds(parts, CFrame.identity).cf.pos) : CFrame.identity;
  }
  pivotTo(i: Instance, to: CFrame) {
    if (i instanceof Part) return this.place(i, i.p.PivotOffset ? to.mul((i.p.PivotOffset as CFrame).inverse()) : to);
    if (i.cls.name === 'Camera') return i.set('CFrame', to);
    const by = to.mul(this.pivot(i).inverse());
    const parts = this.partsIn(i);
    const groups = new Set<Assembly>();
    for (const p of parts) {
      const a = this.asm(p);
      if (a && a.parts.length > 1) groups.add(a);
    }
    for (const p of parts) {
      this.slide(p, by.mul(p.cf).clean());
      if (p.sigs) this.told(p);
    }
    // What's welded to the model from outside comes along.
    const mine = new Set(parts);
    for (const a of groups) {
      if (!a.anchored && mine.has(a.root)) this.pose(a, a.root.cf);
      a.driver?.placed();
    }
    for (const p of parts) if ((p.asm as Assembly | null)?.driver && !groups.has(p.asm as Assembly)) (p.asm as Assembly).driver!.placed();
    if (!(i.p.PrimaryPart instanceof Part)) i.p.WorldPivot = to;
  }
  scale(m: Instance, k: number) {
    const c = this.pivot(m);
    for (const d of [...m.below()]) {
      if (d instanceof Part) {
        const rel = c.toObject(d.cf);
        d.size = d.size.scale(k);
        this.slide(d, c.mul(rel.withPos(rel.x * k, rel.y * k, rel.z * k)));
        this.g.dirty(d, 'Size');
        this.stale(d);
        for (const j of this.joined.get(d) ?? []) if (j.x?.rel) j.x.rel = undefined;
      } else if (d.isA('Attachment')) {
        const a = d.get('CFrame') as CFrame;
        d.p.CFrame = a.withPos(a.x * k, a.y * k, a.z * k);
        this.g.dirty(d, 'CFrame');
      } else if (JOINTS.includes(d.cls.name))
        for (const n of ['C0', 'C1']) {
          const a = d.get(n) as CFrame;
          d.p[n] = a.withPos(a.x * k, a.y * k, a.z * k);
        }
    }
    for (const d of m.below()) if (d.cls.name === 'WeldConstraint') this.joint(d);
  }
}
const close = (a: CFrame, b: CFrame) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) < 1e-4 && Math.abs(a.a - b.a) + Math.abs(a.e - b.e) + Math.abs(a.i - b.i) + Math.abs(a.b - b.b) + Math.abs(a.f - b.f) < 1e-4;

addModule((g) => {
  g.m.world = new World(g);
});
const world = (i: Instance) => i.g.m.world;

// ---- BasePart ------------------------------------------------------------------------------------

hooks('BasePart', {
  enter: (i, zone) => zone === i.g.workspace && world(i).arrive(i as Part),
  leave: (i, zone) => zone === i.g.workspace && world(i).drop(i as Part),
});
const P = <T>(f: (p: Part, v: T) => boolean | void) => f as (i: Instance, v: any) => boolean | void;
prop('BasePart', 'CFrame', {
  get: (i) => (i as Part).cf,
  set: P<CFrame>((p, v) => {
    world(p).place(p, v);
    return false;
  }),
});
/** Position and Orientation move this part alone. */
const alone = (p: Part, m: CFrame) => {
  const w = world(p);
  const a = w.asm(p);
  if (a?.driver && a.parts.length > 1 && !w.jointsOf(p).every((j) => j.cls.name === 'WeldConstraint')) w.place(p, m);
  else {
    w.slide(p, m);
    if (a && a.parts.length > 1) w.reglue(p);
    else a?.driver?.placed();
    if (p.sigs) w.told(p);
  }
  return false;
};
prop('BasePart', 'Position', { get: (i) => (i as Part).cf.pos, set: P<Vector3>((p, v) => alone(p, p.cf.withPos(v.x, v.y, v.z))) });
for (const n of ['Orientation', 'Rotation'])
  prop('BasePart', n, {
    get: (i) => new Vector3(...toDegrees((i as Part).cf)),
    set: P<Vector3>((p, v) => alone(p, fromDegrees([v.x, v.y, v.z]).withPos(p.cf.x, p.cf.y, p.cf.z))),
  });
prop('BasePart', 'Size', {
  get: (i) => (i as Part).size,
  set: P<Vector3>((p, v) => {
    const c = (n: number) => Math.min(2048, Math.max(0.001, Number.isFinite(n) ? n : 0.001));
    const s = new Vector3(c(v.x), c(v.y), c(v.z));
    if (same(s, p.size)) return false;
    p.size = s;
    const w = world(p);
    w.space.update(p);
    if (!p.p.Anchored) w.stale(p);
  }),
});
prop('BasePart', 'Anchored', { after: (i) => world(i).stale(i as Part) });
prop('BasePart', 'CanCollide', {
  after: (i) => {
    if (i.zone !== i.g.workspace) return;
    if (i.p.Anchored) i.g.m.phys.nudged.push([...(i as Part).min, ...(i as Part).max]);
    else world(i).stale(i as Part);
  },
});
prop('Part', 'Shape', { after: (i) => world(i).stale(i as Part) });
for (const n of ['BrickColor', 'brickColor'])
  prop('BasePart', n, {
    get: (i) => BrickColor.nearest(i.get('Color') as Color3),
    set: (i, v: BrickColor) => {
      i.set('Color', v.color);
    },
  });
for (const n of ['AssemblyLinearVelocity', 'Velocity'])
  prop('BasePart', n, { type: 'v3', get: (i) => world(i).vel(i as Part), set: P<Vector3>((p, v) => world(p).setVel(p, v)) });
for (const n of ['AssemblyAngularVelocity', 'RotVelocity'])
  prop('BasePart', n, { type: 'v3', get: (i) => world(i).spin(i as Part), set: P<Vector3>((p, v) => world(p).setSpin(p, v)) });
prop('BasePart', 'Mass', { get: (i) => world(i).mass(i as Part) });
prop('BasePart', 'AssemblyMass', { get: (i) => world(i).asm(i as Part)?.mass ?? world(i).mass(i as Part) });
prop('BasePart', 'AssemblyRootPart', { get: (i) => world(i).asm(i as Part)?.root ?? i });
prop('BasePart', 'AssemblyCenterOfMass', { get: (i) => (world(i).asm(i as Part)?.root ?? (i as Part)).cf.pos });
prop('BasePart', 'CenterOfMass', { get: () => Vector3.zero });
prop('BasePart', 'ExtentsSize', { get: (i) => (i as Part).size });
prop('BasePart', 'ExtentsCFrame', { get: (i) => (i as Part).cf });

methods<Part>('BasePart', {
  GetMass: (p) => world(p).mass(p),
  GetVelocityAtPosition: (p, at) => {
    const w = world(p);
    return w.vel(p).add(w.spin(p).cross(v3(at, 1, 'GetVelocityAtPosition').sub(p.cf.pos)));
  },
  ApplyImpulse: (p, v) => {
    const w = world(p);
    const a = w.asm(p);
    if (a && !a.anchored) w.setVel(p, w.vel(p).add(v3(v, 1, 'ApplyImpulse').scale(1 / a.mass)));
    return [];
  },
  ApplyImpulseAtPosition: (p, v, at) => {
    const w = world(p);
    const a = w.asm(p);
    if (!a || a.anchored) return [];
    const j = v3(v, 1, 'ApplyImpulseAtPosition');
    w.setVel(p, w.vel(p).add(j.scale(1 / a.mass)));
    w.setSpin(p, w.spin(p).add(v3(at, 2, 'ApplyImpulseAtPosition').sub(p.cf.pos).cross(j).scale(6 / (a.mass * p.size.dot(p.size)))));
    return [];
  },
  ApplyAngularImpulse: (p, v) => {
    const w = world(p);
    const a = w.asm(p);
    if (a && !a.anchored) w.setSpin(p, w.spin(p).add(v3(v, 1, 'ApplyAngularImpulse').scale(12 / (a.mass * p.size.dot(p.size)))));
    return [];
  },
  AngularAccelerationToTorque: (_p, v) => v,
  GetTouchingParts: (p) => LuaTable.from(world(p).touching(p)),
  GetConnectedParts: (p) => LuaTable.from(world(p).asm(p)?.parts ?? [p]),
  GetJoints: (p) => LuaTable.from(world(p).jointsOf(p)),
  GetRootPart: (p) => world(p).asm(p)?.root ?? p,
  IsGrounded: (p) => world(p).asm(p)?.anchored ?? !!p.p.Anchored,
  SetNetworkOwner: (p) => {
    if (p.p.Anchored) throw new LuaError('Network Ownership API cannot be called on Anchored parts or parts welded to Anchored parts.');
    return [];
  },
  GetNetworkOwner: () => undefined,
  SetNetworkOwnershipAuto: () => [],
  GetNetworkOwnershipAuto: () => true,
  CanSetNetworkOwnership: (p) => !p.p.Anchored,
  CanCollideWith: (p, o) => world(p).solid(p, inst(o, 1, 'CanCollideWith') as Part),
  GetNoCollisionConstraints: () => new LuaTable(),
  GetClosestPointOnSurface: (p, at) => {
    const l = p.cf.pointToObject(v3(at, 1, 'GetClosestPointOnSurface'));
    const h = p.size.scale(0.5);
    return p.cf.point(new Vector3(Math.max(-h.x, Math.min(h.x, l.x)), Math.max(-h.y, Math.min(h.y, l.y)), Math.max(-h.z, Math.min(h.z, l.z))));
  },
  Resize: (p, face, by) => {
    const n = normalOf((face as EnumItem).name);
    const d = num(by, 2, 'Resize');
    p.set('Size', p.size.add(new Vector3(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)).scale(d)));
    world(p).place(p, p.cf.mul(CFrame.of(n.scale(d / 2))));
    return true;
  },
  BreakJoints: (p) => {
    for (const j of world(p).jointsOf(p)) j.destroy();
    return [];
  },
  MakeJoints: () => [],
});
methods('Explosion', {});

// ---- PVInstance, Model ------------------------------------------------------------------------------

methods('PVInstance', {
  GetPivot: (i) => world(i).pivot(i),
  PivotTo: (i, m) => (world(i).pivotTo(i, cf(m, 1, 'PivotTo')), []),
});
prop('Model', 'WorldPivot', { get: (i) => world(i).pivot(i), set: (i, v) => void (i.p.WorldPivot = v) });
prop('Model', 'PrimaryPart', {
  set: (i, v?: Instance) => {
    if (v && !(v instanceof Part && v.isUnder(i))) throw new LuaError('PrimaryPart must be a BasePart inside the Model');
    if (i.p.PrimaryPart === v) return false;
    i.p.PrimaryPart = v ?? null;
  },
  get: (i) => {
    const v = i.p.PrimaryPart;
    return v instanceof Part && v.isUnder(i) ? v : undefined;
  },
});
prop('Model', 'Scale', { get: (i) => (i.p.Scale as number) ?? 1, set: (i, v: number) => void (world(i).scale(i, v / ((i.p.Scale as number) ?? 1)), (i.p.Scale = v)) });
methods('Model', {
  GetBoundingBox: (m) => {
    const w = world(m);
    const b = w.bounds(w.partsIn(m), w.pivot(m));
    return [b.cf, b.size];
  },
  GetExtentsSize: (m) => {
    const w = world(m);
    return w.bounds(w.partsIn(m), w.pivot(m)).size;
  },
  GetModelSize: (m) => world(m).bounds(world(m).partsIn(m), CFrame.identity).size,
  GetModelCFrame: (m) => world(m).pivot(m),
  GetPrimaryPartCFrame: (m) => {
    if (!(m.get('PrimaryPart') instanceof Part)) throw new LuaError('Model:GetPrimaryPartCFrame() failed because no PrimaryPart has been set, or the PrimaryPart no longer exists. Please set Model.PrimaryPart before using this.');
    return (m.get('PrimaryPart') as Part).cf;
  },
  SetPrimaryPartCFrame: (m, c) => {
    const p = m.get('PrimaryPart') as Part | undefined;
    if (!p) throw new LuaError('Model:SetPrimaryPartCFrame() failed because no PrimaryPart has been set, or the PrimaryPart no longer exists. Please set Model.PrimaryPart before using this.');
    const w = world(m);
    w.pivotTo(m, cf(c, 1, 'SetPrimaryPartCFrame').mul(p.cf.toObject(w.pivot(p))));
    return [];
  },
  MoveTo: (m, at) => {
    const w = world(m);
    const p = m.get('PrimaryPart') as Part | undefined;
    const from = p ? p.cf.pos : w.pivot(m).pos;
    w.pivotTo(m, w.pivot(m).shift(v3(at, 1, 'MoveTo').sub(from)));
    return [];
  },
  TranslateBy: (m, by) => (world(m).pivotTo(m, world(m).pivot(m).shift(v3(by, 1, 'TranslateBy'))), []),
  ScaleTo: (m, k) => {
    const v = num(k, 1, 'ScaleTo');
    if (!(v > 0)) throw new LuaError('Scale must be greater than 0');
    m.set('Scale', v);
    return [];
  },
  GetScale: (m) => m.get('Scale'),
  BreakJoints: (m) => {
    const h = m.childOf('Humanoid');
    if (h) h.set('Health', 0);
    else for (const d of [...m.below()]) if (d.cls.is.has('JointInstance') || d.cls.name === 'WeldConstraint') d.destroy();
    return [];
  },
  MakeJoints: () => [],
});

// ---- joints ----------------------------------------------------------------------------------------

for (const c of ['JointInstance', 'WeldConstraint', 'RigidConstraint'])
  hooks(c, { enter: (i) => world(i).joint(i), leave: (i) => world(i).unjoin(i), end: (i) => world(i).unjoin(i) });
const rejoin = (i: Instance) => {
  if (i.zone) world(i).joint(i);
};
for (const [c, list] of Object.entries({ JointInstance: ['Part0', 'Part1', 'Enabled'], WeldConstraint: ['Part0', 'Part1', 'Enabled'], RigidConstraint: ['Attachment0', 'Attachment1', 'Enabled'] })) for (const n of list) prop(c, n, { after: rejoin });
prop('JointInstance', 'Active', { get: (i) => !!i.x?.ends });
prop('WeldConstraint', 'Active', { get: (i) => !!i.x?.ends });
for (const n of ['C0', 'C1']) prop('JointInstance', n, { after: (i) => world(i).bend(i) });
prop('Motor6D', 'Transform', { type: 'cf', after: (i) => world(i).bend(i) });

// ---- Attachment -------------------------------------------------------------------------------------

const anchor = (i: Instance): CFrame => {
  let m = i.get('CFrame') as CFrame;
  for (let a = i.parent; a; a = a.parent) {
    if (a instanceof Part) return a.cf.mul(m);
    if (a.isA('Attachment')) m = (a.get('CFrame') as CFrame).mul(m);
    else break;
  }
  return m;
};
export const worldOf = anchor;
const setLocal = (i: Instance, m: CFrame) => i.set('CFrame', m);
const base = (i: Instance) => (i.parent instanceof Part ? i.parent.cf : CFrame.identity);
prop('Attachment', 'Position', { get: (i) => (i.get('CFrame') as CFrame).pos, set: (i, v: Vector3) => setLocal(i, (i.get('CFrame') as CFrame).withPos(v.x, v.y, v.z)) });
for (const n of ['Orientation', 'Rotation'])
  prop('Attachment', n, {
    type: 'v3',
    get: (i) => new Vector3(...toDegrees(i.get('CFrame') as CFrame)),
    set: (i, v: Vector3) => {
      const c = i.get('CFrame') as CFrame;
      setLocal(i, fromDegrees([v.x, v.y, v.z]).withPos(c.x, c.y, c.z));
    },
  });
prop('Attachment', 'WorldCFrame', { get: anchor, set: (i, v: CFrame) => setLocal(i, base(i).toObject(v)) });
prop('Attachment', 'WorldPosition', { get: (i) => anchor(i).pos, set: (i, v: Vector3) => i.set('Position', base(i).pointToObject(v)) });
prop('Attachment', 'WorldOrientation', { get: (i) => new Vector3(...toDegrees(anchor(i))), set: (i, v: Vector3) => i.set('WorldCFrame', fromDegrees([v.x, v.y, v.z]).withPos(anchor(i).x, anchor(i).y, anchor(i).z)) });
prop('Attachment', 'Axis', { get: (i) => (i.get('CFrame') as CFrame).right });
prop('Attachment', 'SecondaryAxis', { get: (i) => (i.get('CFrame') as CFrame).up });
prop('Attachment', 'WorldAxis', { get: (i) => anchor(i).right });
prop('Attachment', 'WorldSecondaryAxis', { get: (i) => anchor(i).up });

// ---- Workspace --------------------------------------------------------------------------------------

const result = (part: Part, x: number, y: number, z: number, n: Vector3, dist: number) =>
  new Rec('RaycastResult', { Instance: part, Position: new Vector3(x, y, z), Normal: n, Material: part.get('Material'), Distance: dist }, (f) => `RaycastResult{${(f.Instance as Instance).name} @ ${String(f.Position)}; normal = ${String(f.Normal)}; material = ${(f.Material as EnumItem).name}}`);

const oldRay = (w: World, r: unknown, ok: (p: Part) => boolean) => {
  const f = (r as Rec).f;
  const o = f.Origin as Vector3;
  const d = f.Direction as Vector3;
  const h = w.space.ray(o, d, (p) => p.p.CanQuery !== false && ok(p));
  return h ? [h.part, new Vector3(h.x, h.y, h.z), new Vector3(h.nx, h.ny, h.nz), h.part.get('Material')] : [undefined, o.add(d), Vector3.zero, enumItem('Material', 'Air')];
};
const under = (list: unknown) => {
  const l = (list instanceof LuaTable ? list.arr : [list]).filter((x) => x instanceof Instance) as Instance[];
  return (p: Part) => l.some((i) => p === i || p.isUnder(i));
};
methods('WorldRoot', {
  Raycast: (i, o, d, params) => {
    const h = world(i).ray(v3(o, 1, 'Raycast'), v3(d, 2, 'Raycast'), params);
    return h && result(h.part, h.x, h.y, h.z, new Vector3(h.nx, h.ny, h.nz), h.dist);
  },
  Spherecast: (i, o, r, d, params) => {
    const h = world(i).sweep(CFrame.of(v3(o, 1, 'Spherecast')), num(r, 2, 'Spherecast'), v3(d, 3, 'Spherecast'), params);
    return h && result(h.part, h.at.x, h.at.y, h.at.z, h.normal, h.dist);
  },
  Blockcast: (i, c, s, d, params) => {
    const h = world(i).sweep(cf(c, 1, 'Blockcast'), v3(s, 2, 'Blockcast').scale(0.5), v3(d, 3, 'Blockcast'), params);
    return h && result(h.part, h.at.x, h.at.y, h.at.z, h.normal, h.dist);
  },
  Shapecast: (i, p, d, params) => {
    const q = inst(p, 1, 'Shapecast') as Part;
    const h = world(i).sweep(q.cf, q.size.scale(0.5), v3(d, 2, 'Shapecast'), params);
    return h && result(h.part, h.at.x, h.at.y, h.at.z, h.normal, h.dist);
  },
  GetPartBoundsInBox: (i, c, s, params) => LuaTable.from(world(i).inBox(cf(c, 1, 'GetPartBoundsInBox'), v3(s, 2, 'GetPartBoundsInBox'), params)),
  GetPartBoundsInRadius: (i, p, r, params) => LuaTable.from(world(i).inBall(v3(p, 1, 'GetPartBoundsInRadius'), num(r, 2, 'GetPartBoundsInRadius'), params)),
  GetPartsInPart: (i, p, params) => {
    const q = inst(p, 1, 'GetPartsInPart') as Part;
    const w = world(i);
    const ok = w.filter(params);
    Space.box(q);
    return LuaTable.from(w.space.near(q.min[0], q.min[1], q.min[2], q.max[0], q.max[1], q.max[2]).filter((o) => o !== q && ok(o) && partsMeet(q, o, 0)));
  },
  FindPartOnRay: (i, r, ignore) => oldRay(world(i), r, ignore instanceof Instance ? (p) => !under(ignore)(p) : () => true),
  FindPartOnRayWithIgnoreList: (i, r, l) => oldRay(world(i), r, (p) => !under(l)(p)),
  FindPartOnRayWithWhitelist: (i, r, l) => oldRay(world(i), r, under(l)),
  FindPartsInRegion3: (i, r, ignore, max) => LuaTable.from(world(i).inBox((r as Rec).f.CFrame as CFrame, (r as Rec).f.Size as Vector3).filter((p) => !(ignore instanceof Instance) || !under(ignore)(p)).slice(0, optNum(max, 20, 3, 'FindPartsInRegion3'))),
  FindPartsInRegion3WithIgnoreList: (i, r, l, max) => LuaTable.from(world(i).inBox((r as Rec).f.CFrame as CFrame, (r as Rec).f.Size as Vector3).filter((p) => !under(l)(p)).slice(0, optNum(max, 20, 3, 'FindPartsInRegion3'))),
  FindPartsInRegion3WithWhiteList: (i, r, l, max) => LuaTable.from(world(i).inBox((r as Rec).f.CFrame as CFrame, (r as Rec).f.Size as Vector3).filter(under(l)).slice(0, optNum(max, 20, 3, 'FindPartsInRegion3'))),
  BulkMoveTo: (i, parts, frames) => {
    const f = (frames as LuaTable).arr;
    (parts as LuaTable).arr.forEach((p, k) => p instanceof Part && f[k] instanceof CFrame && world(i).place(p, f[k]));
    return [];
  },
  ArePartsTouchingOthers: (i, parts, gap) => (parts as LuaTable).arr.some((p) => p instanceof Part && world(i).space.near(p.min[0], p.min[1], p.min[2], p.max[0], p.max[1], p.max[2]).some((q) => q !== p && partsMeet(p, q, optNum(gap, 0, 2, 'ArePartsTouchingOthers')))),
});
prop('Workspace', 'CurrentCamera', { get: (i) => i.g.m.camera, set: () => false });
prop('Workspace', 'DistributedGameTime', { get: (i) => i.g.sched.now });
prop('Workspace', 'Terrain', { get: (i) => i.x?.terrain ?? ((i.x ??= {}).terrain = i.g.make('Terrain')) });
methods('Workspace', {
  GetServerTimeNow: (i) => i.g.startedAt / 1000 + i.g.sched.now,
  GetRealPhysicsFPS: () => 60,
  GetNumAwakeParts: (i) => world(i).fresh.size,
  GetPhysicsThrottling: () => 100,
  PGSIsEnabled: () => true,
});

// ---- Terrain -------------------------------------------------------------------------------------------

// There's no smooth terrain here: filling makes a plain part of the same size and material.
function fill(t: Instance, cls: string, m: CFrame, size: Vector3, mat: unknown, shape = 'Block') {
  const g = t.g;
  const name = (mat as EnumItem | undefined)?.name ?? 'Grass';
  if (!t.parent) t.setParent(g.workspace);
  if (name === 'Air') {
    g.hint('terrain:air', 'Carving terrain with Air works in Roblox but not in Zest\'s Play.');
    return [];
  }
  const p = g.make(cls) as Part;
  p.name = 'Terrain';
  p.cf = m;
  p.size = size;
  p.p.Anchored = true;
  p.p.Material = enumItem('Material', name === 'Water' ? 'Glass' : name);
  p.p.Color = new Color3(...((GROUND[name] ?? [0.5, 0.5, 0.5]) as [number, number, number]));
  if (shape !== 'Block') p.p.Shape = enumItem('PartType', shape);
  if (name === 'Water') {
    p.p.CanCollide = false;
    p.p.Transparency = 0.35;
  }
  p.setParent(t);
  return [];
}
const GROUND: Record<string, number[]> = {
  Grass: [0.42, 0.5, 0.25], LeafyGrass: [0.45, 0.52, 0.29], Water: [0.05, 0.33, 0.36], Sand: [0.7, 0.64, 0.49], Rock: [0.4, 0.42, 0.43], Snow: [0.76, 0.78, 0.8], Mud: [0.23, 0.18, 0.14], Ground: [0.4, 0.36, 0.24], Slate: [0.5, 0.5, 0.45], Sandstone: [0.54, 0.35, 0.28],
  Brick: [0.54, 0.34, 0.24], Concrete: [0.5, 0.5, 0.5], WoodPlanks: [0.55, 0.43, 0.31], Glacier: [0.4, 0.6, 0.65], Ice: [0.5, 0.75, 0.83], Asphalt: [0.45, 0.48, 0.5], Cobblestone: [0.52, 0.48, 0.45], Basalt: [0.12, 0.12, 0.15], CrackedLava: [0.91, 0.32, 0.1], Limestone: [0.81, 0.68, 0.45], Pavement: [0.58, 0.58, 0.55], Salt: [0.78, 0.78, 0.73],
};
methods('Terrain', {
  FillBlock: (t, m, s, mat) => fill(t, 'Part', cf(m, 1, 'FillBlock'), v3(s, 2, 'FillBlock'), mat),
  FillBall: (t, c, r, mat) => {
    const at = v3(c, 1, 'FillBall');
    const d = num(r, 2, 'FillBall') * 2;
    return fill(t, 'Part', CFrame.of(at), new Vector3(d, d, d), mat, 'Ball');
  },
  // A cylinder part lies on its side.
  FillCylinder: (t, m, h, r, mat) => fill(t, 'Part', cf(m, 1, 'FillCylinder').mul(CFrame.angles(0, 0, Math.PI / 2)), new Vector3(num(h, 2, 'FillCylinder'), num(r, 3, 'FillCylinder') * 2, num(r, 3, 'FillCylinder') * 2), mat, 'Cylinder'),
  FillWedge: (t, m, s, mat) => fill(t, 'WedgePart', cf(m, 1, 'FillWedge'), v3(s, 2, 'FillWedge'), mat),
  Clear: (t) => {
    for (const c of [...t.children]) c.destroy();
    return [];
  },
  GetMaterialColor: (_t, m) => new Color3(...((GROUND[(m as EnumItem).name] ?? [0.5, 0.5, 0.5]) as [number, number, number])),
  SetMaterialColor: () => [],
});

// ---- Camera -------------------------------------------------------------------------------------------

addModule((g) => {
  const c = g.make('Camera');
  c.name = 'Camera';
  c.p.CameraType = enumItem('CameraType', 'Custom');
  g.m.camera = c;
  c.setParent(g.workspace);
});
const size = (i: Instance) => i.g.opts.size ?? [1280, 720];
prop('Camera', 'ViewportSize', { get: (i) => new Vector2(size(i)[0], size(i)[1]) });
prop('Camera', 'CoordinateFrame', { type: 'cf', get: (i) => i.get('CFrame'), set: (i, v) => i.set('CFrame', v) });
const project = (i: Instance, at: Vector3): [Vector3, boolean] => {
  const l = (i.get('CFrame') as CFrame).pointToObject(at);
  const [w, h] = size(i);
  const depth = -l.z;
  const k = h / 2 / Math.tan(((i.get('FieldOfView') as number) * Math.PI) / 360);
  const d = Math.abs(depth) < 1e-6 ? 1e-6 : Math.abs(depth);
  const p = new Vector3(w / 2 + (l.x / d) * k, h / 2 - (l.y / d) * k, depth);
  return [p, depth > 0 && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h];
};
export function rayAt(i: Instance, x: number, y: number, from = 0): Rec {
  const [w, h] = size(i);
  const k = Math.tan(((i.get('FieldOfView') as number) * Math.PI) / 360) / (h / 2);
  const c = i.get('CFrame') as CFrame;
  const d = c.dir(new Vector3((x - w / 2) * k, -(y - h / 2) * k, -1)).unit();
  return ray(c.pos.add(d.scale(from)), d);
}
methods('Camera', {
  WorldToViewportPoint: (i, p) => project(i, v3(p, 1, 'WorldToViewportPoint')),
  WorldToScreenPoint: (i, p) => {
    const [v, on] = project(i, v3(p, 1, 'WorldToScreenPoint'));
    return [new Vector3(v.x, v.y - i.g.inset, v.z), on];
  },
  ViewportPointToRay: (i, x, y, d) => rayAt(i, num(x, 1, 'ViewportPointToRay'), num(y, 2, 'ViewportPointToRay'), optNum(d, 0, 3, 'ViewportPointToRay')),
  ScreenPointToRay: (i, x, y, d) => rayAt(i, num(x, 1, 'ScreenPointToRay'), num(y, 2, 'ScreenPointToRay') + i.g.inset, optNum(d, 0, 3, 'ScreenPointToRay')),
  GetRenderCFrame: (i) => i.get('CFrame'),
  GetPartsObscuringTarget: (i, points, ignore) => {
    const from = (i.get('CFrame') as CFrame).pos;
    const skip = under(ignore);
    const out = new Set<Part>();
    for (const p of (points as LuaTable).arr) {
      const h = world(i).space.ray(from, (p as Vector3).sub(from), (q) => !skip(q));
      if (h) out.add(h.part);
    }
    return LuaTable.from([...out]);
  },
});

methods('PhysicsService', {
  RegisterCollisionGroup: (i, n) => (((i.x ??= { groups: new Set(['Default']) }).groups as Set<string>).add(str(n, 1, 'RegisterCollisionGroup')), []),
  CreateCollisionGroup: (i, n) => (((i.x ??= { groups: new Set(['Default']) }).groups as Set<string>).add(str(n, 1, 'CreateCollisionGroup')), 0),
  IsCollisionGroupRegistered: (i, n) => !!(i.x?.groups as Set<string> | undefined)?.has(str(n, 1, 'IsCollisionGroupRegistered')) || n === 'Default',
  CollisionGroupSetCollidable: (i, a, b, on) => {
    const s = world(i).ghosts;
    for (const k of [`${String(a)}|${String(b)}`, `${String(b)}|${String(a)}`]) on === true ? s.delete(k) : s.add(k);
    return [];
  },
  CollisionGroupsAreCollidable: (i, a, b) => !world(i).ghosts.has(`${String(a)}|${String(b)}`),
  SetPartCollisionGroup: (_i, p, n) => (inst(p, 1, 'SetPartCollisionGroup').set('CollisionGroup', str(n, 2, 'SetPartCollisionGroup')), []),
  GetRegisteredCollisionGroups: (i) => LuaTable.from([...((i.x?.groups as Set<string>) ?? ['Default'])].map((name) => LuaTable.record({ name }))),
});

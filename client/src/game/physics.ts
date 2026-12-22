// Loose (unanchored) parts: falling, rolling, stacking, being pushed, and the constraints that
// move them. Built on cannon-es; parts of the map only join in when something loose is near them.
// Also works out which parts touch, for Touched and TouchEnded.

import { Body, Box, ConvexPolyhedron, Cylinder, DistanceConstraint, GSSolver, HingeConstraint, Material, PointToPointConstraint, Quaternion, Sphere, Vec3, World as CannonWorld, type Constraint, type Shape } from 'cannon-es';
import { CFrame, EnumItem, Rec, Vector3 } from './datatypes';
import { addModule, type Game, type System } from './game';
import { type Instance, Part } from './instance';
import { hooks, prop } from './reflect';
import { partsMeet, shapeOf } from './space';
import { Assembly, type Driver, worldOf } from './world';

declare module './game' {
  interface Modules {
    phys: Physics;
  }
}

const STEP = 1 / 120;
const MAX_LOOSE = 500;

const materials = new Map<string, Material>();
function material(p: Part): Material {
  const c = p.p.CustomPhysicalProperties;
  const [f, e] = c instanceof Rec ? [c.f.Friction as number, c.f.Elasticity as number] : (SLIP[(p.p.Material as EnumItem | undefined)?.name ?? ''] ?? [0.35, 0.2]);
  const k = `${f}|${e}`;
  let m = materials.get(k);
  if (!m) {
    m = new Material();
    // cannon multiplies the two materials' numbers.
    m.friction = Math.sqrt(Math.max(0, f));
    m.restitution = Math.sqrt(Math.min(1, Math.max(0, e)));
    materials.set(k, m);
  }
  return m;
}
const SLIP: Record<string, [number, number]> = { Ice: [0.02, 0.15], Glass: [0.25, 0.2], Metal: [0.4, 0.25], Rubber: [1, 0.6], Fabric: [0.35, 0.05], Grass: [0.4, 0.1], Sand: [0.5, 0.05] };

const ROLL = new Quaternion().setFromAxisAngle(new Vec3(0, 0, 1), Math.PI / 2);
function shape(p: Part): [Shape, Quaternion | undefined] {
  const { x, y, z } = p.size.scale(0.5);
  const kind = shapeOf(p);
  if (kind === 'ball') return [new Sphere(Math.min(x, y, z)), undefined];
  if (kind === 'cyl') return [new Cylinder(Math.min(y, z), Math.min(y, z), x * 2, 12), ROLL];
  if (kind === 'box') return [new Box(new Vec3(x, y, z)), undefined];
  const v = kind === 'wedge' ? [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], [-x, y, z], [x, y, z]] : [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], [x, y, -z]];
  const faces = kind === 'wedge' ? [[0, 1, 2, 3], [3, 2, 5, 4], [0, 4, 5, 1], [0, 3, 4], [1, 5, 2]] : [[0, 1, 2, 3], [1, 0, 4], [2, 1, 4], [3, 2, 4], [0, 3, 4]];
  return [new ConvexPolyhedron({ vertices: v.map(([a, b, c]) => new Vec3(a, b, c)), faces }), undefined];
}
const toQ = (m: CFrame) => {
  const [x, y, z, w] = m.quaternion();
  return new Quaternion(x, y, z, w);
};
const V = (v: Vector3) => new Vec3(v.x, v.y, v.z);

/** One loose group of parts. */
class Rigid implements Driver {
  readonly body: Body;
  /** The middle of its weight, seen from the root part. */
  private com: Vector3;
  constructor(
    private phys: Physics,
    readonly asm: Assembly,
  ) {
    const w = phys.g.m.world;
    let sum = Vector3.zero;
    let mass = 0;
    asm.parts.forEach((p, i) => {
      if (p.p.Massless && i) return;
      const m = w.mass(p);
      mass += m;
      sum = sum.add(asm.rel[i].pos.scale(m));
    });
    this.com = sum.scale(1 / mass);
    this.body = new Body({ mass, material: material(asm.root), allowSleep: true, sleepSpeedLimit: 0.6, sleepTimeLimit: 0.6, linearDamping: 0.01, angularDamping: 0.05 });
    asm.parts.forEach((p, i) => {
      if (p.p.CanCollide === false) return;
      const [s, q] = shape(p);
      const at = asm.rel[i];
      const r = toQ(at);
      this.body.addShape(s, V(at.pos.sub(this.com)), q ? r.mult(q) : r);
    });
    if (!this.body.shapes.length) {
      // Nothing solid: it falls through everything, but still needs some weight to turn.
      const h = asm.root.size.scale(0.5);
      const s = new Box(new Vec3(h.x, h.y, h.z));
      s.collisionResponse = false;
      this.body.addShape(s);
    }
    this.placed();
    const v = asm.root.vel;
    this.body.velocity.set(v.x, v.y, v.z);
    const s = asm.root.spin;
    this.body.angularVelocity.set(s.x, s.y, s.z);
  }
  placed() {
    const m = this.asm.root.cf;
    const c = m.point(this.com);
    this.body.position.set(c.x, c.y, c.z);
    this.body.quaternion.copy(toQ(m));
    this.body.previousPosition.copy(this.body.position);
    this.body.interpolatedPosition.copy(this.body.position);
    this.body.aabbNeedsUpdate = true;
    this.body.updateInertiaWorld(true);
    this.body.wakeUp();
  }
  /** After a physics step: move the parts. */
  sync() {
    const { position: p, quaternion: q } = this.body;
    const r = CFrame.quat(0, 0, 0, q.x, q.y, q.z, q.w);
    const o = r.dir(this.com);
    this.phys.g.m.world.pose(this.asm, r.withPos(p.x - o.x, p.y - o.y, p.z - o.z));
  }
  getVel() {
    const v = this.body.velocity;
    return new Vector3(v.x, v.y, v.z);
  }
  setVel(v: Vector3) {
    this.body.velocity.set(v.x, v.y, v.z);
    this.body.wakeUp();
  }
  getSpin() {
    const v = this.body.angularVelocity;
    return new Vector3(v.x, v.y, v.z);
  }
  setSpin(v: Vector3) {
    this.body.angularVelocity.set(v.x, v.y, v.z);
    this.body.wakeUp();
  }
  gone() {
    const r = this.asm.root;
    r.vel = this.getVel();
    r.spin = this.getSpin();
    this.phys.remove(this);
  }
}

export class Physics implements System {
  readonly cannon: CannonWorld;
  readonly loose = new Set<Rigid>();
  private byBody = new Map<Body, Rigid>();
  private still = new Map<Part, { body: Body; cf: CFrame; size: Vector3; at: number }>();
  /** Constraints and body movers in the world. */
  readonly movers = new Set<Instance>();
  private left = 0;
  private tick = 0;
  /** Characters stand in as balls that push things: set by humanoid.ts. */
  walkers = new Map<Body, Part>();
  private pairs = new Map<Part, Set<Part>>();
  private built = new Map<Instance, { c: Constraint; a: Rigid; b: Rigid | null }>();
  private ground = new Body({ mass: 0 });

  constructor(readonly g: Game) {
    const w = (this.cannon = new CannonWorld({ allowSleep: true, gravity: new Vec3(0, -196.2, 0) }));
    (w.solver as GSSolver).iterations = 12;
    w.defaultContactMaterial.friction = 0.35;
    w.defaultContactMaterial.restitution = 0.1;
    w.defaultContactMaterial.contactEquationStiffness = 5e8;
    w.defaultContactMaterial.contactEquationRelaxation = 4;
    w.defaultContactMaterial.frictionEquationStiffness = 5e7;
    w.broadphase.collisionPairs = (_w: CannonWorld, a: Body[], b: Body[]) => this.meet(a, b);
  }

  remove(r: Rigid) {
    if (!this.loose.delete(r)) return;
    this.cannon.removeBody(r.body);
    this.byBody.delete(r.body);
    for (const [i, x] of this.built) if (x.a === r || x.b === r) this.unbuild(i);
  }
  private unbuild(i: Instance) {
    const x = this.built.get(i);
    if (!x) return;
    this.cannon.removeConstraint(x.c);
    this.built.delete(i);
  }

  /** A map part, as the physics sees it. */
  private stay(p: Part): Body {
    let s = this.still.get(p);
    if (!s || s.size !== p.size) {
      const body = new Body({ mass: 0, material: material(p) });
      const [sh, q] = shape(p);
      body.addShape(sh, undefined, q);
      s = { body, cf: CFrame.identity, size: p.size, at: -1 };
      this.still.set(p, s);
      s.cf = p.cf;
      this.put(body, p.cf);
    }
    if (s.cf !== p.cf && s.at !== this.g.frames) {
      const d = p.cf.pos.sub(s.cf.pos).scale(1 / Math.max(1e-3, this.dt));
      // A platform that moves carries what's on it (a teleport doesn't).
      const v = d.mag < 200 ? d : Vector3.zero;
      s.body.velocity.set(v.x, v.y, v.z);
      s.cf = p.cf;
      this.put(s.body, p.cf);
    } else if (s.at !== this.g.frames) s.body.velocity.set(p.vel.x, p.vel.y, p.vel.z);
    s.at = this.g.frames;
    return s.body;
  }
  private put(b: Body, m: CFrame) {
    b.position.set(m.x, m.y, m.z);
    b.quaternion.copy(toQ(m));
    b.aabbNeedsUpdate = true;
  }
  private dt = STEP;

  /** Which bodies may be touching: every loose one against what's near it in the grid. */
  private meet(a: Body[], b: Body[]) {
    const w = this.g.m.world;
    const near: Part[] = [];
    const seen = new Set<Body>();
    for (const r of this.loose) {
      const me = r.body;
      if (me.sleepState === Body.SLEEPING) continue;
      if (me.aabbNeedsUpdate) me.updateAABB();
      const { lowerBound: l, upperBound: u } = me.aabb;
      seen.clear();
      w.space.near(l.x - 0.1, l.y - 0.1, l.z - 0.1, u.x + 0.1, u.y + 0.1, u.z + 0.1, near);
      for (const q of near) {
        if (q.p.CanCollide === false) continue;
        const d = (q.asm as Assembly | null)?.driver;
        if (d === r || !w.solid(r.asm.root, q)) continue;
        if (this.apart(r.asm.root, q)) continue;
        if (d instanceof Rigid) {
          // Each pair once: the awake one with the lower number asks.
          if (seen.has(d.body) || (d.body.sleepState !== Body.SLEEPING && d.body.id < me.id)) continue;
          seen.add(d.body);
          a.push(me);
          b.push(d.body);
        } else if (!d) {
          a.push(me);
          b.push(this.stay(q));
        }
      }
      for (const [body, root] of this.walkers) {
        if (body.aabbNeedsUpdate) body.updateAABB();
        if (body.aabb.overlaps(me.aabb) && w.solid(r.asm.root, root)) {
          a.push(me);
          b.push(body);
        }
      }
    }
  }
  private noHit = new Set<string>();
  private apart(a: Part, b: Part) {
    return this.noHit.size > 0 && (this.noHit.has(`${a.id}|${b.id}`) || this.noHit.has(`${b.id}|${a.id}`));
  }

  step(dt: number) {
    this.dt = dt;
    const w = this.g.m.world;
    w.join();
    // New or changed loose parts.
    if (w.fresh.size) {
      const list = [...w.fresh];
      w.fresh.clear();
      for (const p of list) {
        const a = w.asm(p);
        if (!a || a.anchored || a.driver || a.dead) continue;
        if (this.loose.size >= MAX_LOOSE) {
          this.g.hint('loose', `More than ${MAX_LOOSE} unanchored parts are loose at once; the rest stay still in Zest's Play.`);
          break;
        }
        const r = new Rigid(this, a);
        a.driver = r;
        this.loose.add(r);
        this.byBody.set(r.body, r);
        this.cannon.addBody(r.body);
      }
    }
    if (this.nudged.length) this.nudge();
    if (this.loose.size || this.movers.size) {
      const g = this.g.workspace.get('Gravity') as number;
      this.cannon.gravity.set(0, -g, 0);
      this.constrain();
      this.left = Math.min(this.left + dt, STEP * 6);
      while (this.left >= STEP) {
        this.left -= STEP;
        for (const m of this.movers) this.drive(m, STEP, g);
        if (this.loose.size) this.cannon.step(STEP);
      }
      const floor = this.g.workspace.get('FallenPartsDestroyHeight') as number;
      for (const r of [...this.loose]) {
        const b = r.body;
        if (b.sleepState !== Body.SLEEPING) r.sync();
        if (b.position.y < floor || !Number.isFinite(b.position.y)) for (const p of [...r.asm.parts]) p.destroy();
      }
      if (++this.tick % 300 === 0) for (const [p, s] of this.still) if (s.at < this.g.frames - 300) this.still.delete(p);
    }
    this.touch();
  }

  /** Parts of the map that moved or went away: what rests on them has to notice. */
  readonly nudged: number[][] = [];
  private nudge() {
    const list = this.nudged.splice(0);
    if (!this.loose.size) return;
    for (const [x0, y0, z0, x1, y1, z1] of list)
      for (const p of this.g.m.world.space.near(x0 - 0.3, y0 - 0.3, z0 - 0.3, x1 + 0.3, y1 + 0.3, z1 + 0.3)) {
        const d = (p.asm as Assembly | null)?.driver;
        if (d instanceof Rigid) d.body.wakeUp();
      }
  }

  // ---- constraints ------------------------------------------------------------------------------

  private rigidOf(p: Part | null | undefined): Rigid | null {
    if (!p) return null;
    const d = this.g.m.world.asm(p)?.driver;
    return d instanceof Rigid ? d : null;
  }
  private constrain() {
    for (const i of this.movers) {
      const kind = CANNON[i.cls.name];
      if (!kind) continue;
      const on = i.get('Enabled') as boolean;
      if (this.built.has(i)) {
        if (!on) this.unbuild(i);
        else kind.tune?.(i, this.built.get(i)!.c);
        continue;
      }
      if (!on) continue;
      const [A0, A1] = [i.p.Attachment0 as Instance | undefined, i.p.Attachment1 as Instance | undefined];
      if (!A0?.parent || !A1?.parent) continue;
      const [p0, p1] = [A0.parent as Part, A1.parent as Part];
      const [r0, r1] = [this.rigidOf(p0), this.rigidOf(p1)];
      if (!r0 && !r1) continue;
      const m0 = worldOf(A0);
      const m1 = worldOf(A1);
      const local = (r: Rigid | null, v: Vector3) => (r ? r.body.pointToLocalFrame(V(v)) : V(v));
      const dir = (r: Rigid | null, v: Vector3) => (r ? r.body.vectorToLocalFrame(V(v)) : V(v));
      const c = kind.make(i, r0?.body ?? this.ground, r1?.body ?? this.ground, local(r0, m0.pos), local(r1, m1.pos), dir(r0, m0.right), dir(r1, m1.right));
      if (!c) continue;
      kind.tune?.(i, c);
      this.cannon.addConstraint(c);
      this.built.set(i, { c, a: (r0 ?? r1)!, b: r0 ? r1 : null });
      for (const r of [r0, r1]) r?.body.wakeUp();
    }
  }

  /** Movers push their part's group: with a big enough force they simply set its speed. */
  private drive(i: Instance, dt: number, g: number) {
    const w = this.g.m.world;
    const n = i.cls.name;
    if (CANNON[n]) return;
    if (i.cls.prop('Enabled') && !i.get('Enabled')) return;
    let a0 = i.p.Attachment0 as Instance | undefined;
    let part = (a0 ? a0.parent : i.parent) as Part | null;
    if (!(part instanceof Part)) return;
    let a = w.asm(part);
    let to1 = i.p.Attachment1 as Instance | undefined;
    if ((!a?.driver || a.anchored) && (n === 'RopeConstraint' || n === 'SpringConstraint') && to1?.parent instanceof Part) {
      // Tied to something fixed: pull the other end.
      [a0, to1] = [to1, a0];
      part = a0.parent as Part;
      a = w.asm(part);
    }
    if (!a || a.anchored || !a.driver) return;
    const d = a.driver;
    const m = a.mass;
    const clampBy = (v: Vector3, max: number) => (v.mag > max ? v.scale(max / v.mag) : v);
    const towards = (want: Vector3, max: Vector3 | number, axis?: Vector3) => {
      const v = d.getVel();
      let dv = want.sub(v).add(new Vector3(0, g * dt, 0));
      if (axis) dv = axis.scale(dv.dot(axis));
      const k = dt / m;
      dv = typeof max === 'number' ? clampBy(dv, max * k) : new Vector3(lim(dv.x, max.x * k), lim(dv.y, max.y * k), lim(dv.z, max.z * k));
      d.setVel(v.add(dv));
    };
    const turn = (want: Vector3, max: Vector3 | number) => {
      const v = d.getSpin();
      const dv = want.sub(v);
      const k = (dt * 12) / (m * Math.max(1, a.root.size.dot(a.root.size)));
      d.setSpin(v.add(typeof max === 'number' ? clampBy(dv, max * k) : new Vector3(lim(dv.x, max.x * k), lim(dv.y, max.y * k), lim(dv.z, max.z * k))));
    };
    /** The turn that takes one rotation to another, as an axis times an angle. */
    const between = (from: CFrame, to: CFrame) => {
      const [x, y, z, w4] = to.rot().mul(from.rot().inverse()).quaternion();
      const s = Math.hypot(x, y, z);
      if (s < 1e-6) return Vector3.zero;
      let ang = 2 * Math.atan2(s, w4);
      if (ang > Math.PI) ang -= 2 * Math.PI;
      return new Vector3(x / s, y / s, z / s).scale(ang);
    };
    const val = (k: string) => i.get(k) as any;
    const frame = () => {
      const rel = (val('RelativeTo') as EnumItem).name;
      return rel === 'Attachment0' && a0 ? worldOf(a0) : rel === 'Attachment1' && i.p.Attachment1 ? worldOf(i.p.Attachment1 as Instance) : CFrame.identity;
    };
    switch (n) {
      case 'BodyVelocity': return towards(val('Velocity'), val('MaxForce'));
      case 'BodyForce': return d.setVel(d.getVel().add((val('Force') as Vector3).scale(dt / m)));
      case 'BodyThrust': return d.setVel(d.getVel().add(part.cf.dir(val('Force')).scale(dt / m)));
      case 'BodyPosition': return towards(clampBy((val('Position') as Vector3).sub(part.cf.pos).scale(Math.max(2, val('P') / Math.max(1, val('D')))), 500), val('MaxForce'));
      case 'BodyAngularVelocity': return turn(val('AngularVelocity'), val('MaxTorque'));
      case 'BodyGyro': return turn(between(part.cf, val('CFrame')).scale(Math.max(4, val('P') / Math.max(1, val('D')))), val('MaxTorque'));
      case 'LinearVelocity': {
        const max = val('ForceLimitsEnabled') === false ? 1e12 : (val('MaxForce') as number);
        const f = frame();
        const mode = (val('VelocityConstraintMode') as EnumItem).name;
        if (mode === 'Line') return towards(f.dir(val('LineDirection')).scale(val('LineVelocity')), max, f.dir(val('LineDirection')).unit());
        if (mode === 'Plane') {
          const v = val('PlaneVelocity') as { x: number; y: number };
          const [t, u] = [f.dir(val('PrimaryTangentAxis')), f.dir(val('SecondaryTangentAxis'))];
          const want = t.scale(v.x).add(u.scale(v.y));
          const now = d.getVel();
          return void d.setVel(now.add(clampBy(want.sub(t.scale(now.dot(t))).sub(u.scale(now.dot(u))), (max * dt) / m)));
        }
        return towards(f.dir(val('VectorVelocity')), max);
      }
      case 'AngularVelocity': return turn(frame().dir(val('AngularVelocity')), val('MaxTorque') as number);
      case 'VectorForce': return d.setVel(d.getVel().add(frame().dir(val('Force')).scale(dt / m)));
      case 'Torque': return turn(d.getSpin().add(frame().dir(val('Torque'))), 1e12);
      case 'LineForce': {
        const to = i.p.Attachment1 as Instance | undefined;
        if (!to || !a0) return;
        const v = worldOf(to).pos.sub(worldOf(a0).pos);
        return v.mag > 0.1 ? d.setVel(d.getVel().add(v.unit().scale(((val('Magnitude') as number) * dt) / m))) : undefined;
      }
      case 'AlignPosition': {
        const one = (val('Mode') as EnumItem).name === 'OneAttachment';
        const to = one ? (val('Position') as Vector3) : i.p.Attachment1 && worldOf(i.p.Attachment1 as Instance).pos;
        if (!to || !a0) return;
        const gap = (to as Vector3).sub(worldOf(a0).pos);
        const rigid = val('RigidityEnabled') as boolean;
        return towards(clampBy(gap.scale(rigid ? 0.5 / dt : (val('Responsiveness') as number)), val('MaxVelocity')), rigid ? 1e12 : (val('MaxForce') as number));
      }
      case 'AlignOrientation': {
        const one = (val('Mode') as EnumItem).name === 'OneAttachment';
        const to = one ? (val('CFrame') as CFrame) : i.p.Attachment1 && worldOf(i.p.Attachment1 as Instance);
        if (!to || !a0) return;
        const rigid = val('RigidityEnabled') as boolean;
        return turn(clampBy(between(worldOf(a0), to as CFrame).scale(rigid ? 0.5 / dt : (val('Responsiveness') as number)), val('MaxAngularVelocity')), rigid ? 1e12 : (val('MaxTorque') as number));
      }
      case 'SpringConstraint': case 'RopeConstraint': {
        const to = to1;
        if (!to?.parent || !a0) return;
        const v = worldOf(to).pos.sub(worldOf(a0).pos);
        const len = v.mag || 1e-6;
        const u = v.scale(1 / len);
        const b = w.asm(to.parent as Part);
        const bd = b && !b.anchored ? b.driver : null;
        const speed = d.getVel().sub(bd?.getVel() ?? Vector3.zero).dot(u);
        let f: number;
        if (n === 'RopeConstraint') {
          const over = len - (val('Length') as number);
          if (over <= 0) return;
          // Taut: take away the speed that would stretch it, and pull it back in.
          f = ((over * 8 - speed) * m) / dt;
          if (f <= 0) return;
        } else f = (val('Stiffness') as number) * (len - (val('FreeLength') as number)) - (val('Damping') as number) * speed;
        const share = bd ? b!.mass / (m + b!.mass) : 1;
        d.setVel(d.getVel().add(u.scale((f * dt * (n === 'RopeConstraint' ? share : 1)) / m)));
        if (bd) bd.setVel(bd.getVel().sub(u.scale((f * dt * (n === 'RopeConstraint' ? 1 - share : 1)) / b!.mass)));
      }
    }
  }
  joints() {
    this.noHit.clear();
    for (const i of this.movers)
      if (i.cls.name === 'NoCollisionConstraint' && i.get('Enabled')) {
        const [a, b] = [i.p.Part0 as Part | undefined, i.p.Part1 as Part | undefined];
        if (a && b) this.noHit.add(`${a.id}|${b.id}`);
      }
  }

  // ---- touching ---------------------------------------------------------------------------------

  private near: Part[] = [];
  private touch() {
    const w = this.g.m.world;
    const now = new Map<Part, Set<Part>>();
    const check = (a: Assembly, all: boolean) => {
      // The whole group first: usually nothing near it listens.
      let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let own = false;
      for (const p of a.parts) {
        x0 = Math.min(x0, p.min[0]); y0 = Math.min(y0, p.min[1]); z0 = Math.min(z0, p.min[2]);
        x1 = Math.max(x1, p.max[0]); y1 = Math.max(y1, p.max[1]); z1 = Math.max(z1, p.max[2]);
        own ||= listens(p);
      }
      const e = 0.12;
      const list = w.space.near(x0 - e, y0 - e, z0 - e, x1 + e, y1 + e, z1 + e, this.near).filter((q) => q.asm !== a && q.p.CanTouch !== false && (own || all || listens(q)));
      if (!list.length) return;
      for (const p of a.parts) {
        if (p.p.CanTouch === false) continue;
        const mine = all || listens(p);
        for (const q of list) {
          if (!mine && !listens(q)) continue;
          if (now.get(q)?.has(p) || !partsMeet(p, q, e)) continue;
          let s = now.get(p);
          if (!s) now.set(p, (s = new Set()));
          s.add(q);
        }
      }
    };
    for (const r of this.loose) if (r.body.sleepState !== Body.SLEEPING || r.asm.parts.some((p) => this.pairs.has(p))) check(r.asm, false);
    for (const h of this.characters) {
      const root = h.root();
      const a = root && w.asm(root);
      if (a) check(a, h.hears());
    }
    const old = this.pairs;
    this.pairs = now;
    const has = (m: Map<Part, Set<Part>>, a: Part, b: Part) => !!m.get(a)?.has(b) || !!m.get(b)?.has(a);
    for (const [a, s] of now)
      for (const b of s) {
        if (has(old, a, b)) continue;
        a.fire('Touched', b);
        b.fire('Touched', a);
        for (const h of this.characters) h.touched(a, b);
      }
    for (const [a, s] of old)
      for (const b of s) {
        if (has(now, a, b) || !a.zone || !b.zone) continue;
        a.fire('TouchEnded', b);
        b.fire('TouchEnded', a);
      }
  }
  /** Walking characters (humanoid.ts). */
  readonly characters = new Set<{ root(): Part | undefined; hears(): boolean; touched(a: Part, b: Part): void }>();
}
const listens = (p: Part) => !!p.sigs && (p.hears('Touched') || p.hears('TouchEnded'));
const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/** Constraints cannon does itself. */
const CANNON: Record<string, { make: (i: Instance, a: Body, b: Body, pa: Vec3, pb: Vec3, xa: Vec3, xb: Vec3) => Constraint; tune?: (i: Instance, c: Constraint) => void }> = {
  HingeConstraint: {
    make: (_i, a, b, pa, pb, xa, xb) => new HingeConstraint(a, b, { pivotA: pa, pivotB: pb, axisA: xa, axisB: xb, collideConnected: false }),
    tune: (i, c) => {
      const h = c as HingeConstraint;
      const kind = (i.get('ActuatorType') as EnumItem).name;
      if (kind === 'Motor') {
        h.enableMotor();
        h.setMotorSpeed(-(i.get('AngularVelocity') as number));
        h.setMotorMaxForce(Math.min(1e9, i.get('MotorMaxTorque') as number));
      } else h.disableMotor();
    },
  },
  BallSocketConstraint: { make: (_i, a, b, pa, pb) => new PointToPointConstraint(a, pa, b, pb) },
  RodConstraint: { make: (i, a, b) => new DistanceConstraint(a, b, i.get('Length') as number) },
};

addModule((g) => {
  g.m.phys = new Physics(g);
});
const MOVERS = ['Constraint', 'BodyMover', 'NoCollisionConstraint'];
for (const c of MOVERS)
  hooks(c, {
    enter: (i, z) => {
      if (z !== i.g.workspace || i.cls.name === 'RigidConstraint') return;
      i.g.m.phys.movers.add(i);
      if (c === 'NoCollisionConstraint') i.g.m.phys.joints();
    },
    leave: (i) => {
      i.g.m.phys.movers.delete(i);
      (i.g.m.phys as unknown as { unbuild(i: Instance): void }).unbuild(i);
      if (c === 'NoCollisionConstraint') i.g.m.phys.joints();
    },
  });
for (const n of ['Part0', 'Part1', 'Enabled']) prop('NoCollisionConstraint', n, { after: (i) => i.zone && i.g.m.phys.joints() });

// Characters: yours and the game's NPCs. Walking, jumping, falling, health, seats and dying, and
// the 15-part body they come with (drawn with Zest's own character model).

import { num, optNum, str } from '@shared/luau/lualib';
import { LuaError, LuaTable } from '@shared/luau/value';
import { Body, Sphere, Vec3 } from 'cannon-es';
import { CFrame, Color3, EnumItem, enumItem, toEnum, v3, Vector3 } from './datatypes';
import { addModule, type Game, type System } from './game';
import { inst, Instance, Part } from './instance';
import { hooks, methods, prop } from './reflect';
import { ballIn, push } from './space';
import type { Assembly, Driver } from './world';

declare module './game' {
  interface Modules {
    hum: Humanoids;
  }
}

const SUB = 1 / 120;
/** How hard a character pushes. */
const FORCE = 9000;
const YAW = (m: CFrame) => Math.atan2(m.c, m.i);
const turned = (yaw: number, p: Vector3) => {
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  return new CFrame(p.x, p.y, p.z, c, 0, s, 0, 1, 0, -s, 0, c);
};
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Walker implements Driver {
  vel = Vector3.zero;
  yaw = 0;
  private spinY = 0;
  grounded = false;
  state = 'Running';
  /** Which way it wants to go (length up to 1): the player's stick, or Move(). */
  want = Vector3.zero;
  private goal: { at: Vector3; part?: Part; until: number } | null = null;
  jump = false;
  private asm: Assembly | null = null;
  private air = 0;
  private off = new Set<string>();
  dead = false;
  private lastSpeed = 0;
  private regen = 0;
  body: Body | null = null;
  /** Height of the root's middle above the ground, and how wide it is. */
  private stand = 3;
  private wide = 1;
  climbing = false;
  constructor(
    readonly g: Game,
    readonly hum: Instance,
  ) {}

  get model() {
    return this.hum.parent;
  }
  root(): Part | undefined {
    const m = this.model;
    const r = m?.child('HumanoidRootPart') ?? (m?.isA('Model') ? (m.get('PrimaryPart') as Instance | undefined) : undefined) ?? m?.child('Torso') ?? m?.child('Head');
    return r instanceof Part ? r : undefined;
  }
  hears() {
    return this.hum.hears('Touched');
  }
  touched(a: Part, b: Part) {
    if (a.limb === this.hum && b.limb !== this.hum) this.hum.fire('Touched', b, a);
    else if (b.limb === this.hum && a.limb !== this.hum) this.hum.fire('Touched', a, b);
  }

  // ---- driver: what scripts do to its parts ---------------------------------------------------

  placed() {
    const r = this.asm?.root;
    if (!r) return;
    this.yaw = YAW(r.cf);
    this.air = 0;
  }
  getVel() {
    return this.vel;
  }
  setVel(v: Vector3) {
    if (v.y > this.vel.y + 1 && v.y > 5) {
      this.grounded = false;
      this.air = 0.2;
    }
    this.vel = v;
  }
  getSpin() {
    return new Vector3(0, this.spinY, 0);
  }
  setSpin(v: Vector3) {
    this.spinY = v.y;
  }
  gone() {
    this.asm = null;
  }
  end() {
    if (this.asm?.driver === this) this.asm.driver = null;
    this.asm = null;
    if (this.body) this.g.m.phys.walkers.delete(this.body);
  }

  private claim(r: Part): Assembly | null {
    const w = this.g.m.world;
    const a = w.asm(r);
    if (!a || a.anchored || a.root !== r) {
      this.asm = null;
      return a;
    }
    if (this.asm === a) return a;
    a.driver?.gone();
    a.driver = this;
    this.asm = a;
    this.yaw = YAW(r.cf);
    const mine = new Set(a.parts.filter((p) => this.model && p.isUnder(this.model)));
    for (const p of mine) p.limb = this.hum;
    // How tall it stands: its own hip height for a normal body, or down to its lowest part.
    if (mine.has(this.model!.child('LeftFoot') as Part) || mine.has(this.model!.child('Left Leg') as Part) || !this.model!.child('HumanoidRootPart')) {
      let low = 0;
      a.parts.forEach((p, i) => {
        if (!mine.has(p) || p.parent !== this.model) return;
        const m = a.rel[i];
        low = Math.min(low, m.y - (Math.abs(m.d) * p.size.x + Math.abs(m.e) * p.size.y + Math.abs(m.f) * p.size.z) / 2);
      });
      this.stand = Math.max(0.5, -low + ((this.hum.get('HipHeight') as number) - ((this.hum.x.hip as number) ?? (this.hum.get('HipHeight') as number))));
    } else this.stand = (this.hum.get('HipHeight') as number) + r.size.y / 2 || r.size.y / 2;
    this.wide = Math.max(0.4, Math.min(r.size.x, 1.25 * r.size.y) / 2) * 0.95;
    return a;
  }

  // ---- states ------------------------------------------------------------------------------------

  setState(s: string) {
    if (s === this.state || (this.dead && s !== 'Dead')) return;
    const old = this.state;
    this.state = s;
    const e = (n: string) => enumItem('HumanoidStateType', n);
    this.hum.fire('StateChanged', e(old), e(s));
    if (s === 'Jumping') this.hum.fire('Jumping', true);
    if (s === 'Freefall') this.hum.fire('FreeFalling', true);
    if (old === 'Freefall') this.hum.fire('FreeFalling', false);
  }
  allowed(s: string) {
    return !this.off.has(s);
  }
  allow(s: string, on: boolean) {
    if (on) this.off.delete(s);
    else this.off.add(s);
  }

  walkTo(at: Vector3, part?: Part) {
    if (this.goal) this.arrive(false);
    this.goal = { at, part, until: this.g.sched.now + 8 };
  }
  private arrive(ok: boolean) {
    this.goal = null;
    this.g.sched.defer(() => this.hum.fire('MoveToFinished', ok));
  }

  step(dt: number, input: Vector3 | null) {
    const { hum, g } = this;
    if (!hum.zone || hum.zone !== g.workspace) return;
    const r = this.root();
    if (!r) return;
    const a = this.claim(r);
    if (input) this.want = input;
    let move = this.want;
    if (this.goal) {
      const t = this.goal.part ? this.goal.part.cf.point(this.goal.at) : this.goal.at;
      const d = new Vector3(t.x - r.cf.x, 0, t.z - r.cf.z);
      if (input && input.mag > 0.1) this.goal = null;
      else if (d.mag < 1) {
        this.arrive(true);
        move = Vector3.zero;
      } else if (g.sched.now > this.goal.until) {
        this.arrive(false);
        move = Vector3.zero;
      } else move = d.unit().scale(Math.min(1, d.mag));
    }
    const still = this.dead || hum.p.PlatformStand === true || this.state === 'Physics' || this.state === 'Ragdoll';
    if (still) move = Vector3.zero;
    if (!same3(hum.x.move as Vector3, move)) {
      hum.x.move = move;
      hum.changed('MoveDirection');
    }
    if (hum.p.Sit === true && hum.p.SeatPart) {
      if (this.jump) this.stand_();
      this.jump = false;
      return;
    }
    if (!a || this.asm !== a) {
      this.jump = false;
      return;
    }
    this.health(dt);
    const n = Math.max(1, Math.ceil(dt / SUB));
    const from = r.cf;
    let pos = from.pos;
    for (let k = 0; k < n; k++) pos = this.move(pos, r, dt / n, move, still);
    if (this.spinY) this.yaw += this.spinY * dt;
    if (!still && hum.get('AutoRotate') && move.mag > 0.05) {
      this.spinY = 0;
      const to = Math.atan2(-move.x, -move.z);
      this.yaw += angle(to - this.yaw) * (1 - Math.exp(-dt * 16));
    }
    const m = turned(this.yaw, pos);
    if (Math.abs(m.x - from.x) + Math.abs(m.y - from.y) + Math.abs(m.z - from.z) > 1e-5 || Math.abs(m.a - from.a) + Math.abs(m.c - from.c) > 1e-6) g.m.world.pose(a, m);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (Math.abs(speed - this.lastSpeed) > 0.5 && this.grounded) {
      this.lastSpeed = speed;
      hum.fire('Running', speed);
    }
    this.standIn(pos);
    if (pos.y < (g.workspace.get('FallenPartsDestroyHeight') as number)) {
      if (this.g.m.local?.p.Character === this.model) hum.set('Health', 0);
      else if (this.model) this.model.destroy();
    }
  }

  private near: Part[] = [];
  private move(pos: Vector3, r: Part, dt: number, move: Vector3, still: boolean): Vector3 {
    const { hum, g } = this;
    const w = g.m.world;
    const gravity = g.workspace.get('Gravity') as number;
    const speed = hum.get('WalkSpeed') as number;
    const k = this.stand / 3;
    const reach = this.stand + 5 * k;
    const list = w.space.near(pos.x - this.wide * 2 - 1, pos.y - reach, pos.z - this.wide * 2 - 1, pos.x + this.wide * 2 + 1, pos.y + this.stand + 1, pos.z + this.wide * 2 + 1, this.near).filter((p) => p.limb !== hum && p.asm !== this.asm && w.blocks(r, p));
    // What's under its feet: a ray in the middle and four around it.
    let top = -Infinity;
    let on: Part | undefined;
    const down = new Vector3(0, -1, 0);
    if (this.air <= 0) {
      const s = this.wide * 0.62;
      for (const [ox, oz] of [[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]]) {
        const h = rayDown(list, pos.x + ox, pos.y + 0.2, pos.z + oz, this.stand + 0.2 + (this.grounded ? 0.7 : 0.05), down);
        if (h && h[0] > top) [top, on] = h;
      }
    } else this.air -= dt;
    const was = this.grounded;
    const gap = pos.y - this.stand - top;
    this.grounded = !!on && gap < (was ? 0.7 : 0.05) && this.vel.y <= 0.5;
    let floor = Vector3.zero;
    if (this.grounded && on) {
      floor = (on.asm as Assembly | null)?.driver ? w.vel(on) : on.vel;
      this.floor = on;
    } else this.floor = undefined;

    // Climbing a truss.
    this.climbing = false;
    if (move.mag > 0.1 && this.allowed('Climbing') && !still) {
      const u = move.unit();
      const t = list.find((p) => p.cls.name === 'TrussPart' && ballIn(p, pos.x + u.x * this.wide, pos.y - this.stand * 0.5, pos.z + u.z * this.wide, 0.7));
      if (t) this.climbing = true;
    }

    // Speed along the ground follows the stick quickly; a launch wears off more slowly.
    let [vx, vy, vz] = [this.vel.x, this.vel.y, this.vel.z];
    const tx = move.x * speed + floor.x;
    const tz = move.z * speed + floor.z;
    const fast = Math.hypot(vx, vz) > speed * 1.3 + Math.hypot(floor.x, floor.z) + 2;
    const rate = still ? (this.grounded ? 6 : 0) : this.grounded ? 18 : fast ? 1.6 : 12;
    const f = 1 - Math.exp(-dt * rate);
    vx += (tx - vx) * f;
    vz += (tz - vz) * f;

    if (this.jump && (this.grounded || this.climbing) && !still && this.allowed('Jumping')) {
      const v = hum.get('UseJumpPower') ? (hum.get('JumpPower') as number) : Math.sqrt(2 * gravity * Math.max(0, hum.get('JumpHeight') as number));
      if (v > 0) {
        vy = v + Math.max(0, floor.y);
        this.grounded = false;
        this.air = 0.12;
        this.setState('Jumping');
      }
      this.jump = false;
    }
    let y = pos.y;
    if (this.climbing && this.air <= 0) {
      vy = speed * 0.7;
      this.setState('Climbing');
    } else if (this.grounded) {
      vy = Math.max(-40, Math.min(0, floor.y));
      // Up steps at once, down them without leaving the ground.
      const want = top + this.stand;
      y += want > y ? Math.min(want - y, 40 * dt * k) : Math.max(want - y, -40 * dt * k);
      if (this.state !== 'Running' && !still) {
        if (this.state === 'Freefall') this.setState('Landed');
        this.setState('Running');
      }
    } else {
      vy = Math.max(-1000, vy - gravity * dt);
      if (!still && vy < 0 && this.state !== 'Freefall') this.setState('Freefall');
    }
    let x = pos.x + vx * dt;
    let z = pos.z + vz * dt;
    if (!this.grounded) y += vy * dt;

    // Out of walls: three balls stand in for the body, above step height.
    const rad = this.wide;
    const low = Math.min(this.stand - 1.3 * k - rad, 1.2 * k);
    for (let i = 0; i < 3; i++) {
      let hit = false;
      for (const p of list) {
        for (const oy of [-low, 0.45 * k, 1.55 * k]) {
          if (!ballIn(p, x, y + oy, z, rad)) continue;
          // The feet's ray looks after gentle ground.
          if (push.y > 0.6 && oy < 0 && this.grounded && push.depth < 0.3) {
            y += push.depth * push.y;
            continue;
          }
          hit = true;
          x += push.x * push.depth;
          y += push.y * push.depth;
          z += push.z * push.depth;
          const vn = vx * push.x + vy * push.y + vz * push.z;
          if (vn < 0 && Math.abs(push.y) < 0.6) this.shove(p, move, speed, dt);
          if (vn < 0) {
            vx -= push.x * vn;
            vy -= push.y * vn;
            vz -= push.z * vn;
          }
          if (push.y > 0.7 && this.air <= 0) this.grounded = true;
        }
      }
      if (!hit) break;
    }
    this.vel = new Vector3(vx, vy, vz);
    return new Vector3(x, y, z);
  }
  floor: Part | undefined;
  /** Walking into something loose moves it, slower the heavier it is. */
  private shove(p: Part, move: Vector3, speed: number, dt: number) {
    const a = p.asm as Assembly | null;
    if (!a || a.anchored || p.limb || move.mag < 0.1) return;
    const n = new Vector3(-push.x, 0, -push.z).unit();
    const w = this.g.m.world;
    const v = w.vel(a.root);
    const want = Math.max(0, move.dot(n)) * speed;
    const now = v.dot(n);
    if (now < want) w.setVel(a.root, v.add(n.scale(Math.min(want - now, (FORCE * dt) / Math.max(1, a.mass)))));
  }

  /** Two balls in the physics world, so it pushes loose parts about. */
  private standIn(pos: Vector3) {
    const ph = this.g.m.phys;
    if (!ph.loose.size) return;
    if (!this.body) {
      const b = (this.body = new Body({ mass: 0, type: Body.KINEMATIC }));
      const s = this.wide * 1.02;
      for (const y of [-this.stand + s, 0, this.stand / 2]) b.addShape(new Sphere(s), new Vec3(0, y, 0));
      ph.walkers.set(b, this.root()!);
    }
    this.body.position.set(pos.x, pos.y, pos.z);
    this.body.velocity.set(this.vel.x, this.vel.y, this.vel.z);
    this.body.aabbNeedsUpdate = true;
  }

  private health(dt: number) {
    if (this.dead || !this.model || !this.hum.x.heals) return;
    // Players slowly heal: 1% a second, like Roblox's own Health script.
    this.regen += dt;
    if (this.regen < 1) return;
    this.regen -= 1;
    const [h, m] = [this.hum.get('Health') as number, this.hum.get('MaxHealth') as number];
    if (h > 0 && h < m) this.hum.set('Health', Math.min(m, h + m / 100));
  }
  die() {
    if (this.dead) return;
    this.dead = true;
    this.goal = null;
    this.setState('Dead');
    this.hum.fire('Died');
    if (this.hum.get('BreakJointsOnDeath') !== false) this.fall();
  }

  /** Come apart: every limb falls on its own, and the middle stays put for the camera. */
  private fall() {
    const m = this.model;
    const r = this.root();
    if (!m || !r || r.name !== 'HumanoidRootPart') return;
    const v = this.vel;
    r.set('Anchored', true);
    for (const d of [...m.below()]) if (d.isA('JointInstance') && !(d.parent?.parent?.isA('Accessory') || d.parent?.parent?.isA('Tool'))) d.destroy();
    if (m.x) m.x.broken = true;
    for (const p of m.children) {
      if (!(p instanceof Part) || p === r) continue;
      p.p.CanCollide = true;
      this.g.m.world.setVel(p, v.add(new Vector3(Math.random() * 10 - 5, Math.random() * 12, Math.random() * 10 - 5)));
      this.g.dirty(p, 'Color');
    }
  }

  // ---- seats ---------------------------------------------------------------------------------------

  sit(seat: Part) {
    const r = this.root();
    if (!r || this.dead || seat.p.Occupant || this.hum.p.Sit === true || !this.allowed('Seated')) return;
    this.hum.p.Sit = true;
    this.hum.p.SeatPart = seat;
    seat.p.Occupant = this.hum;
    this.g.m.world.stale(r);
    const w = this.g.create('Weld', { Part0: seat, Part1: r, C0: CFrame.at(0, seat.size.y / 2 + r.size.y / 2 + 0.5, 0) }, seat, 'SeatWeld');
    this.hum.x.weld = w;
    this.setState('Seated');
    seat.changed('Occupant');
    this.hum.changed('Sit');
    this.hum.changed('SeatPart');
    this.hum.fire('Seated', true, seat);
  }
  /** Get up. */
  stand_() {
    const seat = this.hum.p.SeatPart as Part | null;
    if (this.hum.p.Sit !== true) return;
    this.hum.p.Sit = false;
    this.hum.p.SeatPart = null;
    const w = this.hum.x.weld as Instance | undefined;
    this.hum.x.weld = undefined;
    const r = this.root();
    if (seat) {
      seat.p.Occupant = null;
      (seat.x ??= {}).rest = this.g.sched.now + 1.5;
    }
    w?.destroy();
    if (r) {
      this.g.m.world.stale(r);
      this.yaw = YAW(r.cf);
      this.g.m.world.place(r, turned(this.yaw, r.cf.pos.add(new Vector3(0, 1.5, 0))));
      this.vel = new Vector3(0, 35, 0);
      this.air = 0.12;
    }
    this.grounded = false;
    this.setState('Jumping');
    seat?.changed('Occupant');
    this.hum.changed('Sit');
    this.hum.changed('SeatPart');
    this.hum.fire('Seated', false, undefined);
  }
}
const same3 = (a: Vector3 | undefined, b: Vector3) => !!a && Math.abs(a.x - b.x) + Math.abs(a.z - b.z) < 1e-3;

/** Straight down onto the nearest of a few parts: [height, part]. */
function rayDown(list: Part[], x: number, y: number, z: number, len: number, d: Vector3): [number, Part] | undefined {
  let best: [number, Part] | undefined;
  const o = new Vector3(x, y, z);
  for (const p of list) {
    if (x < p.min[0] || x > p.max[0] || z < p.min[2] || z > p.max[2] || p.min[1] > y || p.max[1] < y - len || (best && p.max[1] <= best[0])) continue;
    // Upright boxes are the common case: their top is their top.
    if (p.max[1] <= y && p.cf.e > 0.99999 && p.cls.name !== 'WedgePart' && p.cls.name !== 'CornerWedgePart' && !p.p.Shape) {
      best = [p.max[1], p];
      continue;
    }
    const h = rayPart(p, o, d, len);
    if (h && (!best || h.y > best[0])) best = [h.y, p];
  }
  return best;
}
import { rayPart } from './space';

export class Humanoids implements System {
  readonly all = new Set<Walker>();
  /** The player's stick, in the world: from input.ts. */
  stick: () => Vector3 = () => Vector3.zero;
  jump: () => boolean = () => false;
  constructor(private g: Game) {}
  step(dt: number) {
    const me = (this.g.m.local?.p.Character as Instance | undefined)?.childOf('Humanoid');
    for (const w of [...this.all]) {
      const mine = w.hum === me;
      if (mine && this.jump()) w.jump = true;
      w.step(dt, mine ? this.stick() : null);
      if (mine) w.jump = false;
    }
  }
}
addModule((g) => {
  g.m.hum = new Humanoids(g);
  g.systems.push(g.m.hum, g.m.phys);
});
export const walker = (h: Instance): Walker => ((h.x ??= {}).walker ??= new Walker(h.g, h)) as Walker;

hooks('Humanoid', {
  enter: (i, z) => {
    if (z !== i.g.workspace) return;
    const w = walker(i);
    (i.x as { hip?: number }).hip ??= i.get('HipHeight') as number;
    i.g.m.hum.all.add(w);
    i.g.m.phys.characters.add(w);
  },
  leave: (i, z) => {
    if (z !== i.g.workspace) return;
    const w = walker(i);
    if (i.p.Sit === true) w.stand_();
    w.end();
    i.g.m.hum.all.delete(w);
    i.g.m.phys.characters.delete(w);
  },
});
hooks('Seat', { enter: (i) => seatHook(i) });
hooks('VehicleSeat', { enter: (i) => seatHook(i) });
function seatHook(i: Instance) {
  if (i.x?.hooked) return;
  (i.x ??= {}).hooked = true;
  i.signal('Touched').on((o: Part) => {
    if (i.p.Disabled === true || !o.limb || i.p.Occupant || ((i.x.rest as number) ?? 0) > i.g.sched.now) return;
    walker(o.limb).sit(i as Part);
  });
}
for (const c of ['Seat', 'VehicleSeat']) {
  prop(c, 'Occupant', { get: (i) => i.p.Occupant || undefined });
  methods(c, { Sit: (s, h) => (walker(inst(h, 1, 'Sit')).sit(s as Part), []) });
}

// ---- Humanoid ---------------------------------------------------------------------------------------

prop('Humanoid', 'Health', {
  def: 100,
  set: (i, v: number) => {
    const old = i.get('Health') as number;
    const h = Math.max(0, Math.min(i.get('MaxHealth') as number, Number.isNaN(v) ? 0 : v));
    if (h === old) return false;
    i.p.Health = h;
    i.fire('HealthChanged', h);
    if (h <= 0 && i.zone === i.g.workspace) walker(i).die();
  },
});
prop('Humanoid', 'MaxHealth', { after: (i, v: number) => (i.get('Health') as number) > v && i.set('Health', v) });
prop('Humanoid', 'maxHealth', { get: (i) => i.get('MaxHealth'), set: (i, v) => i.set('MaxHealth', v) });
prop('Humanoid', 'MoveDirection', { get: (i) => (i.x?.move as Vector3 | undefined) ?? Vector3.zero });
prop('Humanoid', 'RootPart', { get: (i) => walker(i).root() });
prop('Humanoid', 'SeatPart', { get: (i) => i.p.SeatPart || undefined });
prop('Humanoid', 'FloorMaterial', { get: (i) => walker(i).floor?.get('Material') ?? enumItem('Material', 'Air') });
prop('Humanoid', 'Jump', { set: (i, v: boolean) => void (walker(i).jump = v), get: () => false });
prop('Humanoid', 'Sit', { set: (i, v: boolean) => (v ? void (i.p.Sit = i.p.SeatPart ? true : false) : walker(i).stand_(), false) });
prop('Humanoid', 'WalkToPoint', { set: (i, v: Vector3) => void ((i.p.WalkToPoint = v), walker(i).walkTo(v)) });
prop('Humanoid', 'HipHeight', { after: (i) => i.zone && walker(i).root() && i.g.m.world.stale(walker(i).root()!) });
prop('Humanoid', 'PlatformStand', { after: (i, v: boolean) => walker(i).setState(v ? 'PlatformStanding' : 'Running') });

const state = (v: unknown, fn: string) => toEnum('HumanoidStateType', v, fn).name;
methods('Humanoid', {
  MoveTo: (h, at, part) => (walker(h).walkTo(v3(at, 1, 'MoveTo'), part instanceof Part ? part : undefined), []),
  Move: (h, d, cam) => {
    let v = v3(d, 1, 'Move');
    if (cam === true) v = turned(YAW(h.g.m.camera.get('CFrame') as CFrame), Vector3.zero).dir(v);
    walker(h).want = v.mag > 1 ? v.unit() : v;
    return [];
  },
  TakeDamage: (h, n) => {
    if (h.parent?.childOf('ForceField')) return [];
    h.set('Health', (h.get('Health') as number) - num(n, 1, 'TakeDamage'));
    return [];
  },
  ChangeState: (h, s) => {
    const n = s === undefined ? 'None' : state(s, 'ChangeState');
    const w = walker(h);
    if (n === 'Dead') h.set('Health', 0);
    else if (n === 'Jumping') {
      w.jump = true;
      w.grounded = true;
    } else if (n === 'Seated') return [];
    else w.setState(n);
    return [];
  },
  GetState: (h) => enumItem('HumanoidStateType', walker(h).state),
  SetStateEnabled: (h, s, on) => (walker(h).allow(state(s, 'SetStateEnabled'), on === true), []),
  GetStateEnabled: (h, s) => walker(h).allowed(state(s, 'GetStateEnabled')),
  GetMoveVelocity: (h) => ((h.x?.move as Vector3 | undefined) ?? Vector3.zero).scale(h.get('WalkSpeed') as number),
  GetLimb: (_h, p) => enumItem('Limb', /Arm|Hand/.test((p as Instance).name) ? ((p as Instance).name.startsWith('Left') ? 'LeftArm' : 'RightArm') : /Leg|Foot/.test((p as Instance).name) ? ((p as Instance).name.startsWith('Left') ? 'LeftLeg' : 'RightLeg') : (p as Instance).name === 'Head' ? 'Head' : 'Torso'),
  GetBodyPartR15: (_h, p) => enumItem('BodyPartR15', (p as Instance).name),
  GetAccessories: (h) => LuaTable.from(h.parent?.children.filter((c) => c.isA('Accessory')) ?? []),
  AddAccessory: (h, a) => (wear(h.parent!, inst(a, 1, 'AddAccessory')), []),
  RemoveAccessories: (h) => {
    for (const c of [...(h.parent?.children ?? [])]) if (c.isA('Accessory')) c.destroy();
    return [];
  },
  ApplyDescription: (h, d) => (dress(h, inst(d, 1, 'ApplyDescription')), []),
  ApplyDescriptionAsync: (h, d) => (dress(h, inst(d, 1, 'ApplyDescription')), []),
  ApplyDescriptionReset: (h, d) => (dress(h, inst(d, 1, 'ApplyDescriptionReset')), []),
  GetAppliedDescription: (h) => {
    const d = h.g.make('HumanoidDescription');
    const from = h.x?.desc as Instance | undefined;
    if (from) Object.assign(d.p, from.p);
    return d;
  },
  BuildRigFromAttachments: () => [],
  PlayEmote: (h, n) => {
    h.g.m.anims?.emote(h, str(n, 1, 'PlayEmote'));
    return true;
  },
  PlayEmoteAsync: (h, n) => {
    h.g.m.anims?.emote(h, str(n, 1, 'PlayEmoteAsync'));
    return true;
  },
  UnequipTools: (h) => (h.g.m.tools?.unequip(h), []),
  EquipTool: (h, t) => (h.g.m.tools?.equip(h, inst(t, 1, 'EquipTool')), []),
});
declare module './game' {
  interface Modules {
    anims?: { emote(h: Instance, name: string): void; playing(h: Instance): { clip: string; speed: number; at: number } | undefined };
    tools?: { equip(h: Instance, t: Instance): void; unequip(h: Instance): void };
  }
}

/** Put an accessory on: its handle's attachment goes where the body has one with the same name. */
export function wear(m: Instance, acc: Instance) {
  acc.setParent(m);
  const h = acc.child('Handle');
  if (!(h instanceof Part)) return;
  h.p.CanCollide = false;
  h.p.Massless = true;
  const at = h.childOf('Attachment');
  const spot = at && [...m.below()].find((d) => d.name === at.name && d !== at && d.isA('Attachment') && d.parent instanceof Part && d.parent.parent === m);
  const head = m.child('Head');
  if (spot && at) m.g.create('Weld', { Part0: spot.parent, Part1: h, C0: spot.get('CFrame'), C1: at.get('CFrame') }, h, 'AccessoryWeld');
  else if (head instanceof Part) m.g.create('Weld', { Part0: head, Part1: h, C0: CFrame.at(0, 0.6, 0) }, h, 'AccessoryWeld');
}
hooks('Accessory', {
  enter: (i, z) => {
    if (z !== i.g.workspace || i.x?.worn || !i.parent?.childOf('Humanoid')) return;
    i.x = { worn: true };
    wear(i.parent, i);
  },
});

// ---- the body -----------------------------------------------------------------------------------------

/** Name, middle (feet at 0, facing -Z) and size of each part of the body. */
const BODY: [string, [number, number, number], [number, number, number]][] = [
  ['HumanoidRootPart', [0, 3, 0], [2, 2, 1]],
  ['LowerTorso', [0, 2.2, 0], [2, 0.4, 1]],
  ['UpperTorso', [0, 3.2, 0], [2, 1.6, 1]],
  ['Head', [0, 4.6, 0], [1.2, 1.2, 1.2]],
  ['LeftUpperArm', [-1.5, 3.45, 0], [1, 1.1, 1]],
  ['LeftLowerArm', [-1.5, 2.65, 0], [1, 1, 1]],
  ['LeftHand', [-1.5, 2.05, 0], [1, 0.4, 1]],
  ['RightUpperArm', [1.5, 3.45, 0], [1, 1.1, 1]],
  ['RightLowerArm', [1.5, 2.65, 0], [1, 1, 1]],
  ['RightHand', [1.5, 2.05, 0], [1, 0.4, 1]],
  ['LeftUpperLeg', [-0.5, 1.55, 0], [1, 1, 1]],
  ['LeftLowerLeg', [-0.5, 0.7, 0], [1, 0.9, 1]],
  ['LeftFoot', [-0.5, 0.15, 0], [1, 0.3, 1]],
  ['RightUpperLeg', [0.5, 1.55, 0], [1, 1, 1]],
  ['RightLowerLeg', [0.5, 0.7, 0], [1, 0.9, 1]],
  ['RightFoot', [0.5, 0.15, 0], [1, 0.3, 1]],
];
/** Joint name, the part it hangs on, the part it moves, and where it is. */
const RIG: [string, string, string, [number, number, number]][] = [
  ['Root', 'HumanoidRootPart', 'LowerTorso', [0, 2.2, 0]],
  ['Waist', 'LowerTorso', 'UpperTorso', [0, 2.4, 0]],
  ['Neck', 'UpperTorso', 'Head', [0, 4, 0]],
  ['LeftShoulder', 'UpperTorso', 'LeftUpperArm', [-1.5, 3.85, 0]],
  ['LeftElbow', 'LeftUpperArm', 'LeftLowerArm', [-1.5, 3, 0]],
  ['LeftWrist', 'LeftLowerArm', 'LeftHand', [-1.5, 2.3, 0]],
  ['RightShoulder', 'UpperTorso', 'RightUpperArm', [1.5, 3.85, 0]],
  ['RightElbow', 'RightUpperArm', 'RightLowerArm', [1.5, 3, 0]],
  ['RightWrist', 'RightLowerArm', 'RightHand', [1.5, 2.3, 0]],
  ['LeftHip', 'LowerTorso', 'LeftUpperLeg', [-0.5, 2, 0]],
  ['LeftKnee', 'LeftUpperLeg', 'LeftLowerLeg', [-0.5, 1.1, 0]],
  ['LeftAnkle', 'LeftLowerLeg', 'LeftFoot', [-0.5, 0.3, 0]],
  ['RightHip', 'LowerTorso', 'RightUpperLeg', [0.5, 2, 0]],
  ['RightKnee', 'RightUpperLeg', 'RightLowerLeg', [0.5, 1.1, 0]],
  ['RightAnkle', 'RightLowerLeg', 'RightFoot', [0.5, 0.3, 0]],
];
const SPOTS: [string, string, [number, number, number]][] = [
  ['Head', 'HatAttachment', [0, 0.6, 0]], ['Head', 'HairAttachment', [0, 0.6, 0]], ['Head', 'FaceFrontAttachment', [0, 0, -0.6]], ['Head', 'FaceCenterAttachment', [0, 0, 0]],
  ['UpperTorso', 'NeckAttachment', [0, 0.8, 0]], ['UpperTorso', 'BodyFrontAttachment', [0, 0, -0.5]], ['UpperTorso', 'BodyBackAttachment', [0, 0, 0.5]],
  ['UpperTorso', 'LeftCollarAttachment', [-1, 0.8, 0]], ['UpperTorso', 'RightCollarAttachment', [1, 0.8, 0]],
  ['LowerTorso', 'WaistCenterAttachment', [0, 0, 0]], ['LowerTorso', 'WaistFrontAttachment', [0, 0, -0.5]], ['LowerTorso', 'WaistBackAttachment', [0, 0, 0.5]],
  ['LeftUpperArm', 'LeftShoulderAttachment', [0, 0.55, 0]], ['RightUpperArm', 'RightShoulderAttachment', [0, 0.55, 0]],
  ['LeftHand', 'LeftGripAttachment', [0, -0.15, 0]], ['RightHand', 'RightGripAttachment', [0, -0.15, 0]],
  ['HumanoidRootPart', 'RootAttachment', [0, 0, 0]],
  ['LeftFoot', 'LeftFootAttachment', [0, -0.15, 0]], ['RightFoot', 'RightFootAttachment', [0, -0.15, 0]],
];

/** A whole R15 character, standing with its feet at the origin. */
export function buildBody(g: Game, name: string, scale = 1): Instance {
  const m = g.make('Model');
  m.name = name;
  // Marks it as drawn with Zest's character instead of its parts.
  m.x = { rig: true, scale };
  const parts: Record<string, Part> = {};
  for (const [n, c, s] of BODY) {
    const p = g.make(n === 'HumanoidRootPart' ? 'Part' : 'MeshPart') as Part;
    p.name = n;
    p.size = new Vector3(s[0], s[1], s[2]).scale(scale);
    p.cf = CFrame.at(c[0] * scale, c[1] * scale, c[2] * scale);
    p.p.CanCollide = n === 'Head' || n === 'UpperTorso' || n === 'LowerTorso';
    if (n === 'HumanoidRootPart') p.p.Transparency = 1;
    else p.p.Massless = false;
    parts[n] = p;
    p.setParent(m);
  }
  for (const [n, a, b, at] of RIG) {
    const c = CFrame.at(at[0] * scale, at[1] * scale, at[2] * scale);
    const j = g.make('Motor6D');
    j.name = n;
    j.p.C0 = parts[a].cf.toObject(c);
    j.p.C1 = parts[b].cf.toObject(c);
    j.x = { rest: j.p.C0 };
    j.p.Part0 = parts[a];
    j.p.Part1 = parts[b];
    j.setParent(parts[b]);
  }
  for (const [n, a, at] of SPOTS) g.create('Attachment', { CFrame: CFrame.at(at[0] * scale, at[1] * scale, at[2] * scale) }, parts[n], a);
  g.create('Decal', { Texture: 'rbxasset://textures/face.png' }, parts.Head, 'face');
  const h = g.make('Humanoid');
  h.p.RigType = enumItem('HumanoidRigType', 'R15');
  h.p.HipHeight = 2 * scale;
  h.setParent(m);
  g.create('Animator', {}, h);
  m.p.PrimaryPart = parts.HumanoidRootPart;
  g.create('BodyColors', {}, m, 'Body Colors');
  return m;
}

const PAINT: [string, RegExp][] = [
  ['Head', /^Head$/], ['Torso', /Torso$/], ['LeftArm', /^Left(Upper|Lower)Arm$|^LeftHand$/], ['RightArm', /^Right(Upper|Lower)Arm$|^RightHand$/],
  ['LeftLeg', /^Left(Upper|Lower)Leg$|^LeftFoot$/], ['RightLeg', /^Right(Upper|Lower)Leg$|^RightFoot$/],
];
/** Colors (and size) from a HumanoidDescription. */
export function dress(h: Instance, d: Instance) {
  const m = h.parent;
  if (!m) return;
  (h.x ??= {}).desc = d.clone();
  for (const [region, re] of PAINT) {
    const c = d.p[`${region}Color`] as Color3 | undefined;
    if (!c) continue;
    for (const p of m.children) if (p instanceof Part && re.test(p.name)) p.set('Color', c);
  }
  m.x = { ...(m.x ?? {}), painted: true };
  h.g.dirty(m, 'Look');
}
void optNum;
void LuaError;
void EnumItem;

// The people in a running game: you with your own look, and characters that scripts make, drawn with
// Zest's animated character instead of a pile of blocks. What they hold and wear moves with them.

import * as THREE from 'three';
import { BODY_PARTS, type BodyPart } from '@shared/avatar';
import { Character, JOINTS, partColors, type ClipName, type Look } from '../../play/rig';
import { lookFor } from '../../play/avatar';
import type { AvatarParts } from '../../play/avatarModel';
import type { Pose, StudioScene } from '../../studio/engine/scene';
import { CFrame, Color3, type EnumItem } from '../datatypes';
import type { Game } from '../game';
import { walker } from '../humanoid';
import { type Instance, Part } from '../instance';
import { isRig, LIMBS, type Mirror } from './mirror';

const color = (hex: string) => {
  const c = new THREE.Color(hex).getRGB(new THREE.Color(), THREE.SRGBColorSpace);
  return new Color3(c.r, c.g, c.b);
};
const css = (c: Color3) => `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;
const isBody = (n: string): n is BodyPart => (BODY_PARTS as readonly string[]).includes(n);

/** Middle of each body part when standing, from the feet, in the character's own space. */
const REST: Record<BodyPart, [number, number, number]> = {
  LowerTorso: [0, 2.2, 0], UpperTorso: [0, 3.2, 0], Head: [0, 4.6, 0],
  LeftUpperArm: [-1.5, 3.45, 0], LeftLowerArm: [-1.5, 2.65, 0], LeftHand: [-1.5, 2.05, 0],
  RightUpperArm: [1.5, 3.45, 0], RightLowerArm: [1.5, 2.65, 0], RightHand: [1.5, 2.05, 0],
  LeftUpperLeg: [-0.5, 1.55, 0], LeftLowerLeg: [-0.5, 0.7, 0], LeftFoot: [-0.5, 0.15, 0],
  RightUpperLeg: [0.5, 1.55, 0], RightLowerLeg: [0.5, 0.7, 0], RightFoot: [0.5, 0.15, 0],
};

const matrix = (m: CFrame, out = new THREE.Matrix4()) => out.set(m.a, m.b, m.c, m.x, m.d, m.e, m.f, m.y, m.g, m.h, m.i, m.z, 0, 0, 0, 1);
const cframe = (m: THREE.Matrix4) => {
  const e = m.elements;
  return new CFrame(e[12], e[13], e[14], e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]);
};

class Body {
  readonly char: Character;
  private hum: Instance;
  private scale: number;
  private was = true;
  private bent = new Map<string, THREE.Quaternion>();
  private bubble?: THREE.Mesh;
  /** How far each limb is from where the game has it, while something is on it. */
  readonly off = new Map<string, THREE.Matrix4>();
  readonly riders = new Map<Part, string>();
  private joints: Instance[];

  constructor(
    private g: Game,
    private view: StudioScene,
    readonly model: Instance,
    look: Look,
    readonly mine: boolean,
  ) {
    this.hum = model.childOf('Humanoid')!;
    this.scale = (model.x.scale as number) ?? 1;
    this.char = new Character({ look });
    this.char.root.matrixAutoUpdate = false;
    view.scene.add(this.char.root);
    this.joints = [...model.below()].filter((i) => i.isA('Motor6D') && i.parent?.parent === model && isBody(i.parent.name));
    this.dress(look);
    this.ride();
  }
  dress(look: Look) {
    this.char.setLook(look);
    if (this.model.x.painted) return this.paint();
    // The blocks scripts see (and that fall apart) have the same colors.
    const c = partColors(look);
    for (const p of this.model.children) if (p instanceof Part && isBody(p.name)) p.p.Color ??= color(c[p.name]);
    this.model.x.dressed = true;
  }
  /** Colors and see-through parts from scripts. */
  paint(only?: Part) {
    for (const p of only ? [only] : this.model.children) {
      if (!(p instanceof Part) || !isBody(p.name)) continue;
      const m = (p.get('Material') as EnumItem).name;
      const tr = 1 - (1 - (p.get('Transparency') as number)) * (1 - ((p.p.LocalTransparencyModifier as number) ?? 0));
      this.char.paint(p.name, css(p.get('Color') as Color3), m === 'ForceField' ? Math.min(0.5, 1 - tr) : 1 - tr);
    }
  }
  /** Which limb each held or worn part belongs to. */
  ride() {
    this.riders.clear();
    for (const p of this.model.below()) {
      if (!(p instanceof Part) || (p.parent === this.model && LIMBS.has(p.name))) continue;
      const on = this.limbFor(p);
      if (on) this.riders.set(p, on);
    }
    this.off.clear();
    for (const n of this.riders.values()) this.off.set(n, new THREE.Matrix4());
  }
  private limbFor(p: Part, seen = new Set<Part>()): string | undefined {
    for (let a = p.parent; a && a !== this.model; a = a.parent) if (a.isA('Tool')) return 'RightHand';
    seen.add(p);
    for (const j of this.model.below()) {
      if (!j.isA('JointInstance') && !j.isA('WeldConstraint')) continue;
      const [a, b] = [j.p.Part0, j.p.Part1];
      const o = a === p ? b : b === p ? a : undefined;
      if (!(o instanceof Part) || seen.has(o)) continue;
      if (o.parent === this.model && LIMBS.has(o.name)) return isBody(o.name) ? o.name : undefined;
      const n = this.limbFor(o, seen);
      if (n) return n;
    }
    return undefined;
  }

  step(dt: number, hidden: boolean) {
    const c = this.char;
    const w = walker(this.hum);
    const root = w.root();
    if (!root) return;
    const s = this.scale;
    const m = matrix(root.cf, c.root.matrix).multiply(new THREE.Matrix4().makeTranslation(0, -3 * s, 0));
    if (s !== 1) m.scale(new THREE.Vector3(s, s, s));
    c.root.matrixWorldNeedsUpdate = true;
    c.root.visible = !hidden;
    this.animate(dt, w);
    this.pose();
    if (this.off.size) this.measure();
    this.shield(root);
  }
  private animate(dt: number, w: ReturnType<typeof walker>) {
    const c = this.char;
    const own = this.g.m.anims!.playing(this.hum);
    // Bones bent by hand go back first, so the clip can carry on from where it was.
    for (const [n, q] of this.bent) c.node(n)?.quaternion.copy(q);
    this.bent.clear();
    const v = w.vel;
    const go = ((this.hum.x?.move as { mag: number } | undefined)?.mag ?? 0) > 0.05 || !this.mine;
    const speed = go ? Math.hypot(v.x, v.z) / this.scale : 0;
    if (own && (own.clip !== 'Idle' || speed < 0.6)) c.play(own.clip as ClipName, { fade: 0.12, speed: own.speed });
    else if (this.hum.p.Sit === true) c.play('Sit', { fade: 0.2 });
    else if (w.climbing) c.play('Walk', { fade: 0.15, speed: Math.min(1.6, Math.abs(v.y) / 8) });
    else if (!w.grounded && w.state !== 'Seated') {
      if (this.was && v.y > 2) c.play('Jump', { once: true, fade: 0.1 });
      else if (v.y < -6 && c.clip !== 'Fall') c.play('Fall', { fade: 0.3 });
      else if (c.clip !== 'Jump' && c.clip !== 'Fall') c.play('Fall', { fade: 0.3 });
    } else if (speed > 0.6) {
      const run = speed > 21;
      const k = run ? Math.min(2, speed / 26) : THREE.MathUtils.clamp(speed / 13, 0.4, 1.6);
      c.play(run ? 'Run' : 'Walk', { fade: 0.15, speed: k });
      c.setSpeed(k);
    } else c.play('Idle', { fade: 0.2, speed: 1 });
    this.was = w.grounded;
    c.update(dt);
  }
  /** Joints that scripts (or a held tool) turned win over the clip. */
  private pose() {
    for (const j of this.joints) {
      if (j.destroyed) continue;
      const t = j.p.Transform as CFrame | undefined;
      const c0 = j.p.C0 as CFrame;
      const rest = j.x?.rest as CFrame | undefined;
      if ((!t || t === CFrame.identity || straight(t)) && (!rest || c0 === rest || straight(c0))) continue;
      const bone = this.char.node((j.parent as Instance).name);
      if (!bone) continue;
      this.bent.set(bone.name, bone.quaternion.clone());
      const r = c0.mul(t ?? CFrame.identity).mul((j.get('C1') as CFrame).inverse());
      bone.quaternion.setFromRotationMatrix(matrix(r));
    }
  }
  /** Where the animated limbs are, against where the game has them. */
  private measure() {
    this.char.root.updateMatrixWorld(true);
    const at = new THREE.Matrix4();
    const [p, q, k] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
    for (const [n, out] of this.off) {
      const bone = this.char.node(n);
      const limb = this.model.child(n);
      if (!bone || !(limb instanceof Part) || !isBody(n)) continue;
      const [r, j] = [REST[n], JOINTS[n]];
      at.copy(bone.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(r[0] - j[0], r[1] - j[1], r[2] - j[2]));
      at.decompose(p, q, k);
      at.compose(p, q, k.set(1, 1, 1));
      out.copy(at).multiply(matrix(limb.cf.inverse()));
    }
    for (const part of this.riders.keys()) {
      const s = this.shift(part);
      if (s) this.view.move(part.id, s);
    }
  }
  shift(p: Part): Pose | undefined {
    const off = this.off.get(this.riders.get(p) ?? '');
    return off && this.char.loaded ? cframe(off.clone().multiply(matrix(p.cf))) : undefined;
  }
  /** The bubble around someone who just spawned. */
  private shield(root: Part) {
    const f = this.model.childOf('ForceField');
    const on = !!f && f.get('Visible') !== false && this.char.root.visible;
    if (!on) {
      if (this.bubble) this.bubble.visible = false;
      return;
    }
    if (!this.bubble) {
      this.bubble = new THREE.Mesh(new THREE.SphereGeometry(3.4, 24, 16), new THREE.MeshBasicMaterial({ color: 0x6fc3ff, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.view.scene.add(this.bubble);
    }
    this.bubble.visible = true;
    this.bubble.position.set(root.cf.x, root.cf.y, root.cf.z);
    this.bubble.scale.setScalar(this.scale * (1 + Math.sin(this.g.sched.now * 5) * 0.03));
  }
  end() {
    this.char.dispose();
    if (this.bubble) {
      this.bubble.removeFromParent();
      this.bubble.geometry.dispose();
      (this.bubble.material as THREE.Material).dispose();
    }
  }
}
const straight = (c: CFrame) => c.a > 0.99999 && c.e > 0.99999 && c.i > 0.99999;

export class Folk {
  private bodies = new Map<Instance, Body>();
  private look: Look;
  private avatar: (() => Promise<AvatarParts>) | null = null;
  constructor(
    private g: Game,
    private view: StudioScene,
    private mirror: Mirror,
    look: Look,
  ) {
    this.look = look;
    mirror.shift = (p) => {
      for (let a = p.parent; a; a = a.parent) if (a.x?.rig) return this.bodies.get(a)?.shift(p);
      return undefined;
    };
  }
  /** You changed your look (or your Roblox avatar finished loading). */
  setLook(look: Look, avatar: (() => Promise<AvatarParts>) | null) {
    this.look = look;
    this.avatar = avatar;
    for (const b of this.bodies.values()) if (b.mine) this.wear(b);
  }
  private wear(b: Body) {
    b.dress(this.look);
    if (!this.avatar || b.model.x.painted) return b.char.clearAvatar();
    this.avatar().then((parts) => this.bodies.get(b.model) === b && b.char.useAvatar(parts)).catch((e: Error) => console.warn('[avatar]', e.message));
  }

  step(dt: number) {
    const { g, mirror } = this;
    for (const [m, b] of this.bodies) {
      if (mirror.rigs.has(m) && isRig(m)) continue;
      b.end();
      this.bodies.delete(m);
    }
    for (const m of mirror.rigs) {
      if (this.bodies.has(m) || !isRig(m) || !m.childOf('Humanoid')) continue;
      const mine = g.m.local.p.Character === m;
      const b = new Body(g, this.view, m, mine ? this.look : lookFor(m.name + m.id), mine);
      this.bodies.set(m, b);
      if (mine) this.wear(b);
    }
    // Paint from scripts, and things picked up or put on.
    const ride = new Set<Body>();
    for (const [i, names] of mirror.touched) {
      if (i.x?.rig && (!names || names.has('Look'))) this.bodies.get(i)?.paint();
      if (!(i instanceof Part) || !LIMBS.has(i.name) || !i.parent?.x?.rig || !names) continue;
      if (names.has('Color') || names.has('Transparency') || names.has('LocalTransparencyModifier') || names.has('Material')) this.bodies.get(i.parent)?.paint(i);
    }
    for (const i of mirror.shuffled) {
      if (!(i instanceof Part) && !i.isA('JointInstance') && !i.isA('WeldConstraint') && !i.isA('Tool')) continue;
      for (let a = i.parent; a; a = a.parent) if (a.x?.rig && this.bodies.has(a)) ride.add(this.bodies.get(a)!);
      for (const b of this.bodies.values()) if (i instanceof Part && b.riders.has(i)) ride.add(b);
    }
    for (const b of ride) b.ride();
    const first = g.m.folks.first && (g.m.camera.get('CameraType') as EnumItem).name !== 'Scriptable';
    for (const b of this.bodies.values()) b.step(dt, first && b.mine);
  }
  dispose() {
    for (const b of this.bodies.values()) b.end();
    this.bodies.clear();
  }
}

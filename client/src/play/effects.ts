// Live particles in the Play view: ParticleEmitters, Fire, Smoke and Sparkles in the place
// actually emit, so the VFX the team adds show up while you walk around. An approximation of
// Roblox's look (soft round particles), cheap enough for a phone.

import * as THREE from 'three';
import { colorAt, numberAt } from '@shared/sequences';
import type { Inst } from '@shared/types';
import { editor } from '../studio/editor';
import type { SceneSource, StudioScene } from '../studio/engine/scene';

const DIRS: Record<string, [number, number, number]> = {
  Top: [0, 1, 0],
  Bottom: [0, -1, 0],
  Front: [0, 0, -1],
  Back: [0, 0, 1],
  Left: [-1, 0, 0],
  Right: [1, 0, 0],
};

interface Emitter {
  id: string;
  host: string;
  /** Offset in the host part's unit space (an Attachment), or null for anywhere in the part. */
  at: THREE.Vector3 | null;
  rate: number;
  life: [number, number];
  speed: [number, number];
  spread: number;
  dir: THREE.Vector3;
  accel: THREE.Vector3;
  drag: number;
  color: unknown;
  size: unknown;
  alpha: unknown;
  additive: boolean;
  carry: number;
  volume: boolean;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const range = (v: unknown, d: [number, number]): [number, number] => (Array.isArray(v) && v.length >= 2 ? [num(v[0], d[0]), num(v[1], d[1])] : typeof v === 'number' ? [v, v] : d);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

class Pool {
  readonly points: THREE.Points;
  readonly n: number;
  pos: Float32Array;
  vel: Float32Array;
  acc: Float32Array;
  col: Float32Array;
  size: Float32Array;
  alpha: Float32Array;
  age: Float32Array;
  life: Float32Array;
  drag: Float32Array;
  src: (Emitter | null)[];
  next = 0;
  live = 0;
  private mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene, n: number, additive: boolean) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.acc = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.src = new Array(n).fill(null);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('psize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 600 } },
      vertexShader: `attribute float psize; attribute float alpha; attribute vec3 color; uniform float scale;
        varying vec3 vColor; varying float vAlpha;
        void main(){ vColor = color; vAlpha = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = psize > 0.0 ? clamp(psize * scale / -mv.z, 1.0, 256.0) : 0.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d,d) * 4.0; if (r > 1.0) discard;
          float a = vAlpha * pow(1.0 - r, 1.6); gl_FragColor = vec4(vColor, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  setScale(s: number) {
    this.mat.uniforms.scale.value = s;
  }

  spawn(e: Emitter, p: THREE.Vector3, v: THREE.Vector3) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.acc.set([e.accel.x, e.accel.y, e.accel.z], i * 3);
    this.age[i] = 0;
    this.life[i] = rnd(e.life[0], e.life[1]);
    this.drag[i] = e.drag;
    this.src[i] = e;
  }

  update(dt: number) {
    let live = 0;
    for (let i = 0; i < this.n; i++) {
      const e = this.src[i];
      if (!e) continue;
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.src[i] = null;
        this.size[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      live++;
      const k = i * 3;
      const drag = Math.exp(-this.drag[i] * dt);
      for (let a = 0; a < 3; a++) {
        this.vel[k + a] = (this.vel[k + a] + this.acc[k + a] * dt) * drag;
        this.pos[k + a] += this.vel[k + a] * dt;
      }
      const c = colorAt(e.color, t);
      this.col[k] = c[0];
      this.col[k + 1] = c[1];
      this.col[k + 2] = c[2];
      this.size[i] = Math.max(0, numberAt(e.size, t));
      this.alpha[i] = Math.max(0, Math.min(1, 1 - numberAt(e.alpha, t)));
    }
    this.live = live;
    this.points.visible = live > 0;
    if (live || this.points.visible) {
      const g = this.points.geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.color.needsUpdate = true;
      g.attributes.psize.needsUpdate = true;
      g.attributes.alpha.needsUpdate = true;
    }
  }

  clearFrom(dead: Set<Emitter>) {
    for (let i = 0; i < this.n; i++) if (this.src[i] && dead.has(this.src[i]!)) this.src[i] = null;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.points);
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

export class Effects {
  private glow: Pool;
  private soft: Pool;
  private emitters: Emitter[] = [];
  private dirty = true;
  private off: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private maxRate: number;

  /** With a running game as the source, it says itself when its emitters change (stale). */
  constructor(private view: StudioScene, phone: boolean, private src: SceneSource = editor) {
    this.glow = new Pool(view.scene, phone ? 900 : 2400, true);
    this.soft = new Pool(view.scene, phone ? 500 : 1200, false);
    this.maxRate = phone ? 24 : 60;
    this.off =
      src === editor
        ? editor.on(() => {
            clearTimeout(this.timer);
            this.timer = setTimeout(() => (this.dirty = true), 250);
          })
        : () => undefined;
  }

  /** Emitters came, went or changed. */
  stale() {
    this.dirty = true;
  }

  /** ParticleEmitter:Emit(n): a burst, whether it's switched on or not. */
  burst(id: string, n: number) {
    const inst = this.src.doc.inst[id];
    const e = inst && this.emitterFor(inst);
    if (!e) return;
    for (let i = 0; i < Math.min(n, 200); i++) this.spawn(e);
  }

  /** Particles at a spot, not from anything in the place (explosions). */
  boom(at: THREE.Vector3, size: number) {
    const base = { id: '', host: '', at: null, rate: 0, spread: Math.PI, dir: new THREE.Vector3(0, 1, 0), carry: 0, volume: false };
    const fire: Emitter = { ...base, life: [0.3, 0.7], speed: [size * 1.2, size * 3], accel: new THREE.Vector3(), drag: 3, color: [1, 0.85, 0.35, 1, 0.3, 0.05], size: [0, size * 0.5, 1, size * 0.1], alpha: [0, 0.1, 1, 1], additive: true };
    const smoke: Emitter = { ...base, life: [0.7, 1.6], speed: [size * 0.4, size * 1.4], accel: new THREE.Vector3(0, 4, 0), drag: 2, color: [0.25, 0.25, 0.27], size: [0, size * 0.5, 1, size * 1.1], alpha: [0, 0.4, 1, 1], additive: false };
    const v = new THREE.Vector3();
    for (const [e, n, pool] of [[fire, 40, this.glow], [smoke, 18, this.soft]] as const)
      for (let i = 0; i < n; i++) {
        v.randomDirection().multiplyScalar(rnd(e.speed[0], e.speed[1]));
        pool.spawn(e, at, v);
      }
  }

  dispose() {
    this.off();
    clearTimeout(this.timer);
    this.glow.dispose(this.view.scene);
    this.soft.dispose(this.view.scene);
  }

  private rebuild() {
    this.dirty = false;
    const doc = this.src.doc;
    const old = new Set(this.emitters);
    const out: Emitter[] = [];
    for (const inst of Object.values(doc.inst)) {
      if (inst.cls !== 'ParticleEmitter' && inst.cls !== 'Fire' && inst.cls !== 'Smoke' && inst.cls !== 'Sparkles') continue;
      if (inst.p.Enabled === false) continue;
      const e = this.emitterFor(inst);
      if (e) out.push(e);
      if (out.length >= 60) break;
    }
    this.emitters = out;
    this.glow.clearFrom(old);
    this.soft.clearFrom(old);
  }

  private emitterFor(inst: Inst): Emitter | null {
    const doc = this.src.doc;
    let parent = inst.parent ? doc.inst[inst.parent] : undefined;
    let at: THREE.Vector3 | null = null;
    if (parent?.cls === 'Attachment') {
      const host = parent.parent ? doc.inst[parent.parent] : undefined;
      const size = host?.p.Size as number[] | undefined;
      const off = parent.p.Position as number[] | undefined;
      if (size && off) at = new THREE.Vector3(off[0] / (size[0] || 1), off[1] / (size[1] || 1), off[2] / (size[2] || 1));
      else at = new THREE.Vector3();
      parent = host;
    }
    if (!parent || !this.view.meshOf(parent.id)) return null;
    const p = inst.p;
    const base = { id: inst.id, host: parent.id, at, carry: Math.random(), accel: new THREE.Vector3(), drag: 0, spread: 0, volume: true };
    const c3 = (v: unknown, d: number[]) => (Array.isArray(v) && v.length >= 3 ? (v as number[]) : d);
    switch (inst.cls) {
      case 'ParticleEmitter': {
        const acc = Array.isArray(p.Acceleration) ? (p.Acceleration as number[]) : [0, 0, 0];
        const spread = Array.isArray(p.SpreadAngle) ? Math.max(num((p.SpreadAngle as number[])[0], 0), num((p.SpreadAngle as number[])[1], 0)) : 0;
        return {
          ...base,
          rate: Math.min(this.maxRate, Math.max(0, num(p.Rate, 20))),
          life: range(p.Lifetime, [1, 2]),
          speed: range(p.Speed, [5, 5]),
          spread: (spread * Math.PI) / 180,
          dir: new THREE.Vector3(...(DIRS[String(p.EmissionDirection ?? 'Top')] ?? DIRS.Top)),
          accel: new THREE.Vector3(acc[0], acc[1], acc[2]),
          drag: Math.max(0, num(p.Drag, 0)),
          color: p.Color ?? [1, 1, 1],
          size: p.Size ?? 1,
          alpha: p.Transparency ?? 0,
          additive: num(p.LightEmission, 0) >= 0.5,
        };
      }
      case 'Fire': {
        const size = Math.max(2, Math.min(30, num(p.Size, 5)));
        const heat = Math.max(0, Math.min(25, num(p.Heat, 9)));
        const a = c3(p.Color, [0.93, 0.55, 0.27]);
        const b = c3(p.SecondaryColor, [0.55, 0.31, 0.22]);
        return {
          ...base,
          rate: Math.min(this.maxRate, 30),
          life: [0.5, 0.9],
          speed: [heat * 0.6, heat * 0.9],
          spread: 0.35,
          dir: new THREE.Vector3(0, 1, 0),
          drag: 1.2,
          color: [...a, ...b],
          size: [0, size * 0.45, 0.4, size * 0.38, 1, 0],
          alpha: [0, 0.15, 0.7, 0.4, 1, 1],
          additive: true,
          volume: false,
        };
      }
      case 'Smoke': {
        const size = Math.max(0.1, Math.min(100, num(p.Size, 1)));
        const opacity = Math.max(0, Math.min(1, num(p.Opacity, 0.5)));
        return {
          ...base,
          rate: Math.min(this.maxRate, 8),
          life: [2.5, 4],
          speed: [Math.max(0.3, num(p.RiseVelocity, 1)), Math.max(0.5, num(p.RiseVelocity, 1) * 1.6)],
          spread: 0.4,
          dir: new THREE.Vector3(0, Math.sign(num(p.RiseVelocity, 1)) || 1, 0),
          drag: 0.3,
          color: c3(p.Color, [1, 1, 1]),
          size: [0, size * 0.8, 1, size * 3],
          alpha: [0, 1 - opacity, 0.3, 1 - opacity * 0.8, 1, 1],
          additive: false,
          volume: false,
        };
      }
      case 'Sparkles': {
        return {
          ...base,
          rate: Math.min(this.maxRate, 14),
          life: [0.8, 1.4],
          speed: [1.5, 3],
          spread: Math.PI,
          dir: new THREE.Vector3(0, 1, 0),
          color: c3(p.SparkleColor, [0.56, 0.1, 1]).map((v) => Math.min(1, v * 0.7 + 0.3)),
          size: [0, 0.2, 0.3, 0.9, 1, 0],
          alpha: 0,
          additive: true,
        };
      }
    }
    return null;
  }

  private spawn(e: Emitter) {
    const m = this.view.meshOf(e.host)?.matrix;
    if (!m) return;
    const p = new THREE.Vector3();
    const v = new THREE.Vector3();
    if (e.at) p.copy(e.at).add(new THREE.Vector3(rnd(-0.03, 0.03), rnd(-0.03, 0.03), rnd(-0.03, 0.03)));
    else if (e.volume) p.set(rnd(-0.5, 0.5), rnd(-0.5, 0.5), rnd(-0.5, 0.5));
    else p.set(rnd(-0.3, 0.3), 0.5, rnd(-0.3, 0.3));
    p.applyMatrix4(m);
    v.copy(e.dir);
    if (e.spread > 0) {
      const a = Math.random() * Math.PI * 2;
      const s = Math.random() * e.spread;
      const perp1 = Math.abs(v.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(v).normalize() : new THREE.Vector3(1, 0, 0).cross(v).normalize();
      const perp2 = v.clone().cross(perp1);
      v.multiplyScalar(Math.cos(s)).addScaledVector(perp1, Math.sin(s) * Math.cos(a)).addScaledVector(perp2, Math.sin(s) * Math.sin(a));
    }
    v.applyMatrix4(new THREE.Matrix4().extractRotation(m)).normalize().multiplyScalar(rnd(e.speed[0], e.speed[1]));
    (e.additive ? this.glow : this.soft).spawn(e, p, v);
  }

  update(dt: number, camera: THREE.PerspectiveCamera, heightPx: number) {
    if (this.dirty) this.rebuild();
    const scale = heightPx / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.glow.setScale(scale);
    this.soft.setScale(scale);
    const p = new THREE.Vector3();
    const camPos = camera.position;
    for (const e of this.emitters) {
      const mesh = this.view.meshOf(e.host);
      // A part the crew hasn't put down yet doesn't glow; see-through parts do.
      if (!mesh || (!mesh.visible && this.src === editor && Number(this.src.doc.inst[e.host]?.p.Transparency ?? 0) < 0.999)) continue;
      const m = mesh.matrix;
      // Far away emitters slow down (and stop past 400 studs).
      const d = camPos.distanceTo(p.setFromMatrixPosition(m));
      if (d > 400) continue;
      const falloff = d > 150 ? 0.35 : 1;
      e.carry += e.rate * dt * falloff;
      if (e.carry < 1) continue;
      while (e.carry >= 1) {
        e.carry -= 1;
        this.spawn(e);
      }
    }
    this.glow.update(dt);
    this.soft.update(dt);
  }
}

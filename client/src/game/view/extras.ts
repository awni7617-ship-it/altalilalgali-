// Glows around things (Highlight, SelectionBox), beams of light and trails behind moving parts.

import * as THREE from 'three';
import { colorAt, numberAt } from '@shared/sequences';
import type { StudioScene } from '../../studio/engine/scene';
import type { Color3, Vector3 } from '../datatypes';
import type { Game } from '../game';
import { type Instance, Part } from '../instance';
import { toDoc } from '../reflect';
import { worldOf } from '../world';
import type { Mirror } from './mirror';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const three = (v: Vector3) => new THREE.Vector3(v.x, v.y, v.z);
const rgb = (c: Color3, out: THREE.Color) => out.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);

/** A strip of light: beams and trails. */
class Ribbon {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private pos: Float32Array;
  private col: Float32Array;
  constructor(scene: THREE.Scene, private max: number) {
    this.pos = new Float32Array(max * 6);
    this.col = new Float32Array(max * 8);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const index: number[] = [];
    for (let i = 0; i < max - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(index);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        vertexShader: 'attribute vec4 color; varying vec4 vC; void main(){ vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        uniforms: { glow: { value: 0 } },
        // LightEmission 0 covers what's behind it, 1 adds light to it, and anything between does both.
        fragmentShader: 'uniform float glow; varying vec4 vC; void main(){ gl_FragColor = vec4(vC.rgb, 1.0);\n#include <colorspace_fragment>\ngl_FragColor = vec4(gl_FragColor.rgb * vC.a, vC.a * (1.0 - glow));\n}',
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
  }
  put(n: number, a: THREE.Vector3, b: THREE.Vector3, c: [number, number, number], alpha: number) {
    if (n >= this.max) return;
    this.pos.set([a.x, a.y, a.z, b.x, b.y, b.z], n * 6);
    const l = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    this.col.set([l.r, l.g, l.b, alpha, l.r, l.g, l.b, alpha], n * 8);
  }
  done(n: number, glow: number) {
    const m = Math.min(n, this.max);
    const g = this.mesh.geometry;
    g.setDrawRange(0, Math.max(0, m - 1) * 6);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    this.mesh.visible = m > 1;
    this.mesh.material.uniforms.glow.value = glow;
  }
  end() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

interface Track {
  ribbon: Ribbon;
  at: { a: THREE.Vector3; b: THREE.Vector3; t: number }[];
}
interface Glow {
  fill: THREE.MeshBasicMaterial;
  edge: THREE.MeshBasicMaterial;
  group: THREE.Group;
}

export class Extras {
  private beams = new Map<Instance, Ribbon>();
  private trails = new Map<Instance, Track>();
  private glows = new Map<Instance, Glow>();
  constructor(
    private g: Game,
    private view: StudioScene,
    private mirror: Mirror,
  ) {}
  step(eye: THREE.Vector3) {
    this.beam(eye);
    this.trail();
    this.glow();
  }
  private spot(a: unknown) {
    return (a as Instance | undefined)?.isA('Attachment') && (a as Instance).zone === this.g.workspace ? worldOf(a as Instance) : undefined;
  }

  private beam(eye: THREE.Vector3) {
    const want = this.mirror.kept.get('Beam')!;
    for (const [i, r] of this.beams) if (!want.has(i)) {
      r.end();
      this.beams.delete(i);
    }
    for (const i of want) {
      let r = this.beams.get(i);
      if (!r) this.beams.set(i, (r = new Ribbon(this.view.scene, 24)));
      const [c0, c1] = [this.spot(i.get('Attachment0')), this.spot(i.get('Attachment1'))];
      if (!c0 || !c1 || !i.get('Enabled') || i.zone !== this.g.workspace) {
        r.mesh.visible = false;
        continue;
      }
      const [p0, p3] = [three(c0.pos), three(c1.pos)];
      const p1 = p0.clone().addScaledVector(three(c0.right), i.get('CurveSize0') as number);
      const p2 = p3.clone().addScaledVector(three(c1.right), -(i.get('CurveSize1') as number));
      const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
      const bent = !!(i.get('CurveSize0') || i.get('CurveSize1'));
      const n = Math.max(2, Math.min(24, bent ? (i.get('Segments') as number) + 1 : 8));
      const [w0, w1] = [i.get('Width0') as number, i.get('Width1') as number];
      const [col, tr] = [toDoc(i.get('Color')), toDoc(i.get('Transparency'))];
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1);
        const at = curve.getPoint(t);
        const along = bent ? curve.getTangent(t) : p3.clone().sub(p0).normalize();
        const side = (i.get('FaceCamera') ? along.clone().cross(eye.clone().sub(at)) : along.clone().cross(three(c0.up)).cross(along)).normalize().multiplyScalar((w0 + (w1 - w0) * t) / 2);
        if (!i.get('FaceCamera') && side.lengthSq() < 1e-8) side.copy(three(c0.up)).multiplyScalar((w0 + (w1 - w0) * t) / 2);
        r.put(k, at.clone().add(side), at.sub(side), colorAt(col, t), 1 - numberAt(tr, t));
      }
      r.done(n, i.get('LightEmission') as number);
    }
  }

  private trail() {
    const want = this.mirror.kept.get('Trail')!;
    const now = this.g.sched.now;
    for (const [i, t] of this.trails) if (!want.has(i)) {
      t.ribbon.end();
      this.trails.delete(i);
    }
    for (const i of want) {
      let t = this.trails.get(i);
      if (!t) this.trails.set(i, (t = { ribbon: new Ribbon(this.view.scene, 90), at: [] }));
      const [c0, c1] = [this.spot(i.get('Attachment0')), this.spot(i.get('Attachment1'))];
      const life = Math.max(0.03, i.get('Lifetime') as number);
      if (c0 && c1 && i.get('Enabled')) {
        const [a, b] = [three(c0.pos), three(c1.pos)];
        const last = t.at[t.at.length - 1];
        const gap = Math.max(i.get('MinLength') as number, 0.05);
        if (!last || last.a.distanceTo(a) > gap || last.b.distanceTo(b) > gap || now - last.t > life / 60) t.at.push({ a, b, t: now });
        else Object.assign(last, { a, b, t: now });
      }
      while (t.at.length && now - t.at[0].t > life) t.at.shift();
      while (t.at.length > 90) t.at.splice(1, 1);
      const [col, tr, wide] = [toDoc(i.get('Color')), toDoc(i.get('Transparency')), toDoc(i.get('WidthScale'))];
      const n = t.at.length;
      for (let k = 0; k < n; k++) {
        const s = t.at[n - 1 - k];
        const age = Math.min(1, (now - s.t) / life);
        const w = numberAt(wide, age);
        const mid = s.a.clone().add(s.b).multiplyScalar(0.5);
        t.ribbon.put(k, mid.clone().lerp(s.a, w), mid.clone().lerp(s.b, w), colorAt(col, age), 1 - numberAt(tr, age));
      }
      t.ribbon.done(n, i.get('LightEmission') as number);
    }
  }

  /** Highlights fill a thing with color and draw an edge around it, through walls if they say so. */
  private glow() {
    const want = new Set([...this.mirror.kept.get('Highlight')!, ...this.mirror.kept.get('SelectionBox')!]);
    for (const [i, h] of this.glows) if (!want.has(i)) this.unglow(i, h);
    for (const i of want) {
      const box = i.cls.name === 'SelectionBox';
      const on = (i.get('Adornee') as Instance | undefined) ?? (box ? undefined : (i.parent ?? undefined));
      let h = this.glows.get(i);
      const show = box ? i.get('Visible') !== false : i.get('Enabled') !== false;
      if (!on || on.zone !== this.g.workspace || !show) {
        if (h) h.group.visible = false;
        continue;
      }
      if (!h) {
        const mat = (side: THREE.Side) => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side });
        this.glows.set(i, (h = { fill: mat(THREE.FrontSide), edge: mat(THREE.BackSide), group: new THREE.Group() }));
        h.group.matrixAutoUpdate = false;
        h.group.renderOrder = 6;
        this.view.scene.add(h.group);
      }
      h.group.visible = true;
      const top = !box && (i.get('DepthMode') as { name: string }).name === 'AlwaysOnTop';
      h.fill.depthTest = !top;
      h.edge.depthTest = true;
      h.fill.opacity = 1 - (i.get(box ? 'SurfaceTransparency' : 'FillTransparency') as number);
      h.edge.opacity = 1 - (i.get(box ? 'Transparency' : 'OutlineTransparency') as number);
      rgb(i.get(box ? 'SurfaceColor3' : 'FillColor') as Color3, h.fill.color);
      rgb(i.get(box ? 'Color3' : 'OutlineColor') as Color3, h.edge.color);
      const parts = (on instanceof Part ? [on, ...on.below()] : [...on.below()]).filter((p): p is Part => p instanceof Part && ((p.p.Transparency as number) ?? 0) < 0.99).slice(0, 80);
      const line = box ? (i.get('LineThickness') as number) * 2 : 0.14;
      while (h.group.children.length < parts.length * 2) {
        const m = new THREE.Mesh(BOX, h.group.children.length % 2 ? h.edge : h.fill);
        m.matrixAutoUpdate = false;
        h.group.add(m);
      }
      h.group.children.forEach((o, n) => {
        const p = parts[n >> 1];
        const m = o as THREE.Mesh;
        const opacity = (n % 2 ? h!.edge : h!.fill).opacity;
        m.visible = !!p && opacity > 0.01;
        if (!m.visible) return;
        const mesh = this.view.meshOf(p.id);
        m.geometry = mesh?.geometry ?? BOX;
        const at = this.mirror.shift(p) ?? p.cf;
        const grow = n % 2 ? line : 0.02;
        const k = mesh?.scale ?? p.size;
        const [x, y, z] = [k.x + grow, k.y + grow, k.z + grow];
        m.matrix.set(at.a * x, at.b * y, at.c * z, at.x, at.d * x, at.e * y, at.f * z, at.y, at.g * x, at.h * y, at.i * z, at.z, 0, 0, 0, 1);
        m.matrixWorld.copy(m.matrix);
      });
    }
  }
  private unglow(i: Instance, h: Glow) {
    h.group.removeFromParent();
    h.fill.dispose();
    h.edge.dispose();
    this.glows.delete(i);
  }
  dispose() {
    for (const r of this.beams.values()) r.end();
    for (const t of this.trails.values()) t.ribbon.end();
    for (const [i, h] of this.glows) this.unglow(i, h);
  }
}

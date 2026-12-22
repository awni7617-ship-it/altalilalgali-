// What the 3D view draws of a running game: a small copy of its parts, lights and sky, kept up to
// date from what changed each frame. Parts sit straight under Workspace here (models don't matter
// for drawing), and parts that only moved are moved directly.

import { classProps, isPart } from '@shared/classes';
import type { Doc, Inst, PropValue } from '@shared/types';
import type { Pose, SceneSource, StudioScene } from '../../studio/engine/scene';
import type { Game } from '../game';
import { Instance, Part } from '../instance';
import { toDoc } from '../reflect';

/** The body parts Zest's own character stands in for. */
export const LIMBS = new Set(['HumanoidRootPart', 'Head', 'UpperTorso', 'LowerTorso', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand', 'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot']);
const LIGHTS = new Set(['PointLight', 'SpotLight', 'SurfaceLight']);
const EMITTERS = new Set(['ParticleEmitter', 'Fire', 'Smoke', 'Sparkles']);
const MOVES = new Set(['CFrame', 'Position', 'Orientation', 'Rotation', 'AssemblyLinearVelocity', 'AssemblyAngularVelocity', 'Velocity', 'RotVelocity', 'Anchored', 'CanCollide', 'CanTouch', 'CanQuery', 'Name', 'Parent', 'CollisionGroup', 'Massless', 'Occupant']);
const MESHES: Record<string, string> = { Sphere: 'Ball', Head: 'Ball', Cylinder: 'Cylinder' };
/** Things the extras (extras.ts), signs and tags look after, by class. */
const KEPT = ['Highlight', 'SelectionBox', 'Beam', 'Trail', 'BillboardGui', 'SurfaceGui', 'ForceField'];

export const isRig = (m: Instance | null | undefined) => !!m?.x?.rig && !m.x.broken;
/** The part something is on, looking up through attachments. */
export function hostOf(i: Instance): Part | undefined {
  let a = i.parent;
  if (a?.isA('Attachment')) a = a.parent;
  return a instanceof Part ? a : undefined;
}

export class Mirror implements SceneSource {
  readonly doc: Doc;
  private ws: Inst;
  private light: Inst;
  private listeners = new Set<Parameters<SceneSource['on']>[0]>();
  /** Parts being drawn. */
  private shown = new Map<string, Part>();
  private hosts = new Map<string, Part>();
  readonly kept = new Map<string, Set<Instance>>(KEPT.map((k) => [k, new Set<Instance>()]));
  readonly rigs = new Set<Instance>();
  /** Where held and worn things go so they stay on the animated body (folk.ts). */
  shift: (p: Part) => Pose | undefined = () => undefined;
  /** The screen filter changed (blur, color correction). */
  onLook: () => void = () => undefined;
  onEmitters: () => void = () => undefined;
  /** This frame's changes, for whoever else draws from them. */
  touched = new Map<Instance, Set<string> | null>();
  shuffled = new Set<Instance>();

  constructor(private g: Game) {
    const node = (id: string, cls: string, parent: string | null, p: Inst['p'] = {}): Inst => ({ id, cls, name: cls, parent, children: [], p });
    this.ws = node(g.workspace.id, 'Workspace', 'root');
    const l = g.service('Lighting');
    this.light = node(l.id, 'Lighting', 'root', props(l));
    this.doc = { root: 'root', inst: { root: { ...node('root', 'DataModel', null), children: [this.ws.id, this.light.id] }, [this.ws.id]: this.ws, [this.light.id]: this.light } };
    for (const i of g.root.below()) g.shuffled.add(i);
    this.read(new Set());
  }

  on(fn: Parameters<SceneSource['on']>[0]) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  pose(id: string): Pose | undefined {
    const p = this.shown.get(id);
    return p && (this.shift(p) ?? p.cf);
  }

  /** Bring the picture up to date with the frame that just ran. */
  flush(view: StudioScene) {
    const ids = new Set<string>();
    const slid = this.read(ids);
    if (ids.size) for (const f of this.listeners) f(ids, 'local');
    for (const p of slid) {
      const s = this.shown.has(p.id) && (this.shift(p) ?? p.cf);
      if (s) view.move(p.id, s);
    }
  }

  private read(ids: Set<string>): Part[] {
    const g = this.g;
    this.shuffled = new Set(g.shuffled);
    this.touched = new Map(g.touched);
    const slid = [...g.slid];
    g.shuffled.clear();
    g.touched.clear();
    g.slid.clear();
    const redo = new Set<Part>();
    let env = false;
    for (const i of this.shuffled) {
      const inWorld = i.zone === g.workspace;
      if (i instanceof Part) redo.add(i);
      else if (LIGHTS.has(i.cls.name) || EMITTERS.has(i.cls.name) || i.isA('Decal') || i.isA('Attachment') || i.isA('DataModelMesh')) {
        const was = this.hosts.get(i.id);
        if (was) redo.add(was);
        const now = inWorld ? hostOf(i) : undefined;
        if (now) {
          redo.add(now);
          this.hosts.set(i.id, now);
        } else this.hosts.delete(i.id);
        if (EMITTERS.has(i.cls.name)) this.onEmitters();
      } else if (i.isA('Model')) {
        if (!i.x?.rig) continue;
        if (inWorld) this.rigs.add(i);
        else this.rigs.delete(i);
        for (const c of i.children) if (c instanceof Part) redo.add(c);
      } else if (i.zone?.cls.name === 'Lighting' || i.isA('PostEffect') || i.isA('Sky') || i.isA('Atmosphere')) env = true;
      const kept = this.kept.get(i.cls.name);
      if (kept) i.zone && i.zone.cls.name !== 'StarterGui' && i.zone.cls.name !== 'ReplicatedStorage' && i.zone.cls.name !== 'ServerStorage' ? kept.add(i) : kept.delete(i);
    }
    for (const [i, names] of this.touched) {
      if (i instanceof Part) {
        if (!names) redo.add(i);
        else for (const n of names) if (!MOVES.has(n)) { redo.add(i); break; }
      } else if (this.hosts.has(i.id)) {
        redo.add(this.hosts.get(i.id)!);
        if (EMITTERS.has(i.cls.name)) this.onEmitters();
      } else if (i.zone?.cls.name === 'Lighting') env = true;
    }
    for (const p of redo) this.draw(p, ids);
    if (env) this.sky(ids);
    return slid;
  }

  /** Put a part (and what's on it) in the picture, bring it up to date, or take it out. */
  private draw(p: Part, ids: Set<string>) {
    const old = this.doc.inst[p.id];
    ids.add(p.id);
    if (old) for (const c of old.children) this.drop(c, ids);
    const limb = isRig(p.parent) && LIMBS.has(p.name);
    const here = p.zone === this.g.workspace && !p.isA('Terrain');
    const on: Inst[] = [];
    if (here) for (const c of p.children) this.thing(c, p.id, on);
    if (!here || (limb && !on.length)) {
      if (old) {
        delete this.doc.inst[p.id];
        this.ws.children = this.ws.children.filter((c) => c !== p.id);
        this.shown.delete(p.id);
      }
      return;
    }
    const mesh = p.childOf('SpecialMesh');
    const shape = mesh ? MESHES[toDoc(mesh.get('MeshType')) as string] : undefined;
    const v: Inst['p'] = { Position: [p.cf.x, p.cf.y, p.cf.z], Orientation: [0, 0, 0], Size: [p.size.x, p.size.y, p.size.z] };
    for (const n of ['Color', 'Material', 'Transparency', 'Reflectance', 'CastShadow']) v[n] = toDoc(p.get(n));
    // Scripts may hide a part only for this player.
    const local = (p.p.LocalTransparencyModifier as number) ?? 0;
    if (local > 0) v.Transparency = 1 - (1 - Number(v.Transparency ?? 0)) * (1 - local);
    if (limb) v.Transparency = 1;
    if (p.cls.prop('Shape')) v.Shape = toDoc(p.get('Shape'));
    if (shape) v.Shape = shape;
    const cls = p.cls.name;
    const i: Inst = { id: p.id, cls: isPart(cls) && !shape && cls !== 'MeshPart' ? cls : 'Part', name: p.name, parent: this.ws.id, children: on.filter((c) => c.parent === p.id).map((c) => c.id), p: v };
    for (const c of on) {
      this.doc.inst[c.id] = c;
      ids.add(c.id);
    }
    if (!old) this.ws.children.push(p.id);
    this.doc.inst[p.id] = i;
    this.shown.set(p.id, p);
  }
  /** A light, a decal, an emitter, or an attachment with emitters in it. */
  private thing(c: Instance, host: string, out: Inst[]) {
    const n = c.cls.name;
    if (LIGHTS.has(n) || EMITTERS.has(n) || n === 'Decal' || n === 'Texture') out.push({ id: c.id, cls: n, name: c.name, parent: host, children: [], p: props(c) });
    else if (c.isA('Attachment')) {
      const at = c.children.filter((e) => EMITTERS.has(e.cls.name));
      for (const l of c.children) if (LIGHTS.has(l.cls.name)) this.thing(l, host, out);
      if (!at.length) return;
      const pos = c.get('Position') as { x: number; y: number; z: number };
      out.push({ id: c.id, cls: 'Attachment', name: c.name, parent: host, children: at.map((e) => e.id), p: { Position: [pos.x, pos.y, pos.z], Orientation: [0, 0, 0] } });
      for (const e of at) out.push({ id: e.id, cls: e.cls.name, name: e.name, parent: c.id, children: [], p: props(e) });
    }
  }
  private drop(id: string, ids: Set<string>) {
    const i = this.doc.inst[id];
    if (!i) return;
    ids.add(id);
    for (const c of i.children) this.drop(c, ids);
    delete this.doc.inst[id];
  }

  private sky(ids: Set<string>) {
    const l = this.g.service('Lighting');
    for (const c of this.light.children) this.drop(c, ids);
    this.light.p = props(l);
    this.light.children = [];
    for (const c of l.children) {
      if (c.cls.name !== 'Sky' && c.cls.name !== 'Atmosphere') continue;
      this.doc.inst[c.id] = { id: c.id, cls: c.cls.name, name: c.name, parent: this.light.id, children: [], p: props(c) };
      this.light.children.push(c.id);
    }
    ids.add(this.light.id);
    this.onLook();
  }

  /** Blur and color correction, as a CSS filter for the whole picture. */
  filter(): string {
    const out: string[] = [];
    for (const from of [this.g.service('Lighting'), this.g.m.camera]) {
      for (const e of from.children) {
        if (!e.isA('PostEffect') || !e.get('Enabled')) continue;
        if (e.cls.name === 'BlurEffect') {
          const s = (e.get('Size') as number) / 4;
          if (s > 0.1) out.push(`blur(${s.toFixed(1)}px)`);
        } else if (e.cls.name === 'ColorCorrectionEffect') {
          const [b, c, s] = [e.get('Brightness') as number, e.get('Contrast') as number, e.get('Saturation') as number];
          if (b) out.push(`brightness(${Math.max(0, 1 + b).toFixed(3)})`);
          if (c) out.push(`contrast(${Math.max(0, 1 + c).toFixed(3)})`);
          if (s) out.push(`saturate(${Math.max(0, 1 + s).toFixed(3)})`);
        }
      }
    }
    return out.join(' ');
  }
  /** The color ColorCorrection washes over the picture, for a tinted sheet over it. */
  tint(): string {
    for (const e of this.g.service('Lighting').children) {
      if (e.cls.name !== 'ColorCorrectionEffect' || !e.get('Enabled')) continue;
      const c = e.get('TintColor') as { r: number; g: number; b: number };
      if (c.r + c.g + c.b < 2.97) return `rgb(${[c.r, c.g, c.b].map((v) => Math.round(v * 255)).join(',')})`;
    }
    return '';
  }
}

/** An object's properties the way a saved place has them. */
function props(i: Instance): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const d of classProps(i.cls.name)) {
    if (d.type === 'source' || d.name === 'FontWeight' || !i.cls.prop(d.name)) continue;
    out[d.name] = toDoc(i.get(d.name));
  }
  return out;
}

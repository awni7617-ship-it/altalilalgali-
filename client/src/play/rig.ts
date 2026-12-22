// The characters made in Blender (blender/characters.py): a blocky body on a 15-bone rig, the
// hats, hair and tools, and every animation. Loaded once from the bundle, then cloned for you and
// each AI helper. A Character plays clips with smooth blends, wears a look (skin, shirt, pants,
// hair, hat, face) and can swap its body for your real Roblox avatar's parts.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BODY_PARTS, DEFAULT_LOOK, type BodyColors, type BodyPart, type Face, type Look } from '@shared/avatar';
import glb from './models/characters.glb?b64';

export { BODY_PARTS, type BodyPart } from '@shared/avatar';

export const CLIPS = ['Idle', 'Walk', 'Run', 'Jump', 'Fall', 'Fly', 'Build', 'Hammer', 'Drill', 'Weld', 'Roll', 'Carry', 'Place', 'Cast', 'Type', 'Paint', 'Wave', 'Cheer', 'Dance', 'Think', 'Point', 'Sit'] as const;
export type ClipName = (typeof CLIPS)[number];

export const TOOLS = ['Hammer', 'Drill', 'Torch', 'Roller', 'Crate', 'Mask', 'Wand', 'Brush', 'Tablet', 'Clipboard'] as const;
export { DEFAULT_LOOK, FACES, HAIRS, HATS, type BodyColors, type Face, type Hair, type Hat, type Look } from '@shared/avatar';

// ---- loading --------------------------------------------------------------------------------------

interface Template {
  scene: THREE.Object3D;
  clips: Map<string, THREE.AnimationClip>;
}

let loading: Promise<Template> | undefined;
let ready: Template | undefined;

export function loadRig(): Promise<Template> {
  if (!loading) {
    loading = new Promise<Template>((resolve, reject) => {
      const bin = atob(glb);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      new GLTFLoader().parse(
        buf.buffer,
        '',
        (gltf) => {
          gltf.scene.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) {
              m.castShadow = !o.name.startsWith('Face');
              m.receiveShadow = false;
            }
          });
          ready = { scene: gltf.scene, clips: new Map(gltf.animations.map((c) => [c.name, c])) };
          resolve(ready);
        },
        (err) => reject(err),
      );
    });
  }
  return loading;
}

/** The loaded template, if it's ready (characters build themselves the moment it is). */
export const rigReady = () => ready;

// ---- faces ----------------------------------------------------------------------------------------

const faceCache = new Map<string, THREE.Texture>();

/** A face drawn on a transparent square: simple shapes, in the blocky-game spirit. */
export function faceTexture(kind: Face): THREE.Texture {
  const hit = faceCache.get(kind);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  x.fillStyle = x.strokeStyle = '#1b1b1f';
  x.lineCap = 'round';
  x.lineWidth = 7;
  const eye = (cx: number, cy: number, h = 22) => {
    x.beginPath();
    x.roundRect(cx - 7, cy - h / 2, 14, h, 7);
    x.fill();
  };
  const closed = (cx: number, cy: number) => {
    x.beginPath();
    x.arc(cx, cy + 6, 10, Math.PI * 1.15, Math.PI * 1.85);
    x.stroke();
  };
  const mouth = (w: number, depth: number, y = 82) => {
    x.beginPath();
    x.moveTo(64 - w, y);
    x.quadraticCurveTo(64, y + depth, 64 + w, y);
    x.stroke();
  };
  switch (kind) {
    case 'grin':
      eye(44, 50);
      eye(84, 50);
      x.beginPath();
      x.moveTo(36, 76);
      x.quadraticCurveTo(64, 112, 92, 76);
      x.closePath();
      x.fill();
      x.fillStyle = '#ffffff';
      x.fillRect(46, 77, 36, 7);
      break;
    case 'happy':
      closed(44, 48);
      closed(84, 48);
      mouth(22, 22);
      break;
    case 'wink':
      eye(44, 50);
      closed(84, 48);
      mouth(20, 18);
      break;
    case 'focus':
      eye(44, 54, 16);
      eye(84, 54, 16);
      x.lineWidth = 6;
      x.beginPath();
      x.moveTo(32, 38);
      x.lineTo(54, 44);
      x.moveTo(96, 38);
      x.lineTo(74, 44);
      x.stroke();
      x.lineWidth = 7;
      mouth(14, 4, 86);
      break;
    case 'cool':
      x.beginPath();
      x.roundRect(26, 40, 34, 22, 6);
      x.roundRect(68, 40, 34, 22, 6);
      x.fill();
      x.fillRect(56, 44, 16, 6);
      mouth(18, 14);
      break;
    case 'surprised':
      eye(44, 48, 26);
      eye(84, 48, 26);
      x.beginPath();
      x.ellipse(64, 88, 9, 12, 0, 0, Math.PI * 2);
      x.fill();
      break;
    default:
      eye(44, 50);
      eye(84, 50);
      mouth(20, 18);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false; // glTF UVs start at the top
  t.anisotropy = 4;
  faceCache.set(kind, t);
  return t;
}

// ---- a character ----------------------------------------------------------------------------------

const REGION: Record<BodyPart, keyof BodyColors> = {
  Head: 'head',
  UpperTorso: 'torso',
  LowerTorso: 'torso',
  LeftUpperArm: 'leftArm',
  LeftLowerArm: 'leftArm',
  LeftHand: 'leftArm',
  RightUpperArm: 'rightArm',
  RightLowerArm: 'rightArm',
  RightHand: 'rightArm',
  LeftUpperLeg: 'leftLeg',
  LeftLowerLeg: 'leftLeg',
  LeftFoot: 'leftLeg',
  RightUpperLeg: 'rightLeg',
  RightLowerLeg: 'rightLeg',
  RightFoot: 'rightLeg',
};

/** The color each body part gets from a look. */
export function partColors(look: Look): Record<BodyPart, string> {
  const body = (r: keyof BodyColors) => look.body?.[r] ?? look.skin;
  const out = {} as Record<BodyPart, string>;
  for (const p of BODY_PARTS) out[p] = body(REGION[p]);
  if (look.shirt) {
    out.UpperTorso = look.shirt;
    if (look.sleeves !== 'none') out.LeftUpperArm = out.RightUpperArm = look.shirt;
    if (look.sleeves === 'long') out.LeftLowerArm = out.RightLowerArm = look.shirt;
  }
  if (look.pants) {
    out.LowerTorso = out.LeftUpperLeg = out.LeftLowerLeg = out.RightUpperLeg = out.RightLowerLeg = look.pants;
    out.LeftFoot = out.RightFoot = look.shoes ?? new THREE.Color(look.pants).multiplyScalar(0.6).getStyle();
  } else if (look.shoes) out.LeftFoot = out.RightFoot = look.shoes;
  return out;
}

export interface CharacterOptions {
  look?: Look;
  /** Accessories to wear (Jetpack, tools...), besides the look's hair and hat. */
  wear?: string[];
  /** Color for Acc_Main (hats, tools, jetpack trim). */
  accent?: string;
}

export class Character {
  /** Feet at the origin, facing -Z. */
  readonly root = new THREE.Group();
  private model?: THREE.Object3D;
  private mixer?: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current?: THREE.AnimationAction;
  private currentName = '';
  private nodes = new Map<string, THREE.Object3D>();
  private look: Look;
  private wear: string[];
  private accent: string;
  private avatarParts: THREE.Object3D[] = [];
  private pending: { name: ClipName; opts: PlayOptions } | null = null;
  /** What a game's scripts did to single parts: another color, or see-through. */
  private painted: Partial<Record<BodyPart, { color?: string; alpha: number }>> = {};

  constructor(opts: CharacterOptions = {}) {
    this.look = opts.look ?? DEFAULT_LOOK;
    this.wear = opts.wear ?? [];
    this.accent = opts.accent ?? '#ffffff';
    const t = rigReady();
    if (t) this.build(t);
    else void loadRig().then((tpl) => this.build(tpl));
  }

  get loaded() {
    return !!this.model;
  }

  private build(t: Template) {
    if (this.model) return;
    const model = t.scene.clone(true);
    model.traverse((o) => {
      this.nodes.set(o.name, o);
      const m = o as THREE.Mesh;
      if (m.isMesh) m.material = (m.material as THREE.Material).clone();
    });
    this.model = model;
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    for (const [name, clip] of t.clips) this.actions.set(name, this.mixer.clipAction(clip));
    this.apply();
    if (this.avatarParts.length) this.mountAvatar();
    const p = this.pending ?? { name: 'Idle' as ClipName, opts: {} };
    this.pending = null;
    this.play(p.name, { ...p.opts, fade: 0 });
  }

  /** A node from the model: a bone (Head, RightHand), a mesh or an effect point (Tip_Wand, Flame_L). */
  node(name: string): THREE.Object3D | undefined {
    return this.nodes.get(name);
  }

  setLook(look: Look) {
    this.look = look;
    this.apply();
  }

  paint(part: BodyPart, color: string | undefined, alpha: number) {
    const old = this.painted[part];
    if (old ? old.color === color && old.alpha === alpha : !color && alpha === 1) return;
    this.painted[part] = { color, alpha };
    this.apply();
  }

  setWear(wear: string[], accent?: string) {
    this.wear = wear;
    if (accent) this.accent = accent;
    this.apply();
  }

  private apply() {
    if (!this.model) return;
    const look = this.look;
    const colors = partColors(look);
    const usingAvatar = this.avatarParts.length > 0;
    const alpha = (p: BodyPart) => this.painted[p]?.alpha ?? 1;
    const fade = (m: THREE.Mesh, a: number) => {
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        mat.transparent = a < 1;
        mat.opacity = a;
      }
    };
    for (const o of this.avatarParts) {
      const a = alpha(o.userData.part as BodyPart);
      o.visible = a > 0.01;
      if (a < 1 || o.userData.faded) o.traverse((m) => (m as THREE.Mesh).isMesh && fade(m as THREE.Mesh, a));
      o.userData.faded = a < 1;
    }
    const shown = new Set<string>(this.wear);
    if (!usingAvatar) {
      if (look.hair) shown.add(look.hair);
      if (look.hat) shown.add(look.hat);
      if (look.glasses) shown.add('Glasses');
    }
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (o.name.startsWith('Body_')) {
        const part = o.name.slice(5) as BodyPart;
        o.visible = !usingAvatar && alpha(part) > 0.01;
        fade(m, alpha(part));
        mat.color.set(this.painted[part]?.color ?? colors[part] ?? look.skin);
        mat.roughness = 0.55;
        mat.metalness = 0;
      } else if (o.name === 'Face') {
        o.visible = !usingAvatar && alpha('Head') > 0.5;
        mat.map = faceTexture(look.face ?? 'smile');
        mat.color.set('#ffffff');
        mat.transparent = true;
        mat.alphaTest = 0.4;
        mat.depthWrite = false;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
        mat.needsUpdate = true;
      } else if (o.name.startsWith('Acc_')) {
        const name = o.name.slice(4).replace(/_\d+$/, '');
        o.visible = shown.has(name) && alpha('Head') > 0.01;
      }
      // Accessory materials (a mesh can have several, split into child meshes by the loader).
      const mname = mat.name;
      if (mname === 'Acc_Main') mat.color.set(name2accent(o, this.look, this.accent));
      else if (mname === 'Acc_Hair') mat.color.set(look.hairColor ?? '#3b2a20');
      else if (mname === 'Acc_Glow') {
        const g = new THREE.Color(this.accent).lerp(new THREE.Color('#ffffff'), 0.45);
        mat.color.copy(g);
        mat.emissive.copy(g);
        mat.emissiveIntensity = 1.4;
      }
    });
    // Accessories made of several materials come in as a group of meshes.
    this.model.traverse((o) => {
      if (o.name.startsWith('Acc_') && !(o as THREE.Mesh).isMesh) {
        const vis = shown.has(o.name.slice(4).replace(/_\d+$/, ''));
        o.visible = vis && alpha('Head') > 0.01;
      }
    });
  }

  /**
   * Wear your real avatar: each mesh is placed in the character's own space (feet at the origin,
   * facing -Z, 5.2 studs tall) and fixed to the bone it belongs to, so it moves with the animations.
   */
  useAvatar(parts: Partial<Record<BodyPart, THREE.Object3D>>) {
    this.clearAvatar();
    this.avatarParts = Object.entries(parts)
      .filter(([, o]) => o)
      .map(([part, o]) => {
        o!.userData.part = part;
        return o!;
      });
    if (this.model) this.mountAvatar();
  }

  clearAvatar() {
    for (const o of this.avatarParts) o.removeFromParent();
    this.avatarParts = [];
    this.apply();
  }

  get wearingAvatar() {
    return this.avatarParts.length > 0;
  }

  private mountAvatar() {
    if (!this.model) return;
    for (const o of this.avatarParts) {
      const part = o.userData.part as BodyPart;
      const bone = this.nodes.get(part);
      if (!bone) continue;
      // Joints have no rest rotation, so undoing the joint's rest position puts the part back where it was.
      const [x, y, z] = JOINTS[part];
      o.position.set(-x, -y, -z);
      o.quaternion.identity();
      o.scale.set(1, 1, 1);
      bone.add(o);
    }
    this.apply();
  }

  /** Play a clip, blending from the one before. */
  play(name: ClipName, opts: PlayOptions = {}) {
    if (!this.mixer) {
      this.pending = { name, opts };
      return;
    }
    const next = this.actions.get(name);
    if (!next) return;
    if (opts.speed !== undefined) next.timeScale = opts.speed;
    if (this.current === next && this.currentName === name && !opts.restart) return;
    const fade = opts.fade ?? 0.2;
    next.reset();
    next.setLoop(opts.once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = !!opts.once;
    next.enabled = true;
    next.setEffectiveWeight(1);
    if (this.current && this.current !== next && fade > 0) next.crossFadeFrom(this.current, fade, false);
    else if (this.current && this.current !== next) this.current.stop();
    next.play();
    this.current = next;
    this.currentName = name;
  }

  get clip() {
    return this.currentName;
  }

  /** How far into the current clip it is (seconds). */
  get clipTime() {
    return this.current?.time ?? 0;
  }

  setSpeed(s: number) {
    if (this.current) this.current.timeScale = s;
  }

  update(dt: number) {
    this.mixer?.update(dt);
  }

  dispose() {
    this.mixer?.stopAllAction();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) mat.dispose();
      if (this.avatarParts.some((p) => p === o || isUnder(o, p))) m.geometry.dispose();
    });
    this.root.removeFromParent();
  }
}

export interface PlayOptions {
  fade?: number;
  speed?: number;
  once?: boolean;
  restart?: boolean;
}

function isUnder(o: THREE.Object3D, root: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === root) return true;
  return false;
}

/** Hats keep their own color when the look names one; everything else takes the accent. */
function name2accent(o: THREE.Object3D, look: Look, accent: string): string {
  let n: THREE.Object3D | null = o;
  while (n && !n.name.startsWith('Acc_')) n = n.parent;
  const name = n?.name.slice(4).replace(/_\d+$/, '') ?? '';
  if (look.hat && name === look.hat && look.hatColor) return look.hatColor;
  return accent;
}

/** Where each joint sits in the rest pose (feet at 0, facing -Z), for fitting an avatar to the rig. */
export const JOINTS: Record<BodyPart, [number, number, number]> = {
  LowerTorso: [0, 2.2, 0],
  UpperTorso: [0, 2.4, 0],
  Head: [0, 4.0, 0],
  LeftUpperArm: [-1.5, 3.85, 0],
  LeftLowerArm: [-1.5, 3.0, 0],
  LeftHand: [-1.5, 2.3, 0],
  RightUpperArm: [1.5, 3.85, 0],
  RightLowerArm: [1.5, 3.0, 0],
  RightHand: [1.5, 2.3, 0],
  LeftUpperLeg: [-0.5, 2.0, 0],
  LeftLowerLeg: [-0.5, 1.1, 0],
  LeftFoot: [-0.5, 0.3, 0],
  RightUpperLeg: [0.5, 2.0, 0],
  RightLowerLeg: [0.5, 1.1, 0],
  RightFoot: [0.5, 0.3, 0],
};

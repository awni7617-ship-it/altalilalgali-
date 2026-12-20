// The characters in Play view: your blocky avatar (walk, jump and fall poses) and the AI team's
// hover-bots (bobbing, leaning into turns, waving a tool arm while they work).

import * as THREE from 'three';

const std = (color: THREE.ColorRepresentation, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...extra });

function box(w: number, h: number, d: number, mat: THREE.Material, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = shadow;
  return m;
}

/** A limb that swings from its top: the group sits at the joint, the mesh hangs below it. */
function limb(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, 0);
  const m = box(w, h, d, mat);
  m.position.y = -h / 2;
  pivot.add(m);
  return pivot;
}

export interface PlayerLook {
  shirt: string;
  pants: string;
  skin: string;
}

const LOOKS: PlayerLook[] = [
  { shirt: '#2f7de1', pants: '#2b2f3a', skin: '#ffcc99' },
  { shirt: '#e5484d', pants: '#1f2a44', skin: '#f2c094' },
  { shirt: '#2fbf71', pants: '#283041', skin: '#c68e5f' },
  { shirt: '#ff9f1c', pants: '#22333b', skin: '#8d5b3c' },
  { shirt: '#8e5cf7', pants: '#2b2d42', skin: '#ffd5b0' },
];

/** A look picked from a name, so you always look the same. */
export function lookFor(name: string): PlayerLook {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return LOOKS[h % LOOKS.length];
}

export class PlayerAvatar {
  readonly root = new THREE.Group();
  private armL: THREE.Group;
  private armR: THREE.Group;
  private legL: THREE.Group;
  private legR: THREE.Group;
  private body = new THREE.Group();
  private phase = 0;
  private landing = 0;

  constructor(look: PlayerLook) {
    const skin = std(look.skin);
    const shirt = std(look.shirt);
    const pants = std(look.pants);
    // Character origin is its middle: feet at -2.5, top of head at +2.7.
    this.root.add(this.body);
    const torso = box(2, 2, 1, shirt);
    torso.position.y = 0.5;
    this.body.add(torso);
    const head = box(1.25, 1.25, 1.25, skin);
    head.position.y = 2.15;
    this.body.add(head);
    const dark = new THREE.MeshBasicMaterial({ color: 0x1d1d22 });
    for (const x of [-0.27, 0.27]) {
      const eye = box(0.16, 0.26, 0.04, dark, false);
      eye.position.set(x, 2.28, -0.64);
      this.body.add(eye);
    }
    const smile = box(0.5, 0.08, 0.04, dark, false);
    smile.position.set(0, 1.9, -0.64);
    this.body.add(smile);
    this.armL = limb(1, 2, 1, skin, -1.5, 1.5);
    this.armR = limb(1, 2, 1, skin, 1.5, 1.5);
    // Sleeves.
    for (const arm of [this.armL, this.armR]) {
      const sleeve = box(1.02, 0.7, 1.02, shirt);
      sleeve.position.y = -0.35;
      arm.add(sleeve);
    }
    this.legL = limb(1, 2, 1, pants, -0.5, -0.5);
    this.legR = limb(1, 2, 1, pants, 0.5, -0.5);
    this.body.add(this.armL, this.armR, this.legL, this.legR);
  }

  /** speed: horizontal studs/s; vy: vertical speed. */
  animate(dt: number, speed: number, grounded: boolean, vy: number, wave = 0) {
    const moving = Math.min(1, speed / 14);
    if (grounded) {
      this.phase += dt * (4 + speed * 0.42);
      const s = Math.sin(this.phase) * 0.95 * moving;
      this.legL.rotation.x = s;
      this.legR.rotation.x = -s;
      this.armL.rotation.x = -s * 0.85;
      this.armR.rotation.x = s * 0.85;
      this.armL.rotation.z = this.armR.rotation.z = 0;
      // A little bounce while walking, and a squash on landing.
      this.body.position.y = Math.abs(Math.sin(this.phase)) * 0.18 * moving - this.landing * 0.35;
      this.landing = Math.max(0, this.landing - dt * 5);
    } else {
      // Jumping: arms up; falling: arms out.
      const up = vy > 0;
      const k = 1 - Math.exp(-dt * 14);
      this.armL.rotation.x += ((up ? -2.6 : -0.6) - this.armL.rotation.x) * k;
      this.armR.rotation.x += ((up ? -2.6 : -0.6) - this.armR.rotation.x) * k;
      this.armL.rotation.z += ((up ? 0 : -0.7) - this.armL.rotation.z) * k;
      this.armR.rotation.z += ((up ? 0 : 0.7) - this.armR.rotation.z) * k;
      this.legL.rotation.x += (0.35 - this.legL.rotation.x) * k;
      this.legR.rotation.x += (-0.25 - this.legR.rotation.x) * k;
      this.body.position.y = 0;
      if (vy < -30) this.landing = 1;
    }
    if (wave > 0) {
      this.armR.rotation.z = 2.6 + Math.sin(performance.now() / 110) * 0.35;
      this.armR.rotation.x = 0;
    }
  }
}

// ---- the AI team's bots --------------------------------------------------------------------------

let glowTex: THREE.Texture | undefined;
/** A soft round dot for glows and sparkles. */
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export class BotAvatar {
  readonly root = new THREE.Group();
  /** Where the build beam starts (the tool arm's tip), in world space after update. */
  readonly hand = new THREE.Object3D();
  private body = new THREE.Group();
  private armL: THREE.Group;
  private armR: THREE.Group;
  private tip: THREE.Mesh;
  private flame: THREE.Sprite;
  private eyes: THREE.Mesh[] = [];
  private t = Math.random() * 10;
  private lean = new THREE.Vector2();

  constructor(color: string) {
    const main = std(color, { roughness: 0.35, metalness: 0.25 });
    const white = std('#f4f6fb', { roughness: 0.4, metalness: 0.1 });
    const dark = std('#15171d', { roughness: 0.15, metalness: 0.6 });
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55) });
    this.root.add(this.body);

    // Body: a rounded capsule with a white belly plate.
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.85, 0.9, 6, 14), main);
    torso.castShadow = true;
    this.body.add(torso);
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), white);
    belly.rotation.x = -Math.PI / 2;
    belly.scale.set(1, 0.35, 1.1);
    belly.position.set(0, -0.1, -0.62);
    this.body.add(belly);

    // Head with a dark visor and glowing eyes.
    const head = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.25, 1.4), white);
    head.position.y = 1.65;
    head.castShadow = true;
    this.body.add(head);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.78, 0.08), dark);
    visor.position.set(0, 1.68, -0.71);
    this.body.add(visor);
    for (const x of [-0.32, 0.32]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.04), glow);
      eye.position.set(x, 1.7, -0.76);
      this.eyes.push(eye);
      this.body.add(eye);
    }
    const ear = std(color, { roughness: 0.35, metalness: 0.25 });
    for (const x of [-0.92, 0.92]) {
      const e = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.18, 14).rotateZ(Math.PI / 2), ear);
      e.position.set(x, 1.65, 0);
      this.body.add(e);
    }
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 6), dark);
    antenna.position.set(0, 2.55, 0);
    this.body.add(antenna);
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8), glow.clone());
    this.tip.position.set(0, 2.9, 0);
    this.body.add(this.tip);

    // Arms; the right one holds the build tool.
    const arm = (x: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0.35, 0);
      const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.75, 4, 8), main);
      a.position.y = -0.45;
      a.castShadow = true;
      g.add(a);
      return g;
    };
    this.armL = arm(-1.05);
    this.armR = arm(1.05);
    const tool = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 0.55, 8), dark);
    tool.position.set(0, -1.05, -0.1);
    tool.rotation.x = -0.4;
    this.armR.add(tool);
    this.hand.position.set(0, -1.3, -0.25);
    this.armR.add(this.hand);
    this.body.add(this.armL, this.armR);

    // Thruster flame under the body.
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.35, 14), dark);
    nozzle.position.y = -1.45;
    this.body.add(nozzle);
    this.flame = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(color).lerp(new THREE.Color('#fff2b0'), 0.6), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.flame.position.y = -1.95;
    this.flame.scale.set(1.3, 1.9, 1);
    this.body.add(this.flame);
    this.root.scale.setScalar(0.95);
  }

  /** vel: world velocity; working: 0..1; talking: blink the antenna. */
  animate(dt: number, vel: THREE.Vector3, working: number, talking: boolean) {
    this.t += dt;
    const t = this.t;
    this.body.position.y = Math.sin(t * 2.2) * 0.28;
    // Lean into the direction of travel (in the bot's own frame).
    const inv = new THREE.Quaternion().copy(this.root.quaternion).invert();
    const local = vel.clone().applyQuaternion(inv);
    const k = 1 - Math.exp(-dt * 6);
    this.lean.x += (THREE.MathUtils.clamp(local.z * 0.012, -0.45, 0.45) - this.lean.x) * k;
    this.lean.y += (THREE.MathUtils.clamp(-local.x * 0.012, -0.45, 0.45) - this.lean.y) * k;
    this.body.rotation.set(this.lean.x, 0, this.lean.y);
    // Arms: hang and sway, or point the tool and jiggle while working.
    const aim = -1.25 * working + Math.sin(t * 18) * 0.12 * working;
    this.armR.rotation.x += (aim - this.armR.rotation.x) * (1 - Math.exp(-dt * 10));
    this.armL.rotation.x = Math.sin(t * 2.2 + 1) * 0.15 - working * 0.3;
    this.armL.rotation.z = -0.15;
    this.armR.rotation.z = 0.15;
    const speed = vel.length();
    const f = 1 + Math.min(1.4, speed / 25) + Math.sin(t * 40) * 0.12;
    this.flame.scale.set(1.1 * f, 1.7 * f, 1);
    (this.tip.material as THREE.MeshBasicMaterial).opacity = 1;
    this.tip.visible = !talking || Math.sin(t * 14) > -0.2;
    for (const e of this.eyes) e.scale.y = Math.sin(t * 0.9) > 0.985 ? 0.15 : 1; // blink
  }

  dispose() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }
}

export function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

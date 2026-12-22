// The building site in the Play view: while Claude works, a blueprint of what you asked for lies in
// front of you, with a pile of blocks to fetch and cones around it, and the team (see team.ts) puts
// it up block by block. When the real parts start to arrive the blueprint melts away and the crew
// moves over to them. None of this is part of your game: pictures of the game leave it out.

import * as THREE from 'three';
import { PLANS, planFor, type PlanBlock } from '@shared/blueprint';

const BLUE = '#39b4ff';
const MAX = Math.max(...Object.values(PLANS).map((p) => p.length));
const CONES = 4;
const CRATES = 4;

function canvasTexture(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** One face of a hologram block: a light fill with a bright edge. */
const blockTexture = () =>
  canvasTexture(64, 64, (x) => {
    x.fillStyle = 'rgba(255,255,255,.62)';
    x.fillRect(0, 0, 64, 64);
    x.strokeStyle = '#ffffff';
    x.lineWidth = 6;
    x.strokeRect(2, 2, 60, 60);
  });

const gridTexture = () =>
  canvasTexture(512, 512, (x) => {
    x.fillStyle = 'rgba(18,92,190,.62)';
    x.beginPath();
    x.roundRect(6, 6, 500, 500, 26);
    x.fill();
    for (let i = 1; i < 16; i++) {
      x.strokeStyle = i % 4 ? 'rgba(190,228,255,.28)' : 'rgba(210,238,255,.62)';
      x.lineWidth = i % 4 ? 2 : 3;
      x.beginPath();
      x.moveTo(i * 32, 8);
      x.lineTo(i * 32, 504);
      x.moveTo(8, i * 32);
      x.lineTo(504, i * 32);
      x.stroke();
    }
    x.strokeStyle = '#ffffff';
    x.lineWidth = 9;
    x.beginPath();
    x.roundRect(10, 10, 492, 492, 24);
    x.stroke();
  });

const crateTexture = () =>
  canvasTexture(128, 128, (x) => {
    x.fillStyle = '#c98f52';
    x.fillRect(0, 0, 128, 128);
    x.fillStyle = '#b77d42';
    for (let i = 0; i < 4; i++) x.fillRect(20, 24 + i * 22, 88, 3);
    x.strokeStyle = '#8a5a2c';
    x.lineWidth = 20;
    x.strokeRect(10, 10, 108, 108);
    x.lineWidth = 14;
    x.beginPath();
    x.moveTo(18, 110);
    x.lineTo(110, 18);
    x.stroke();
  });

const coneTexture = () =>
  canvasTexture(8, 64, (x) => {
    x.fillStyle = '#ff6a1f';
    x.fillRect(0, 0, 8, 64);
    x.fillStyle = '#ffffff';
    x.fillRect(0, 20, 8, 14);
  });

/** Something to work on: a middle and half sizes, in world space along the site's own axes. */
export interface WorkTarget {
  at: THREE.Vector3;
  half: THREE.Vector3;
  /** The plan block it is, or -1. */
  block: number;
}

interface Block {
  plan: PlanBlock;
  /** 0 = only planned, 1 = put in place (eased). */
  shown: number;
  placed: boolean;
  claimed: boolean;
  flash: number;
}

const pop = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2));

export class BuildSite {
  readonly center = new THREE.Vector3();
  /** Where the blocks are fetched from (on the ground). */
  readonly pile = new THREE.Vector3();
  radius = 6;
  open = false;
  /** The blueprint is up (before the first real parts). */
  planned = false;
  kind = '';
  readonly root = new THREE.Group();
  private blocks: Block[] = [];
  private yaw = 0;
  private planK = 0;
  private propK = 0;
  private planRoot = new THREE.Group();
  private grid: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private ghost: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  private solid: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  private crates: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  private cones: THREE.InstancedMesh<THREE.ConeGeometry, THREE.MeshStandardMaterial>;
  private feet: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  private spots: THREE.Vector3[] = [];
  private t = 0;

  constructor(private scene: THREE.Scene) {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const holo = (opacity: number) => new THREE.MeshBasicMaterial({ map: blockTexture(), color: BLUE, transparent: true, opacity, depthWrite: false });
    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: gridTexture(), transparent: true, opacity: 0.9, depthWrite: false }));
    this.grid.rotation.x = -Math.PI / 2;
    this.ghost = new THREE.InstancedMesh(box, holo(0.2), MAX);
    this.solid = new THREE.InstancedMesh(box.clone(), holo(0.85), MAX);
    this.grid.renderOrder = 1;
    this.ghost.renderOrder = 2;
    this.solid.renderOrder = 3;
    this.planRoot.add(this.grid, this.ghost, this.solid);
    this.crates = new THREE.InstancedMesh(box.clone(), new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.8 }), CRATES);
    const cone = new THREE.ConeGeometry(0.62, 1.9, 14);
    this.cones = new THREE.InstancedMesh(cone, new THREE.MeshStandardMaterial({ map: coneTexture(), roughness: 0.6 }), CONES);
    this.feet = new THREE.InstancedMesh(box.clone(), new THREE.MeshStandardMaterial({ color: '#2a2d36', roughness: 0.7 }), CONES);
    for (const m of [this.ghost, this.solid, this.crates, this.cones, this.feet]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    this.crates.castShadow = this.cones.castShadow = true;
    this.root.add(this.planRoot, this.crates, this.cones, this.feet);
    this.root.visible = false;
    scene.add(this.root);
  }

  /** Lay out the blueprint for a prompt at `center` (on the ground), its front toward the player. */
  start(prompt: string, center: THREE.Vector3, player: THREE.Vector3, groundAt: (x: number, z: number) => number) {
    this.kind = planFor(prompt);
    this.blocks = PLANS[this.kind].map((plan) => ({ plan, shown: 0, placed: false, claimed: false, flash: 0 }));
    this.yaw = Math.atan2(player.x - center.x, player.z - center.z);
    this.planned = true;
    this.planK = 0;
    this.planRoot.position.copy(center);
    this.planRoot.rotation.y = this.yaw;
    const { w, d } = this.footprint();
    this.grid.scale.set(w + 3, d + 3, 1);
    this.move(center, Math.hypot(w, d) / 2, player, groundAt);
    this.open = true;
  }

  private footprint() {
    let w = 0;
    let d = 0;
    for (const { plan } of this.blocks) {
      w = Math.max(w, 2 * Math.abs(plan.at[0]) + plan.size[0]);
      d = Math.max(d, 2 * Math.abs(plan.at[2]) + plan.size[2]);
    }
    return { w, d };
  }

  /** The work is here now (and this big): bring the blocks and the cones along. */
  move(center: THREE.Vector3, radius: number, player: THREE.Vector3, groundAt: (x: number, z: number) => number) {
    const far = this.center.distanceTo(center) > 3 || Math.abs(this.radius - radius) > 3;
    this.center.copy(center);
    this.radius = radius;
    if (!far && this.propK > 0) return;
    // The pile goes on your side and off to the right, so you see the blocks being fetched.
    const a = Math.atan2(player.x - center.x, player.z - center.z);
    const spot = (angle: number, r: number) => {
      const x = center.x + Math.sin(a + angle) * r;
      const z = center.z + Math.cos(a + angle) * r;
      return new THREE.Vector3(x, groundAt(x, z), z);
    };
    this.pile.copy(spot(0.95, radius + 2.6));
    this.spots = [-0.75, 0.45, 2.3, -2.3].map((ang) => spot(ang, radius + 1.6));
    this.propK = 0;
  }

  /** The real thing has started: the blueprint goes. */
  finishPlan() {
    this.planned = false;
  }

  close() {
    this.open = false;
    this.planned = false;
  }

  /** The next block of the plan nobody has taken yet. */
  claim(): number {
    if (!this.planned) return -1;
    const i = this.blocks.findIndex((x) => !x.placed && !x.claimed);
    if (i >= 0) this.blocks[i].claimed = true;
    return i;
  }

  release(i: number) {
    if (this.blocks[i]) this.blocks[i].claimed = false;
  }

  /** Put a block of the plan in its place. True if it wasn't there yet. */
  put(i: number): boolean {
    const k = this.blocks[i];
    if (!k || k.placed || !this.planned) return false;
    k.placed = true;
    k.flash = 1;
    return true;
  }

  /** A hammer blow landed on it. */
  hit(i: number) {
    if (this.blocks[i]) this.blocks[i].flash = 1;
  }

  get placed() {
    return this.blocks.filter((k) => k.placed).length;
  }

  target(i: number): WorkTarget | null {
    const k = this.blocks[i];
    if (!k || !this.planned) return null;
    const [x, y, z] = k.plan.at;
    const [w, h, d] = k.plan.size;
    return { at: new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw).add(this.planRoot.position), half: new THREE.Vector3(w / 2, h / 2, d / 2), block: i };
  }

  /** Any block of the plan that's up, to keep working on. */
  anyTarget(): WorkTarget | null {
    const up = this.blocks.map((k, i) => (k.placed ? i : -1)).filter((i) => i >= 0);
    return up.length ? this.target(up[Math.floor(Math.random() * up.length)]) : null;
  }

  /** How far a target reaches in a direction along the ground. */
  reach(t: WorkTarget, dir: THREE.Vector3): number {
    const yaw = t.block >= 0 ? this.yaw : 0;
    const x = Math.abs(dir.x * Math.cos(yaw) - dir.z * Math.sin(yaw));
    const z = Math.abs(dir.x * Math.sin(yaw) + dir.z * Math.cos(yaw));
    return Math.min(x > 1e-3 ? t.half.x / x : Infinity, z > 1e-3 ? t.half.z / z : Infinity);
  }

  update(dt: number) {
    this.t += dt;
    const step = (v: number, on: boolean, up: number, down: number) => Math.max(0, Math.min(1, v + (on ? dt / up : -dt / down)));
    this.planK = step(this.planK, this.open && this.planned, 0.45, 0.5);
    this.propK = step(this.propK, this.open, 0.6, 0.35);
    this.root.visible = this.planK > 0 || this.propK > 0;
    if (!this.root.visible) return;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    this.planRoot.visible = this.planK > 0;
    if (this.planRoot.visible) {
      const k = pop(this.planK);
      this.grid.position.y = 0.07;
      this.grid.material.opacity = 0.9 * this.planK;
      this.ghost.material.opacity = (0.24 + Math.sin(this.t * 2.6) * 0.05) * this.planK;
      this.solid.material.opacity = 0.85 * this.planK;
      const white = new THREE.Color('#ffffff');
      const tint = new THREE.Color();
      this.blocks.forEach((b, i) => {
        b.shown = Math.min(1, b.shown + (b.placed ? dt / 0.35 : 0));
        b.flash = Math.max(0, b.flash - dt * 3.2);
        p.set(...b.plan.at).multiplyScalar(this.planK < 1 ? k : 1);
        s.set(...b.plan.size);
        m.compose(p, q, s.clone().multiplyScalar(b.shown < 1 ? Math.max(0.001, k) : 0.0001));
        this.ghost.setMatrixAt(i, m);
        m.compose(p, q, s.multiplyScalar(Math.max(0.0001, pop(b.shown) * k)));
        this.solid.setMatrixAt(i, m);
        this.solid.setColorAt(i, tint.set('#e4f4ff').lerp(white, b.flash).multiplyScalar(1.15 + b.flash * 1.5));
      });
      this.ghost.count = this.solid.count = this.blocks.length;
      this.ghost.instanceMatrix.needsUpdate = this.solid.instanceMatrix.needsUpdate = true;
      if (this.solid.instanceColor) this.solid.instanceColor.needsUpdate = true;
    }

    const props = this.propK > 0;
    this.crates.visible = this.cones.visible = this.feet.visible = props;
    if (!props || (this.propK === 1 && this.settled)) return;
    this.settled = this.propK === 1;
    const at = (i: number, n: number) => pop(Math.max(0, Math.min(1, this.propK * 1.6 - (i / n) * 0.6)));
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw + 0.3);
    [
      [-0.9, 0.8, 0],
      [0.9, 0.8, 0.1],
      [0.1, 0.8, -1.7],
      [0, 2.4, -0.3],
    ].forEach(([x, y, z], i) => {
      p.set(x, y, z).applyQuaternion(turn).add(this.pile);
      m.compose(p, turn, s.setScalar(Math.max(0.0001, 1.6 * at(i, CRATES))));
      this.crates.setMatrixAt(i, m);
    });
    this.spots.forEach((v, i) => {
      const k = Math.max(0.0001, at(i, CONES));
      this.cones.setMatrixAt(i, m.compose(p.copy(v).setY(v.y + 1.05 * k), q, s.setScalar(k)));
      this.feet.setMatrixAt(i, m.compose(p.copy(v).setY(v.y + 0.09), q, s.set(1.5 * k, 0.18, 1.5 * k)));
    });
    this.crates.instanceMatrix.needsUpdate = this.cones.instanceMatrix.needsUpdate = this.feet.instanceMatrix.needsUpdate = true;
  }
  private settled = false;

  dispose() {
    this.scene.remove(this.root);
    for (const m of [this.grid, this.ghost, this.solid, this.crates, this.cones, this.feet]) {
      m.geometry.dispose();
      (m.material as THREE.MeshBasicMaterial).map?.dispose();
      (m.material as THREE.Material).dispose();
      if (m instanceof THREE.InstancedMesh) m.dispose();
    }
  }
}

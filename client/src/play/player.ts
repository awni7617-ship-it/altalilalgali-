// You, in your game: walking and jumping with collisions against the place's parts, and a
// third-person camera you turn by dragging (one finger on a phone) and zoom with a pinch or
// the mouse wheel. Movement comes from the keyboard or the on-screen joystick (see input).

import * as THREE from 'three';
import { getService } from '@shared/doc';
import { editor } from '../studio/editor';
import type { StudioScene } from '../studio/engine/scene';
import { PlayerAvatar } from './avatar';
import type { Look } from './rig';

const RADIUS = 1.1;
const HEIGHT = 5;
const GRAVITY = 196.2;
const UP = new THREE.Vector3(0, 1, 0);

/** What the joystick, jump button and keyboard ask for. */
export const input = {
  /** -1..1, right is +. */
  x: 0,
  /** -1..1, forward is +. */
  y: 0,
  jump: false,
  keys: new Set<string>(),
};

interface Collider {
  box: THREE.Box3;
  inv: THREE.Matrix4;
  rot: THREE.Matrix4;
  half: THREE.Vector3;
  ball: boolean;
  wedge: boolean;
}

export class Player {
  readonly avatar: PlayerAvatar;
  readonly pos = new THREE.Vector3(0, 5, 0);
  readonly vel = new THREE.Vector3();
  grounded = false;
  yaw = 0;
  pitch = -0.32;
  dist = 18;
  facing = 0;
  walkSpeed = 16;
  jumpPower = 50;
  wave = 0;
  private colliders: Collider[] = [];
  private dirty = true;
  private spawn = new THREE.Vector3(0, 5, 0);
  private off: () => void;
  private collideTimer?: ReturnType<typeof setTimeout>;

  constructor(private view: StudioScene, look: Look) {
    this.avatar = new PlayerAvatar(look);
    view.scene.add(this.avatar.root);
    // Rebuild collisions when the place changes (Claude is building around you).
    this.off = editor.on(() => {
      clearTimeout(this.collideTimer);
      this.collideTimer = setTimeout(() => (this.dirty = true), 200);
    });
  }

  dispose() {
    this.off();
    clearTimeout(this.collideTimer);
    this.view.scene.remove(this.avatar.root);
    this.avatar.dispose();
  }

  /** Put the character on the SpawnLocation (or the middle of the map). */
  respawn() {
    const doc = editor.doc;
    const sp = getService(doc, 'StarterPlayer');
    if (sp) {
      this.walkSpeed = Math.max(4, Math.min(80, Number(sp.p.CharacterWalkSpeed ?? 16)));
      this.jumpPower = Math.max(10, Math.min(150, Number(sp.p.CharacterJumpPower ?? 50)));
    }
    const spawnInst = Object.values(doc.inst).find((i) => i.cls === 'SpawnLocation' && i.p.Enabled !== false && Array.isArray(i.p.Position));
    if (spawnInst) {
      const p = spawnInst.p.Position as number[];
      const s = (spawnInst.p.Size as number[]) ?? [6, 1, 6];
      this.spawn.set(p[0], p[1] + s[1] / 2 + HEIGHT / 2 + 0.5, p[2]);
    } else this.spawn.set(0, 10, 0);
    this.pos.copy(this.spawn);
    this.vel.set(0, 0, 0);
    this.dirty = true;
  }

  private buildColliders() {
    this.colliders = this.view.colliders().map(({ mesh, inst }) => {
      const m = mesh.matrix;
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      m.decompose(p, q, s);
      const rot = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
      return {
        box: new THREE.Box3().setFromObject(mesh),
        rot,
        inv: rot.clone().invert(),
        half: s.multiplyScalar(0.5),
        ball: inst.cls === 'Part' && inst.p.Shape === 'Ball',
        wedge: inst.cls === 'WedgePart',
      };
    });
    this.dirty = false;
  }

  /** The top of the highest thing you could stand on at a spot, no higher than `maxY`. */
  groundAt(x: number, z: number, maxY: number): number | undefined {
    if (this.dirty) this.buildColliders();
    let top: number | undefined;
    for (const { box } of this.colliders) {
      if (box.max.y > maxY || (top !== undefined && box.max.y <= top)) continue;
      if (x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z) top = box.max.y;
    }
    return top;
  }

  /** Is anything solid in this box? */
  blocked(area: THREE.Box3): boolean {
    if (this.dirty) this.buildColliders();
    return this.colliders.some((c) => c.box.intersectsBox(area));
  }

  /** Move, collide, animate and place the camera. */
  step(dt: number) {
    if (this.dirty) this.buildColliders();
    const sub = Math.max(1, Math.ceil(dt / 0.008));
    for (let k = 0; k < sub; k++) this.physics(dt / sub);
    if (this.pos.y < -250) this.respawn();
    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.avatar.root.position.copy(this.pos);
    // Turn smoothly toward where you're going.
    let d = this.facing - this.avatar.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.avatar.root.rotation.y += d * (1 - Math.exp(-dt * 14));
    this.wave = Math.max(0, this.wave - dt);
    this.avatar.animate(dt, speed, this.grounded, this.vel.y, this.wave);
    this.placeCamera(dt);
  }

  private moveInput(): THREE.Vector3 {
    const k = input.keys;
    let x = input.x;
    let y = input.y;
    if (k.has('w') || k.has('arrowup')) y += 1;
    if (k.has('s') || k.has('arrowdown')) y -= 1;
    if (k.has('a') || k.has('arrowleft')) x -= 1;
    if (k.has('d') || k.has('arrowright')) x += 1;
    const v = new THREE.Vector3(x, 0, -y);
    const len = v.length();
    if (len > 1) v.divideScalar(len);
    return v.applyAxisAngle(UP, this.yaw);
  }

  private physics(dt: number) {
    const move = this.moveInput();
    if (move.lengthSq() > 0.0004) this.facing = Math.atan2(-move.x, -move.z);
    this.vel.x = move.x * this.walkSpeed;
    this.vel.z = move.z * this.walkSpeed;
    if (this.grounded && (input.jump || input.keys.has(' '))) {
      this.vel.y = this.jumpPower;
      this.grounded = false;
    }
    this.vel.y = Math.max(-240, this.vel.y - GRAVITY * dt);
    this.pos.addScaledVector(this.vel, dt);
    this.grounded = false;
    const center = new THREE.Vector3();
    const local = new THREE.Vector3();
    const closest = new THREE.Vector3();
    const neg = new THREE.Vector3();
    const rot3 = new THREE.Matrix4();
    for (let iter = 0; iter < 3; iter++) {
      for (const c of this.colliders) {
        if (!this.near(c.box)) continue;
        neg.copy(c.half).negate();
        for (const yOff of [-HEIGHT / 2 + RADIUS, 0, HEIGHT / 2 - RADIUS]) {
          center.copy(this.pos).y += yOff;
          local.copy(center).applyMatrix4(c.inv);
          if (c.ball) {
            const r = Math.min(c.half.x, c.half.y, c.half.z);
            closest.copy(local).setLength(Math.min(local.length(), r));
          } else {
            closest.copy(local).clamp(neg, c.half);
            if (c.wedge && local.y > -c.half.y) {
              // The slope runs from (y=-h, z=-d) up to (y=+h, z=+d).
              const n = new THREE.Vector3(0, c.half.z, -c.half.y).normalize();
              const dist = local.dot(n);
              if (dist > RADIUS) continue;
              if (dist > -0.01 || closest.equals(local)) closest.copy(local).addScaledVector(n, -dist).clamp(neg, c.half);
            }
          }
          const diff = local.clone().sub(closest);
          const d = diff.length();
          if (d >= RADIUS) continue;
          let normal: THREE.Vector3;
          let push: number;
          if (d > 1e-5) {
            normal = diff.divideScalar(d);
            push = RADIUS - d;
          } else {
            const pen = [c.half.x - Math.abs(local.x), c.half.y - Math.abs(local.y), c.half.z - Math.abs(local.z)];
            const ax = pen.indexOf(Math.min(...pen));
            normal = new THREE.Vector3().setComponent(ax, Math.sign(local.getComponent(ax)) || 1);
            push = pen[ax] + RADIUS;
          }
          const n = normal.applyMatrix4(rot3.extractRotation(c.rot)).normalize();
          this.pos.addScaledVector(n, push);
          const vn = this.vel.dot(n);
          if (vn < 0) this.vel.addScaledVector(n, -vn);
          if (n.y > 0.55 && yOff < 0) this.grounded = true;
        }
      }
    }
  }

  private near(box: THREE.Box3) {
    const p = this.pos;
    return p.x > box.min.x - 3 && p.x < box.max.x + 3 && p.y > box.min.y - 4 && p.y < box.max.y + 4 && p.z > box.min.z - 3 && p.z < box.max.z + 3;
  }

  private camDist = 18;
  private placeCamera(dt: number) {
    // Zoom eases toward what you asked for.
    this.camDist += (this.dist - this.camDist) * (1 - Math.exp(-dt * 10));
    const head = this.pos.clone().add(new THREE.Vector3(0, 1.8, 0));
    const dir = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    const cam = this.view.camera;
    cam.position.copy(head).addScaledVector(dir, -this.camDist);
    if (cam.position.y < this.pos.y - 1.5) cam.position.y = this.pos.y - 1.5;
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    cam.updateMatrixWorld();
    this.view.cam.yaw = this.yaw;
    this.view.cam.pitch = this.pitch;
  }

  turn(dx: number, dy: number) {
    this.yaw -= dx;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy, -1.35, 0.75);
  }

  zoom(factor: number) {
    this.dist = THREE.MathUtils.clamp(this.dist * factor, 5, 90);
  }

  /** Camera forward along the ground. */
  forward(): THREE.Vector3 {
    return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }
}

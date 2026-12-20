// Walk preview: drop a simple character at the SpawnLocation and walk around the map
// (WASD, Space to jump, right-drag to turn the camera). Scripts don't run here — this is for
// checking scale, jumps and layout; test real gameplay in Roblox Studio.

import * as THREE from 'three';
import { isPart } from '@shared/classes';
import { editor } from '../editor';
import type { StudioScene } from './scene';

const RADIUS = 1.1;
const HEIGHT = 5;
const GRAVITY = 196.2;

export class PlayMode {
  private body = new THREE.Group();
  private vel = new THREE.Vector3();
  private grounded = false;
  private keys = new Set<string>();
  private camYaw = 0;
  private camPitch = -0.35;
  private camDist = 16;
  private dragging = false;
  private last = { x: 0, y: 0 };
  private colliders: { box: THREE.Box3; inv: THREE.Matrix4; m: THREE.Matrix4; half: THREE.Vector3; ball: boolean; wedge: boolean }[] = [];
  private spawn = new THREE.Vector3(0, 5, 0);
  walkSpeed = 16;
  jumpPower = 50;

  constructor(private view: StudioScene) {
    const skin = new THREE.MeshStandardMaterial({ color: 0xffcc99, roughness: 0.6 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0x2f7de1, roughness: 0.7 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.8 });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      this.body.add(m);
      return m;
    };
    add(new THREE.BoxGeometry(2, 2, 1), shirt, 0, 0.5);
    add(new THREE.BoxGeometry(1.2, 1.2, 1.2), skin, 0, 2.1);
    add(new THREE.BoxGeometry(1, 2, 1), skin, -1.5, 0.5);
    add(new THREE.BoxGeometry(1, 2, 1), skin, 1.5, 0.5);
    add(new THREE.BoxGeometry(1, 2, 1), pants, -0.5, -1.5);
    add(new THREE.BoxGeometry(1, 2, 1), pants, 0.5, -1.5);
    const face = add(new THREE.BoxGeometry(0.5, 0.15, 0.05), new THREE.MeshBasicMaterial({ color: 0x222222 }), 0, 2.0, -0.62);
    face.castShadow = false;
  }

  start() {
    const doc = editor.doc;
    const sp = doc.inst[doc.inst[doc.root].children.find((c) => doc.inst[c]?.cls === 'StarterPlayer') ?? ''];
    if (sp) {
      this.walkSpeed = Number(sp.p.CharacterWalkSpeed ?? 16);
      this.jumpPower = Number(sp.p.CharacterJumpPower ?? 50);
    }
    const spawnInst = Object.values(doc.inst).find((i) => i.cls === 'SpawnLocation' && i.p.Enabled !== false);
    if (spawnInst) {
      const p = spawnInst.p.Position as number[];
      const s = spawnInst.p.Size as number[];
      this.spawn.set(p[0], p[1] + s[1] / 2 + HEIGHT / 2 + 0.5, p[2]);
    } else this.spawn.set(0, 10, 0);
    this.buildColliders();
    this.body.position.copy(this.spawn);
    this.vel.set(0, 0, 0);
    this.view.scene.add(this.body);
    this.camYaw = this.view.cam.yaw;
    this.view.cam.enabled = false;
    this.view.setPlaying(true);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    const dom = this.view.renderer.domElement;
    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    this.view.tick = (dt) => {
      this.step(dt);
      return true;
    };
  }

  stop() {
    this.view.scene.remove(this.body);
    this.view.tick = undefined;
    this.view.cam.enabled = true;
    this.view.setPlaying(false);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    const dom = this.view.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    dom.removeEventListener('wheel', this.onWheel);
    this.view.requestRender();
  }

  private buildColliders() {
    this.colliders = this.view.colliders().map(({ mesh, inst }) => {
      const m = mesh.matrix.clone();
      const pos = new THREE.Vector3(), q = new THREE.Quaternion(), scale = new THREE.Vector3();
      m.decompose(pos, q, scale);
      const rot = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
      return {
        box: new THREE.Box3().setFromObject(mesh),
        m: rot,
        inv: rot.clone().invert(),
        half: scale.clone().multiplyScalar(0.5),
        ball: inst.cls === 'Part' && inst.p.Shape === 'Ball',
        wedge: inst.cls === 'WedgePart' && isPart(inst.cls),
      };
    });
  }

  private step(dt: number) {
    const sub = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / sub;
    for (let k = 0; k < sub; k++) this.physics(h);
    // Camera follows.
    const head = this.body.position.clone().add(new THREE.Vector3(0, 1.5, 0));
    const dir = new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), -Math.cos(this.camYaw) * Math.cos(this.camPitch));
    const cam = this.view.camera;
    cam.position.copy(head).addScaledVector(dir, -this.camDist);
    cam.rotation.set(this.camPitch, this.camYaw, 0, 'YXZ');
    cam.updateMatrixWorld();
    this.view.cam.yaw = this.camYaw;
    this.view.cam.pitch = this.camPitch;
    if (this.body.position.y < -200) {
      this.body.position.copy(this.spawn);
      this.vel.set(0, 0, 0);
    }
  }

  private physics(dt: number) {
    const input = new THREE.Vector3();
    if (this.keys.has('w') || this.keys.has('arrowup')) input.z -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) input.z += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) input.x -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) input.x += 1;
    if (input.lengthSq()) {
      input.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.camYaw);
      this.body.rotation.y = Math.atan2(-input.x, -input.z);
    }
    this.vel.x = input.x * this.walkSpeed;
    this.vel.z = input.z * this.walkSpeed;
    if (this.grounded && this.keys.has(' ')) {
      this.vel.y = this.jumpPower;
      this.grounded = false;
    }
    this.vel.y -= GRAVITY * dt;
    this.body.position.addScaledVector(this.vel, dt);
    this.grounded = false;
    // Resolve collisions: character = vertical capsule (two spheres + middle).
    for (let iter = 0; iter < 3; iter++) {
      for (const c of this.colliders) {
        if (!this.near(c.box)) continue;
        for (const yOff of [-HEIGHT / 2 + RADIUS, 0, HEIGHT / 2 - RADIUS]) {
          const center = this.body.position.clone().add(new THREE.Vector3(0, yOff, 0));
          const local = center.clone().applyMatrix4(c.inv);
          let closest: THREE.Vector3;
          if (c.ball) {
            const r = Math.min(c.half.x, c.half.y, c.half.z);
            closest = local.clone().setLength(Math.min(local.length(), r));
          } else {
            closest = local.clone().clamp(c.half.clone().negate(), c.half);
            if (c.wedge && local.y > -c.half.y) {
              // Slope plane from (y=-h,z=-d) to (y=+h,z=+d).
              const n = new THREE.Vector3(0, c.half.z, -c.half.y).normalize();
              const dist = local.dot(n);
              if (dist > RADIUS) continue;
              if (dist > -0.01 || closest.equals(local)) {
                closest = local.clone().addScaledVector(n, -dist).clamp(c.half.clone().negate(), c.half);
              }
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
            // Inside the box: push out along the smallest axis.
            const pen = [c.half.x - Math.abs(local.x), c.half.y - Math.abs(local.y), c.half.z - Math.abs(local.z)];
            const ax = pen.indexOf(Math.min(...pen));
            normal = new THREE.Vector3().setComponent(ax, Math.sign(local.getComponent(ax)) || 1);
            push = pen[ax] + RADIUS;
          }
          const worldN = normal.applyMatrix4(new THREE.Matrix4().extractRotation(c.m)).normalize();
          this.body.position.addScaledVector(worldN, push);
          const vn = this.vel.dot(worldN);
          if (vn < 0) this.vel.addScaledVector(worldN, -vn);
          if (worldN.y > 0.55 && yOff < 0) this.grounded = true;
        }
      }
    }
  }

  private near(box: THREE.Box3) {
    const p = this.body.position;
    return p.x > box.min.x - 3 && p.x < box.max.x + 3 && p.y > box.min.y - 4 && p.y < box.max.y + 4 && p.z > box.min.z - 3 && p.z < box.max.z + 3;
  }

  private onKey = (e: KeyboardEvent) => {
    const t = document.activeElement as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    this.keys.add(e.key.toLowerCase());
    if (e.key === ' ') e.preventDefault();
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };
  private onDown = (e: PointerEvent) => {
    if (e.button === 2 || e.button === 0) {
      this.dragging = true;
      this.last = { x: e.clientX, y: e.clientY };
    }
  };
  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    this.camYaw -= (e.clientX - this.last.x) * 0.006;
    this.camPitch = Math.max(-1.3, Math.min(0.6, this.camPitch - (e.clientY - this.last.y) * 0.006));
    this.last = { x: e.clientX, y: e.clientY };
  };
  private onUp = () => {
    this.dragging = false;
  };
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.camDist = Math.max(4, Math.min(80, this.camDist * (e.deltaY > 0 ? 1.12 : 0.89)));
  };
}

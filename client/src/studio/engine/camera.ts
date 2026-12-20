// Studio-style camera: right-drag to look, middle-drag to pan, wheel zooms toward the cursor,
// WASD/QE to fly (Shift = slow), F to focus the selection.
// Touch: one finger on empty space orbits, two fingers pan and pinch to zoom.

import * as THREE from 'three';

export class CameraController {
  yaw = 0;
  pitch = -0.4;
  readonly keys = new Set<string>();
  private dragging: 'look' | 'pan' | 'orbit' | 'pinch' | null = null;
  private touches = new Map<number, { x: number; y: number }>();
  private pinch = { dist: 1, mx: 0, my: 0, center: new THREE.Vector3() };
  private last = { x: 0, y: 0 };
  private moved = 0;
  private orbitCenter = new THREE.Vector3();
  private velocity = new THREE.Vector3();
  enabled = true;
  /** Plain left-drag orbits too (the thumbnail designer, where left-drag never selects). */
  leftOrbit = false;
  /** Returns the world point under the cursor (for zoom-to-cursor), if any. */
  pickPoint?: (x: number, y: number) => THREE.Vector3 | undefined;
  onChange?: () => void;
  /** Whether a part is under this point: a one-finger drag there moves the part, not the camera. */
  hitsPart?: (x: number, y: number) => boolean;
  /** Whether a gizmo or handle is being dragged right now (then a finger never turns the camera). */
  busy?: () => boolean;

  constructor(public camera: THREE.PerspectiveCamera, private dom: HTMLElement) {
    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', this.onContext);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose() {
    this.dom.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    this.dom.removeEventListener('wheel', this.onWheel);
    this.dom.removeEventListener('contextmenu', this.onContext);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  /** Whether a right-click just happened without dragging (so a context menu may open). */
  wasClick() {
    return this.moved < 4;
  }

  setPose(position: THREE.Vector3, yaw: number, pitch: number) {
    this.camera.position.copy(position);
    this.yaw = yaw;
    this.pitch = Math.max(-1.55, Math.min(1.55, pitch));
    this.apply();
  }

  lookAt(target: THREE.Vector3) {
    const d = target.clone().sub(this.camera.position).normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    this.apply();
  }

  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  apply() {
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();
    this.onChange?.();
  }

  /** Frame a bounding sphere. */
  focus(center: THREE.Vector3, radius: number) {
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = Math.max(4, (radius / Math.sin(fov / 2)) * 1.1);
    const dir = this.forward();
    if (dir.y > -0.25) {
      // Look down a little, like Studio.
      this.pitch = -0.45;
      this.forward(dir);
    }
    this.camera.position.copy(center).addScaledVector(dir, -dist);
    this.apply();
  }

  isMoving() {
    return this.dragging !== null || this.velocity.lengthSq() > 1e-4 || this.hasMoveKeys();
  }

  private hasMoveKeys() {
    for (const k of ['w', 'a', 's', 'd', 'q', 'e']) if (this.keys.has(k)) return true;
    return false;
  }

  update(dt: number) {
    if (!this.enabled) return;
    const target = new THREE.Vector3();
    const speed = (this.keys.has('shift') ? 8 : 36) * (this.keys.has('control') ? 0 : 1);
    if (this.keys.has('w')) target.z -= 1;
    if (this.keys.has('s')) target.z += 1;
    if (this.keys.has('a')) target.x -= 1;
    if (this.keys.has('d')) target.x += 1;
    if (this.keys.has('e')) target.y += 1;
    if (this.keys.has('q')) target.y -= 1;
    if (target.lengthSq()) target.normalize().multiplyScalar(speed);
    this.velocity.lerp(target, Math.min(1, dt * 12));
    if (this.velocity.lengthSq() > 1e-4) {
      const v = this.velocity.clone().multiplyScalar(dt);
      const fwd = this.forward();
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.camera.position.addScaledVector(right, v.x).addScaledVector(fwd, -v.z).add(new THREE.Vector3(0, v.y, 0));
      this.apply();
    }
  }

  private typing() {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.enabled || this.typing() || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k !== 'control') return;
    if (['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(k)) {
      // Only steer the camera when the viewport is the active area.
      if (!this.dom.matches(':hover') && !this.dragging && k !== 'shift') return;
      this.keys.add(k);
      this.onChange?.();
    }
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };
  private onBlur = () => this.keys.clear();
  private onContext = (e: Event) => e.preventDefault();

  private onDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    if (e.pointerType === 'touch') return this.touchDown(e);
    if (e.button === 2) this.dragging = 'look';
    else if (e.button === 1) {
      this.dragging = 'pan';
      e.preventDefault();
    } else if (e.button === 0 && (e.altKey || this.leftOrbit)) {
      this.dragging = 'orbit';
      this.orbitCenter = this.pickPoint?.(e.clientX, e.clientY) ?? this.camera.position.clone().addScaledVector(this.forward(), 30);
    } else return;
    this.moved = 0;
    this.last = { x: e.clientX, y: e.clientY };
  };

  private touchDown(e: PointerEvent) {
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 1) {
      this.dragging = null;
      if (!this.leftOrbit && this.hitsPart?.(e.clientX, e.clientY)) return;
      this.dragging = 'orbit';
      this.orbitCenter = this.pickPoint?.(e.clientX, e.clientY) ?? this.camera.position.clone().addScaledVector(this.forward(), 30);
      this.moved = 0;
      this.last = { x: e.clientX, y: e.clientY };
    } else if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      this.dragging = 'pinch';
      this.moved = 99;
      this.pinch = {
        dist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
        mx,
        my,
        center: this.pickPoint?.(mx, my) ?? this.camera.position.clone().addScaledVector(this.forward(), 40),
      };
    }
  }

  private pinchMove() {
    const [a, b] = [...this.touches.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dist = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
    // Pan with the midpoint, like dragging the world under two fingers.
    const toCenter = this.pinch.center.distanceTo(this.camera.position);
    const s = Math.max(0.02, toCenter * 0.0016);
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const pan = right.multiplyScalar(-(mx - this.pinch.mx) * s).addScaledVector(up, (my - this.pinch.my) * s);
    this.camera.position.add(pan);
    this.pinch.center.add(pan);
    // Pinch: move toward (or away from) the point between the fingers.
    const k = dist / this.pinch.dist;
    const d = this.pinch.center.distanceTo(this.camera.position);
    const step = Math.min(d - 1, d * (1 - 1 / k));
    if (Number.isFinite(step) && Math.abs(step) > 1e-4) {
      const dir = this.pinch.center.clone().sub(this.camera.position).normalize();
      this.camera.position.addScaledVector(dir, step);
    }
    this.pinch.dist = dist;
    this.pinch.mx = mx;
    this.pinch.my = my;
    this.apply();
  }

  private onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.dragging && this.busy?.()) this.dragging = null;
      if (this.dragging === 'pinch' && this.touches.size >= 2) return this.pinchMove();
      if (this.dragging === 'pinch') return;
    }
    if (!this.dragging) return;
    const dx = e.clientX - this.last.x;
    const dy = e.clientY - this.last.y;
    this.last = { x: e.clientX, y: e.clientY };
    this.moved += Math.abs(dx) + Math.abs(dy);
    if (this.dragging === 'look') {
      this.yaw -= dx * 0.0042;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.0042));
      this.apply();
    } else if (this.dragging === 'pan') {
      const s = 0.04 + this.camera.position.y * 0.0015;
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      this.camera.position.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
      this.apply();
    } else if (this.dragging === 'orbit') {
      const offset = this.camera.position.clone().sub(this.orbitCenter);
      const sph = new THREE.Spherical().setFromVector3(offset);
      sph.theta -= dx * 0.006;
      sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi - dy * 0.006));
      this.camera.position.copy(this.orbitCenter).add(new THREE.Vector3().setFromSpherical(sph));
      this.lookAt(this.orbitCenter);
    }
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      // Lifting one of two fingers ends the gesture; it doesn't turn into an orbit.
      if (this.touches.size === 0 || this.dragging === 'pinch') this.dragging = null;
      return;
    }
    this.dragging = null;
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = this.pickPoint?.(e.clientX, e.clientY);
    const dist = hit ? hit.distanceTo(this.camera.position) : 40;
    const amount = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) / 120;
    const step = -amount * Math.max(1.5, dist * 0.22);
    if (hit && step > 0 && dist - step < 1) return;
    this.camera.position.addScaledVector(ray.ray.direction, step);
    this.apply();
  };
}

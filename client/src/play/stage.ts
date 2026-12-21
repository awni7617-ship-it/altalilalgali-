// The Avatar page's 3D preview: your character on a little lit stand, idling. Drag to spin it;
// emotes play for a few seconds, then it goes back to idle. Draws only while it's on screen.

import * as THREE from 'three';
import type { AvatarParts } from './avatarModel';
import { Character, type ClipName, type Look } from './rig';

export class AvatarStage {
  readonly char: Character;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  private turntable = new THREE.Group();
  private yaw = -0.35;
  private spin = 0;
  private raf = 0;
  private last = performance.now();
  private back?: ReturnType<typeof setTimeout>;
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  private visible = true;
  private cleanup: (() => void)[] = [];

  constructor(private host: HTMLElement, look: Look) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'stage-canvas';
    host.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4a4036, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-4, 9, -6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -5;
    sun.shadow.camera.right = sun.shadow.camera.top = 5;
    sun.shadow.bias = -0.0005;
    const rim = new THREE.DirectionalLight(0x9fc8ff, 1.1);
    rim.position.set(5, 4, 6);
    this.scene.add(sun, rim);

    // A round stand that catches the shadow.
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.75, 0.3, 48), new THREE.MeshStandardMaterial({ color: 0x2b3142, roughness: 0.6 }));
    stand.position.y = -0.15;
    stand.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.62, 0.05, 8, 64), new THREE.MeshBasicMaterial({ color: 0x3b9cff }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.01;
    this.scene.add(stand, ring);

    this.char = new Character({ look });
    this.turntable.add(this.char.root);
    this.scene.add(this.turntable);
    this.camera.position.set(0, 3.6, -15.5);
    this.camera.lookAt(0, 2.95, 0);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.loop();
    });
    this.io.observe(host);
    this.bindDrag();
    this.resize();
    this.loop();
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep the whole character in view on tall, narrow phones.
    this.camera.fov = w / h < 0.8 ? 34 : 28;
    this.camera.updateProjectionMatrix();
  }

  private bindDrag() {
    const el = this.renderer.domElement;
    let last: number | null = null;
    const down = (e: PointerEvent) => {
      last = e.clientX;
      el.setPointerCapture?.(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (last === null) return;
      this.spin = (e.clientX - last) * 0.012;
      this.yaw += this.spin;
      last = e.clientX;
    };
    const up = () => (last = null);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    this.cleanup.push(() => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    });
  }

  private loop = () => {
    cancelAnimationFrame(this.raf);
    if (!this.visible) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.spin *= Math.exp(-dt * 4);
    this.yaw += this.spin * dt * 8;
    this.turntable.rotation.y = this.yaw;
    this.char.update(dt);
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  setLook(look: Look) {
    this.char.setLook(look);
  }

  setAvatar(parts: AvatarParts | null) {
    if (parts) this.char.useAvatar(parts);
    else this.char.clearAvatar();
  }

  /** Do an emote for a few seconds. */
  play(clip: ClipName) {
    clearTimeout(this.back);
    this.char.play(clip, { fade: 0.25, restart: true });
    this.back = setTimeout(() => this.char.play('Idle', { fade: 0.4 }), clip === 'Sit' ? 5000 : 3600);
  }

  /** A square picture of the character, for your profile picture. */
  snapshot(size = 160): string {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d')!;
    const g = x.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#5aa6ff');
    g.addColorStop(1, '#2f6fd6');
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    // The head and shoulders: the top third of the frame, centered.
    const s = Math.min(src.width, src.height) * 0.42;
    x.drawImage(src, (src.width - s) / 2, src.height * 0.1, s, s, 0, 0, size, size);
    return c.toDataURL('image/png');
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.back);
    this.ro.disconnect();
    this.io.disconnect();
    this.cleanup.forEach((f) => f());
    this.char.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

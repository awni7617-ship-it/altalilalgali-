// The 3D viewport: keeps a three.js scene in sync with the place, renders on demand, and
// handles picking, selection boxes, move/rotate gizmos and resize handles.

import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { isPart } from '@shared/classes';
import { getService } from '@shared/doc';
import { boundsOf, isPartLike, partsUnder } from '@shared/geometry';
import type { Doc, Inst } from '@shared/types';
import { editor, useEditorUI, type Tool } from '../editor';
import { CameraController } from './camera';
import { drawGui, layoutGui } from './guiLayout';
import { acquireMaterial, materialKey, overlayTexture, releaseMaterial, setShine } from './materials';

const D2R = Math.PI / 180;

/** The sky: a gradient with a sun disc and glow, soft drifting clouds, and stars at night. */
const SKY_FRAGMENT = `
uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 cloudCol;
uniform float cover; uniform float sunShown; uniform float stars; uniform float time;
varying vec3 vDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++){ v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = h > 0.0 ? mix(horizon, top, pow(h, 0.55)) : mix(horizon, bottom, pow(-h, 0.4));
  float sd = max(dot(d, sunDir), 0.0);
  c += sunCol * (pow(sd, 90.0) * 0.45 + pow(sd, 6.0) * 0.07) * sunShown;
  if (stars > 0.01 && h > 0.0) {
    vec2 sp = d.xz / (h + 0.35) * 220.0;
    c += vec3(step(0.9965, hash(floor(sp)))) * stars * smoothstep(0.02, 0.3, h);
  }
  c = mix(c, sunCol * 1.25 + 0.25, smoothstep(0.99935, 0.99965, sd) * sunShown);
  if (h > 0.0 && cover > 0.0) {
    vec2 uv = d.xz / (h + 0.1) * 1.8 + vec2(time * 0.012, time * 0.005);
    float n = fbm(uv);
    float m = smoothstep(0.92 - cover, 1.06 - cover, n) * smoothstep(0.0, 0.12, h);
    float lit = fbm(uv - sunDir.xz * 0.12);
    vec3 cc = mix(cloudCol, cloudCol * vec3(0.72, 0.76, 0.84), clamp((lit - n) * 4.0 + 0.35, 0.0, 1.0));
    cc += sunCol * pow(sd, 5.0) * 0.3 * sunShown;
    c = mix(c, cc, m * 0.94);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

// ---- shared geometries ----------------------------------------------------------------------
function wedgeGeometry(): THREE.BufferGeometry {
  const A = [-0.5, -0.5, -0.5], B = [0.5, -0.5, -0.5], C = [0.5, -0.5, 0.5], D = [-0.5, -0.5, 0.5];
  const E = [-0.5, 0.5, 0.5], F = [0.5, 0.5, 0.5];
  const tris = [
    [A, C, B], [A, D, C], // bottom
    [D, F, C], [D, E, F], // back (+Z)
    [A, B, F], [A, F, E], // slope
    [A, E, D], // left
    [B, C, F], // right
  ];
  return flatGeometry(tris);
}

function cornerWedgeGeometry(): THREE.BufferGeometry {
  const A = [-0.5, -0.5, -0.5], B = [0.5, -0.5, -0.5], C = [0.5, -0.5, 0.5], D = [-0.5, -0.5, 0.5];
  const T = [0.5, 0.5, -0.5];
  return flatGeometry([[A, C, B], [A, D, C], [A, B, T], [B, C, T], [C, D, T], [D, A, T]]);
}

function flatGeometry(tris: number[][][]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const t of tris) for (const v of t) pos.push(...v);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  ball: new THREE.SphereGeometry(0.5, 32, 18),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 32).rotateZ(Math.PI / 2),
  wedge: wedgeGeometry(),
  corner: cornerWedgeGeometry(),
  plane: new THREE.PlaneGeometry(1, 1),
};
const BOX_EDGES = new THREE.EdgesGeometry(GEO.box);

// Face transforms for overlays (Texture/Decal/SpawnLocation icon), in part-local unit space.
const FACES: Record<string, { n: number[]; u: number; v: number }> = {
  Top: { n: [0, 1, 0], u: 0, v: 2 },
  Bottom: { n: [0, -1, 0], u: 0, v: 2 },
  Front: { n: [0, 0, -1], u: 0, v: 1 },
  Back: { n: [0, 0, 1], u: 0, v: 1 },
  Left: { n: [-1, 0, 0], u: 2, v: 1 },
  Right: { n: [1, 0, 0], u: 2, v: 1 },
};

/** The place a scene draws: the one being edited, or a running copy of it (game/view/mirror.ts). */
export interface SceneSource {
  readonly doc: Doc;
  /** Where a part really is (a running game keeps that itself); without it, its Position and Orientation. */
  pose?(id: string): Pose | undefined;
  on(fn: (ids: Set<string> | 'all', source: 'local' | 'remote' | 'init') => void): () => void;
}

/** A position and a rotation (by rows), like a CFrame. */
export type Pose = Record<'x' | 'y' | 'z' | 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i', number>;

interface Visual {
  obj: THREE.Object3D;
  kind: 'part' | 'light' | 'overlay';
  matKey?: string;
}

function pose(mesh: THREE.Mesh, m: Pose) {
  const s = mesh.scale;
  mesh.matrix.set(m.a * s.x, m.b * s.y, m.c * s.z, m.x, m.d * s.x, m.e * s.y, m.f * s.z, m.y, m.g * s.x, m.h * s.y, m.i * s.z, m.z, 0, 0, 0, 1);
  mesh.matrixWorld.copy(mesh.matrix);
}

/** Put a light where its part is; spot lights sit on their face and shine away from it. */
function placeLight(light: THREE.PointLight | THREE.SpotLight, host: THREE.Mesh) {
  light.position.setFromMatrixPosition(host.matrix);
  if (!(light instanceof THREE.SpotLight)) return;
  const n = light.userData.normal as THREE.Vector3;
  light.position.copy(n).multiplyScalar(0.5).applyMatrix4(host.matrix);
  light.target.position.copy(n).transformDirection(host.matrix).add(light.position);
  light.target.updateMatrixWorld();
}

let spawnTex: THREE.Texture | undefined;
function spawnTexture() {
  if (spawnTex) return spawnTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  x.strokeStyle = 'rgba(255,255,255,.85)';
  x.lineWidth = 7;
  x.beginPath();
  x.arc(64, 64, 44, 0, Math.PI * 2);
  x.stroke();
  x.fillStyle = 'rgba(255,255,255,.85)';
  x.beginPath();
  x.moveTo(64, 30);
  x.lineTo(86, 74);
  x.lineTo(64, 64);
  x.lineTo(42, 74);
  x.closePath();
  x.fill();
  spawnTex = new THREE.CanvasTexture(c);
  spawnTex.colorSpace = THREE.SRGBColorSpace;
  return spawnTex;
}

export class StudioScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 6000);
  readonly cam: CameraController;
  private visuals = new Map<string, Visual>();
  private pickables: THREE.Mesh[] = [];
  private pickDirty = true;
  private sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private hemi = new THREE.HemisphereLight(0xbfd8ff, 0x5a5048, 0.9);
  private ambient = new THREE.AmbientLight(0x464646, 0.6);
  private sky: THREE.Mesh;
  private grid: THREE.GridHelper;
  private selGroup = new THREE.Group();
  private hoverBox: THREE.LineSegments;
  private selMat = new THREE.LineBasicMaterial({ color: 0x1ea7fd, depthTest: false, transparent: true, opacity: 0.95 });
  private selMatFaint = new THREE.LineBasicMaterial({ color: 0x1ea7fd, depthTest: false, transparent: true, opacity: 0.35 });
  readonly tc: TransformControls;
  private proxy = new THREE.Object3D();
  private handles = new THREE.Group();
  private dirty = true;
  private raf = 0;
  private lastT = performance.now();
  private ro: ResizeObserver;
  private disposeFns: (() => void)[] = [];
  private live?: ReturnType<typeof editor.begin>;
  private liveStart?: { pivot: THREE.Vector3; quat: THREE.Quaternion; parts: { id: string; pos: number[]; ori: number[]; size: number[] }[] };
  hoverId: string | null = null;
  tool: Tool = 'select';
  playing = false;
  /** No selection boxes, gizmos or grid: a clean picture (the thumbnail studio). */
  private clean = false;
  /** Time of day to show instead of Lighting.ClockTime (thumbnails). */
  private clockOverride: number | null = null;
  /** Extra per-frame work (play mode). Return true to keep animating. */
  tick?: (dt: number) => boolean;
  /** Called after each frame is drawn on screen (the thumbnail designer copies it). */
  afterRender?: () => void;
  private shooting = false;
  /** Draw nothing for now (something else has the screen). */
  paused = false;

  constructor(
    private container: HTMLElement,
    private src: SceneSource = editor,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.className = 'viewport-canvas';
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -110;
    sc.right = sc.top = 110;
    sc.near = 1;
    sc.far = 900;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.ambient);

    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(3000, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: new THREE.Color(0x4a90d9) },
          horizon: { value: new THREE.Color(0xcfe4f7) },
          bottom: { value: new THREE.Color(0x8aa0b4) },
          sunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
          sunCol: { value: new THREE.Color(1, 0.95, 0.85) },
          cloudCol: { value: new THREE.Color(1, 1, 1) },
          cover: { value: 0.42 },
          sunShown: { value: 1 },
          stars: { value: 0 },
          time: { value: 0 },
        },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: SKY_FRAGMENT,
        toneMapped: false,
      }),
    );
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);

    this.grid = new THREE.GridHelper(512, 128, 0x7aa6d6, 0x56708a);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.35;
    this.grid.position.y = 0.02;
    this.grid.visible = false;
    this.scene.add(this.grid);

    this.selGroup.renderOrder = 10;
    this.scene.add(this.selGroup);
    this.hoverBox = new THREE.LineSegments(BOX_EDGES, new THREE.LineBasicMaterial({ color: 0x9fd8ff, depthTest: false, transparent: true, opacity: 0.6 }));
    this.hoverBox.visible = false;
    this.hoverBox.renderOrder = 9;
    this.scene.add(this.hoverBox);

    this.cam = new CameraController(this.camera, this.renderer.domElement);
    this.cam.onChange = () => this.requestRender();
    this.cam.pickPoint = (x, y) => this.raycast(x, y, true)?.point;
    this.cam.setPose(new THREE.Vector3(0, 22, 38), 0, -0.5);

    // Gizmo
    this.tc = new TransformControls(this.camera, this.renderer.domElement);
    this.tc.setSize(0.9);
    this.scene.add(this.proxy);
    this.scene.add(this.tc.getHelper());
    this.tc.addEventListener('change', () => this.requestRender());
    this.tc.addEventListener('dragging-changed', (e) => this.onGizmoDrag(!!(e as unknown as { value: boolean }).value));
    this.tc.addEventListener('objectChange', () => this.onGizmoChange());
    this.scene.add(this.handles);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    this.disposeFns.push(
      src.on((ids, source) => {
        if (ids === 'all') this.syncAll(source === 'init');
        else this.sync(ids);
      }),
      useEditorUI.subscribe((s, prev) => {
        if (s.selection !== prev.selection) this.updateSelection();
        if (s.tool !== prev.tool || s.moveSnap !== prev.moveSnap || s.rotateSnap !== prev.rotateSnap) this.setTool(s.tool);
        if (s.showGrid !== prev.showGrid) {
          this.grid.visible = s.showGrid && !this.clean;
          this.requestRender();
        }
      }),
    );
    this.grid.visible = useEditorUI.getState().showGrid;
    this.syncAll(true);
    this.setTool(useEditorUI.getState().tool);
    this.loop();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.disposeFns.forEach((f) => f());
    this.cam.dispose();
    this.tc.dispose();
    for (const id of [...this.visuals.keys()]) this.removeVisual(id);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  requestRender() {
    this.dirty = true;
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    if (this.paused) return;
    let animate = false;
    if (this.tick) {
      animate = this.tick(dt);
      // Clouds drift while you play (the editor only redraws on changes, so they hold still there).
      (this.sky.material as THREE.ShaderMaterial).uniforms.time.value += dt;
    }
    else {
      this.cam.update(dt);
      animate = this.cam.isMoving();
    }
    if (this.dirty || animate) {
      this.dirty = false;
      this.renderFrame();
    }
  };

  private renderFrame() {
    this.sky.position.copy(this.camera.position);
    // Shadow camera follows what you're looking at.
    const focus = this.camera.position.clone().addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), 60);
    focus.set(Math.round(focus.x / 8) * 8, 0, Math.round(focus.z / 8) * 8);
    const dir = this.sunDir.clone();
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(dir, 400);
    this.sun.target.updateMatrixWorld();
    this.updateHandles();
    this.renderer.render(this.scene, this.camera);
    if (!this.shooting) this.afterRender?.();
  }

  // ---- sync -----------------------------------------------------------------------------
  private inWorkspace(inst: Inst): boolean {
    let cur: Inst | undefined = inst;
    while (cur) {
      if (cur.cls === 'Workspace') return true;
      cur = cur.parent ? this.src.doc.inst[cur.parent] : undefined;
    }
    return false;
  }

  private syncAll(fromInit: boolean) {
    for (const id of [...this.visuals.keys()]) this.removeVisual(id);
    for (const id in this.src.doc.inst) this.syncOne(id);
    this.updateEnvironment();
    if (fromInit) this.resetCamera();
    this.updateSelection();
    this.requestRender();
  }

  private sync(ids: Set<string>) {
    const todo = new Set<string>();
    let env = false;
    for (const id of ids) {
      todo.add(id);
      const inst = this.src.doc.inst[id];
      if (!inst) continue;
      if (inst.cls === 'Lighting' || inst.cls === 'Sky' || inst.cls === 'Atmosphere') env = true;
      const parent = inst.parent ? this.src.doc.inst[inst.parent] : undefined;
      if (parent?.cls === 'Lighting') env = true;
      // Containers moving in/out of Workspace affect all descendants; parts carry their lights/decals.
      if (!isPartLike(inst) || inst.children.length) {
        const stack = [...inst.children];
        while (stack.length) {
          const c = stack.pop()!;
          todo.add(c);
          const ci = this.src.doc.inst[c];
          if (ci) stack.push(...ci.children);
        }
      }
    }
    for (const id of todo) this.syncOne(id);
    if (env) this.updateEnvironment();
    this.updateSelection();
    this.requestRender();
  }

  private removeVisual(id: string) {
    const v = this.visuals.get(id);
    if (!v) return;
    v.obj.parent?.remove(v.obj);
    if (v.kind === 'part') {
      const m = v.obj as THREE.Mesh;
      releaseMaterial(m.material as THREE.Material);
      this.pickDirty = true;
    } else if (v.kind === 'overlay') {
      const m = v.obj as THREE.Mesh;
      (m.material as THREE.MeshBasicMaterial).map?.dispose();
      (m.material as THREE.Material).dispose();
    } else if (v.kind === 'light') {
      (v.obj as THREE.Light).dispose();
    }
    this.visuals.delete(id);
  }

  private syncOne(id: string) {
    const inst = this.src.doc.inst[id];
    if (!inst) return this.removeVisual(id);
    if (isPartLike(inst)) {
      if (!this.inWorkspace(inst)) return this.removeVisual(id);
      return this.syncPart(inst);
    }
    const parent = inst.parent ? this.src.doc.inst[inst.parent] : undefined;
    const host = parent && isPartLike(parent) && this.visuals.get(parent.id)?.kind === 'part' && this.inWorkspace(parent) ? parent : undefined;
    if (!host) return this.removeVisual(id);
    if (inst.cls === 'PointLight' || inst.cls === 'SpotLight' || inst.cls === 'SurfaceLight') return this.syncLight(inst, host);
    if (inst.cls === 'Texture' || inst.cls === 'Decal') return this.syncOverlay(inst, host);
    this.removeVisual(id);
  }

  private partGeometry(inst: Inst) {
    if (inst.cls === 'WedgePart') return GEO.wedge;
    if (inst.cls === 'CornerWedgePart') return GEO.corner;
    if (inst.cls === 'Part' && inst.p.Shape === 'Ball') return GEO.ball;
    if (inst.cls === 'Part' && inst.p.Shape === 'Cylinder') return GEO.cylinder;
    return GEO.box;
  }

  private syncPart(inst: Inst) {
    const p = inst.p;
    const color = (p.Color as number[]) ?? [0.64, 0.64, 0.65];
    const material = String(p.Material ?? 'Plastic');
    const transparency = Number(p.Transparency ?? 0);
    const reflectance = Number(p.Reflectance ?? 0);
    const key = materialKey(color, material, transparency, reflectance);
    let v = this.visuals.get(inst.id);
    const geo = this.partGeometry(inst);
    if (!v || v.kind !== 'part') {
      if (v) this.removeVisual(inst.id);
      const mesh = new THREE.Mesh(geo, acquireMaterial(color, material, transparency, reflectance));
      mesh.userData.id = inst.id;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      v = { obj: mesh, kind: 'part', matKey: key };
      this.visuals.set(inst.id, v);
      this.pickDirty = true;
    }
    const mesh = v.obj as THREE.Mesh;
    if (mesh.geometry !== geo) mesh.geometry = geo;
    if (v.matKey !== key) {
      releaseMaterial(mesh.material as THREE.Material);
      mesh.material = acquireMaterial(color, material, transparency, reflectance);
      v.matKey = key;
    }
    const size = (p.Size as number[]) ?? [4, 1, 2];
    const pos = (p.Position as number[]) ?? [0, 0, 0];
    const ori = (p.Orientation as number[]) ?? [0, 0, 0];
    if (geo === GEO.ball) {
      const d = Math.min(size[0], size[1], size[2]);
      mesh.scale.set(d, d, d);
    } else if (geo === GEO.cylinder) {
      const d = Math.min(size[1], size[2]);
      mesh.scale.set(size[0], d, d);
    } else mesh.scale.set(size[0], size[1], size[2]);
    const at = this.src.pose?.(inst.id);
    if (at) pose(mesh, at);
    else {
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(ori[0] * D2R, ori[1] * D2R, ori[2] * D2R, 'YXZ');
      mesh.updateMatrix();
      mesh.updateMatrixWorld();
    }
    mesh.castShadow = p.CastShadow !== false && transparency < 0.5 && material !== 'Neon' && material !== 'ForceField';
    mesh.receiveShadow = material !== 'Neon';
    mesh.visible = transparency < 0.999;
    mesh.userData.locked = !!p.Locked;
    mesh.userData.foreign = !isPart(inst.cls);
    // SpawnLocation marker
    if (inst.cls === 'SpawnLocation') this.syncSpawnIcon(inst, mesh);
    for (const c of inst.children) {
      const ci = this.src.doc.inst[c];
      if (ci && (ci.cls.endsWith('Light') || ci.cls === 'Texture' || ci.cls === 'Decal')) this.syncOne(c);
    }
  }

  private syncSpawnIcon(inst: Inst, mesh: THREE.Mesh) {
    const key = inst.id + ':spawn';
    let v = this.visuals.get(key);
    if (!v) {
      const m = new THREE.Mesh(GEO.plane, new THREE.MeshBasicMaterial({ map: spawnTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.matrixAutoUpdate = false;
      v = { obj: m, kind: 'overlay' };
      this.visuals.set(key, v);
      this.scene.add(m);
    }
    const size = inst.p.Size as number[];
    const s = Math.min(size[0], size[2]) * 0.8;
    const m = v.obj as THREE.Mesh;
    const local = new THREE.Matrix4().compose(new THREE.Vector3(0, 0.5 + 0.002, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(s / size[0], s / size[2], 1));
    m.userData.local = local;
    m.matrix.copy(mesh.matrix).multiply(local);
    m.matrixWorld.copy(m.matrix);
    m.visible = mesh.visible;
  }

  private syncLight(inst: Inst, host: Inst) {
    if (inst.p.Enabled === false) return this.removeVisual(inst.id);
    let v = this.visuals.get(inst.id);
    const want = inst.cls === 'PointLight' ? 'point' : 'spot';
    if (v && (v.obj as THREE.Light).userData.kind !== want) {
      this.removeVisual(inst.id);
      v = undefined;
    }
    if (!v) {
      const light = want === 'point' ? new THREE.PointLight() : new THREE.SpotLight();
      light.userData.kind = want;
      this.scene.add(light);
      if (light instanceof THREE.SpotLight) this.scene.add(light.target);
      v = { obj: light, kind: 'light' };
      this.visuals.set(inst.id, v);
    }
    const light = v.obj as THREE.PointLight | THREE.SpotLight;
    const c = (inst.p.Color as number[]) ?? [1, 1, 1];
    light.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    const range = Number(inst.p.Range ?? 8);
    light.distance = range * 1.6;
    light.decay = 1.2;
    light.intensity = Number(inst.p.Brightness ?? 1) * Math.max(4, range) * 1.4;
    if (light instanceof THREE.SpotLight) {
      light.userData.normal = new THREE.Vector3(...((FACES[String(inst.p.Face ?? 'Front')] ?? FACES.Front).n as [number, number, number]));
      light.angle = Math.min(Math.PI / 2 - 0.01, (Number(inst.p.Angle ?? 90) * D2R) / 2);
      light.penumbra = 0.4;
    }
    placeLight(light, this.visuals.get(host.id)!.obj as THREE.Mesh);
    light.castShadow = false;
  }

  private syncOverlay(inst: Inst, host: Inst) {
    const face = FACES[String(inst.p.Face ?? (inst.cls === 'Texture' ? 'Top' : 'Front'))] ?? FACES.Front;
    let v = this.visuals.get(inst.id);
    if (!v) {
      const tex = overlayTexture(inst.cls as 'Texture' | 'Decal').clone();
      tex.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new THREE.Mesh(GEO.plane, mat);
      mesh.matrixAutoUpdate = false;
      v = { obj: mesh, kind: 'overlay' };
      this.visuals.set(inst.id, v);
      this.scene.add(mesh);
    }
    const mesh = v.obj as THREE.Mesh;
    const mat = mesh.material as THREE.MeshBasicMaterial;
    const c = (inst.p.Color3 as number[]) ?? [1, 1, 1];
    mat.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    mat.opacity = 1 - Number(inst.p.Transparency ?? 0);
    const size = host.p.Size as number[];
    const n = face.n;
    const uLen = size[face.u], vLen = size[face.v];
    if (inst.cls === 'Texture' && mat.map) {
      mat.map.repeat.set(uLen / Number(inst.p.StudsPerTileU || 2), vLen / Number(inst.p.StudsPerTileV || 2));
    }
    // Build local transform of the face plane in the part's unit space.
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(n[0], n[1], n[2]));
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(n[0] * 0.5, n[1] * 0.5, n[2] * 0.5),
      q,
      new THREE.Vector3(1, 1, 1),
    );
    const hostMesh = this.visuals.get(host.id)!.obj as THREE.Mesh;
    mesh.userData.local = local;
    mesh.matrix.copy(hostMesh.matrix).multiply(local);
    mesh.matrixWorld.copy(mesh.matrix);
    mesh.visible = hostMesh.visible || inst.cls === 'Texture';
  }

  private sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();

  private updateEnvironment() {
    const lighting = getService(this.src.doc, 'Lighting');
    const lp = lighting?.p ?? {};
    const t = this.clockOverride ?? Number(lp.ClockTime ?? 14.5);
    const ang = ((t - 6) / 12) * Math.PI;
    const elev = Math.sin(ang);
    this.sunDir.set(-Math.cos(ang) * 0.85, Math.max(0.05, elev), 0.45).normalize();
    const day = THREE.MathUtils.smoothstep(elev, -0.15, 0.25);
    const sunset = Math.max(0, 1 - Math.abs(elev) * 4) * (elev > -0.2 ? 1 : 0);
    const brightness = Number(lp.Brightness ?? 2);
    this.sun.intensity = (0.25 + day * 1.6) * Math.min(3, brightness) * 0.9;
    this.sun.color.setRGB(1, 0.96 - sunset * 0.25, 0.9 - sunset * 0.45);
    this.sun.castShadow = lp.GlobalShadows !== false;
    const amb = (lp.Ambient as number[]) ?? [0.27, 0.27, 0.27];
    const out = (lp.OutdoorAmbient as number[]) ?? [0.5, 0.5, 0.5];
    this.ambient.color.setRGB(amb[0], amb[1], amb[2], THREE.SRGBColorSpace);
    this.ambient.intensity = 0.9;
    this.hemi.intensity = 0.85 + day * 0.4; // night is dim, not black: people play on phones, outdoors
    setShine(0.12 + day * 0.88);
    this.hemi.color.setRGB(0.55 + out[0] * 0.4, 0.65 + out[1] * 0.35, 0.8 + out[2] * 0.2, THREE.SRGBColorSpace);

    const sky = this.sky.material as THREE.ShaderMaterial;
    const dayTop = new THREE.Color(0x3d8ae0), dayHor = new THREE.Color(0xcfe6fa);
    const nightTop = new THREE.Color(0x060a18), nightHor = new THREE.Color(0x1b2640);
    const setTop = new THREE.Color(0x3a5ea8), setHor = new THREE.Color(0xffa860);
    const top = nightTop.clone().lerp(dayTop, day).lerp(setTop, sunset * 0.5);
    const hor = nightHor.clone().lerp(dayHor, day).lerp(setHor, sunset * 0.7);
    const atmo = lighting?.children.map((c) => this.src.doc.inst[c]).find((c) => c?.cls === 'Atmosphere');
    let fogColor = hor.clone();
    let fogNear = Number(lp.FogStart ?? 0), fogFar = Number(lp.FogEnd ?? 100000);
    if (atmo) {
      const ac = (atmo.p.Color as number[]) ?? [0.78, 0.78, 0.78];
      const density = Number(atmo.p.Density ?? 0.3);
      const haze = new THREE.Color().setRGB(ac[0], ac[1], ac[2], THREE.SRGBColorSpace).multiplyScalar(0.35 + day * 0.65);
      hor.lerp(haze, Math.min(0.6, density + Number(atmo.p.Haze ?? 0) * 0.1));
      fogColor = hor.clone();
      fogNear = Math.min(fogNear || 150, 60 + (1 - density) * 400);
      fogFar = Math.min(fogFar, 400 + (1 - density) * 2400);
    } else if (fogFar >= 100000) {
      fogNear = 900;
      fogFar = 3200;
    } else {
      const fc = (lp.FogColor as number[]) ?? [0.75, 0.75, 0.75];
      fogColor.setRGB(fc[0], fc[1], fc[2], THREE.SRGBColorSpace);
      hor.copy(fogColor);
    }
    sky.uniforms.top.value.copy(top);
    sky.uniforms.horizon.value.copy(hor);
    sky.uniforms.bottom.value.copy(hor.clone().multiplyScalar(0.75));
    const skyInst = lighting?.children.map((c) => this.src.doc.inst[c]).find((c) => c?.cls === 'Sky');
    const bodies = skyInst ? skyInst.p.CelestialBodiesShown !== false : true;
    sky.uniforms.sunDir.value.copy(this.sunDir);
    sky.uniforms.sunCol.value.setRGB(1, 0.95 - sunset * 0.3, 0.85 - sunset * 0.5);
    sky.uniforms.sunShown.value = bodies ? THREE.MathUtils.smoothstep(elev, -0.08, 0.04) : 0;
    sky.uniforms.stars.value = (skyInst ? Number(skyInst.p.StarCount ?? 3000) > 0 : true) ? (1 - day) * 0.9 : 0;
    sky.uniforms.cloudCol.value
      .setRGB(0.13, 0.15, 0.22)
      .lerp(new THREE.Color(1, 1, 1), day)
      .lerp(new THREE.Color(1, 0.74, 0.58), sunset * 0.55);
    sky.uniforms.cover.value = atmo ? Math.max(0.2, 0.42 - Number(atmo.p.Density ?? 0.3) * 0.25) : 0.42;
    this.scene.fog = new THREE.Fog(fogColor, Math.max(0, fogNear), Math.max(fogNear + 1, fogFar));
    this.requestRender();
  }

  // ---- export ----------------------------------------------------------------------------

  /**
   * Every part as a .glb, for Blender or any 3D app: shapes, sizes, positions and colors, one object
   * per part named like the part (1 unit = 1 stud).
   */
  async exportGlb(): Promise<Blob> {
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
    const root = new THREE.Group();
    root.name = 'Game';
    const mats = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    for (const [id, v] of this.visuals) {
      if (v.kind !== 'part') continue;
      const inst = this.src.doc.inst[id];
      if (!inst || !this.inWorkspace(inst) || Number(inst.p.Transparency ?? 0) >= 1) continue;
      const src = v.obj as THREE.Mesh;
      const m = src.material as THREE.MeshStandardMaterial;
      let mat = mats.get(m);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          name: String(inst.p.Material ?? 'Plastic'),
          color: m.color.clone(),
          roughness: m.roughness,
          metalness: m.metalness,
          transparent: m.transparent,
          opacity: m.opacity,
          emissive: m.emissive.clone(),
          emissiveIntensity: m.emissiveIntensity,
        });
        mats.set(m, mat);
      }
      const mesh = new THREE.Mesh(src.geometry, mat);
      mesh.name = inst.name;
      src.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
      root.add(mesh);
    }
    try {
      const out = await new GLTFExporter().parseAsync(root, { binary: true });
      return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' });
    } finally {
      mats.forEach((m) => m.dispose());
    }
  }

  // ---- picking ---------------------------------------------------------------------------
  private raycaster = new THREE.Raycaster();

  ndc(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  raycast(clientX: number, clientY: number, includeLocked = false, exclude?: Set<string>) {
    if (this.pickDirty) {
      this.pickables = [...this.visuals.values()].filter((v) => v.kind === 'part').map((v) => v.obj as THREE.Mesh);
      this.pickDirty = false;
    }
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    for (const h of hits) {
      if (!h.object.visible) continue;
      if (!includeLocked && h.object.userData.locked) continue;
      if (exclude?.has(h.object.userData.id)) continue;
      return { id: h.object.userData.id as string, point: h.point, normal: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0) };
    }
    return undefined;
  }

  /** What a click selects: the top-level Model containing the part (Alt = the part itself). */
  selectableFor(id: string, alt: boolean): string {
    if (alt) return id;
    let best = id;
    let cur: Inst | undefined = this.src.doc.inst[this.src.doc.inst[id]?.parent ?? ''];
    while (cur && cur.cls !== 'Workspace') {
      if (cur.cls === 'Model' || cur.cls === 'Tool') best = cur.id;
      cur = cur.parent ? this.src.doc.inst[cur.parent] : undefined;
    }
    return best;
  }

  boxSelect(a: { x: number; y: number }, b: { x: number; y: number }): string[] {
    const r = this.renderer.domElement.getBoundingClientRect();
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    const out = new Set<string>();
    const v = new THREE.Vector3();
    for (const vis of this.visuals.values()) {
      if (vis.kind !== 'part' || !vis.obj.visible || vis.obj.userData.locked) continue;
      v.setFromMatrixPosition(vis.obj.matrixWorld).project(this.camera);
      if (v.z > 1) continue;
      const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) out.add(this.selectableFor(vis.obj.userData.id, false));
    }
    return [...out];
  }

  setHover(id: string | null) {
    if (this.hoverId === id) return;
    this.hoverId = id;
    this.hoverBox.visible = false;
    if (id && !useEditorUI.getState().selection.includes(id)) {
      const b = boundsOf(partsUnder(this.src.doc, [id]));
      if (b) {
        this.placeBox(this.hoverBox, id, b);
        this.hoverBox.visible = true;
      }
    }
    this.requestRender();
  }

  private placeBox(box: THREE.Object3D, id: string, b: { center: number[]; size: number[] }) {
    const inst = this.src.doc.inst[id];
    if (inst && isPartLike(inst)) {
      const mesh = this.visuals.get(id)?.obj;
      if (mesh) {
        const s = inst.p.Size as number[];
        box.position.copy(mesh.position);
        box.quaternion.copy(mesh.quaternion);
        box.scale.set(s[0] + 0.06, s[1] + 0.06, s[2] + 0.06);
        if (inst.cls === 'Part' && inst.p.Shape === 'Ball') {
          const d = Math.min(...s) + 0.06;
          box.scale.set(d, d, d);
        }
        return;
      }
    }
    box.position.set(b.center[0], b.center[1], b.center[2]);
    box.quaternion.identity();
    box.scale.set(b.size[0] + 0.1, b.size[1] + 0.1, b.size[2] + 0.1);
  }

  // ---- selection & gizmos ---------------------------------------------------------------
  private updateSelection() {
    this.selGroup.clear();
    if (this.clean) {
      this.tc.detach();
      this.requestRender();
      return;
    }
    const sel = useEditorUI.getState().selection;
    for (const id of sel.slice(0, 400)) {
      const inst = this.src.doc.inst[id];
      if (!inst) continue;
      const parts = partsUnder(this.src.doc, [id]);
      const b = boundsOf(parts);
      if (!b) continue;
      const box = new THREE.LineSegments(BOX_EDGES, this.selMat);
      box.renderOrder = 10;
      this.placeBox(box, id, b);
      this.selGroup.add(box);
      if (!isPartLike(inst) && parts.length < 60) {
        for (const p of parts) {
          const pb = new THREE.LineSegments(BOX_EDGES, this.selMatFaint);
          pb.renderOrder = 10;
          this.placeBox(pb, p.id, b);
          this.selGroup.add(pb);
        }
      }
    }
    if (this.hoverId && sel.includes(this.hoverId)) this.hoverBox.visible = false;
    if (!this.live) this.placeGizmo();
    this.requestRender();
  }

  private selectedParts() {
    return partsUnder(this.src.doc, useEditorUI.getState().selection).filter((p) => !p.p.Locked);
  }

  setTool(tool: Tool) {
    this.tool = tool;
    const ui = useEditorUI.getState();
    this.tc.setMode(tool === 'rotate' ? 'rotate' : 'translate');
    this.tc.setRotationSnap(ui.rotateSnap > 0 ? ui.rotateSnap * D2R : null);
    this.placeGizmo();
  }

  private placeGizmo() {
    if (this.clean) {
      this.tc.detach();
      return;
    }
    const parts = this.selectedParts();
    const b = boundsOf(parts);
    const show = !this.playing && b && (this.tool === 'move' || this.tool === 'rotate');
    if (!show) {
      this.tc.detach();
    } else {
      const single = parts.length === 1 ? parts[0] : undefined;
      if (single) {
        const pos = single.p.Position as number[];
        const o = single.p.Orientation as number[];
        this.proxy.position.set(pos[0], pos[1], pos[2]);
        this.proxy.rotation.set(o[0] * D2R, o[1] * D2R, o[2] * D2R, 'YXZ');
      } else {
        this.proxy.position.set(b!.center[0], b!.center[1], b!.center[2]);
        this.proxy.rotation.set(0, 0, 0);
      }
      this.proxy.updateMatrixWorld();
      this.tc.setSpace(this.tool === 'rotate' && single ? 'local' : 'world');
      if (this.tc.object !== this.proxy) this.tc.attach(this.proxy);
    }
    this.buildHandles(parts);
    this.requestRender();
  }

  private onGizmoDrag(dragging: boolean) {
    this.cam.enabled = !dragging;
    if (dragging) {
      const parts = this.selectedParts();
      this.live = editor.begin(this.tool === 'rotate' ? 'Rotate' : 'Move');
      this.liveStart = {
        pivot: this.proxy.position.clone(),
        quat: this.proxy.quaternion.clone(),
        parts: parts.map((p) => ({ id: p.id, pos: (p.p.Position as number[]).slice(), ori: (p.p.Orientation as number[]).slice(), size: (p.p.Size as number[]).slice() })),
      };
    } else if (this.live) {
      editor.commit(this.live);
      this.live = undefined;
      this.liveStart = undefined;
      this.placeGizmo();
    }
  }

  private onGizmoChange() {
    if (!this.live || !this.liveStart) return;
    const st = this.liveStart;
    const ids: string[] = [];
    if (this.tool === 'move') {
      const snap = useEditorUI.getState().moveSnap;
      const d = this.proxy.position.clone().sub(st.pivot);
      if (snap > 0) d.set(Math.round(d.x / snap) * snap, Math.round(d.y / snap) * snap, Math.round(d.z / snap) * snap);
      this.proxy.position.copy(st.pivot).add(d);
      for (const p of st.parts) {
        this.live.set(p.id, 'Position', [p.pos[0] + d.x, p.pos[1] + d.y, p.pos[2] + d.z].map((v) => Math.round(v * 1e4) / 1e4));
        ids.push(p.id);
      }
    } else if (this.tool === 'rotate') {
      const dq = this.proxy.quaternion.clone().multiply(st.quat.clone().invert());
      for (const p of st.parts) {
        const rel = new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]).sub(st.pivot).applyQuaternion(dq).add(st.pivot);
        const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.ori[0] * D2R, p.ori[1] * D2R, p.ori[2] * D2R, 'YXZ'));
        const e = new THREE.Euler().setFromQuaternion(dq.clone().multiply(q0), 'YXZ');
        this.live.set(p.id, 'Position', [rel.x, rel.y, rel.z].map((v) => Math.round(v * 1e4) / 1e4));
        this.live.set(p.id, 'Orientation', [e.x, e.y, e.z].map((a) => Math.round((a / D2R) * 1000) / 1000));
        ids.push(p.id);
      }
    }
    editor.preview(ids);
  }

  // Resize handles (Scale tool): drag a face to grow/shrink that side.
  private handleMats = [0xe04848, 0x45c45a, 0x3b7cf0].map((c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.95 }));
  private handleGeo = new THREE.SphereGeometry(1, 16, 10);

  private buildHandles(parts: Inst[]) {
    this.handles.clear();
    if (this.tool !== 'scale' || parts.length !== 1 || this.playing) return;
    const part = parts[0];
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [1, -1]) {
        const h = new THREE.Mesh(this.handleGeo, this.handleMats[axis]);
        h.renderOrder = 20;
        h.userData = { axis, sign, partId: part.id };
        this.handles.add(h);
      }
    this.updateHandles();
  }

  private updateHandles() {
    if (!this.handles.children.length) return;
    const id = this.handles.children[0].userData.partId as string;
    const inst = this.src.doc.inst[id];
    const mesh = this.visuals.get(id)?.obj;
    if (!inst || !mesh) return;
    const s = inst.p.Size as number[];
    for (const h of this.handles.children) {
      const { axis, sign } = h.userData as { axis: number; sign: number };
      const local = new THREE.Vector3();
      local.setComponent(axis, sign * (s[axis] / 2 + 0.6));
      h.position.copy(local.applyQuaternion(mesh.quaternion).add(mesh.position));
      const dist = h.position.distanceTo(this.camera.position);
      h.scale.setScalar(Math.max(0.18, dist * 0.012));
    }
  }

  private scaleDrag?: { axis: number; sign: number; id: string; startSize: number[]; startPos: number[]; dirW: THREE.Vector3; origin: THREE.Vector3; startT: number };

  /** Whether a resize handle is being dragged. */
  get resizing() {
    return !!this.scaleDrag;
  }

  /** Returns true if the pointer grabbed a resize handle. */
  pointerDownHandles(e: PointerEvent): boolean {
    if (!this.handles.children.length || e.button !== 0) return false;
    this.raycaster.setFromCamera(this.ndc(e.clientX, e.clientY), this.camera);
    const hit = this.raycaster.intersectObjects(this.handles.children, false)[0];
    if (!hit) return false;
    const { axis, sign, partId } = hit.object.userData as { axis: number; sign: number; partId: string };
    const inst = this.src.doc.inst[partId];
    const mesh = this.visuals.get(partId)?.obj;
    if (!inst || !mesh) return false;
    const dirW = new THREE.Vector3().setComponent(axis, sign).applyQuaternion(mesh.quaternion).normalize();
    const origin = hit.object.position.clone();
    this.scaleDrag = { axis, sign, id: partId, startSize: (inst.p.Size as number[]).slice(), startPos: (inst.p.Position as number[]).slice(), dirW, origin, startT: 0 };
    this.scaleDrag.startT = this.axisParam(e.clientX, e.clientY);
    this.live = editor.begin('Resize');
    this.cam.enabled = false;
    return true;
  }

  private axisParam(clientX: number, clientY: number): number {
    const d = this.scaleDrag!;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const r = this.raycaster.ray;
    // Closest point between the mouse ray and the handle axis line.
    const w0 = d.origin.clone().sub(r.origin);
    const a = d.dirW.dot(d.dirW), b = d.dirW.dot(r.direction), c = r.direction.dot(r.direction);
    const dd = d.dirW.dot(w0), e = r.direction.dot(w0);
    const den = a * c - b * b;
    return Math.abs(den) < 1e-6 ? 0 : (b * e - c * dd) / den;
  }

  pointerMoveHandles(e: PointerEvent): boolean {
    if (!this.scaleDrag || !this.live) return false;
    const d = this.scaleDrag;
    const snap = useEditorUI.getState().moveSnap;
    let delta = this.axisParam(e.clientX, e.clientY) - d.startT;
    if (snap > 0) delta = Math.round(delta / snap) * snap;
    const inst = this.src.doc.inst[d.id];
    const isBall = inst?.cls === 'Part' && inst.p.Shape === 'Ball';
    const min = snap > 0 ? Math.min(snap, 0.2) : 0.05;
    const newLen = Math.max(min, d.startSize[d.axis] + delta);
    const grow = newLen - d.startSize[d.axis];
    const size = isBall ? [newLen, newLen, newLen] : d.startSize.map((v, k) => (k === d.axis ? newLen : v));
    const pos = d.startPos.map((v, k) => v + d.dirW.getComponent(k) * (e.ctrlKey ? 0 : grow / 2));
    if (e.ctrlKey) size[d.axis] = Math.max(min, d.startSize[d.axis] + delta * 2);
    this.live.set(d.id, 'Size', size.map((v) => Math.round(v * 1e4) / 1e4));
    this.live.set(d.id, 'Position', pos.map((v) => Math.round(v * 1e4) / 1e4));
    editor.preview([d.id]);
    return true;
  }

  pointerUpHandles(): boolean {
    if (!this.scaleDrag) return false;
    this.scaleDrag = undefined;
    this.cam.enabled = true;
    if (this.live) editor.commit(this.live);
    this.live = undefined;
    this.placeGizmo();
    return true;
  }

  // ---- drag-to-move in Select mode -------------------------------------------------------
  private dragMove?: { ids: Set<string>; start: { id: string; pos: number[] }[]; grab: THREE.Vector3; planeY: number; bottom: number };

  beginDragMove(e: PointerEvent, hitPoint: THREE.Vector3): void {
    const parts = this.selectedParts();
    if (!parts.length) return;
    const b = boundsOf(parts)!;
    this.dragMove = {
      ids: new Set(parts.map((p) => p.id)),
      start: parts.map((p) => ({ id: p.id, pos: (p.p.Position as number[]).slice() })),
      grab: hitPoint.clone(),
      planeY: hitPoint.y,
      bottom: b.min[1],
    };
    this.live = editor.begin('Drag');
    this.cam.enabled = false;
    void e;
  }

  moveDrag(e: PointerEvent): boolean {
    const d = this.dragMove;
    if (!d || !this.live) return false;
    const snap = useEditorUI.getState().moveSnap;
    const hit = this.raycast(e.clientX, e.clientY, true, d.ids);
    let target: THREE.Vector3 | undefined;
    let dy = 0;
    if (hit && hit.normal.y > 0.7) {
      target = hit.point;
      dy = hit.point.y - d.bottom;
    } else {
      this.raycaster.setFromCamera(this.ndc(e.clientX, e.clientY), this.camera);
      const pt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -d.planeY), pt)) target = pt;
    }
    if (!target) return true;
    let dx = target.x - d.grab.x, dz = target.z - d.grab.z;
    if (snap > 0) {
      dx = Math.round(dx / snap) * snap;
      dz = Math.round(dz / snap) * snap;
    }
    for (const s of d.start) this.live.set(s.id, 'Position', [s.pos[0] + dx, s.pos[1] + dy, s.pos[2] + dz].map((v) => Math.round(v * 1e4) / 1e4));
    editor.preview(d.ids);
    return true;
  }

  endDrag(): boolean {
    if (!this.dragMove) return false;
    this.dragMove = undefined;
    this.cam.enabled = true;
    if (this.live) editor.commit(this.live);
    this.live = undefined;
    return true;
  }

  // ---- camera helpers ---------------------------------------------------------------------
  /** Put the editor camera where the place's Workspace.Camera is. */
  resetCamera() {
    const ws = getService(this.src.doc, 'Workspace');
    const cam = ws?.children.map((c) => this.src.doc.inst[c]).find((c) => c?.cls === 'Camera');
    const pos = Array.isArray(cam?.p.Position) ? (cam!.p.Position as [number, number, number]) : ([0, 22, 38] as [number, number, number]);
    const o = Array.isArray(cam?.p.Orientation) ? (cam!.p.Orientation as number[]) : [-25, 0, 0];
    this.cam.setPose(new THREE.Vector3(...pos), o[1] * D2R, o[0] * D2R);
    this.requestRender();
  }

  focusOn(ids: string[]) {
    const b = boundsOf(partsUnder(this.src.doc, ids));
    if (!b) return;
    const r = Math.max(2, Math.hypot(b.size[0], b.size[1], b.size[2]) / 2);
    this.cam.focus(new THREE.Vector3(b.center[0], b.center[1], b.center[2]), r);
  }

  /** A point in front of the camera on the ground (where new parts appear). */
  spawnPoint(): number[] {
    const r = this.container.getBoundingClientRect();
    const hit = this.raycast(r.left + r.width / 2, r.top + r.height / 2, true);
    if (hit && hit.point.distanceTo(this.camera.position) < 200) return [hit.point.x, hit.point.y, hit.point.z];
    const p = this.camera.position.clone().addScaledVector(this.cam.forward(), 20);
    return [p.x, Math.max(0, p.y), p.z];
  }

  // ---- screenshots ----------------------------------------------------------------------
  capture(opts: { focus?: string[]; angle?: string; maxWidth?: number; quality?: number; gui?: boolean } = {}): string {
    const saved = { pos: this.camera.position.clone(), yaw: this.cam.yaw, pitch: this.cam.pitch };
    const helperVis = this.tc.getHelper().visible;
    this.tc.getHelper().visible = false;
    this.handles.visible = false;
    const selVis = this.selGroup.visible;
    this.selGroup.visible = false;
    this.hoverBox.visible = false;
    const angle = opts.angle && opts.angle !== 'current' ? opts.angle : undefined;
    if (angle || opts.focus?.length) {
      let ids = opts.focus?.length ? opts.focus : [];
      if (!ids.length) {
        const ws = getService(this.src.doc, 'Workspace');
        ids = (ws?.children ?? []).filter((c) => {
          const i = this.src.doc.inst[c];
          return i && i.name !== 'Baseplate' && i.cls !== 'Camera';
        });
      }
      const b = boundsOf(partsUnder(this.src.doc, ids));
      if (b) {
        const yawPitch: Record<string, [number, number]> = {
          front: [0, -0.2], back: [Math.PI, -0.2], left: [-Math.PI / 2, -0.2], right: [Math.PI / 2, -0.2], top: [0, -1.5], iso: [Math.PI / 4, -0.6],
        };
        const [yaw, pitch] = yawPitch[angle ?? 'iso'] ?? [this.cam.yaw, this.cam.pitch];
        this.cam.yaw = angle ? yaw : this.cam.yaw;
        this.cam.pitch = angle ? pitch : Math.min(this.cam.pitch, -0.35);
        this.cam.apply();
        const r = Math.max(3, Math.hypot(b.size[0], b.size[1], b.size[2]) / 2);
        const fov = (this.camera.fov * Math.PI) / 180;
        const dist = (r / Math.sin(fov / 2)) * 1.05;
        this.camera.position.set(b.center[0], b.center[1], b.center[2]).addScaledVector(this.cam.forward(), -dist);
        this.cam.apply();
      }
    }
    this.renderFrame();
    const src = this.renderer.domElement;
    const maxW = opts.maxWidth ?? 1280;
    const scale = Math.min(1, maxW / src.width);
    const out = document.createElement('canvas');
    out.width = Math.round(src.width * scale);
    out.height = Math.round(src.height * scale);
    const ctx = out.getContext('2d')!;
    ctx.drawImage(src, 0, 0, out.width, out.height);
    if (opts.gui !== false && useEditorUI.getState().showGui) {
      const boxes = layoutGui(this.src.doc, out.width, out.height);
      drawGui(ctx, boxes);
    }
    // restore
    this.camera.position.copy(saved.pos);
    this.cam.yaw = saved.yaw;
    this.cam.pitch = saved.pitch;
    this.cam.apply();
    this.tc.getHelper().visible = helperVis;
    this.handles.visible = true;
    this.selGroup.visible = selVis;
    this.renderFrame();
    return out.toDataURL('image/jpeg', opts.quality ?? 0.85).replace(/^data:image\/jpeg;base64,/, '');
  }

  // ---- thumbnails ---------------------------------------------------------------------------

  /** Show a clean picture: no selection, gizmos, handles or grid. */
  setClean(on: boolean) {
    this.clean = on;
    this.hoverBox.visible = false;
    this.handles.visible = !on;
    this.grid.visible = !on && useEditorUI.getState().showGrid;
    this.updateSelection();
    if (!on) this.placeGizmo();
  }

  setClockOverride(t: number | null) {
    this.clockOverride = t === null || !Number.isFinite(t) ? null : ((t % 24) + 24) % 24;
    this.updateEnvironment();
  }

  /** Camera pose for a saved shot. */
  getShot(): { pos: number[]; yaw: number; pitch: number; fov: number } {
    return { pos: this.camera.position.toArray().map((v) => Math.round(v * 1000) / 1000), yaw: this.cam.yaw, pitch: this.cam.pitch, fov: this.camera.fov };
  }

  setShot(shot: { pos: number[]; yaw: number; pitch: number; fov?: number }) {
    if (shot.fov && shot.fov >= 10 && shot.fov <= 120) {
      this.camera.fov = shot.fov;
      this.camera.updateProjectionMatrix();
    }
    this.cam.setPose(new THREE.Vector3(shot.pos[0], shot.pos[1], shot.pos[2]), shot.yaw, shot.pitch);
    this.requestRender();
  }

  setFov(fov: number) {
    this.camera.fov = Math.max(10, Math.min(120, fov));
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  /** Frame the whole build (everything in Workspace but the baseplate) from a nice angle. */
  frameAll(yaw = Math.PI / 5, pitch = -0.32) {
    const ws = getService(this.src.doc, 'Workspace');
    const ids = (ws?.children ?? []).filter((c) => {
      const i = this.src.doc.inst[c];
      return i && i.name !== 'Baseplate' && i.name !== 'Terrain' && i.cls !== 'Camera';
    });
    const b = boundsOf(partsUnder(this.src.doc, ids));
    this.cam.yaw = yaw;
    this.cam.pitch = pitch;
    this.cam.apply();
    if (!b) {
      this.cam.setPose(new THREE.Vector3(18, 14, 26), yaw, pitch);
      return;
    }
    const r = Math.max(3, Math.hypot(b.size[0], b.size[1] * 0.8, b.size[2]) / 2);
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = (r / Math.sin(fov / 2)) * 0.95;
    this.camera.position.set(b.center[0], b.center[1], b.center[2]).addScaledVector(this.cam.forward(), -dist);
    this.cam.apply();
    this.requestRender();
  }

  /** Render the current view at an exact size (e.g. 1920×1080) into a new canvas. */
  renderShot(width: number, height: number): HTMLCanvasElement {
    const r = this.renderer;
    const prevRatio = r.getPixelRatio();
    const prevSize = r.getSize(new THREE.Vector2());
    const prevAspect = this.camera.aspect;
    const vis = { tc: this.tc.getHelper().visible, handles: this.handles.visible, sel: this.selGroup.visible, hover: this.hoverBox.visible, grid: this.grid.visible };
    this.tc.getHelper().visible = this.handles.visible = this.selGroup.visible = this.hoverBox.visible = this.grid.visible = false;
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    this.shooting = true;
    try {
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderFrame();
      out.getContext('2d')!.drawImage(r.domElement, 0, 0, width, height);
    } finally {
      r.setPixelRatio(prevRatio);
      r.setSize(prevSize.x, prevSize.y, false);
      this.camera.aspect = prevAspect;
      this.camera.updateProjectionMatrix();
      this.tc.getHelper().visible = vis.tc;
      this.handles.visible = vis.handles;
      this.selGroup.visible = vis.sel;
      this.hoverBox.visible = vis.hover;
      this.grid.visible = vis.grid;
      this.shooting = false;
      this.renderFrame();
    }
    return out;
  }

  /** Remember the camera in the place (so Roblox Studio opens looking at the same spot). */
  cameraPose() {
    return { position: this.camera.position.toArray().map((v) => Math.round(v * 100) / 100), orientation: [this.cam.pitch / D2R, this.cam.yaw / D2R, 0].map((v) => Math.round(v * 100) / 100) };
  }

  /** Collision boxes for play mode. */
  colliders(): { mesh: THREE.Mesh; inst: Inst }[] {
    const out: { mesh: THREE.Mesh; inst: Inst }[] = [];
    for (const [id, v] of this.visuals) {
      if (v.kind !== 'part') continue;
      const inst = this.src.doc.inst[id];
      if (inst && inst.p.CanCollide !== false) out.push({ mesh: v.obj as THREE.Mesh, inst });
    }
    return out;
  }

  /** The mesh drawn for a part, if it has one (Play view animations). */
  meshOf(id: string): THREE.Mesh | undefined {
    const v = this.visuals.get(id);
    return v?.kind === 'part' ? (v.obj as THREE.Mesh) : undefined;
  }

  /** Move a part's mesh without going through the place (a running game moves things every frame). */
  move(id: string, m: Pose) {
    const v = this.visuals.get(id);
    if (v?.kind !== 'part') return;
    const mesh = v.obj as THREE.Mesh;
    pose(mesh, m);
    const inst = this.src.doc.inst[id];
    if (inst && (inst.children.length || inst.cls === 'SpawnLocation')) this.carry(inst, mesh);
    this.dirty = true;
  }

  /** Lights, decals and icons on a part go where it goes. */
  private carry(inst: Inst, mesh: THREE.Mesh) {
    const on = (id: string) => {
      const v = this.visuals.get(id);
      if (v?.kind === 'light') placeLight(v.obj as THREE.PointLight | THREE.SpotLight, mesh);
      else if (v?.kind === 'overlay') {
        v.obj.matrix.copy(mesh.matrix).multiply(v.obj.userData.local as THREE.Matrix4);
        v.obj.matrixWorld.copy(v.obj.matrix);
      }
    };
    for (const c of inst.children) on(c);
    if (inst.cls === 'SpawnLocation') on(inst.id + ':spawn');
  }

  /** Redraw these instances from the place (undoes any animation on their meshes). */
  refresh(ids: Iterable<string>) {
    this.sync(new Set(ids));
  }

  /** Cheaper drawing for phones: fewer pixels and a smaller shadow map. */
  setQuality(q: { pixelRatio: number; shadowSize: number }) {
    this.renderer.setPixelRatio(q.pixelRatio);
    if (this.sun.shadow.mapSize.x !== q.shadowSize) {
      this.sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.resize();
  }

  setPlaying(on: boolean) {
    this.playing = on;
    this.selGroup.visible = !on;
    this.hoverBox.visible = false;
    this.placeGizmo();
  }
}

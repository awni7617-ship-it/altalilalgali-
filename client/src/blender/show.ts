// Shows a .glb you can turn around with a finger.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

let last: (() => void) | null = null;

/** Draws it in `into`, replacing the one before. Returns how many triangles it has. */
export async function show(into: HTMLElement, glb: Uint8Array<ArrayBuffer>): Promise<number> {
  last?.();
  const model = (await new GLTFLoader().parseAsync(glb.buffer, '')).scene;
  const gl = new THREE.WebGLRenderer({ antialias: true });
  gl.setPixelRatio(Math.min(2, devicePixelRatio));
  gl.toneMapping = THREE.NeutralToneMapping;
  gl.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cfe3f5');
  const room = new THREE.PMREMGenerator(gl);
  scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  let triangles = 0;
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    const g = o.geometry as THREE.BufferGeometry;
    triangles += (g.index?.count ?? g.attributes.position!.count) / 3;
  });
  scene.add(model);
  const all = new THREE.Box3().setFromObject(model);
  const size = all.getSize(new THREE.Vector3()).length();
  const middle = all.getCenter(new THREE.Vector3());
  const sun = new THREE.DirectionalLight('#fff', 2.4);
  sun.position.copy(middle).add(new THREE.Vector3(0.5, 1, 0.7).multiplyScalar(size));
  sun.target.position.copy(middle);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = size / 300;
  Object.assign(sun.shadow.camera, { left: -size * 0.7, right: size * 0.7, top: size * 0.7, bottom: -size * 0.7, far: size * 3 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(size * 4, 48), new THREE.ShadowMaterial({ opacity: 0.22 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = all.min.y - size / 1000;
  floor.receiveShadow = true;
  scene.add(sun, sun.target, floor);
  const eye = new THREE.PerspectiveCamera(35, 1, size / 100, size * 10);
  const fit = () => {
    const { clientWidth: w, clientHeight: h } = into;
    gl.setSize(w, h, false);
    eye.aspect = w / h;
    eye.updateProjectionMatrix();
  };
  into.replaceChildren(gl.domElement);
  fit();
  eye.position.copy(middle).add(new THREE.Vector3(0.62, 0.36, 0.78).multiplyScalar(size * Math.max(1.5, 1.5 / eye.aspect)));
  const turn = new OrbitControls(eye, gl.domElement);
  turn.target.copy(middle);
  turn.enablePan = false;
  turn.enableDamping = true;
  turn.autoRotate = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  turn.autoRotateSpeed = 1.6;
  turn.maxPolarAngle = Math.PI * 0.49;
  turn.minDistance = size * 0.6;
  turn.maxDistance = size * 4;
  turn.addEventListener('start', () => (turn.autoRotate = false));
  const watch = new ResizeObserver(fit);
  watch.observe(into);
  gl.setAnimationLoop(() => {
    turn.update();
    gl.render(scene, eye);
  });
  last = () => {
    gl.setAnimationLoop(null);
    watch.disconnect();
    turn.dispose();
    scene.traverse((o) => o instanceof THREE.Mesh && (o.geometry as THREE.BufferGeometry).dispose());
    room.dispose();
    gl.dispose();
    gl.forceContextLoss();
    last = null;
  };
  return Math.round(triangles);
}

/** Clears the picture, to leave Blender all the memory there is. */
export const clear = () => last?.();

// Builds the gas station world: environment, pumps, props, cars and hand-held items.
import * as THREE from 'three';
import { Panel, Button, rr, text, FONT } from './ui.js';

export const GRADES = [
  { name: 'REGULAR', short: 'REG', oct: '87', price: 3.29, color: '#2f6fd6' },
  { name: 'PLUS', short: 'PLUS', oct: '89', price: 3.69, color: '#e09a00' },
  { name: 'PREMIUM', short: 'PREM', oct: '93', price: 3.99, color: '#d63b2f' },
  { name: 'DIESEL', short: 'DSL', oct: '', price: 3.89, color: '#1d9a48' },
];

export const BAY_Z = [-2.35, 2.35]; // bay 0 is in front of the start position, bay 1 behind
export const ISLAND = { x: 2.5, z: 0.7, h: 0.15 };

const TEAL = 0x0f6e75;
const ORANGE = 0xff7a1a;

const matCache = new Map();
export function mat(color) {
  let m = matCache.get(color);
  if (!m) { m = new THREE.MeshLambertMaterial({ color }); matCache.set(color, m); }
  return m;
}
function M(m) { return typeof m === 'number' ? mat(m) : m; }
export function box(w, h, d, m, x = 0, y = 0, z = 0, parent) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(m));
  mesh.position.set(x, y, z);
  if (parent) parent.add(mesh);
  return mesh;
}
export function cyl(rt, rb, h, m, x = 0, y = 0, z = 0, parent, seg = 14) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), M(m));
  mesh.position.set(x, y, z);
  if (parent) parent.add(mesh);
  return mesh;
}

function signPanel(w, h, label, bg, fg, ppm = 220) {
  const p = new Panel(w, h, ppm);
  p.draw((g, W, H) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    text(g, label, W / 2, H / 2 + H * 0.03, H * 0.62, fg, 'center', 'bold', W * 0.94);
  });
  return p.mesh;
}

// ---------------------------------------------------------------- environment
export function buildEnvironment(scene) {
  // Sky dome with a vertical gradient.
  const skyGeo = new THREE.SphereGeometry(320, 24, 12);
  const pos = skyGeo.attributes.position;
  const top = new THREE.Color(0x2f7fd0), hor = new THREE.Color(0xd4ecff), low = new THREE.Color(0xeaf3e6);
  const cols = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 320;
    const c = y > 0 ? hor.clone().lerp(top, Math.pow(y, 0.55)) : hor.clone().lerp(low, Math.min(1, -y * 4));
    cols.push(c.r, c.g, c.b);
  }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  scene.add(sky);
  scene.fog = new THREE.Fog(0xd4ecff, 70, 260);

  // Sun disc
  const sun = new THREE.Mesh(new THREE.CircleGeometry(9, 24), new THREE.MeshBasicMaterial({ color: 0xfff6d8, fog: false }));
  sun.position.set(120, 170, -200);
  sun.lookAt(0, 0, 0);
  scene.add(sun);

  const grass = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), mat(0x79a956));
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = -0.03;
  scene.add(grass);

  const lot = new THREE.Mesh(new THREE.PlaneGeometry(100, 26), mat(0x45484e));
  lot.rotation.x = -Math.PI / 2;
  lot.position.set(0, 0, 1.5);
  scene.add(lot);

  // Road in front of the station
  const road = new THREE.Mesh(new THREE.PlaneGeometry(700, 8), mat(0x34363b));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.004, -15);
  scene.add(road);
  for (let x = -150; x < 150; x += 6) box(3, 0.01, 0.18, 0xf2c230, x, 0.01, -15);
  box(700, 0.12, 1.5, 0xbab6ac, 0, 0.06, -10.7);

  // Lane paint
  for (const bz of BAY_Z) {
    for (const s of [-1, 1]) box(60, 0.01, 0.1, 0xf0f0ea, 0, 0.008, bz + s * 1.4);
  }
  // Painted arrows
  for (const [bz, dir] of [[BAY_Z[0], -1], [BAY_Z[1], 1]]) {
    for (const ax of [-9, 9]) {
      const a = new THREE.Shape();
      a.moveTo(0, 0.7); a.lineTo(0.45, 0.1); a.lineTo(0.15, 0.1); a.lineTo(0.15, -0.7);
      a.lineTo(-0.15, -0.7); a.lineTo(-0.15, 0.1); a.lineTo(-0.45, 0.1); a.closePath();
      const m = new THREE.Mesh(new THREE.ShapeGeometry(a), mat(0xf0f0ea));
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      m.position.set(ax, 0.009, bz);
      scene.add(m);
    }
  }

  // Store
  const store = new THREE.Group();
  store.position.set(0, 0, 13);
  scene.add(store);
  box(18, 4.4, 7, 0xece5d6, 0, 2.2, 0, store);
  box(18.3, 0.35, 7.3, TEAL, 0, 4.55, 0, store);
  box(18.6, 0.25, 1.6, ORANGE, 0, 3.3, -4.2, store); // awning
  box(18, 0.15, 1.3, 0xbab6ac, 0, 0.075, -4.1, store); // sidewalk
  const glassM = new THREE.MeshLambertMaterial({ color: 0x9fd3f2, emissive: 0x2a5068 });
  for (const gx of [-6.5, -2.6, 2.6, 6.5]) box(3.2, 2.2, 0.08, glassM, gx, 1.55, -3.52, store);
  box(1.6, 2.4, 0.08, 0x3a4048, 0, 1.2, -3.52, store);
  box(1.4, 2.2, 0.09, glassM, 0, 1.15, -3.53, store);
  const storeSign = signPanel(8, 1, 'QUICK FUEL MART', '#0f6e75', '#ffffff');
  storeSign.position.set(0, 4.0, -3.56);
  storeSign.rotation.y = Math.PI;
  store.add(storeSign);
  // Ice chest and propane cage
  box(1.4, 1.2, 0.8, 0xf4f8fb, -8, 0.75, -4.0, store);
  const ice = signPanel(1.2, 0.35, 'ICE', '#2f9be0', '#fff');
  ice.position.set(-8, 1.0, -4.41); ice.rotation.y = Math.PI; store.add(ice);
  box(1.2, 1.4, 0.7, 0x9aa2ab, 8, 0.85, -4.0, store);

  // Price sign
  const sign = new THREE.Group();
  sign.position.set(11, 0, -9);
  sign.rotation.y = -0.5;
  scene.add(sign);
  box(0.25, 5, 0.25, 0x5a6068, -0.8, 2.5, 0, sign);
  box(0.25, 5, 0.25, 0x5a6068, 0.8, 2.5, 0, sign);
  const priceP = new Panel(2.2, 2.6, 200, { doubleSide: true });
  priceP.draw((g, W, H) => {
    g.fillStyle = '#0f6e75'; g.fillRect(0, 0, W, H);
    text(g, 'QUICK FUEL', W / 2, H * 0.1, H * 0.09, '#fff');
    GRADES.forEach((gr, i) => {
      const y = H * (0.27 + i * 0.19);
      rr(g, W * 0.05, y - H * 0.08, W * 0.9, H * 0.16, 12, '#111');
      text(g, gr.name, W * 0.09, y, H * 0.06, gr.color, 'left');
      text(g, gr.price.toFixed(2), W * 0.9, y, H * 0.1, '#ffd23f', 'right');
    });
  });
  priceP.mesh.position.set(0, 5.3, 0);
  sign.add(priceP.mesh);

  // Trees and hills
  const trunkM = mat(0x7a5434), leafA = mat(0x3f8a3a), leafB = mat(0x4e9d3e);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 46; i++) {
    let x = (rnd() - 0.5) * 140, z = (rnd() - 0.5) * 100;
    if (Math.abs(z) < 19 && Math.abs(x) < 50) z = z < 0 ? -21 - rnd() * 20 : 19 + rnd() * 20;
    const s = 0.8 + rnd() * 0.9;
    const t = new THREE.Group();
    t.position.set(x, 0, z);
    t.scale.setScalar(s);
    cyl(0.18, 0.25, 2, trunkM, 0, 1, 0, t, 6);
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 0), rnd() > 0.5 ? leafA : leafB);
    leaf.position.y = 3;
    t.add(leaf);
    scene.add(t);
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const h = new THREE.Mesh(new THREE.SphereGeometry(40 + (i % 3) * 15, 12, 6), mat(i % 2 ? 0x6e9c58 : 0x5f8f4e));
    h.scale.y = 0.35;
    h.position.set(Math.cos(a) * 190, -6, Math.sin(a) * 190);
    scene.add(h);
  }

  return { ground: [lot, grass] };
}

// --------------------------------------------------------------------- items
function itemMaterial(color) { return new THREE.MeshLambertMaterial({ color }); }

export function makeNozzle() {
  const g = new THREE.Group();
  box(0.04, 0.13, 0.05, itemMaterial(0x1c1f24), 0, -0.02, 0, g); // grip
  box(0.055, 0.07, 0.2, itemMaterial(0x2a2e35), 0, 0.05, -0.08, g); // body
  box(0.058, 0.02, 0.08, itemMaterial(0xff7a1a), 0, 0.09, -0.06, g); // colour band
  box(0.012, 0.05, 0.07, itemMaterial(0x8a929c), 0, -0.035, -0.06, g); // lever
  const spout = cyl(0.012, 0.012, 0.15, itemMaterial(0xb8c0c8), 0, 0.035, -0.24, g, 8);
  spout.rotation.x = Math.PI / 2 + 0.15;
  return { obj: g, tip: new THREE.Vector3(0, 0.025, -0.31), attach: new THREE.Vector3(0, 0.04, 0.03) };
}

export function makeSqueegee() {
  const g = new THREE.Group();
  const h = cyl(0.016, 0.016, 0.46, itemMaterial(0x1d9a48), 0, 0, -0.12, g, 8);
  h.rotation.x = Math.PI / 2;
  box(0.28, 0.035, 0.04, itemMaterial(0x23262b), 0, 0, -0.36, g); // rubber blade
  box(0.28, 0.05, 0.035, itemMaterial(0xf2cf3a), 0, 0.04, -0.355, g); // sponge
  return { obj: g, tip: new THREE.Vector3(0, 0, -0.38) };
}

export function makeCard() {
  const g = new THREE.Group();
  box(0.054, 0.004, 0.086, itemMaterial(0x2059c9), 0, 0, -0.03, g);
  box(0.054, 0.005, 0.012, itemMaterial(0x111111), 0, 0, -0.005, g);
  box(0.012, 0.005, 0.01, itemMaterial(0xe8c35a), 0.012, 0, -0.045, g);
  return { obj: g, tip: new THREE.Vector3(0, 0, -0.07) };
}

export function makeCash() {
  const g = new THREE.Group();
  box(0.07, 0.012, 0.155, itemMaterial(0x5fae5a), 0, 0, -0.06, g);
  box(0.072, 0.013, 0.03, itemMaterial(0xe8e4c9), 0, 0, -0.06, g);
  return { obj: g, tip: new THREE.Vector3(0, 0, -0.13) };
}

// --------------------------------------------------------------------- pumps
// A dispenser whose front faces local -Z. Returns references the game uses.
function buildPump(parent, x, z, rotY, bay, onGrade) {
  const p = new THREE.Group();
  p.position.set(x, ISLAND.h, z);
  p.rotation.y = rotY;
  parent.add(p);
  box(0.92, 0.12, 0.56, 0x9b978e, 0, 0.06, 0, p);
  box(0.78, 1.55, 0.42, 0xf3f4f2, 0, 0.895, 0, p);
  box(0.8, 0.08, 0.44, TEAL, 0, 0.2, 0, p);
  box(0.86, 0.32, 0.48, TEAL, 0, 1.83, 0, p);
  const hdr = signPanel(0.8, 0.24, `PUMP ${bay + 1}`, '#0f6e75', '#ffffff', 500);
  hdr.position.set(0, 1.83, -0.242);
  hdr.rotation.y = Math.PI;
  p.add(hdr);
  box(0.6, 0.42, 0.02, 0x1a1d22, 0, 1.43, -0.214, p);
  const display = new Panel(0.54, 0.36, 900);
  display.mesh.position.set(0, 1.43, -0.226);
  display.mesh.rotation.y = Math.PI;
  p.add(display.mesh);

  const buttons = GRADES.map((gr, i) => {
    const b = new Button(0.155, 0.1, `${gr.oct || 'DSL'}\n${gr.short}`, { color: gr.color }, () => onGrade(i));
    b.group.position.set(0.255 - i * 0.17, 1.12, -0.21);
    b.group.rotation.y = Math.PI;
    p.add(b.group);
    return b;
  });

  // Card reader
  box(0.15, 0.17, 0.05, 0x23262b, -0.2, 0.86, -0.23, p);
  const readerScreen = new Panel(0.12, 0.07, 900);
  readerScreen.mesh.position.set(-0.2, 0.9, -0.256);
  readerScreen.mesh.rotation.y = Math.PI;
  p.add(readerScreen.mesh);
  const reader = new THREE.Object3D();
  reader.position.set(-0.2, 0.84, -0.27);
  p.add(reader);

  // Holster and hose on the side facing this pump's car lane (-X local)
  box(0.08, 0.16, 0.12, 0x3a3f46, -0.43, 1.0, -0.08, p);
  const holster = new THREE.Object3D();
  holster.position.set(-0.47, 1.16, -0.08);
  holster.rotation.x = -Math.PI / 2;
  p.add(holster);
  const hoseExit = new THREE.Object3D();
  hoseExit.position.set(-0.4, 1.58, 0.05);
  p.add(hoseExit);
  box(0.06, 0.06, 0.06, 0x2a2e35, -0.4, 1.58, 0.05, p);

  const side = new THREE.Vector3(-1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  return { group: p, bay, x, display, buttons, readerScreen, reader, holster, hoseExit, side };
}

export function buildStation(scene, onGrade) {
  const st = new THREE.Group();
  scene.add(st);

  // Island
  box(ISLAND.x * 2, ISLAND.h, ISLAND.z * 2, 0xc9c4b8, 0, ISLAND.h / 2, 0, st);
  box(ISLAND.x * 2 + 0.1, 0.05, ISLAND.z * 2 + 0.1, 0xf2c230, 0, 0.025, 0, st);
  for (const bx of [-ISLAND.x + 0.15, ISLAND.x - 0.15]) {
    for (const bz of [-0.45, 0.45]) cyl(0.08, 0.08, 1.0, 0xf2c230, bx, 0.5 + ISLAND.h, bz, st, 10);
  }

  // Canopy
  for (const px of [-3.3, 3.3]) box(0.45, 4.4, 0.45, 0xe8e8e4, px, 2.2, 0, st);
  box(15, 0.7, 10, new THREE.MeshLambertMaterial({ color: 0xf6f6f3, emissive: 0x6a6a64 }), 0, 4.75, 0, st);
  const glow = new THREE.MeshBasicMaterial({ color: 0xfffbea });
  for (const lx of [-4.5, -1.5, 1.5, 4.5]) for (const lz of [-3, 0, 3]) box(1.2, 0.04, 0.6, glow, lx, 4.39, lz, st);
  for (const [len, x, z, ry] of [[15, 0, -5.01, Math.PI], [15, 0, 5.01, 0], [10, -7.51, 0, -Math.PI / 2], [10, 7.51, 0, Math.PI / 2]]) {
    box(len, 0.72, 0.02, TEAL, x, 4.75, z, st).rotation.y = ry;
    const s = signPanel(len * 0.55, 0.6, 'QUICK FUEL', '#0f6e75', '#ffffff');
    const n = new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry));
    s.position.set(x + n.x * 0.02, 4.75, z + n.z * 0.02);
    s.rotation.y = ry;
    st.add(s);
    const stripe = box(len, 0.1, 0.03, ORANGE, x + n.x * 0.01, 4.45, z + n.z * 0.01, st);
    stripe.rotation.y = ry;
  }

  const pumps = [
    buildPump(st, -1.05, 0, -Math.PI / 2, 0, (i) => onGrade(0, i)),
    buildPump(st, 1.05, 0, Math.PI / 2, 1, (i) => onGrade(1, i)),
  ];

  // Cash box on a post, shared by both bays
  cyl(0.04, 0.05, 0.85, 0x5a6068, 0, ISLAND.h + 0.425, 0.42, st, 8);
  box(0.36, 0.2, 0.26, 0x3b4048, 0, ISLAND.h + 0.95, 0.42, st);
  box(0.2, 0.012, 0.03, 0x0b0c0e, 0, ISLAND.h + 1.056, 0.42, st);
  for (const s of [-1, 1]) {
    const c = signPanel(0.3, 0.1, 'CASH', '#ff7a1a', '#ffffff', 700);
    c.position.set(0, ISLAND.h + 0.95, 0.42 + s * 0.131);
    c.rotation.y = s > 0 ? 0 : Math.PI;
    st.add(c);
  }
  const cashTarget = new THREE.Vector3(0, ISLAND.h + 1.08, 0.42);

  // Squeegee buckets at both ends of the island
  const buckets = [-2.05, 2.05].map((bx) => {
    cyl(0.035, 0.045, 0.62, 0x5a6068, bx, ISLAND.h + 0.31, 0, st, 8);
    cyl(0.15, 0.12, 0.26, 0x2f6fd6, bx, ISLAND.h + 0.75, 0, st, 14);
    const water = cyl(0.135, 0.135, 0.01, new THREE.MeshLambertMaterial({ color: 0x8fd3ff, emissive: 0x204060 }), bx, ISLAND.h + 0.85, 0, st, 14);
    water.userData.noSolid = true;
    const rest = new THREE.Object3D();
    rest.position.set(bx, ISLAND.h + 1.2, 0);
    rest.rotation.x = -Math.PI / 2;
    st.add(rest);
    return rest;
  });

  // Scoreboard hanging from the canopy (two faces)
  const boardFront = new Panel(1.9, 0.62, 400);
  const boardBack = new Panel(1.9, 0.62, 400);
  boardBack.tex = boardFront.tex;
  boardBack.material.map = boardFront.tex;
  boardFront.mesh.position.set(0, 3.05, 0.03);
  boardBack.mesh.position.set(0, 3.05, -0.03);
  boardFront.mesh.rotation.y = 0;
  boardBack.mesh.rotation.y = Math.PI;
  box(1.98, 0.7, 0.05, 0x1a1d22, 0, 3.05, 0, st);
  box(0.03, 1.0, 0.03, 0x5a6068, -0.7, 3.9, 0, st);
  box(0.03, 1.0, 0.03, 0x5a6068, 0.7, 3.9, 0, st);
  st.add(boardFront.mesh, boardBack.mesh);

  st.updateMatrixWorld(true);
  return { group: st, pumps, cashTarget, buckets, board: boardFront };
}

// ---------------------------------------------------------------------- cars
export const CAR_TYPES = {
  compact: { L: 3.9, W: 1.7, y0: 0.28, bodyH: 0.55, cab0: -1.15, cab1: 0.55, cabH: 0.52, ws: 0.5, fuelX: -1.2, tank: 12, wheelR: 0.3 },
  sedan: { L: 4.5, W: 1.8, y0: 0.3, bodyH: 0.55, cab0: -1.3, cab1: 0.75, cabH: 0.55, ws: 0.55, fuelX: -1.5, tank: 15, wheelR: 0.32 },
  suv: { L: 4.8, W: 1.9, y0: 0.38, bodyH: 0.66, cab0: -2.05, cab1: 0.85, cabH: 0.66, ws: 0.45, fuelX: -1.75, tank: 19, wheelR: 0.38 },
  truck: { L: 5.6, W: 2.0, y0: 0.42, bodyH: 0.7, cab0: -0.55, cab1: 1.05, cabH: 0.72, ws: 0.4, fuelX: -0.95, tank: 26, wheelR: 0.42, bed: true, diesel: true },
};

const glassMat = new THREE.MeshLambertMaterial({ color: 0x1f3344, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
const wsMat = new THREE.MeshLambertMaterial({ color: 0x7fa6c4, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });
const dirtMats = [0x7b6440, 0x5b5348, 0x8c7a55, 0x3e3a33];

// Car faces local +X, driver side is local -Z.
export function buildCar(spec, look) {
  const g = new THREE.Group();
  const body = new THREE.MeshLambertMaterial({ color: look.body });
  const top = spec.y0 + spec.bodyH;
  const halfL = spec.L / 2, halfW = spec.W / 2;

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(spec.L + 0.3, spec.W + 0.3), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  shadow.userData.noSolid = true;
  g.add(shadow);

  box(spec.L, spec.bodyH, spec.W, body, 0, spec.y0 + spec.bodyH / 2, 0, g);
  box(0.12, 0.22, spec.W + 0.04, 0x2a2c30, halfL + 0.02, spec.y0 + 0.12, 0, g);
  box(0.12, 0.22, spec.W + 0.04, 0x2a2c30, -halfL - 0.02, spec.y0 + 0.12, 0, g);
  for (const s of [-1, 1]) {
    box(0.04, 0.12, 0.3, new THREE.MeshLambertMaterial({ color: 0xfff3c4, emissive: 0x77704a }), halfL + 0.005, top - 0.14, s * (halfW - 0.25), g);
    box(0.04, 0.12, 0.3, new THREE.MeshLambertMaterial({ color: 0xd11f1f, emissive: 0x500000 }), -halfL - 0.005, top - 0.14, s * (halfW - 0.25), g);
  }
  // Door seams and handles
  const seam = 0x1d1f23;
  const doorX = spec.bed ? [spec.cab0 + 0.05] : [spec.cab0 + 0.85, spec.cab1 - 0.15];
  for (const s of [-1, 1]) {
    for (const dx of doorX) box(0.02, spec.bodyH * 0.8, 0.01, seam, dx, spec.y0 + spec.bodyH / 2, s * (halfW + 0.003), g);
    box(0.14, 0.03, 0.02, 0x9aa2ab, spec.cab1 - 0.45, top - 0.15, s * (halfW + 0.01), g);
  }

  // Cabin: glass box + roof + pillars
  const cabL = spec.cab1 - spec.cab0, cabX = (spec.cab0 + spec.cab1) / 2;
  const cabin = box(cabL, spec.cabH, spec.W - 0.18, glassMat, cabX, top + spec.cabH / 2, 0, g);
  cabin.renderOrder = 2;
  cabin.userData.noSolid = true;
  box(cabL + 0.06, 0.07, spec.W - 0.1, body, cabX, top + spec.cabH + 0.02, 0, g);
  for (const px of [spec.cab0 + 0.04, spec.cab1 - 0.04]) {
    for (const s of [-1, 1]) box(0.08, spec.cabH, 0.06, body, px, top + spec.cabH / 2, s * (halfW - 0.1), g);
  }
  // Windshield (slanted) — dirt spots live on it
  const wsLen = Math.hypot(spec.ws, spec.cabH);
  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(spec.W - 0.2, wsLen), wsMat);
  windshield.renderOrder = 3;
  const up = new THREE.Vector3(-spec.ws, spec.cabH, 0).normalize();
  const xAxis = new THREE.Vector3(0, 0, -1);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, up);
  windshield.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, up, zAxis));
  windshield.position.set(spec.cab1 + spec.ws / 2, top + spec.cabH / 2, 0);
  g.add(windshield);
  // Side fillers so the slanted windshield has cheeks
  for (const s of [-1, 1]) {
    const tri = new THREE.Shape();
    tri.moveTo(0, 0); tri.lineTo(spec.ws, 0); tri.lineTo(0, spec.cabH); tri.closePath();
    const m = new THREE.Mesh(new THREE.ShapeGeometry(tri), glassMat);
    m.userData.noSolid = true;
    m.position.set(spec.cab1, top, s * (halfW - 0.09));
    g.add(m);
  }

  // Hood line
  box(spec.ws + 0.05, 0.03, spec.W - 0.1, body, spec.cab1 + spec.ws / 2 + 0.05, top, 0, g);

  const spots = [];
  const ww = spec.W - 0.35, wh = wsLen - 0.15;
  const nSpots = 5 + Math.floor(Math.random() * 4);
  for (let i = 0; i < nSpots; i++) {
    const r = 0.05 + Math.random() * 0.06;
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 10), new THREE.MeshBasicMaterial({ color: dirtMats[i % dirtMats.length], transparent: true, opacity: 0.9, depthWrite: false }));
    m.position.set((Math.random() - 0.5) * ww, (Math.random() - 0.5) * wh, 0.006 + i * 0.0005);
    m.scale.set(1, 0.6 + Math.random() * 0.6, 1);
    m.renderOrder = 4;
    m.userData.noSolid = true;
    windshield.add(m);
    spots.push(m);
  }

  if (spec.bed) {
    const bx0 = -halfL + 0.05, bx1 = spec.cab0 - 0.1;
    const bl = bx1 - bx0, bcx = (bx0 + bx1) / 2;
    for (const s of [-1, 1]) box(bl, 0.45, 0.07, body, bcx, top + 0.22, s * (halfW - 0.04), g);
    box(0.07, 0.45, spec.W, body, bx0, top + 0.22, 0, g);
    box(bl, 0.02, spec.W - 0.1, 0x2a2c30, bcx, top + 0.01, 0, g);
  }

  // Wheels
  const wheels = [];
  const wx = halfL - spec.wheelR - 0.35;
  for (const x of [wx, -wx]) {
    for (const s of [-1, 1]) {
      const w = new THREE.Group();
      w.position.set(x, spec.wheelR, s * (halfW - 0.1));
      const tire = cyl(spec.wheelR, spec.wheelR, 0.24, 0x1b1c1f, 0, 0, 0, w, 14);
      tire.rotation.x = Math.PI / 2;
      const hub = box(spec.wheelR * 1.0, spec.wheelR * 0.25, 0.25, 0xb8c0c8, 0, 0, 0, w);
      hub.userData.spin = true;
      g.add(w);
      wheels.push(w);
    }
  }

  // Driver (sits on the -Z side)
  const driverX = spec.cab1 - Math.min(0.7, cabL * 0.45);
  const driver = new THREE.Group();
  driver.position.set(driverX, top - 0.28, -halfW + 0.48);
  g.add(driver);
  box(0.3, 0.38, 0.34, new THREE.MeshLambertMaterial({ color: look.shirt }), 0, 0.19, 0, driver);
  const head = new THREE.Group();
  head.position.set(0, 0.5, 0);
  driver.add(head);
  const skin = new THREE.MeshLambertMaterial({ color: look.skin });
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), skin);
  head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), new THREE.MeshLambertMaterial({ color: look.hair }));
  hair.position.y = 0.015;
  hair.rotation.x = 0.25;
  head.add(hair);
  // face points local -Z of head
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 6), mat(0x111111));
    eye.position.set(s * 0.045, 0.02, -0.11);
    head.add(eye);
  }
  const mouth = box(0.06, 0.012, 0.01, 0x7a2a2a, 0, -0.045, -0.118, head);

  // Fuel door
  const fy = top - 0.13;
  box(0.1, 0.1, 0.02, 0x0c0d0f, spec.fuelX, fy, -halfW - 0.002, g); // filler neck
  const doorPivot = new THREE.Group();
  doorPivot.position.set(spec.fuelX + 0.09, fy, -halfW - 0.012);
  g.add(doorPivot);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.015), body);
  door.position.x = -0.085;
  doorPivot.add(door);
  const fuel = new THREE.Object3D();
  fuel.position.set(spec.fuelX, fy, -halfW - 0.04);
  g.add(fuel);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.012, 6, 24), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9 }));
  ring.position.copy(fuel.position);
  ring.position.z -= 0.01;
  ring.visible = false;
  ring.userData.noSolid = true;
  g.add(ring);

  // Window anchor where payment is handed out
  const win = new THREE.Object3D();
  win.position.set(driverX + 0.15, top + spec.cabH * 0.6, -halfW - 0.05);
  g.add(win);

  return {
    group: g, spots, windshield, wheels, head, mouth, doorPivot, fuel, ring, win,
    bubbleY: top + spec.cabH + 0.85,
  };
}

export function disposeObject(obj) {
  const shared = new Set([...matCache.values(), glassMat, wsMat]);
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material && !shared.has(o.material)) {
      if (o.material.map) o.material.map.dispose();
      o.material.dispose();
    }
  });
}

export { FONT };

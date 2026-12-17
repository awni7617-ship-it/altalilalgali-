// Quick Fuel — a gas station attendant simulator for WebXR (Meta Quest) and desktop.
import * as THREE from 'three';
import {
  buildEnvironment, buildStation, buildCar, CAR_TYPES, GRADES, BAY_Z, ISLAND,
  makeNozzle, makeSqueegee, makeCard, makeCash, disposeObject, box,
} from './world.js';
import { Panel, Button, Popups, rr, text, drawStars, money } from './ui.js';
import { initAudio, sfx, setPumpSound } from './audio.js';

const FLOW = 0.75; // gallons per second at full trigger
const SHIFT_LEN = 240; // seconds of real time per shift (8 in-game hours)
const WAGE = 80;
const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const m4 = new THREE.Matrix4();
const camPos = new THREE.Vector3(), camDir = new THREE.Vector3(), camQuat = new THREE.Quaternion();
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// ------------------------------------------------------------------ renderer
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.domElement.id = 'view';
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 600);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
camera.position.set(0, 1.6, 0);
rig.position.set(0, ISLAND.h, -0.15);

scene.add(new THREE.HemisphereLight(0xe4f1ff, 0x8d8a80, 2.0));
const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(6, 12, -5);
scene.add(sun);

const env = buildEnvironment(scene);
const station = buildStation(scene, (bay, gi) => pressGrade(pumps[bay], gi));
const popups = new Popups(scene);

// ---------------------------------------------------------------- game state
const G = {
  phase: 'menu', day: 1, time: 0,
  sales: 0, tips: 0, penalties: 0, served: 0, lost: 0, starsSum: 0, starsN: 0,
  cars: [null, null], nextSpawn: [3, 20], fired: false, msg: '', hintLatch: false,
};
const allCars = [];
let best = { day: 0, pay: 0 };
try { best = JSON.parse(localStorage.getItem('quickfuel.best')) || best; } catch (e) { /* storage unavailable */ }
const rating = () => (G.starsN ? G.starsSum / G.starsN : 0);

// --------------------------------------------------------------------- items
const items = [];
function makeItem(kind, built, extra = {}) {
  const it = {
    kind, obj: built.obj, tip: built.tip, attach: built.attach,
    heldBy: null, mode: 'home', homePos: new THREE.Vector3(), homeQuat: new THREE.Quaternion(),
    retT: 0, retFrom: new THREE.Vector3(), retFromQ: new THREE.Quaternion(),
    tilt: new THREE.Quaternion(), mats: [], hl: false, bob: false, ...extra,
  };
  it.obj.traverse((o) => { if (o.isMesh) { o.userData.item = it; it.mats.push(o.material); } });
  scene.add(it.obj);
  items.push(it);
  return it;
}
function removeItem(it) {
  if (it.heldBy) it.heldBy.held = null;
  it.heldBy = null;
  scene.remove(it.obj);
  disposeObject(it.obj);
  const i = items.indexOf(it);
  if (i >= 0) items.splice(i, 1);
}
function setHome(it, anchor) {
  anchor.getWorldPosition(it.homePos);
  anchor.getWorldQuaternion(it.homeQuat);
  it.obj.position.copy(it.homePos);
  it.obj.quaternion.copy(it.homeQuat);
}
function returnHome(it) {
  it.mode = 'returning';
  it.retT = 0;
  it.retFrom.copy(it.obj.position);
  it.retFromQ.copy(it.obj.quaternion);
}
function tipWorld(it, out) {
  return out.copy(it.tip).applyQuaternion(it.obj.quaternion).add(it.obj.position);
}
function setHighlight(it, on) {
  if (it.hl === on) return;
  it.hl = on;
  for (const m of it.mats) m.emissive.setHex(on ? 0x555555 : 0x000000);
}
const pickable = (it) => !it.heldBy && it.mode !== 'gone';

// --------------------------------------------------------------------- pumps
const hoseMat = new THREE.MeshLambertMaterial({ color: 0x17191c });
const pumps = station.pumps.map((p) => {
  const nz = makeItem('nozzle', makeNozzle());
  nz.tilt.setFromEuler(new THREE.Euler(-0.35, 0, 0));
  setHome(nz, p.holster);
  nz.pump = p;
  nz.insertedCar = null;
  nz.onHome = () => onNozzleHome(p);
  nz.onRelease = () => {
    if (nz.insertedCar) {
      nz.mode = 'latched';
      if (!G.hintLatch) { G.hintLatch = true; popup('Latched! It pumps by itself', tipWorld(nz, v1), '#ffd23f'); }
    } else returnHome(nz);
  };
  const hose = new THREE.Mesh(new THREE.BufferGeometry(), hoseMat);
  scene.add(hose);
  p.display.draw(() => {});
  return Object.assign(p, {
    nozzle: nz, grade: null, gal: 0, cost: 0, flashT: 0, flashMsg: '', autoStop: false,
    spill: 0, flowing: false, rate: 0, warned: false, hose, hoseKey: '', hapT: 0,
    readerPos: p.reader.getWorldPosition(new THREE.Vector3()),
    hoseExitPos: p.hoseExit.getWorldPosition(new THREE.Vector3()),
  });
});

const squeegees = station.buckets.map((b) => {
  const it = makeItem('squeegee', makeSqueegee());
  it.tilt.setFromEuler(new THREE.Euler(-0.6, 0, 0));
  setHome(it, b);
  it.prevTip = tipWorld(it, new THREE.Vector3());
  it.onRelease = () => returnHome(it);
  return it;
});

function flash(p, msg, t = 2) { p.flashMsg = msg; p.flashT = t; }

function pressGrade(p, gi) {
  initAudio();
  if (p.gal > 0) { sfx.error(); flash(p, 'GRADE LOCKED'); return; }
  const car = G.cars[p.bay];
  if (!car || car.state !== 'waiting') { sfx.error(); flash(p, 'NO CUSTOMER'); return; }
  p.grade = gi;
  p.buttons.forEach((b, i) => b.setLit(i === gi));
  sfx.beep();
}

function resetPump(p) {
  Object.assign(p, { grade: null, gal: 0, cost: 0, autoStop: false, warned: false, spill: 0 });
  p.buttons.forEach((b) => b.setLit(false));
}

function onNozzleHome(p) {
  const car = G.cars[p.bay];
  if (car && car.state === 'waiting' && car.recv > 0.01) startPayment(car, p);
}

function pumpStatus(p) {
  const car = G.cars[p.bay], nz = p.nozzle;
  if (p.flashT > 0) return p.flashMsg;
  if (!car || car.state === 'arriving') return G.phase === 'shift' ? 'WAITING FOR A CAR' : 'PUMP CLOSED';
  if (car.state === 'paying') return car.req.pay === 'card' ? 'TAP CARD ON READER' : 'PUT CASH IN THE BOX';
  if (car.state !== 'waiting') return 'THANK YOU!';
  if (p.grade === null) return 'PRESS A GRADE BUTTON';
  if (nz.mode === 'home' || nz.mode === 'returning') return 'LIFT THE NOZZLE';
  if (!nz.insertedCar) return 'PUT NOZZLE IN FUEL DOOR';
  if (p.autoStop) return 'FULL! HANG UP NOZZLE';
  if (p.flowing) return nz.mode === 'latched' ? 'LATCHED - PUMPING' : 'PUMPING...';
  return 'SQUEEZE THE TRIGGER';
}

function drawPump(p) {
  const status = pumpStatus(p);
  const gr = p.grade !== null ? GRADES[p.grade] : null;
  p.display.draw((g, W, H) => {
    g.fillStyle = '#0b1712';
    g.fillRect(0, 0, W, H);
    rr(g, W * 0.04, H * 0.05, W * 0.92, H * 0.19, 12, gr ? gr.color : '#26332c');
    text(g, gr ? `${gr.name} ${gr.oct}`.trim() : 'NO GRADE', W / 2, H * 0.145, H * 0.12, '#ffffff');
    text(g, '$', W * 0.07, H * 0.4, H * 0.13, '#7dffb0', 'left');
    text(g, p.cost.toFixed(2), W * 0.93, H * 0.4, H * 0.22, '#7dffb0', 'right');
    text(g, 'GAL', W * 0.07, H * 0.6, H * 0.08, '#7dffb0', 'left');
    text(g, p.gal.toFixed(3), W * 0.93, H * 0.6, H * 0.12, '#7dffb0', 'right');
    text(g, gr ? `${money(gr.price)} / gal` : '', W * 0.07, H * 0.72, H * 0.07, '#5fbf8a', 'left');
    rr(g, W * 0.04, H * 0.79, W * 0.92, H * 0.17, 10, '#1d2a24');
    const blink = p.flashT > 0 && Math.floor(p.flashT * 4) % 2 === 0;
    text(g, status, W / 2, H * 0.875, H * 0.085, blink ? '#ff8a7a' : '#ffd23f', 'center', 'bold', W * 0.88);
  }, `${p.grade}|${p.gal.toFixed(3)}|${status}|${p.flashT > 0 ? Math.floor(p.flashT * 4) % 2 : 'x'}`);
  const car = G.cars[p.bay];
  const tap = car && car.state === 'paying' && car.req.pay === 'card';
  p.readerScreen.draw((g, W, H) => {
    g.fillStyle = tap ? '#1d9a48' : '#1a1d22';
    g.fillRect(0, 0, W, H);
    text(g, tap ? 'TAP HERE' : 'CARD', W / 2, H / 2, H * 0.4, tap ? '#ffffff' : '#6a7480');
  }, tap);
}

function updateHose(p) {
  const nz = p.nozzle;
  const b = v1.copy(nz.attach).applyQuaternion(nz.obj.quaternion).add(nz.obj.position);
  const key = `${b.x.toFixed(3)},${b.y.toFixed(3)},${b.z.toFixed(3)}`;
  if (key === p.hoseKey) return;
  p.hoseKey = key;
  const a = p.hoseExitPos;
  const back = v2.set(0, 0, 1).applyQuaternion(nz.obj.quaternion);
  const d = a.distanceTo(b);
  const sag = Math.max(0.12, (3.6 - d) * 0.45);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5).addScaledVector(p.side, 0.25);
  mid.y = Math.max(ISLAND.h + 0.12, Math.min(a.y, b.y) - sag);
  const curve = new THREE.CatmullRomCurve3([
    a.clone(), a.clone().add(new THREE.Vector3(0, -0.2, 0)).addScaledVector(p.side, 0.05),
    mid, b.clone().addScaledVector(back, 0.12), b.clone(),
  ]);
  p.hose.geometry.dispose();
  p.hose.geometry = new THREE.TubeGeometry(curve, 28, 0.017, 6, false);
}

// ---------------------------------------------------------------------- spill
const SP = 150;
const spPos = new Float32Array(SP * 3).fill(-10);
const spVel = new Float32Array(SP * 3);
const spLife = new Float32Array(SP);
const spGeo = new THREE.BufferGeometry();
spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
const spill = new THREE.Points(spGeo, new THREE.PointsMaterial({ color: 0xe8d27a, size: 0.03, transparent: true, opacity: 0.9 }));
spill.frustumCulled = false;
scene.add(spill);
let spNext = 0;
function emitSpill(p) {
  for (let k = 0; k < 2; k++) {
    const i = spNext;
    spNext = (spNext + 1) % SP;
    spPos[i * 3] = p.x; spPos[i * 3 + 1] = p.y; spPos[i * 3 + 2] = p.z;
    spVel[i * 3] = (Math.random() - 0.5) * 0.3; spVel[i * 3 + 1] = -0.3; spVel[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    spLife[i] = 1.5;
  }
}
function updateSpill(dt) {
  for (let i = 0; i < SP; i++) {
    if (spLife[i] <= 0) continue;
    spLife[i] -= dt;
    spVel[i * 3 + 1] -= 9.8 * dt;
    spPos[i * 3] += spVel[i * 3] * dt;
    spPos[i * 3 + 1] += spVel[i * 3 + 1] * dt;
    spPos[i * 3 + 2] += spVel[i * 3 + 2] * dt;
    if (spPos[i * 3 + 1] < 0.02 || spLife[i] <= 0) { spLife[i] = 0; spPos[i * 3 + 1] = -10; }
  }
  spGeo.attributes.position.needsUpdate = true;
}

// ----------------------------------------------------------------------- cars
const CAR_COLORS = [0xd63b2f, 0x2f6fd6, 0xf2f2f2, 0x26282c, 0x9aa2ab, 0xe09a00, 0x2a8a6a, 0x7a3fa0, 0xc2b49a, 0x1f3d7a, 0xff7a1a];
const SKIN = [0xf1c9a5, 0xe0ac69, 0xc68642, 0x8d5524, 0x5c3a21, 0xffdbac];
const SHIRT = [0xff7a1a, 0x2f6fd6, 0x1d9a48, 0xd63b2f, 0xf2f2f2, 0x6b4fa0, 0x333333, 0xf2c230];
const HAIR = [0x2b1a10, 0x5a3a1a, 0xd9b26a, 0x111111, 0x9a9a9a, 0xa0461f];

function spawnCar(bay) {
  const truckP = Math.min(0.2, 0.06 + G.day * 0.03);
  const r = Math.random();
  const type = r < truckP ? 'truck' : r < truckP + 0.2 ? 'compact' : r < truckP + 0.47 ? 'suv' : 'sedan';
  const spec = CAR_TYPES[type];
  const model = buildCar(spec, { body: pick(CAR_COLORS), skin: pick(SKIN), shirt: pick(SHIRT), hair: pick(HAIR) });
  scene.add(model.group);
  const dir = bay === 0 ? -1 : 1;
  model.group.rotation.y = bay === 0 ? Math.PI : 0;
  const p = pumps[bay];
  const stopX = p.x - dir * spec.fuelX;
  const startX = stopX - dir * 42;
  const cap = spec.tank;
  const level = cap * (0.06 + Math.random() * 0.34);
  const gr = Math.random();
  const grade = spec.diesel ? 3 : gr < 0.55 ? 0 : gr < 0.75 ? 1 : 2;
  const req = { grade, type: 'fill', wash: Math.random() < 0.35, pay: Math.random() < 0.55 ? 'card' : 'cash' };
  const fillP = Math.max(0.25, 0.45 - (G.day - 1) * 0.05);
  if (Math.random() > fillP) {
    const maxD = (cap - level) * GRADES[grade].price - 1;
    const opts = [10, 15, 20, 25, 30, 40, 50].filter((d) => d <= maxD);
    if (opts.length) { req.type = 'dollars'; req.dollars = pick(opts); }
  }
  const patienceMax = Math.max(50, 100 - (G.day - 1) * 8) + Math.random() * 20;
  const bubble = new Panel(1.1, 0.66, 420, { transparent: true });
  scene.add(bubble.mesh);
  const car = {
    bay, dir, type, spec, model, req, cap, level, recv: 0, grades: new Set(),
    state: 'arriving', t: 0, x: startX, startX, stopX, patience: patienceMax, patienceMax,
    clean: false, payItem: null, bubble, fuelPos: new THREE.Vector3(), doorOpen: 0,
    result: null, amountDue: 0, charged: 0, redrawT: 0,
  };
  model.group.position.set(startX, 0, BAY_Z[bay]);
  G.cars[bay] = car;
  allCars.push(car);
  resetPump(p);
  sfx.engine(false);
  return car;
}

function spinWheels(car, dx) {
  for (const w of car.model.wheels) w.children[1].rotation.z -= (dx * car.dir * -1) / car.spec.wheelR;
}

function startLeaving(car) {
  car.state = 'leaving';
  car.t = 0;
  car.bubble.mesh.visible = false;
  car.model.ring.visible = false;
  if (G.cars[car.bay] === car) G.cars[car.bay] = null;
  const gap = [Math.max(3, 9 - (G.day - 1) * 1.5), Math.max(7, 18 - (G.day - 1) * 2)];
  G.nextSpawn[car.bay] = G.time + gap[0] + Math.random() * (gap[1] - gap[0]);
  sfx.engine(true);
}

function removeCar(car) {
  scene.remove(car.model.group);
  disposeObject(car.model.group);
  scene.remove(car.bubble.mesh);
  car.bubble.dispose();
  allCars.splice(allCars.indexOf(car), 1);
}

function bubblePos(car, out) {
  return out.set(car.x, car.model.bubbleY, BAY_Z[car.bay] + (car.bay === 0 ? 0.35 : -0.35));
}

function driveOff(car) {
  let pen = 0;
  if (car.recv > 0) pen = car.charged || car.recv * GRADES[[...car.grades][0]].price;
  if (pen > 0) { G.penalties += pen; G.tips -= pen; }
  G.starsSum += 1; G.starsN++; G.lost++;
  popup(pen > 0 ? `Drive-off! -${money(pen)}` : 'Customer gave up and left!', bubblePos(car, v1), '#ff8a7a');
  sfx.honk();
  if (car.payItem) { removeItem(car.payItem); car.payItem = null; }
  car.state = 'leaving';
  const nz = pumps[car.bay].nozzle;
  if (nz.insertedCar === car) {
    nz.insertedCar = null;
    if (nz.heldBy) release(nz.heldBy); else returnHome(nz);
  }
  startLeaving(car);
}

function startPayment(car, p) {
  car.state = 'paying';
  car.charged = p.cost;
  car.amountDue = car.req.type === 'dollars' ? Math.min(p.cost, car.req.dollars) : p.cost;
  const built = car.req.pay === 'card' ? makeCard() : makeCash();
  const it = makeItem(car.req.pay, built, { bob: true, car });
  car.model.win.getWorldPosition(it.homePos);
  it.homePos.z += car.bay === 0 ? 0.25 : -0.25;
  it.homeQuat.setFromAxisAngle(UP, car.bay === 0 ? Math.PI : 0);
  it.obj.position.copy(it.homePos);
  it.obj.quaternion.copy(it.homeQuat);
  it.onRelease = () => {
    if (it.kind === 'cash' && tipWorld(it, v1).distanceTo(station.cashTarget) < 0.3) pay(car);
    else returnHome(it);
  };
  car.payItem = it;
  sfx.beep();
}

function evaluate(car) {
  const req = car.req, notes = [];
  let stars = 5, tip = 0, penalty = 0;
  const used = [...car.grades];
  const wrongType = car.spec.diesel ? used.some((g) => g !== 3) : used.includes(3);
  if (wrongType) { stars = 1; penalty += 40; notes.push('Wrong fuel! -$40 repair'); }
  else if (used.length !== 1 || used[0] !== req.grade) { stars -= 2; notes.push('Wrong grade!'); }
  if (req.type === 'fill') {
    const f = car.level / car.cap;
    if (f < 0.97) { stars -= f < 0.8 ? 2 : 1; notes.push('Tank not full'); }
    else notes.push('Full tank, thanks!');
  } else {
    const diff = car.charged - req.dollars;
    if (diff > 0.25) { penalty += diff; stars -= diff > 2 ? 1.5 : 0.5; notes.push(`Over by ${money(diff)}`); }
    else if (diff < -0.25) { stars -= diff < -2 ? 2 : 1; notes.push(`Short by ${money(-diff)}`); }
    else { tip += 1; notes.push('Exact amount!'); }
  }
  const dirty = car.model.spots.some((s) => s.material.opacity > 0.1);
  if (req.wash) {
    if (!dirty) { tip += 3; notes.push('Thanks for the clean glass!'); }
    else { stars -= 1; notes.push('Forgot my windshield'); }
  } else if (!dirty) { tip += 1; notes.push('Bonus: clean glass'); }
  if (car.patience / car.patienceMax < 0.25) { stars -= 1; notes.push('That took forever'); }
  stars = Math.max(1, Math.min(5, Math.round(stars * 2) / 2));
  tip += stars >= 5 ? 4 : stars >= 4 ? 2 : stars >= 3 ? 1 : 0;
  if (stars <= 2) tip = 0;
  return { stars, tip, penalty, notes };
}

function pay(car) {
  if (car.state !== 'paying') return;
  const ev = evaluate(car);
  car.result = ev;
  G.sales += car.amountDue;
  G.tips += ev.tip - ev.penalty;
  G.penalties += ev.penalty;
  G.starsSum += ev.stars; G.starsN++; G.served++;
  if (car.payItem) { removeItem(car.payItem); car.payItem = null; }
  car.state = 'done';
  car.t = 0;
  sfx.ding();
  const bp = bubblePos(car, v1);
  bp.y += 0.45;
  popup(ev.tip > 0 ? `+${money(ev.tip)} tip!` : 'No tip...', bp, ev.tip > 0 ? '#7dffb0' : '#ffd23f');
  if (ev.penalty > 0) { bp.y -= 0.9; popup(`-${money(ev.penalty)} from your pay`, bp, '#ff8a7a', 2.6); }
}

function drawBubble(car) {
  const b = car.bubble;
  const pf = Math.max(0, car.patience / car.patienceMax);
  const key = `${car.state}|${Math.ceil(pf * 30)}|${car.clean}|${car.result ? car.result.stars : ''}`;
  b.draw((g, W, H) => {
    const tail = H * 0.1;
    rr(g, 6, 6, W - 12, H - tail - 12, 34, 'rgba(255,255,255,0.96)', '#1a1d22', 6);
    g.beginPath();
    g.moveTo(W / 2 - 26, H - tail - 8); g.lineTo(W / 2, H - 4); g.lineTo(W / 2 + 26, H - tail - 8);
    g.fillStyle = 'rgba(255,255,255,0.96)'; g.fill();
    const req = car.req, gr = GRADES[req.grade];
    if (car.state === 'done' && car.result) {
      drawStars(g, W / 2, H * 0.22, H * 0.2, car.result.stars);
      text(g, car.result.tip > 0 ? `Tip: ${money(car.result.tip)}` : 'No tip', W / 2, H * 0.45, H * 0.13, car.result.tip > 0 ? '#1d8a48' : '#a33');
      text(g, car.result.notes[0] || 'Thanks!', W / 2, H * 0.64, H * 0.09, '#333', 'center', 'bold', W * 0.9);
      return;
    }
    if (car.state === 'paying') {
      text(g, req.pay === 'card' ? 'Paying by card' : 'Paying cash', W / 2, H * 0.17, H * 0.1, '#555');
      text(g, money(car.amountDue), W / 2, H * 0.38, H * 0.2, '#111');
      text(g, req.pay === 'card' ? 'Tap it on the card reader' : 'Drop it in the CASH box', W / 2, H * 0.57, H * 0.08, '#555', 'center', 'bold', W * 0.9);
    } else {
      rr(g, W * 0.08, H * 0.07, W * 0.84, H * 0.2, 18, gr.color);
      text(g, `${gr.name} ${gr.oct}`.trim(), W / 2, H * 0.17, H * 0.13, '#fff');
      text(g, req.type === 'fill' ? 'Fill it up!' : `${money(req.dollars)} worth`, W / 2, H * 0.4, H * 0.17, '#111');
      if (req.wash) text(g, car.clean ? 'Windshield: clean!' : '+ Clean my windshield', W / 2, H * 0.58, H * 0.085, car.clean ? '#1d8a48' : '#c05a00');
    }
    // patience bar
    const bw = W * 0.7, bx = (W - bw) / 2, by = H * 0.69;
    rr(g, bx, by, bw, H * 0.07, 10, '#ddd');
    const col = pf > 0.5 ? '#2fb35a' : pf > 0.25 ? '#e0a400' : '#d63b2f';
    if (pf > 0) rr(g, bx, by, Math.max(14, bw * pf), H * 0.07, 10, col);
  }, key);
}

function updateCar(car, dt) {
  const m = car.model;
  if (car.state === 'arriving') {
    car.t += dt;
    const k = Math.min(1, car.t / 4.5);
    const nx = car.startX + (car.stopX - car.startX) * (1 - Math.pow(1 - k, 3));
    spinWheels(car, nx - car.x);
    car.x = nx;
    if (k >= 1) {
      car.state = 'waiting';
      car.t = 0;
      sfx.beep();
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camDir);
      const ahead = camPos.clone().addScaledVector(camDir.setY(0).normalize(), 1.6);
      ahead.y = camPos.y - 0.15;
      popup(`Customer at Pump ${car.bay + 1}`, ahead, '#ffffff', 2);
    }
  } else if (car.state === 'waiting' || car.state === 'paying') {
    const slow = car.state === 'paying' || pumps[car.bay].flowing ? 0.4 : 1;
    car.patience -= dt * slow;
    if (car.patience <= 0) { driveOff(car); return; }
  } else if (car.state === 'done') {
    car.t += dt;
    if (car.t > 2.6) startLeaving(car);
  } else if (car.state === 'leaving') {
    car.t += dt;
    const dx = car.dir * Math.min(16, 1 + car.t * 5) * dt;
    spinWheels(car, dx);
    car.x += dx;
    if (Math.abs(car.x) > 60) { removeCar(car); return; }
  }
  m.group.position.set(car.x, 0, BAY_Z[car.bay]);
  m.group.updateMatrixWorld(true);
  m.fuel.getWorldPosition(car.fuelPos);

  const nz = pumps[car.bay].nozzle;
  const waiting = car.state === 'waiting';
  const near = waiting && (nz.insertedCar === car || (nz.mode === 'held' && tipWorld(nz, v1).distanceTo(car.fuelPos) < 0.7));
  car.doorOpen += ((near ? 1 : 0) - car.doorOpen) * Math.min(1, dt * 8);
  m.doorPivot.rotation.y = -car.doorOpen * 1.7;
  m.ring.visible = waiting && nz.mode === 'held' && !nz.insertedCar;
  if (m.ring.visible) m.ring.scale.setScalar(1 + Math.sin(performance.now() / 150) * 0.12);

  // Driver looks at the player
  camera.getWorldPosition(camPos);
  m.head.parent.worldToLocal(v1.copy(camPos));
  const yaw = Math.atan2(-v1.x, -v1.z);
  m.head.rotation.y += (THREE.MathUtils.clamp(yaw, -1.4, 1.4) - m.head.rotation.y) * Math.min(1, dt * 4);
  const pf = car.patience / car.patienceMax;
  m.mouth.scale.x = pf < 0.3 ? 0.5 : 1;

  if (car.state !== 'leaving') {
    const b = car.bubble.mesh;
    b.visible = true;
    bubblePos(car, b.position);
    if (car.state === 'arriving') b.position.y += (1 - Math.min(1, car.t / 4.5)) * 0;
    b.lookAt(camPos.x, b.position.y, camPos.z);
    car.redrawT -= dt;
    if (car.redrawT <= 0) { car.redrawT = 0.2; drawBubble(car); }
  }
}

function updateCleaning(dt) {
  for (const sq of squeegees) {
    const tip = tipWorld(sq, v1);
    const speed = tip.distanceTo(sq.prevTip) / Math.max(dt, 1e-3);
    sq.prevTip.copy(tip);
    if (sq.mode !== 'held' || speed < 0.1) continue;
    for (const car of allCars) {
      if (car.state === 'leaving' || car.clean) continue;
      let any = false, left = 0;
      for (const s of car.model.spots) {
        if (s.material.opacity <= 0.02) continue;
        s.getWorldPosition(v2);
        if (v2.distanceTo(tip) < 0.18) {
          s.material.opacity = Math.max(0, s.material.opacity - dt * 3.2);
          any = true;
        }
        if (s.material.opacity > 0.1) left++;
      }
      if (any) { sfx.squeak(); haptic(sq.heldBy, 0.15, 20); }
      if (left === 0) {
        car.clean = true;
        for (const s of car.model.spots) s.material.opacity = 0;
        sfx.sparkle();
        popup('Sparkling clean!', car.model.windshield.getWorldPosition(v2).add(v3.set(0, 0.4, 0)), '#7dffb0');
        car.redrawT = 0;
      }
    }
  }
}

// --------------------------------------------------------------- pump logic
function updateNozzle(p) {
  const nz = p.nozzle, car = G.cars[p.bay];
  const carOK = car && car.state === 'waiting';
  if (nz.mode === 'held') {
    const tip = tipWorld(nz, v1);
    if (carOK) {
      if (!nz.insertedCar && tip.distanceTo(car.fuelPos) < 0.18) {
        nz.insertedCar = car;
        sfx.click();
        haptic(nz.heldBy, 0.6, 60);
      }
      if (nz.insertedCar) {
        const off = v2.copy(car.fuelPos).sub(tip);
        if (off.length() > 0.3) { nz.insertedCar = null; sfx.drop(); }
        else nz.obj.position.add(off);
      }
    } else nz.insertedCar = null;
    if (nz.obj.position.distanceTo(p.hoseExitPos) > 3.7) {
      popup("The hose won't reach!", nz.obj.position, '#ff8a7a', 1.6);
      nz.insertedCar = null;
      release(nz.heldBy);
    }
  } else if (nz.mode === 'latched' && (!carOK || nz.insertedCar !== car)) {
    nz.insertedCar = null;
    returnHome(nz);
  }
}

function updatePumpFlow(p, dt) {
  const nz = p.nozzle;
  let rate = 0;
  if (nz.mode === 'held') rate = nz.heldBy.triggerEff;
  else if (nz.mode === 'latched') rate = 0.6;
  if (rate < 0.08) rate = 0;
  p.flowing = false;
  if (rate > 0) {
    if (p.grade === null) {
      if (nz.mode === 'held' && !p.warned) {
        p.warned = true;
        flash(p, 'PICK A GRADE FIRST');
        sfx.error();
      }
    } else if (nz.insertedCar) {
      const c = nz.insertedCar;
      const space = c.cap - c.level;
      if (space <= 0.0005) {
        if (!p.autoStop) { p.autoStop = true; sfx.click(); haptic(nz.heldBy, 0.8, 80); }
      } else {
        const dg = Math.min(space, rate * FLOW * dt);
        c.level += dg; c.recv += dg; c.grades.add(p.grade);
        p.gal += dg;
        p.cost = p.gal * GRADES[p.grade].price;
        p.flowing = true;
      }
    } else if (nz.mode === 'held') {
      p.spill += rate * FLOW * dt;
      p.flowing = true;
      emitSpill(tipWorld(nz, v1));
    }
  } else p.warned = false;
  p.rate = p.flowing ? rate : 0;
  if (!p.flowing && p.spill > 0) {
    if (p.spill > 0.02) {
      const cost = p.spill * GRADES[p.grade].price;
      G.penalties += cost;
      G.tips -= cost;
      popup(`Spilled fuel! -${money(cost)}`, tipWorld(nz, v1), '#ff8a7a');
      sfx.bad();
    }
    p.spill = 0;
  }
  if (p.flowing && nz.heldBy) {
    p.hapT -= dt;
    if (p.hapT <= 0) { p.hapT = 0.1; haptic(nz.heldBy, 0.1 + 0.25 * rate, 90); }
  }
  if (p.flashT > 0) p.flashT -= dt;
}

// --------------------------------------------------------------------- popups
function popup(msg, pos, color, life) { popups.spawn(msg, pos, color, life); }

// ---------------------------------------------------------------------- hands
const desk = { isVR: false, held: null, trigger: 0, triggerEff: 0, hover: null };
const vrHands = [];
const raycaster = new THREE.Raycaster();

function buildControllerModel() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.11, 10), new THREE.MeshLambertMaterial({ color: 0x2b2f36 }));
  body.rotation.x = Math.PI / 2 - 0.5;
  body.position.set(0, -0.01, 0.03);
  g.add(body);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.007, 6, 18), new THREE.MeshLambertMaterial({ color: 0xff7a1a }));
  ring.position.set(0, 0.02, -0.03);
  ring.rotation.x = 0.4;
  g.add(ring);
  return g;
}

for (let i = 0; i < 2; i++) {
  const ctrl = renderer.xr.getController(i);
  const grip = renderer.xr.getControllerGrip(i);
  rig.add(ctrl, grip);
  const model = buildControllerModel();
  grip.add(model);
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }),
  );
  ctrl.add(line);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd23f }));
  dot.visible = false;
  scene.add(dot);
  const h = {
    isVR: true, ctrl, grip, line, dot, model, held: null, trigger: 0, triggerEff: 0, hover: null,
    source: null, selecting: false, turnLatch: false, near: null,
  };
  ctrl.addEventListener('connected', (e) => { h.source = e.data; });
  ctrl.addEventListener('disconnected', () => { if (h.held) release(h); h.source = null; dot.visible = false; });
  ctrl.addEventListener('selectstart', () => { h.selecting = true; onTriggerDown(h); });
  ctrl.addEventListener('selectend', () => { h.selecting = false; });
  ctrl.addEventListener('squeezestart', () => onGripDown(h));
  ctrl.addEventListener('squeezeend', () => { if (h.held) release(h); });
  vrHands.push(h);
}

function haptic(h, intensity, ms) {
  try { h?.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (e) { /* no haptics */ }
}

function grab(h, it) {
  if (it.heldBy) release(it.heldBy);
  h.held = it;
  it.heldBy = h;
  it.mode = 'held';
  sfx.grab();
  haptic(h, 0.4, 40);
}

function release(h) {
  const it = h?.held;
  if (!it) return;
  h.held = null;
  it.heldBy = null;
  it.mode = 'free';
  if (it.onRelease) it.onRelease(h); else returnHome(it);
}

// All buttons in the world, each with an isActive() check
const allButtons = [];
function pickables(withItems) {
  const list = [];
  for (const b of allButtons) if (b.isActive()) list.push(b.body, b.face.mesh);
  if (withItems) for (const it of items) if (pickable(it)) it.obj.traverse((o) => { if (o.isMesh) list.push(o); });
  return list;
}
function rayPick(origin, dir, far, withItems) {
  raycaster.set(origin, dir);
  raycaster.far = far;
  const hits = raycaster.intersectObjects(pickables(withItems), false);
  for (const hit of hits) {
    const o = hit.object;
    if (o.userData.button) return { button: o.userData.button, point: hit.point, dist: hit.distance };
    if (o.userData.item) return { item: o.userData.item, point: hit.point, dist: hit.distance };
  }
  if (!withItems) return null;
  // Aim assist: small items count as hit when the ray passes close to them
  let best = null, bestErr = Infinity;
  const c = new THREE.Vector3(), cp = new THREE.Vector3();
  for (const it of items) {
    if (!pickable(it)) continue;
    tipWorld(it, c).add(it.obj.position).multiplyScalar(0.5);
    const along = cp.copy(c).sub(origin).dot(dir);
    if (along < 0.2 || along > far) continue;
    const err = raycaster.ray.distanceToPoint(c);
    if (err < 0.06 + along * 0.035 && err < bestErr) {
      bestErr = err;
      best = { item: it, point: c.clone(), dist: along };
    }
  }
  return best;
}
function nearestItem(pos, radius = 0.16) {
  let best = null, bd = radius;
  for (const it of items) {
    if (!pickable(it)) continue;
    const d = Math.min(it.obj.position.distanceTo(pos), tipWorld(it, v3).distanceTo(pos) + 0.03);
    if (d < bd) { bd = d; best = it; }
  }
  return best;
}

function onGripDown(h) {
  initAudio();
  if (h.held) return;
  const it = nearestItem(h.grip.getWorldPosition(new THREE.Vector3())) || h.hover?.item;
  if (it) grab(h, it);
}
function onTriggerDown(h) {
  initAudio();
  if (h.hover?.button) { h.hover.button.press(); haptic(h, 0.3, 30); }
}

function poseHeld(it, h) {
  if (h.isVR) {
    h.grip.getWorldPosition(it.obj.position);
    h.grip.getWorldQuaternion(it.obj.quaternion).multiply(it.tilt);
    return;
  }
  camera.getWorldPosition(camPos);
  camera.getWorldDirection(camDir);
  camera.getWorldQuaternion(camQuat);
  let d = 1.0;
  raycaster.set(camPos, camDir);
  raycaster.far = 1.9;
  const solids = [station.group, ...env.ground, ...allCars.map((c) => c.model.group)];
  for (const hit of raycaster.intersectObjects(solids, true)) {
    if (hit.object.userData.noSolid || !hit.object.visible) continue;
    d = THREE.MathUtils.clamp(hit.distance - 0.015, 0.4, 1.8);
    break;
  }
  const hold = v1.copy(camPos).addScaledVector(camDir, d);
  const right = v2.set(1, 0, 0).applyQuaternion(camQuat);
  const up = v3.set(0, 1, 0).applyQuaternion(camQuat);
  const handle = camPos.clone().addScaledVector(camDir, 0.3).addScaledVector(right, 0.15).addScaledVector(up, -0.16);
  m4.lookAt(handle, hold, up);
  it.obj.quaternion.setFromRotationMatrix(m4);
  it.obj.position.copy(hold).sub(v2.copy(it.tip).applyQuaternion(it.obj.quaternion));
}

// ---------------------------------------------------------------- VR input
const xrMove = { fwd: new THREE.Vector3(), right: new THREE.Vector3() };
function updateVR(dt) {
  for (const h of vrHands) {
    if (!h.source) { h.line.visible = false; h.dot.visible = false; h.hover = null; h.near = null; continue; }
    const gp = h.source.gamepad;
    h.trigger = gp && gp.buttons[0] ? gp.buttons[0].value : (h.selecting ? 1 : 0);
    if (h.selecting && h.trigger < 0.1) h.trigger = 1;

    h.ctrl.getWorldPosition(v1);
    h.ctrl.getWorldQuaternion(q1);
    v2.set(0, 0, -1).applyQuaternion(q1);
    const hit = rayPick(v1, v2, 6, !h.held);
    h.hover = hit;
    h.line.visible = true;
    h.line.scale.z = hit ? hit.dist : 1.2;
    h.line.material.color.setHex(hit ? 0xffd23f : 0xffffff);
    h.line.material.opacity = hit ? 0.9 : 0.35;
    h.dot.visible = !!hit;
    if (hit) h.dot.position.copy(hit.point);
    h.triggerEff = hit?.button ? 0 : h.trigger;
    h.near = h.held ? null : nearestItem(h.grip.getWorldPosition(new THREE.Vector3()));

    if (gp && gp.axes.length >= 4) {
      const sx = gp.axes[2], sy = gp.axes[3];
      if (h.source.handedness === 'left') {
        if (Math.hypot(sx, sy) > 0.15) {
          camera.getWorldDirection(xrMove.fwd).setY(0).normalize();
          xrMove.right.crossVectors(xrMove.fwd, UP);
          rig.position.addScaledVector(xrMove.fwd, -sy * 2.0 * dt).addScaledVector(xrMove.right, sx * 2.0 * dt);
        }
      } else if (Math.abs(sx) > 0.7 && !h.turnLatch) {
        h.turnLatch = true;
        const ang = -Math.sign(sx) * (Math.PI / 6);
        camera.getWorldPosition(camPos);
        rig.position.sub(camPos).applyAxisAngle(UP, ang).add(camPos);
        rig.rotation.y += ang;
      } else if (Math.abs(sx) < 0.3) h.turnLatch = false;
    }
  }
}

// ----------------------------------------------------------- desktop input
const keys = {};
let yaw = 0, pitch = -0.12, locked = false, dragLook = false, mouseTrig = false;
let downAt = null, dragged = 0;
const overlay = document.getElementById('overlay');
const hud = document.getElementById('hud');
const hint = document.getElementById('hint');
const cross = document.getElementById('cross');
let mode = 'none'; // 'desktop' | 'vr'

function deskClick() {
  initAudio();
  const hv = desk.hover;
  if (hv?.button) { hv.button.press(); return; }
  if (desk.held) { release(desk); return; }
  if (hv?.item) grab(desk, hv.item);
}

addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (mode === 'desktop' && (locked || dragLook)) {
    if (e.code === 'KeyE') deskClick();
    if (e.code === 'Space') e.preventDefault();
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('contextmenu', (e) => { if (mode === 'desktop') e.preventDefault(); });
addEventListener('mousemove', (e) => {
  if (mode !== 'desktop') return;
  if (locked || (dragLook && (e.buttons & 1))) {
    yaw -= e.movementX * 0.0022;
    pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.45, 1.45);
    dragged += Math.abs(e.movementX) + Math.abs(e.movementY);
  }
});
renderer.domElement.addEventListener('mousedown', (e) => {
  if (mode !== 'desktop') return;
  if (e.button === 2) { mouseTrig = true; return; }
  if (e.button !== 0) return;
  if (locked) deskClick();
  else if (dragLook) { downAt = performance.now(); dragged = 0; }
});
addEventListener('mouseup', (e) => {
  if (e.button === 2) mouseTrig = false;
  if (e.button === 0 && dragLook && downAt !== null) {
    if (dragged < 6) deskClick();
    downAt = null;
  }
});
document.addEventListener('pointerlockerror', () => { dragLook = true; });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  if (!locked && mode === 'desktop' && !dragLook) showOverlay(true);
});

async function lockPointer() {
  try {
    await renderer.domElement.requestPointerLock();
    dragLook = false;
  } catch (e) {
    dragLook = true;
  }
}

function updateDesktop(dt) {
  rig.rotation.y = yaw;
  camera.position.set(0, 1.6, 0);
  camera.rotation.set(pitch, 0, 0);
  const sp = (keys.ShiftLeft || keys.ShiftRight ? 1.6 : 3.0) * dt;
  let fx = 0, fz = 0;
  if (keys.KeyW || keys.ArrowUp) fz -= 1;
  if (keys.KeyS || keys.ArrowDown) fz += 1;
  if (keys.KeyA || keys.ArrowLeft) fx -= 1;
  if (keys.KeyD || keys.ArrowRight) fx += 1;
  if (fx || fz) {
    v1.set(fx, 0, fz).normalize().applyAxisAngle(UP, yaw);
    rig.position.addScaledVector(v1, sp);
  }
  const pumping = keys.Space || mouseTrig;
  desk.trigger = pumping ? (keys.ShiftLeft || keys.ShiftRight ? 0.3 : 1) : 0;
  desk.triggerEff = desk.trigger;
  camera.updateMatrixWorld(true);
  camera.getWorldPosition(camPos);
  camera.getWorldDirection(camDir);
  desk.hover = rayPick(camPos, camDir, 3.2, !desk.held);

  let msg = '';
  const hv = desk.hover;
  if (hv?.button) msg = `Click: press ${hv.button.label.replace('\n', ' ')}`;
  else if (desk.held) {
    const it = desk.held;
    if (it.kind === 'nozzle') msg = it.insertedCar ? 'Hold SPACE or right mouse to pump (add Shift = slow) · Click to let go (it latches)' : 'Aim at the glowing fuel door · Click to hang up';
    else if (it.kind === 'card') msg = 'Touch the card to the green TAP HERE reader on the pump';
    else if (it.kind === 'cash') msg = 'Aim at the orange CASH box and click to drop it in';
    else if (it.kind === 'squeegee') msg = 'Aim at the windshield and move the mouse to scrub · Click to put back';
  } else if (hv?.item) {
    msg = { nozzle: 'Click: grab the nozzle', squeegee: 'Click: grab the squeegee', card: 'Click: take the card', cash: 'Click: take the cash' }[hv.item.kind];
  }
  hint.textContent = msg;
  hint.style.opacity = msg ? 1 : 0;
  cross.classList.toggle('on', !!hv);
}

// ------------------------------------------------------------------ menu
const menu = new THREE.Group();
menu.position.set(0, 0, -1.4);
scene.add(menu);
box(1.72, 1.2, 0.04, 0x1a1d22, 0, 1.55, -0.03, menu);
const menuPanel = new Panel(1.66, 1.14, 520);
menuPanel.mesh.position.set(0, 1.55, 0.0);
menu.add(menuPanel.mesh);
const startBtn = new Button(0.56, 0.13, 'START SHIFT', { color: '#ff7a1a' }, () => onMenuButton());
startBtn.group.position.set(0, 1.07, 0.0);
startBtn.isActive = () => menu.visible;
menu.add(startBtn.group);
allButtons.push(startBtn);
for (const p of pumps) for (const b of p.buttons) { b.isActive = () => true; allButtons.push(b); }

function drawMenu() {
  menuPanel.draw((g, W, H) => {
    g.fillStyle = '#0f6e75';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#ff7a1a';
    g.fillRect(0, H * 0.155, W, H * 0.012);
    text(g, 'QUICK FUEL', W * 0.05, H * 0.085, H * 0.085, '#ffffff', 'left');
    if (G.phase === 'summary') {
      const pay = WAGE + G.tips;
      text(g, G.fired ? "You're fired!" : `Day ${G.day} done!`, W * 0.95, H * 0.085, H * 0.06, '#ffd23f', 'right');
      const rows = [
        ['Fuel sales', money(G.sales)],
        ['Customers served', `${G.served}`],
        ['Customers lost', `${G.lost}`],
        ['Tips (after mistakes)', money(G.tips)],
        ['Mistakes & spills', `-${money(G.penalties)}`],
        ['Your pay (wage + tips)', money(pay)],
      ];
      rows.forEach(([l, v], i) => {
        const y = H * (0.25 + i * 0.085);
        text(g, l, W * 0.08, y, H * 0.045, '#d6f1ef', 'left', 'normal');
        text(g, v, W * 0.92, y, H * 0.05, i === 5 ? '#ffd23f' : '#ffffff', 'right');
      });
      drawStars(g, W * 0.38, H * 0.78, H * 0.08, rating());
      text(g, rating().toFixed(1), W * 0.62, H * 0.78, H * 0.06, '#ffffff', 'left');
      text(g, G.fired ? 'Keep your rating above 2.5 stars.' : `Best: day ${best.day}, ${money(best.pay)} pay`, W / 2, H * 0.86, H * 0.04, '#d6f1ef', 'center', 'normal');
      return;
    }
    text(g, `Gas station simulator · Day ${G.day}`, W * 0.95, H * 0.085, H * 0.045, '#d6f1ef', 'right', 'normal');
    const steps = [
      ['1', "Read the driver's bubble: fuel grade + amount."],
      ['2', 'Point at that grade button on the pump, pull the trigger.'],
      ['3', 'Grab the nozzle (grip) and push it into the fuel door.'],
      ['4', 'Squeeze the trigger to pump. Stop on the right $!'],
      ['5', 'Hang the nozzle up, then take the payment:'],
      ['', 'card: tap the card reader · cash: drop it in the CASH box'],
      ['+', 'Wipe windshields with the squeegee for bigger tips.'],
    ];
    steps.forEach(([n, s], i) => {
      const y = H * (0.235 + i * 0.075);
      if (n) { g.beginPath(); g.arc(W * 0.07, y, H * 0.027, 0, Math.PI * 2); g.fillStyle = '#ff7a1a'; g.fill(); text(g, n, W * 0.07, y + 1, H * 0.034, '#fff'); }
      text(g, s, W * 0.11, y, H * 0.04, '#ffffff', 'left', n ? 'bold' : 'normal', W * 0.86);
    });
    text(g, 'Left stick: walk · Right stick: turn · Release the nozzle in the car to latch it', W / 2, H * 0.78, H * 0.033, '#d6f1ef', 'center', 'normal', W * 0.92);
    text(g, 'Keep your rating above 2.5 stars or you\'re fired.', W / 2, H * 0.835, H * 0.033, '#ffd23f', 'center', 'bold', W * 0.92);
  }, `${G.phase}|${G.day}|${G.fired}`);
  startBtn.setLabel(G.phase === 'summary' ? (G.fired ? 'TRY AGAIN' : 'NEXT DAY') : 'START SHIFT');
}

function onMenuButton() {
  initAudio();
  if (G.phase === 'summary') {
    if (!G.fired) G.day++;
    G.phase = 'menu';
    drawMenu();
    return;
  }
  startShift();
}

function startShift() {
  Object.assign(G, {
    phase: 'shift', time: 0, sales: 0, tips: 0, penalties: 0, served: 0, lost: 0,
    starsSum: 0, starsN: 0, cars: [null, null], nextSpawn: [3, 22], fired: false,
  });
  menu.visible = false;
  pumps.forEach(resetPump);
  sfx.ding();
}

function endShift() {
  G.phase = 'summary';
  G.fired = G.starsN > 0 && rating() < 2.5;
  const pay = WAGE + G.tips;
  if (!G.fired && (G.day > best.day || (G.day === best.day && pay > best.pay))) {
    best = { day: G.day, pay };
    try { localStorage.setItem('quickfuel.best', JSON.stringify(best)); } catch (e) { /* ignore */ }
  }
  menu.visible = true;
  // Put the menu in front of the player
  camera.getWorldPosition(camPos);
  camera.getWorldDirection(camDir).setY(0).normalize();
  menu.position.set(camPos.x + camDir.x * 1.3, 0, camPos.z + camDir.z * 1.3);
  menu.lookAt(camPos.x, 0, camPos.z);
  drawMenu();
  sfx.ding();
}

function clockStr() {
  const mins = 8 * 60 + Math.min(1, G.time / SHIFT_LEN) * 8 * 60;
  const h = Math.floor(mins / 60), m = Math.floor(mins % 60);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

let boardT = 0;
function drawBoard() {
  const r = rating();
  station.board.draw((g, W, H) => {
    g.fillStyle = '#10161b';
    g.fillRect(0, 0, W, H);
    text(g, `DAY ${G.day}`, W * 0.04, H * 0.17, H * 0.15, '#ffd23f', 'left');
    text(g, G.phase === 'shift' ? (G.time >= SHIFT_LEN ? 'CLOSING' : clockStr()) : G.phase === 'summary' ? 'CLOSED' : 'OPENING', W * 0.96, H * 0.17, H * 0.15, '#ffffff', 'right');
    const cols = [['SALES', money(G.sales), '#7dffb0'], ['TIPS', money(G.tips), G.tips < 0 ? '#ff8a7a' : '#7dffb0'], ['SERVED', `${G.served}`, '#ffffff']];
    cols.forEach(([l, v, c], i) => {
      const x = W * (0.18 + i * 0.32);
      text(g, l, x, H * 0.4, H * 0.09, '#8ea3b0');
      text(g, v, x, H * 0.56, H * 0.15, c);
    });
    drawStars(g, W * 0.4, H * 0.83, H * 0.17, r);
    text(g, G.starsN ? r.toFixed(1) : '-', W * 0.6, H * 0.83, H * 0.13, '#ffffff', 'left');
  }, `${G.day}|${G.phase}|${clockStr()}|${G.sales.toFixed(2)}|${G.tips.toFixed(2)}|${G.served}|${r.toFixed(2)}`);
  hud.innerHTML = G.phase === 'shift'
    ? `<b>Day ${G.day}</b> · ${clockStr()}<br>Sales ${money(G.sales)} · Tips ${money(G.tips)}<br>Rating ${G.starsN ? r.toFixed(1) : '–'} ★ · Served ${G.served}`
    : `<b>Day ${G.day}</b> · ${G.phase === 'summary' ? 'Shift over' : 'Press START SHIFT'}`;
}

// --------------------------------------------------------------- main loop
const clock = new THREE.Clock();
function updateItems(dt, t) {
  for (const it of [...items]) {
    if (!items.includes(it)) continue;
    if (it.mode === 'held') poseHeld(it, it.heldBy);
    else if (it.mode === 'returning') {
      it.retT = Math.min(1, it.retT + dt / 0.35);
      const k = 1 - Math.pow(1 - it.retT, 3);
      it.obj.position.lerpVectors(it.retFrom, it.homePos, k);
      it.obj.quaternion.slerpQuaternions(it.retFromQ, it.homeQuat, k);
      if (it.retT >= 1) { it.mode = 'home'; sfx.drop(); it.onHome?.(); }
    } else if (it.mode === 'home' && it.bob) {
      it.obj.position.copy(it.homePos);
      it.obj.position.y += Math.sin(t * 3) * 0.02;
    }
    if (it.kind === 'card' && it.mode === 'held') {
      const tip = tipWorld(it, v1);
      if (pumps.some((p) => p.readerPos.distanceTo(tip) < 0.14)) {
        sfx.approve();
        haptic(it.heldBy, 0.5, 60);
        pay(it.car);
      }
    }
  }
}

function updateHighlights() {
  const hovered = new Set();
  const hb = new Set();
  const handsNow = renderer.xr.isPresenting ? vrHands : [desk];
  for (const h of handsNow) {
    if (h.hover?.item) hovered.add(h.hover.item);
    if (h.hover?.button) hb.add(h.hover.button);
    if (h.near) hovered.add(h.near);
  }
  for (const it of items) setHighlight(it, hovered.has(it));
  for (const b of allButtons) b.setHover(hb.has(b));
}

function loop() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  if (renderer.xr.isPresenting) updateVR(dt);
  else if (mode === 'desktop') updateDesktop(dt);

  // Keep the player on the lot and on top of the island
  rig.position.x = THREE.MathUtils.clamp(rig.position.x, -25, 25);
  rig.position.z = THREE.MathUtils.clamp(rig.position.z, -10, 9);
  camera.getWorldPosition(camPos);
  const onIsland = Math.abs(camPos.x) < ISLAND.x && Math.abs(camPos.z) < ISLAND.z;
  rig.position.y += ((onIsland ? ISLAND.h : 0) - rig.position.y) * Math.min(1, dt * 10);

  if (G.phase === 'shift') {
    G.time += dt;
    for (let bay = 0; bay < 2; bay++) {
      if (!G.cars[bay] && G.time < SHIFT_LEN - 15 && G.time >= G.nextSpawn[bay]) spawnCar(bay);
    }
    if (G.time >= SHIFT_LEN && !G.cars[0] && !G.cars[1]) endShift();
  }

  updateItems(dt, t);
  for (const car of [...allCars]) updateCar(car, dt);
  for (const p of pumps) updateNozzle(p);
  for (const p of pumps) updatePumpFlow(p, dt);
  setPumpSound(Math.max(...pumps.map((p) => p.rate)));
  updateCleaning(dt);
  updateSpill(dt);
  for (const p of pumps) { updateHose(p); drawPump(p); }
  for (const b of allButtons) b.update(dt);
  updateHighlights();
  camera.getWorldPosition(camPos);
  popups.update(dt, camPos);
  boardT -= dt;
  if (boardT <= 0) { boardT = 0.25; drawBoard(); }
  renderer.render(scene, camera);
}

// -------------------------------------------------------------- start screen
const vrBtn = document.getElementById('vr');
const deskBtn = document.getElementById('desk');
const vrNote = document.getElementById('vrnote');

function showOverlay(paused) {
  overlay.hidden = false;
  deskBtn.textContent = paused ? 'Resume' : 'Play on this computer';
  document.body.classList.remove('playing');
}

async function checkVR() {
  let ok = false;
  try { ok = !!navigator.xr && await navigator.xr.isSessionSupported('immersive-vr'); } catch (e) { ok = false; }
  vrBtn.disabled = !ok;
  vrBtn.textContent = ok ? 'Enter VR' : 'VR not available here';
  vrNote.textContent = ok
    ? 'Controllers recommended. Stand in a clear space about 2 × 2 m.'
    : 'To play in VR, open this page in the Meta Quest Browser on your headset.';
}
checkVR();

vrBtn.addEventListener('click', async () => {
  initAudio();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    await renderer.xr.setSession(session);
    mode = 'vr';
    overlay.hidden = true;
    document.body.classList.remove('playing');
    rig.rotation.y = 0;
    session.addEventListener('end', () => {
      mode = 'none';
      camera.position.set(0, 1.6, 0);
      camera.rotation.set(pitch, 0, 0);
      for (const h of vrHands) if (h.held) release(h);
      showOverlay(false);
    });
  } catch (e) {
    vrNote.textContent = `Could not start VR: ${e.message || e}`;
  }
});

deskBtn.addEventListener('click', () => {
  initAudio();
  mode = 'desktop';
  overlay.hidden = true;
  document.body.classList.add('playing');
  lockPointer();
});

addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

drawMenu();
drawBoard();
renderer.setAnimationLoop(loop);

// Handy for testing from the console
window.QF = { THREE, look: (y, p) => { yaw = y; pitch = p; }, station, scene, G, pumps, items, squeegees, allCars, desk, vrHands, rig, camera, startShift, spawnCar, pay, evaluate, release, grab, endShift, menu, startBtn };

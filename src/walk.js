// How you move on foot: every joint through one full stride, from a stroll to a run.
import { chain, move, turnX, turnY, turnZ, put, BONES } from './figure.js';
const D = Math.PI / 180, { sin, cos, PI, min, max } = Math, mix = (a, b, t) => a + (b - a) * t;
// a smooth closed curve through [moment of the stride 0-1, degrees]
const loop = (...k) => { const n = k.length, at = i => { const w = Math.floor(i / n); return [k[i - w * n][0] + w, k[i - w * n][1]]; }; const slope = i => { const [a, b, c] = [at(i - 1), at(i), at(i + 1)], l = (b[1] - a[1]) / (b[0] - a[0]), r = (c[1] - b[1]) / (c[0] - b[0]); return l * r <= 0 ? 0 : 2 * l * r / (l + r); }; const m = k.map((_, i) => slope(i));
  return p => { p -= Math.floor(p); let i = n - 1; while (i > 0 && p < k[i][0]) i--; if (p < k[0][0]) { p += 1; i = n - 1; } const a = at(i), b = at(i + 1), h = b[0] - a[0], t = (p - a[0]) / h, u = 1 - t; return (1 + 2 * t) * u * u * a[1] + t * u * u * h * m[i] + t * t * (3 - 2 * t) * b[1] - t * t * u * h * m[(i + 1) % n]; }; };
// 0 is the heel touching the ground. foot: tilt against the ground, toes up is positive
const WALK = { hip: loop([0, 27], [.1, 23], [.25, 8], [.4, -7], [.5, -12], [.6, -5], [.7, 13], [.8, 26], [.9, 30]), knee: loop([0, 4], [.12, 17], [.25, 9], [.4, 5], [.5, 13], [.6, 39], [.72, 62], [.85, 32], [.95, 5]), foot: loop([0, 21], [.04, 11], [.09, 0], [.36, 0], [.5, -20], [.6, -57], [.68, -58], [.78, -26], [.87, 2], [.95, 19]) };
const RUN = { hip: loop([0, 31], [.1, 25], [.2, 9], [.34, -13], [.44, -10], [.6, 19], [.75, 45], [.88, 42]), knee: loop([0, 14], [.12, 37], [.25, 25], [.35, 15], [.5, 60], [.65, 98], [.8, 62], [.92, 18]), foot: loop([0, 9], [.05, 0], [.2, 0], [.3, -28], [.37, -58], [.5, -78], [.65, -72], [.8, -20], [.92, 10]) };

// phase: where in the stride (0-1), go: 0 standing to 1 moving, run: 0 walking to 1 running, size: length of the steps
export function stride({ J, B }, { phase = 0, go = 0, run = 0, size = 1 } = {}) {
  const M = [], at = (parent, j, ...turns) => chain(...(parent ? [parent] : []), move(...j), ...turns, move(-j[0], -j[1], -j[2])), side = (j, s) => [j[0] * s, j[1], j[2]], w = 2 * PI * phase, amp = go * size, two = f => mix(f(WALK), f(RUN), run);
  const yaw = mix(5, 7, run) * D * cos(w) * amp, sway = .017 * sin(w) * go * (1 - .6 * run), roll = -3.6 * D * sin(w) * amp, lean = -mix(mix(.5, 3, go), 9, run * go) * D;
  const pelvis = chain(move(sway, 0, 0), at(null, J.pelvis, turnZ(yaw), turnY(roll))); M[B.pelvis] = pelvis; M[B.spine] = at(pelvis, J.spine, turnZ(-yaw * 1.05), turnY(-roll * .8), turnX(lean)); M[B.chest] = at(M[B.spine], J.chest, turnZ(-yaw * 1.05), turnY(-roll * .5)); M[B.head] = at(M[B.chest], J.neck, turnZ(yaw), turnY(roll * .3), turnX(-lean * .8));
  M[B.tail] = at(M[B.head], J.tail, turnX((mix(3, 14, run) * sin(2 * w + .8) - 12 * run) * D * go), turnY(9 * D * sin(w + .6) * amp));
  let low = 9; for (const [s, p, arm, fore, thigh, shin, foot, toe] of [[1, phase, B.armR, B.foreR, B.thighR, B.shinR, B.footR, B.toeR], [-1, phase + .5, B.armL, B.foreL, B.thighL, B.shinL, B.footL, B.toeL]]) {
    const hip = mix(s > 0 ? 1.5 : -1, two(g => g.hip(p)) * size, go), knee = mix(3, mix(4, two(g => g.knee(p)), size), go), tilt = mix(0, two(g => g.foot(p)) * mix(.5, 1, size), go), q = p - Math.floor(p), flat = q > .2 && q < .66 ? min(46, max(0, -tilt)) * (q < .56 ? 1 : (.66 - q) * 10) : 0;
    M[thigh] = at(pelvis, side(J.hip, s), turnX(hip * D), turnY(s * mix(-.6, 1.6, go) * D), turnZ(-s * mix(7, 3, go) * D)); M[shin] = at(M[thigh], side(J.knee, s), turnX(-knee * D)); M[foot] = at(M[shin], side(J.ankle, s), turnX((tilt - hip + knee) * D)); M[toe] = at(M[foot], side(J.ball, s), turnX(flat * D));
    for (const [b, y, z] of [[foot, -.098, .003], [foot, .11, .003], [toe, .19, .012]]) low = min(low, put(M[b], [s * .108, y, z])[2]);
    const c = -cos(2 * PI * p), swing = mix(1, mix(21 * c + 3, 34 * c - 6, run) * mix(.6, 1, size), go), bend = mix(9, mix(15 + 11 * c, 88 + 12 * c, run), go), close = mix(20, mix(19, 12, run), go);
    M[arm] = at(M[B.chest], side(J.shoulder, s), turnX(swing * D), turnY(s * close * D)); M[fore] = at(M[arm], side(J.elbow, s), turnX(bend * D), turnZ(s * mix(6, 26, run * go) * D));
  }
  const q = phase * 2 - Math.floor(phase * 2), fly = q > .7 ? .05 * sin(PI * (q - .7) / .3) * run * go : 0, up = move(0, 0, fly - low), out = new Float32Array(BONES * 12); for (let i = 0; i < BONES; i++) out.set(M[i] ? chain(up, M[i]) : up, i * 12); return out;
}
// steps per second and step length that look right at each speed (m/s)
export const pace = v => ({ rate: v < .15 ? 0 : v < 2.1 ? .93 * (Math.max(v, .5) / 1.4) ** .5 : 1.36 + .06 * min(v, 6), size: min(1, .5 + .36 * v), run: max(0, min(1, (v - 1.95) / .5)) });
export const HAIR = { short: ['short'], pony: ['pony'], scarf: ['scarf'], cap: ['crop', 'cap'] };
export const walkerDraws = (m, hair, pose) => { const b = stride(m.person, pose); return ['jacket', 'trousers', 'shoes', 'skin', 'bag', ...HAIR[hair]].map(n => [n, b]); };

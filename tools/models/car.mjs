// Three cars, sculpted from their profile lines. x right, y forward, z up, metres.
import { min, max, abs, sqrt, hypot, cos, sin, PI, clamp, mix, step, smin, smax, bump, curve, ball, box, limb } from './shape.mjs';

const TYPES = {
  car: { front: 1.42, rear: -1.44, R: .345, track: .80, low: .165, arch: .045,
    roof: [[1.36, .78], [1.04, .965], [.62, 1.2], [.2, 1.375], [-.12, 1.425], [-.45, 1.432], [-.95, 1.375], [-1.45, 1.225], [-1.95, 1.045], [-2.35, .9]],
    top: [[2.32, .62], [2.16, .72], [1.9, .81], [1.5, .885], [1, .955], [0, 1], [-1.5, 1.045], [-1.95, 1.06], [-2.3, 1.062], [-2.46, 1.05]],
    edge: [[2.32, .57], [2.1, .69], [1.7, .81], [1, .89], [0, .925], [-1, .95], [-1.8, .985], [-2.46, .985]],
    half: [[2.35, .82], [1.9, .885], [1.4, .915], [.5, .92], [-.5, .92], [-1.45, .925], [-2, .9], [-2.46, .83]],
    nose: [[.12, 2.12], [.3, 2.25], [.5, 2.3], [.64, 2.28], [.8, 2.18], [.95, 2.02]], tail: [[.12, 2.26], [.34, 2.4], [.55, 2.44], [.78, 2.4], [.95, 2.41], [1.04, 2.45], [1.1, 2.44]],
    cabin: [[1.3, .69], [.9, .735], [.2, .79], [-.6, .795], [-1.3, .73], [-1.9, .62]], lean: .47, pane: [-.88, .1, .43], back: [-1.02], side: [-1.42, .5], doors: [1.0, -.08, -1.06], rail: .045, lamp: .885, crown: .055 },
  suv: { front: 1.44, rear: -1.42, R: .385, track: .82, low: .23, arch: .06, tough: true,
    roof: [[1.42, .92], [1.12, 1.1], [.74, 1.37], [.36, 1.585], [.02, 1.665], [-.5, 1.69], [-1.1, 1.675], [-1.72, 1.615], [-2.0, 1.4], [-2.24, 1.1], [-2.36, .9]],
    top: [[2.28, .8], [2.14, .92], [1.9, .98], [1.5, 1.035], [1.05, 1.09], [0, 1.12], [-1.5, 1.15], [-2.1, 1.16], [-2.42, 1.12]],
    edge: [[2.28, .76], [2.08, .89], [1.7, .96], [1, 1.015], [0, 1.045], [-1, 1.07], [-1.8, 1.095], [-2.42, 1.07]],
    half: [[2.3, .86], [1.9, .92], [1.4, .95], [.5, .955], [-.5, .955], [-1.45, .955], [-2, .935], [-2.42, .87]],
    nose: [[.14, 2.08], [.34, 2.21], [.55, 2.26], [.8, 2.245], [.95, 2.17], [1.1, 2.0]], tail: [[.14, 2.2], [.36, 2.35], [.58, 2.4], [.85, 2.36], [1.1, 2.33], [1.25, 2.3]],
    cabin: [[1.4, .74], [1, .78], [.3, .83], [-.6, .84], [-1.5, .81], [-2.1, .73], [-2.35, .68]], lean: .34, pane: [-1.0, .22, .46], back: [-1.76], side: [-1.7, .3], doors: [1.02, -.02, -1.0], rail: .05, lamp: .985, crown: .05, rack: true },
  pickup: { front: 1.62, rear: -1.6, R: .4, track: .82, low: .27, arch: .07, tough: true,
    roof: [[1.62, .98], [1.34, 1.16], [1.0, 1.43], [.66, 1.665], [.36, 1.755], [-.05, 1.775], [-.45, 1.75], [-.72, 1.68], [-.84, 1.4], [-.93, 1.05], [-1.0, .7]],
    top: [[2.56, .9], [2.42, 1.02], [2.1, 1.07], [1.7, 1.115], [1.25, 1.165], [0, 1.18], [-1, 1.2], [-2.72, 1.21]],
    edge: [[2.56, .86], [2.36, .99], [2, 1.05], [1.2, 1.105], [0, 1.13], [-1, 1.155], [-2, 1.165], [-2.72, 1.165]],
    half: [[2.56, .87], [2.1, .93], [1.6, .955], [.5, .955], [-.5, .955], [-1.6, .955], [-2.4, .945], [-2.72, .925]],
    nose: [[.16, 2.3], [.4, 2.46], [.62, 2.53], [.88, 2.51], [1.04, 2.43], [1.18, 2.25]], tail: [[.16, 2.5], [.4, 2.66], [.6, 2.71], [.8, 2.685], [1.1, 2.68], [1.25, 2.68]],
    cabin: [[1.6, .76], [1.2, .8], [.4, .84], [-.3, .84], [-.8, .81], [-1, .78]], lean: .31, back: [-.76], side: [-.7, .12], doors: [1.2, .2, -.82], rail: .05, lamp: 1.0, crown: .05, bed: [-2.47, -1.02, .8, .72] }
};
export const KINDS = Object.keys(TYPES);

export function car(kind) {
  const c = TYPES[kind], roof = curve(...c.roof), top = curve(...c.top), edge = curve(...c.edge), half = curve(...c.half), nose = curve(...c.nose), tail = curve(...c.tail), cabin = curve(...c.cabin), peak = c.roof.reduce((a, b) => b[1] > a[1] ? b : a)[0];
  const sideIn = curve([.1, -.12], [c.low + .02, -.07], [c.low + .16, -.022], [c.low + .36, 0], [c.low + .5, 0], [edge(0) - .12, -.012], [edge(0), -.04], [edge(0) + .2, -.13]), arches = [c.front, c.rear];
  const ye = (x, y) => y + (y > peak ? .17 : -.17) * x * x * step(0, .35, abs(y - peak));
  // the two faces that make the cabin; where they meet is the roof rail
  const cabSide = (x, y, z) => (abs(x) - (cabin(y) - c.lean * (z - edge(0)) - .12 * max(0, z - edge(0)) ** 2)) * .9;
  const cabTop = (x, y, z) => { const e = ye(x, y), s = roof.d(e); return (z - roof(e) + c.crown * (x / .6) ** 2) / sqrt(1 + s * s); };
  const well = (x, y, z) => { let d = 9; for (const a of arches) d = min(d, hypot(y - a, z - c.R) - c.R - c.arch); return d; };
  const MY = c.roof[2][0] + .06, MZ = edge(MY) + .115, MX = half(MY) + .045;
  const lower = (x, y, z) => {
    const a = abs(x), w = half(y), flare = (bump(y, c.front, .43) + bump(y, c.rear, .45)) * (c.tough ? .022 : .03) * bump(z, c.R * 1.55, .33), waist = -.02 * bump(z, c.low + .28, .12) * (1 - bump(y, c.front, .62) - bump(y, c.rear, .62));
    let d = (z - mix(edge(y), top(y), 1 - min(1, a / w) ** 2.2)) * .97; d = smax(d, a - (w + sideIn(z) + flare + waist), .11); d = smax(d, y - (nose(z) - .27 * (a / .92) ** 3.4 - .07 * (a / .92) ** 2), .1); d = smax(d, -y - (tail(z) - .17 * (a / .92) ** 4 - .05 * (a / .92) ** 2), .07); return smax(d, c.low + .05 * step(1.9, 2.4, abs(y)) - z, .07);
  };
  const inBed = c.bed && ((x, y, z) => box(x, y, z, 0, (c.bed[0] + c.bed[1]) / 2, 1.5, c.bed[2] - .02, (c.bed[1] - c.bed[0]) / 2, 1.5 - c.bed[3], .03));
  const shell = (x, y, z) => {
    let d = lower(x, y, z); const s = cabSide(x, y, z), t = cabTop(x, y, z); let g = max(smax(s, t, .13), y - c.roof[0][0], c.roof[c.roof.length - 1][0] + .12 - y, edge(y) - .16 - z); if (c.bed) g = smax(g, -.98 - y, .03); d = smin(d, g, .035);
    d = smax(d, -smax(well(x, y, z), half(y) - .3 - abs(x), .03), .016); if (inBed) d = smax(d, -inBed(x, y, z), .02);
    const a = abs(x), my = MY, mz = MZ, mx = MX; d = min(d, smin(box(a, y + .35 * (a - mx), z - .06 * (a - mx), mx, my, mz, .098, .055, .062, .05), limb(a, y, z, [mx - .05, my + .01, mz - .03], [mx - .19, my + .05, mz - .075], .024, .032), .03));
    if (kind !== 'pickup') d = smin(d, ball(x, y, z, 0, c.pane[0] - .085, roof(c.pane[0] - .085) + .004, .017, .062, .04), .018);
    if (c.rack) { const ry = clamp(y, -1.5, .12); d = min(d, hypot(a - .6, y - ry, z - (roof(ry) + .012 - c.crown)) - .02); }
    return d;
  };
  // signed distances (inside > 0) to where each finish starts: glass, dark trim, lamps, and panel gaps
  const finish = (x, y, z) => {
    const a = abs(x), w = half(y), s = cabSide(x, y, z), t = cabTop(x, y, z), rail = s - t, hi = z - mix(edge(y), top(y), 1 - min(1, a / w) ** 2.2), up = hi - .012, onCab = hi > -.02 && max(s, t) > -.06, e = ye(x, y), A = c.roof[3][0] + .03;
    let glass = -.3; if (onCab) {
      const sideWin = min(rail - c.rail, z - edge(y) - .035, (y - (c.side[0] - (roof(peak) - .12 - z) * c.side[1])) * .9);
      const wind = min(-rail - c.rail * .8, (e - A) * .85, up); let rear = min(-rail - c.rail * .9, (c.back[0] - .03 - e) * .9, up - .02); if (c.bed) rear = min(-.8 - y > -.05 ? .2 : -.3, .62 - a, z - 1.27, 1.63 - z);
      glass = max(sideWin, wind, rear); if (c.pane) glass = max(glass, min(c.pane[2] - a, e - c.pane[0], c.pane[1] - e, -t < .06 ? 1 : -1));
    }
    const inWell = min(.06 - max(0, well(x, y, z)), w - .035 - a), faceF = y > c.front + .35, faceR = y < c.rear - .45, sill = c.low + (c.tough ? .13 : .055);
    let trim = max(sill - z, well(x, y, z) < .03 && a < w - .02 ? inWell : -.3, c.tough ? .05 - well(x, y, z) : -.3);
    if (faceF) trim = max(trim, min(.62 - a, c.lamp - .5 - z, z - (c.low + .07)), c.tough ? min(.52 - a, c.lamp - .14 - z, z - (c.lamp - .36)) : -.3); if (faceR) trim = max(trim, min(.68 - a, c.low + .2 - z + .03 * (a / .7) ** 2));
    if (inBed && inBed(x, y, z) < .03) trim = max(trim, .03 - inBed(x, y, z)); const mx = half(MY) - .055, onMirror = a > mx && z > MZ - .09 && abs(y - MY) < .13; if (onMirror) { glass = -.3; trim = max(trim, MZ - .028 - z, MY - .045 - y); } if (c.rack && hypot(a - .6, z - (roof(clamp(y, -1.5, .12)) + .012 - c.crown)) < .024 && y > -1.55 && y < .17) trim = .1;
    let lamp = -.3; if (faceF && !onMirror) lamp = min(.012 + .034 * step(.42, .8, a) - abs(z - (c.lamp - .185 + .07 * (a - .5))), a - (c.tough ? .5 : .42), y - (c.front + .45));
    if (faceR) lamp = c.bed ? min(.055 - abs(a - .875), .15 - abs(z - .97), -y - 2.45) : min(.02 + .03 * step(.42, .8, a) - abs(z - c.lamp - .012 * (a / .8) ** 2), -y - (-c.rear + .62));
    const lim = v => clamp(v, -.16, .16); return [lim(glass), lim(trim), lim(lamp), 0];
  };
  return { shell, finish, cuts: { doors: c.doors, edge: edge(0), low: c.low, boot: c.bed ? .2 : c.lamp, hood: c.roof[0][0] + .04, half: half(0), nose: nose(.8) }, wheels: { front: c.front, rear: c.rear, x: c.track, R: c.R }, lamp: { y: nose(c.lamp - .18) - .05, x: .68, z: c.lamp - .185 }, size: { front: c.nose.reduce((a, b) => max(a, b[1]), 0), rear: c.tail.reduce((a, b) => max(a, b[1]), 0), half: c.half.reduce((a, b) => max(a, b[1]), 0), high: roof(peak) }, lo: [-1.16, -2.86, 0], hi: [1.16, 2.7, c.roof.reduce((a, b) => max(a, b[1]), 0) + .1] };
}

// One wheel of radius 1 unit = R; its outer face looks along +x
export function wheel(R = .345) {
  const W = .118, rim = R * .7;
  const f = (x, y, z) => {
    const r = hypot(y, z), a = Math.atan2(z, y); let d = (() => { const u = r - R + .035, v = abs(x) - W + .035; return hypot(max(u, 0), max(v, 0)) + min(max(u, v), 0) - .035; })();
    d = max(d, -max(r - rim, .0 - x)); // hollow, seen from outside
    const k = 2 * PI / 5, t = ((a + PI) % k + k) % k - k / 2, p = abs(r * sin(t)), q = r * cos(t), spoke = max(abs(p - .028 - .05 * (r / rim)) - .017, -q, r - rim, abs(x - .07 - .018 * (1 - r / rim)) - .017), hub = max(r - .062, abs(x - .075) - .024), lip = max(abs(r - rim + .006) - .013, abs(x - .085) - .022);
    return min(d, smin(smin(spoke, hub, .02), lip, .02));
  };
  const finish = (x, y, z) => { const r = hypot(y, z); return [-.16, clamp(max(r - rim - .005, x < .035 ? .1 : -.16), -.16, .16), -.16, .16]; };
  return { f, finish, lo: [-W - .03, -R - .03, -R - .03], hi: [W + .03, R + .03, R + .03] };
}

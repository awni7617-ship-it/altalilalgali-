// The walker, sculpted standing with arms a little away from the body. x right, y forward, z up, metres.
import { min, max, abs, hypot, clamp, mix, step, smin, smax, bump, curve, ball, box, limb, along, sin, cos, PI } from './shape.mjs';

// joints of the right side; the left is the mirror image. src/pose.js moves them
export const J = { pelvis: [0, 0, .955], spine: [0, -.005, 1.07], chest: [0, -.01, 1.24], neck: [0, -.012, 1.505], shoulder: [.178, -.012, 1.43], elbow: [.312, -.02, 1.185], wrist: [.418, .02, .972], hip: [.092, 0, .905], knee: [.1, .014, .485], ankle: [.104, -.018, .088], ball: [.108, .112, .03], tail: [0, -.112, 1.735] };
export const B = { pelvis: 0, spine: 1, chest: 2, head: 3, armR: 4, foreR: 5, armL: 6, foreL: 7, thighR: 8, shinR: 9, footR: 10, toeR: 11, thighL: 12, shinL: 13, footL: 14, toeL: 15, tail: 16 };
const side = (x, r, l) => x >= 0 ? r : l;

// --- body and clothes
const column = (w, f, b) => (x, y, z) => { const W = w(z), D = y > 0 ? f(z) : b(z), a = x / W, c = y / D, k = hypot(a, c), g = hypot(a / W, c / D); return g < 1e-6 ? -min(W, D) : k * (k - 1) / g; };
const chestShape = column(curve([.86, .198], [.94, .188], [1.02, .172], [1.1, .163], [1.2, .168], [1.32, .184], [1.4, .176], [1.47, .125], [1.53, .07]), curve([.86, .142], [.94, .134], [1.1, .118], [1.25, .125], [1.36, .118], [1.46, .082], [1.53, .058]), curve([.86, .146], [.94, .138], [1.08, .113], [1.25, .118], [1.36, .116], [1.46, .09], [1.53, .066]));
const torso = (x, y, z) => { let d = chestShape(x, y + .008, z) * .92; d = smin(d, limb(abs(x), y, z, [.05, -.014, 1.468], [.17, -.013, 1.432], .05, .06), .07); return smax(d, z - 1.535, .02); };
const sleeve = (x, y, z) => { const a = abs(x), up = limb(a, y, z, J.shoulder, J.elbow, .064, .051), t = along(a, y, z, J.elbow, J.wrist), lo = limb(a, y, z, J.elbow, J.wrist, .051, .041) - .004 * bump(t, .9, .07); return smax(smin(up, lo, .035), (t - .955) * .24, .012); };
const collar = (x, y, z) => { // a hood lying behind the neck and a soft collar in front
  const back = clamp(.5 - y / .16), zc = mix(1.488, 1.528, back), r = hypot(x / .078, (y + .012) / .078) - 1, tube = mix(.021, .033, back); let d = hypot(r * .078, (z - zc) * .8) - tube; d = smin(d, ball(x, y, z, 0, -.094, 1.484, .1, .052, .058), .045); return smax(d, -ball(x, y, z, 0, -.052, 1.575, .062, .06, .052), .02);
};
const hole = (x, y, z) => hypot(x / .058, (y + .008) / .058) * .058 - .056; // where the neck comes out
const folds = (x, y, z) => { const a = abs(x), t = along(a, y, z, J.shoulder, J.elbow), e = bump(t, 1.02, .26) * step(.2, .26, a), w = bump(z, 1.03, .075) * step(.24, .17, a); return e * .003 * sin((z * 1.35 - a * .9) * 92 + 2.6 * sin(y * 31 + a * 24)) + w * .003 * sin(z * 118 + 1.6 * sin(x * 21 + 1) + y * 14); };
const jacket = (x, y, z) => { let d = smin(torso(x, y, z), sleeve(x, y, z), .05) + folds(x, y, z); d = smin(d, collar(x, y, z), .022); d = smax(d, -max(hole(x, y, z), 1.44 - z), .014); d -= .005 * bump(z, .905, .022) * step(.25, .14, abs(x)); return smax(d, .872 - z, .016); };

const seat = column(curve([.78, .15], [.88, .17], [.96, .165], [1.03, .15]), curve([.78, .085], [.88, .108], [.96, .108], [1.03, .1]), curve([.78, .095], [.88, .128], [.96, .122], [1.03, .1]));
const leg = (x, y, z) => { const a = abs(x), t = along(a, y, z, J.knee, J.ankle); let d = smin(limb(a, y, z, J.hip, J.knee, .082, .061), limb(a, y, z, J.knee, J.ankle, .061, .049), .04); d = smin(d, ball(a, y, z, .1, -.02, .36, .05, .058, .11), .04); d -= .005 * bump(t, .93, .05); return d + (bump(t, .02, .17) + 1.2 * bump(t, .93, .1)) * .0032 * sin(z * 130 + 1.8 * sin(a * 40) + y * 22); };
const trousers = (x, y, z) => { let d = smin(smax(seat(x, y, z), .835 - z, .04), leg(x, y, z), .035); return smax(smax(d, .092 - z, .01), z - 1.0, .02); };

const shoeAxis = y => .104 + .012 * step(-.05, .12, y) + .004 * step(.12, .2, y), wideSole = curve([-.105, .03], [-.08, .04], [0, .037], [.09, .049], [.14, .05], [.19, .036], [.21, .02]);
const shoe = (x, y, z) => {
  const a = abs(x), cx = a - shoeAxis(y); let up = limb(cx, y, z, [0, -.052, .06], [0, .115, .046], .045, .043); up = smin(up, limb(cx, y, z, [0, -.03, .075], [0, -.022, .125], .046, .047), .035); up = smin(up, limb(cx, y, z, [0, .02, .085], [0, .12, .055], .034, .03), .03); up = smax(up, z - .128 - .12 * (y + .02), .01);
  const sole = smax(max(abs(cx) - wideSole(clamp(y, -.105, .21)), y - .205, -.1 - y) * .9, abs(z - .021 - .1 * max(0, y - .14) ** 1.0 * .6 - .012 * step(-.03, -.09, y)) - .021, .02); return smax(smin(up, sole, .012), .002 - z, .006);
};

// --- head
const skull = (x, y, z) => { const a = abs(x); let d = smin(ball(x, y, z, 0, -.01, 1.702, .085, .103, .097), ball(x, y, z, 0, .02, 1.64, .067, .08, .083), .06); d = smin(d, ball(a, y, z, 0, .056, 1.588, .036, .036, .028), .045); d = smin(d, ball(a, y, z, .038, .062, 1.64, .032, .036, .032), .04); return d; };
const face = (x, y, z) => {
  const a = abs(x); let d = skull(x, y, z); d = smax(d, -ball(a, y, z, .036, .121, 1.684, .024, .022, .016), .024); d = smin(d, limb(x, y, z, [0, .096, 1.678], [0, .110, 1.644], .0065, .0112), .018); d = smin(d, ball(a, y, z, .0075, .102, 1.640, .008, .009, .007), .008);
  d = smin(d, smax(ball(a, y, z, .09, -.012, 1.668, .013, .025, .033), -ball(a, y, z, .1, -.006, 1.67, .008, .014, .02), .008), .008); return smin(d, limb(x, y, z, [0, -.02, 1.45], [0, -.012, 1.6], .051, .048), .025);
};
const hand = (x, y, z) => { // relaxed, fingers a little curled
  const a = abs(x), W = J.wrist, d0 = [.44, .09, -.89], at = (t, s = 0, q = 0) => [W[0] + d0[0] * t + q * .85 + s * -.05, W[1] + d0[1] * t + s, W[2] + d0[2] * t + q * .42]; let d = smin(limb(a, y, z, at(-.03), at(.02), .024, .025), limb(a, y, z, at(.03, .012), at(.075, .02), .024, .02), .02); d = smin(d, limb(a, y, z, at(.03, -.012), at(.075, -.016), .023, .018), .02);
  for (let i = 0; i < 4; i++) { const s = .0245 - i * .0158, l = [.056, .063, .06, .047][i]; const k = at(.08, s), m = at(.08 + l * .55, s * .95, -.014), e = at(.08 + l * .84, s * .88, -.041); d = smin(d, min(limb(a, y, z, k, m, .0096, .009), limb(a, y, z, m, e, .009, .0078)), .006); }
  return smin(d, min(limb(a, y, z, at(.016, .02), at(.046, .038, -.012), .0125, .0108), limb(a, y, z, at(.046, .038, -.012), at(.08, .036, -.026), .0108, .0088)), .012);
};
const skin = (x, y, z) => z > 1.3 ? face(x, y, z) : hand(x, y, z);

// --- hair and hats
const hairline = curve([-.125, 1.6], [-.075, 1.604], [-.035, 1.632], [-.022, 1.69], [.002, 1.692], [.016, 1.655], [.03, 1.668], [.046, 1.71], [.075, 1.742], [.12, 1.752]);
const strands = (x, y, z, n = 13) => { const t = Math.atan2(x, y + .02), w = step(1.8, 1.76, z); return (.0034 * sin(t * n + z * 34 + 1.2 * sin(z * 24)) + .0014 * sin(t * n * 1.9 - z * 40)) * (.35 + .65 * w); };
const short = (x, y, z) => { let d = ball(x, y, z, 0, -.014, 1.713, .098, .117, .107); d = smin(d, limb(x, y, z, [-.045, .05, 1.785], [.05, .035, 1.79], .034, .03), .05); d = smin(d, ball(x, y, z, 0, -.045, 1.735, .09, .078, .085), .04); d += strands(x, y, z); d = smax(d, (hairline(y) + .004 * sin(x * 90) - z) * .8, .016); return d; };
const pulled = (x, y, z) => { let d = ball(x, y, z, 0, -.014, 1.71, .0935, .113, .104) + strands(x, y, z, 17) * .5; return smax(d, (hairline(y) - z) * .8, .014); };
const crop = (x, y, z) => smax(ball(x, y, z, 0, -.012, 1.706, .0915, .109, .1) + strands(x, y, z, 17) * .3, max((hairline(y) - z) * .8, z - 1.73), .01); // what shows under a cap
const TAIL = [[0, -.108, 1.742], [0, -.165, 1.745], [0, -.196, 1.69], [.004, -.2, 1.61], [0, -.186, 1.53]];
const tail = (x, y, z) => { const r = [.022, .034, .038, .033, .009]; let d = 9; for (let i = 0; i < 4; i++) d = smin(d, limb(x, y, z, TAIL[i], TAIL[i + 1], r[i], r[i + 1]), .03); return d + .0026 * sin(Math.atan2(x, y + .19) * 5 + z * 34); };
const pony = (x, y, z) => smin(pulled(x, y, z), tail(x, y, z), .012);
const scarf = (x, y, z) => { let d = ball(x, y, z, 0, -.016, 1.707, .102, .12, .113); d = smin(d, limb(x, y, z, [0, -.012, 1.64], [0, -.016, 1.5], .083, .092), .06); d = smin(d, smax(ball(x, y, z, 0, .03, 1.462, .15, .104, .066), 1.418 - z - .25 * max(0, y), .012), .05); d += .0032 * sin((z + .55 * abs(x) + .25 * y) * 95) * step(1.66, 1.56, z); return smax(d, -ball(x, y, z, 0, .13, 1.655, .062, .082, .087), .016); };
const cap = (x, y, z) => { let d = ball(x, y, z, 0, -.014, 1.714, .106, .126, .117); d = smax(d, 1.708 + .012 * step(-.05, -.12, y) - z, .008); const zv = 1.722 - .9 * x * x - .22 * max(0, y - .1), rim = hypot(x / .083, (y - .07) / .122) - 1; const visor = smax(abs(z - zv) - .0055, max(rim * .08, .06 - y), .008); d = min(smin(d, visor, .012), ball(x, y, z, 0, -.014, 1.832, .011, .011, .007)); return d; };

// --- bag
const inBag = (x, y, z) => { const k = 1 + .18 * step(1.27, 1.45, z); let d = box(x * k, y + .02 * step(1.3, 1.46, z), z, 0, -.2, 1.245, .135, .07, .2, .058); d = smin(d, box(x, y, z, 0, -.272, 1.155, .104, .032, .092, .03), .01); return d; };
const bottle = (x, y, z) => { const r = hypot(x - .162, y + .19); return min(smax(r - .03, abs(z - 1.19) - .09, .012), smax(r - .017, abs(z - 1.295) - .02, .006)); };
const strapAt = curve([1.08, .15], [1.16, .137], [1.26, .118], [1.38, .1], [1.47, .092], [1.52, .09]);
const strap = (x, y, z) => { const a = abs(x), shell = abs(smin(torso(x, y, z), collar(x, y, z) + .016, .03) - .006) - .011; return smax(smax(shell, abs(a - strapAt(z)) - .021, .012), max(y < -.02 ? 1.3 - z : 1.1 - z, -y - .14, z - 1.56), .006); };
const handle = (x, y, z) => limb(x, y, z, [-.026, -.17, 1.452], [.026, -.17, 1.452], .008);
const bag = (x, y, z) => min(smin(inBag(x, y, z), strap(x, y, z), .008), bottle(x, y, z), handle(x, y, z));

// --- how much each joint moves each point: [bone, second bone, share of the first]
const trunk = (z, x = 0) => z < .965 ? [side(x, B.thighR, B.thighL), B.pelvis, .5 * step(.965, .87, z) * step(0, .07, abs(x))] : z < 1.09 ? [B.spine, B.pelvis, step(.965, 1.09, z)] : [B.chest, B.spine, step(1.09, 1.31, z)]; // the hem gives way to the thighs
const jacketBones = (x, y, z) => { const a = abs(x), dA = sleeve(x, y, z), dT = torso(x, y, z), w = clamp(.5 + (dT - dA) / .085), t = along(a, y, z, J.elbow, J.wrist), f = step(-.2, .2, t); if (dA < dT + .02 && f > 0 && a > .22) return [side(x, B.foreR, B.foreL), side(x, B.armR, B.armL), f]; return w > .02 ? [side(x, B.armR, B.armL), B.chest, step(0, 1, w)] : trunk(z, x); };
const legBones = (x, y, z) => { const a = abs(x), k = step(-.17, .17, along(a, y, z, J.knee, J.ankle)); if (k > 0) return [side(x, B.shinR, B.shinL), side(x, B.thighR, B.thighL), k]; const t = step(-.16, .2, along(a, y, z, J.hip, J.knee)) * mix(.5, 1, step(0, .045, a)); return [side(x, B.thighR, B.thighL), B.pelvis, t]; };
const shoeBones = (x, y) => [side(x, B.toeR, B.toeL), side(x, B.footR, B.footL), step(.085, .14, y)];
const neck = z => [B.head, B.chest, step(1.47, 1.57, z)];

const all = (x, y, z) => { let d = z > 1.38 ? min(jacket(x, y, z), skin(x, y, z), short(x, y, z), bag(x, y, z)) : z > .82 ? min(jacket(x, y, z), skin(x, y, z), trousers(x, y, z), bag(x, y, z)) : min(trousers(x, y, z), shoe(x, y, z), skin(x, y, z)); return d; };
const within = (f, by) => (x, y, z) => f(x, y, z) < -by, lim = v => clamp(v, -.16, .16);
export const parts = {
  jacket: { f: jacket, lo: [-.5, -.21, .84], hi: [.5, .19, 1.6], h: .0095, tris: 3000, mat: 6, bones: jacketBones, hide: (x, y, z) => (z < .9 && trousers(x, y, z) < -.004) || inBag(x, y, z) < -.012,
    finish: (x, y, z) => { const a = abs(x), t = along(a, y, z, J.shoulder, J.elbow), f = along(a, y, z, J.elbow, J.wrist), arm = sleeve(x, y, z) < torso(x, y, z); return [arm && t > .2 ? .16 : -.16, lim(arm ? (f - .84) * .24 : .904 - z), 0, 0]; } },
  trousers: { f: trousers, lo: [-.22, -.18, .07], hi: [.22, .16, 1.03], h: .011, tris: 1700, mat: 7, bones: legBones, hide: (x, y, z) => z > .9 && jacket(x, y, z) < -.006 },
  shoes: { f: shoe, lo: [-.2, -.13, -.01], hi: [.2, .23, .15], h: .0065, tris: 1700, mat: 8, bones: shoeBones, hide: within(trousers, .008), finish: (x, y, z) => [lim(.036 + .012 * step(-.03, -.09, y) + .05 * max(0, y - .14) - z), lim(min(-.052 - y, z - .05)), 0, 0] },
  skin: { f: skin, lo: [-.56, -.13, .77], hi: [.56, .15, 1.83], h: .0075, tris: 3200, mat: 4, err: .0012, wn: .12, bones: (x, y, z) => z > 1.3 ? neck(z) : [side(x, B.foreR, B.foreL), B.head, 1], hide: (x, y, z) => jacket(x, y, z) < -.006 || (y < -.03 && z > 1.66 && pulled(x, y, z) < -.006) },
  short: { f: short, lo: [-.13, -.16, 1.57], hi: [.13, .13, 1.85], h: .0075, tris: 1500, wn: .2, mat: 5, bones: () => [B.head, 0, 1], hide: within(skull, .008) },
  crop: { f: crop, lo: [-.13, -.16, 1.57], hi: [.13, .13, 1.76], h: .0075, tris: 700, mat: 5, bones: () => [B.head, 0, 1], hide: within(skull, .006) },
  pony: { f: pony, lo: [-.13, -.26, 1.49], hi: [.13, .13, 1.85], h: .0075, tris: 1500, mat: 5, bones: (x, y, z) => [B.tail, B.head, y > -.1 ? 0 : step(-.112, -.2, y)], hide: within(skull, .008) },
  scarf: { f: scarf, lo: [-.2, -.17, 1.36], hi: [.2, .16, 1.85], h: .0085, tris: 1900, err: .0015, mat: 10, bones: (x, y, z) => neck(z - .03), hide: (x, y, z) => skull(x, y, z) < -.008 || jacket(x, y, z) < -.012 },
  cap: { f: cap, lo: [-.14, -.17, 1.67], hi: [.14, .22, 1.86], h: .0065, tris: 1100, mat: 10, bones: () => [B.head, 0, 1], hide: within(skull, .008), finish: (x, y, z) => [lim(y - .1), 0, 0, 0] },
  bag: { f: bag, lo: [-.22, -.34, 1.0], hi: [.22, .17, 1.57], h: .0068, tris: 2900, err: .0016, mat: 9, bones: (x, y, z) => y > -.09 ? trunk(max(z, .97)) : [B.chest, 0, 1], hide: within(jacket, .01), finish: (x, y, z) => [0, lim(max(.004 - strap(x, y, z), .006 - handle(x, y, z))), lim(.005 - bottle(x, y, z)), 0] }
};
for (const k in parts) { parts[k].scene = all; parts[k].reach = .3; }
const under = f => (x, y, z) => min(f(x, y, z), jacket(x, y, z), z > 1.3 ? face(x, y, z) : 9, bag(x, y, z)); for (const k of ['scarf', 'cap', 'pony', 'crop']) parts[k].scene = under(parts[k].f); // not shaded by hair that isn't there

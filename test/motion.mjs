// The movement between GPS positions: smooth, never backwards, honest when the signal goes. node test/motion.mjs
import { Motion, Path, Travel, ahead, wrap } from '../src/motion.js'; import { dist } from '../src/geo.js';
let bad = 0; const ok = (c, m, x = '') => { console.log(c ? '  ok ' : '  BAD', m, x); if (!c) bad++; };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - .5;
const O = [-.1276, 51.5072], go = (p, d, m) => ahead(p, d, m);
// a street: 600 m east, right turn, 400 m south
const A = O, B = go(A, 90, 600), C = go(B, 180, 400), path = new Path([A, B, C]);
ok(Math.abs(path.len - 1000) < 3, 'path length', path.len.toFixed(1)); ok(Math.abs(wrap(path.dir(300, 5, 5) - 90)) < 1 && Math.abs(wrap(path.dir(800, 5, 5) - 180)) < 1, 'directions along the path'); ok(Math.abs(wrap(path.dir(1000, 5, 5) - 180)) < 1 && Math.abs(wrap(path.dir(0, 5, 5) - 90)) < 1, 'directions at both ends');
{ const s = path.slice(550, 650); ok(s.length === 3 && dist(s[0], path.point(550)) < .01 && dist(s[2], path.point(650)) < .01, 'a piece of the path keeps its corner'); ok(path.slice(20, 20).length === 0, 'an empty piece'); }

function drive({ v, secs, noise = 6, withSpeed = true, drop = [99, 99], walk = false }) {
  const m = new Motion(); m.along(path, walk); let s = 0, worst = 0, back = 0, jump = 0, prev = null, turnMax = 0, hp = null, err = [], lostAt = null; const T0 = 1e6; let next = 0;
  for (let t = 0; t < secs * 1000; t += 16) {
    const sp = typeof v === 'function' ? v(t / 1000) : v; s = Math.min(1000, s + sp * .016);
    if (t >= next) { next += 1000; const sec = t / 1000; if (sec < drop[0] || sec > drop[1]) { const p = path.point(s), q = [p[0] + rnd() * noise / 69000, p[1] + rnd() * noise / 111000]; m.fix({ at: q, acc: noise, speed: withSpeed ? Math.max(0, sp + rnd() * .3) : null, course: null, t: T0 + t, done: Math.max(0, s + rnd() * noise) }); } }
    const f = m.frame(T0 + t); if (!f) continue; if (f.lost && lostAt == null) lostAt = t / 1000; if (prev) { const d = f.s - prev.s; if (d < -1e-6) back++; jump = Math.max(jump, d); } if (hp != null) turnMax = Math.max(turnMax, Math.abs(wrap(f.head - hp))); hp = f.head; if (t > 5000) err.push(Math.abs(f.s - s)); prev = { s: f.s }; worst = Math.max(worst, t > 5000 ? Math.abs(f.s - s) : 0);
  } return { m, s, worst, back, jump, turnMax, mean: err.reduce((a, b) => a + b, 0) / err.length, lostAt };
}
{ const r = drive({ v: 14, secs: 60 }); ok(r.back === 0, 'driving 50 km/h never rolls back'); ok(r.jump < 1.2, 'no jumps: biggest step between two pictures', r.jump.toFixed(2) + ' m'); ok(r.mean < 4, 'stays with the real position', `mean ${r.mean.toFixed(1)} m, worst ${r.worst.toFixed(1)} m`); ok(r.turnMax < 6, 'turns the corner gradually', r.turnMax.toFixed(1) + ' deg per picture'); }
{ const r = drive({ v: 1.35, secs: 90, walk: true }); ok(r.back === 0 && r.jump < .2, 'walking is smooth', r.jump.toFixed(3) + ' m'); ok(Math.abs(r.m.shown - 1.35) < .3, 'walking speed shown', (r.m.shown * 3.6).toFixed(1) + ' km/h'); }
{ const r = drive({ v: 1.4, secs: 60, walk: true, withSpeed: false, noise: 4 }); ok(Math.abs(r.m.shown - 1.4) < .6, 'speed worked out from positions alone', (r.m.shown * 3.6).toFixed(1) + ' km/h'); }
{ const r = drive({ v: t => t < 20 ? 14 : t < 24 ? 14 - 3.5 * (t - 20) : 0, secs: 40 }); ok(r.m.shown === 0, 'stops at zero'); ok(r.m.brake === 1, 'brake lights on while stopped'); ok(r.back === 0, 'no rolling back when stopping'); }
{ const r = drive({ v: 14, secs: 50, drop: [15, 45] }); ok(r.lostAt > 20 && r.lostAt < 25, 'keeps going 8 s without GPS, then stops', `at ${r.lostAt?.toFixed(1)} s`); }
{ // the signal goes just before the corner: roll on, stop, never roll back, and end up looking along the road
  const m = new Motion(); m.along(path, false); let f, prev = 0, back = 0; for (let t = 0; t < 30000; t += 16) { if (t % 992 === 0 && t < 4000) m.fix({ at: path.point(510 + t * .012), acc: 6, speed: 12, t, done: 510 + t * .012 }); f = m.frame(t); if (f.s < prev - 1e-6) back++; prev = f.s; } ok(back === 0, 'no rolling back when the signal goes'); ok(f.lost && f.v === 0 && !f.busy, 'then waits, and rests'); ok(Math.abs(wrap(f.view - path.dir(f.s, 4, 9))) < 3 && Math.abs(wrap(f.view - f.head)) < 12, 'the camera ends up behind the car', `road ${path.dir(f.s, 4, 9).toFixed(0)}, camera ${f.view.toFixed(0)}, car ${f.head.toFixed(0)}`); }
{ // standing still with a wandering position must not wander
  const m = new Motion(); m.walk = true; let moved = 0, first = null, busy = 0; for (let t = 0; t < 60000; t += 33) { if (t % 990 === 0) m.fix({ at: [O[0] + rnd() * 6 / 69000, O[1] + rnd() * 6 / 111000], acc: 12, speed: null, t: 1e6 + t }); const f = m.frame(1e6 + t); first ??= f.at; moved = Math.max(moved, dist(first, f.at)); if (t > 5000 && f.busy) busy++; } ok(moved < 6, 'standing still stays put', moved.toFixed(1) + ' m'); ok(m.shown < .1, 'and shows no speed'); ok(busy < 60, 'and rests (saves battery)', busy + ' busy pictures of 1650'); }
{ const m = new Motion(); m.walk = true; m.fix({ at: O, acc: 8, speed: 0, t: 0 }); m.compass = 200; let f; for (let t = 0; t < 2000; t += 16) f = m.frame(t); ok(Math.abs(wrap(f.head - 200)) < 2, 'standing: faces the way the phone points', f.head.toFixed(0)); }
{ const m = new Motion(); let f, p = O; for (let t = 0; t < 12000; t += 16) { p = go(p, 45, 12 * .016); if (t % 992 === 0) m.fix({ at: p, acc: 5, speed: 12, course: 45, t }); f = m.frame(t); } ok(dist(f.at, p) < 12 && Math.abs(wrap(f.head - 45)) < 2, 'free driving, no route', dist(f.at, p).toFixed(1) + ' m off'); }
{ const t = new Travel('walk'); for (let i = 0; i < 5; i++) t.fix(12, 1); ok(t.mode === 'drive', 'fast means a car'); for (let i = 0; i < 120; i++) t.fix(0, 1); ok(t.mode === 'drive', 'still a car after two minutes at a light'); for (let i = 0; i < 16; i++) t.fix(1.4, 1); ok(t.mode === 'walk', 'walking pace means on foot'); }
console.log(bad ? `${bad} PROBLEMS` : 'ALL GOOD'); process.exit(bad ? 1 : 0);

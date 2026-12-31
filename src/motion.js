// Turns one GPS position a second into smooth movement: where you are, which way you face and how fast you go, at any moment.
import { dist, bearing, D2R } from './geo.js';
const { min, max, abs, exp } = Math;
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const wrap = a => ((a % 360) + 540) % 360 - 180; // shortest turn, -180..180
const ease = (dt, tau) => 1 - exp(-dt / tau);
export const ahead = (p, deg, m) => [p[0] + m * Math.sin(deg * D2R) / (111320 * Math.cos(p[1] * D2R)), p[1] + m * Math.cos(deg * D2R) / 111320];

// A line you can ask for the point or direction at any distance along it
export class Path {
  constructor(line, cum) { this.line = line; if (!cum) { cum = [0]; for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + dist(line[i - 1], line[i])); } this.cum = cum; this.len = cum[cum.length - 1]; }
  index(s) { const c = this.cum; let a = 0, b = c.length - 1; while (b - a > 1) { const m = a + b >> 1; c[m] <= s ? a = m : b = m; } return a; }
  point(s) { s = clamp(s, 0, this.len); const i = this.index(s), l = this.cum[i + 1] - this.cum[i], t = l ? (s - this.cum[i]) / l : 0, a = this.line[i], b = this.line[i + 1] || a; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
  dir(s, back, on) { let a = clamp(s - back, 0, this.len), b = clamp(s + on, 0, this.len); if (b - a < .5) { a = max(0, b - 1); if (b - a < .1) b = min(this.len, a + 1); } const p = this.point(a), q = this.point(b); return dist(p, q) < .05 ? null : bearing(p, q); }
  slice(a, b) { a = clamp(a, 0, this.len); b = clamp(b, 0, this.len); if (b - a < .1) return []; const out = [this.point(a)]; for (let i = this.index(a) + 1; i < this.cum.length && this.cum[i] < b; i++) if (this.cum[i] > a) out.push(this.line[i]); out.push(this.point(b)); return out; }
}

const COAST = 8; // seconds to keep going when GPS falls silent, as in a short tunnel
export class Motion {
  constructor() { this.reset(); }
  reset() { this.at = null; this.head = null; this.view = null; this.v = 0; this.shown = 0; this.turn = 0; this.brake = 0; this.f = null; this.past = []; this.path = null; this.s = null; this.last = null; this.compass = null; this.track = null; this.anchor = null; this.rest = null; this.gliding = false; this.slip = null; this.reach = 0; }
  along(path, walk) { this.path = path; this.walk = walk; this.s = null; if (path) this.view = null; if (this.f) this.f.done = null; }

  // at, acc, speed (m/s or null), course (degrees or null), t (ms); done: metres along the path, null when off it
  fix({ at, acc = 10, speed = null, course = null, t, done = null }) {
    const old = this.f, gap = old ? (t - old.t) / 1000 : 99; if (old && t <= old.t) t = old.t + 1;
    this.past.push({ at, t }); while (this.past.length > 2 && t - this.past[0].t > 8000) this.past.shift();
    let v = speed; if (v == null || !(v >= 0)) { const n = this.past.length, h = n >> 1, mid = l => l.reduce((m, p) => [m[0] + p.at[0] / l.length, m[1] + p.at[1] / l.length, m[2] + p.t / l.length], [0, 0, 0]), a = mid(this.past.slice(0, h || 1)), b = mid(this.past.slice(h)), d = dist(a, b), s = (b[2] - a[2]) / 1000; v = n > 3 && s > .8 && s < 20 && d > max(3, acc * .3) ? d / s : 0; } // no speed from the phone: compare where we were with where we are
    if (v > 95) v = this.v; const still = v < .45; const before = this.v; this.v = still ? 0 : gap > 12 ? v : before + (v - before) * (v < before ? .8 : .65); if (this.v < .3) this.v = 0;
    const a = gap < 5 && gap > .2 ? (this.v - before) / gap : 0; this.slow = a < -.9 || (this.v === 0 && !this.walk) ? 1 : 0;
    if (this.v === 0) { const n = this.rest && gap < 20 ? min(this.rest.n + 1, 25) : 1, r = n > 1 ? this.rest.at : at; this.rest = { n, at: [r[0] + (at[0] - r[0]) / n, r[1] + (at[1] - r[1]) / n] }; } else this.rest = null; // standing: settle on the middle of the positions
    if (!this.anchor || gap > 20 || this.v === 0) this.anchor = at; const m = dist(this.anchor, at); if (course != null && this.v > .8) { this.track = course; this.anchor = at; } else if (m > max(6, acc * .6)) { this.track = bearing(this.anchor, at); this.anchor = at; }
    this.f = { at, acc, t, done }; if (!this.at) { this.at = at; this.last = t; }
  }
  // Where to draw you at this moment (ms). busy: something is still changing, so another picture is needed
  frame(now) {
    const f = this.f; if (!f) return null; const dt = clamp((now - (this.last ?? now)) / 1000, 0, .25), age = max(0, (now - f.t) / 1000), lost = this.v > 0 && age > COAST, v = lost ? 0 : this.v, was = this.at; this.last = now; let want, far, busy = v > 0;
    if (this.path && f.done != null) {
      const goal = min(this.path.len, f.done + this.v * min(age, COAST)); if (this.s == null || abs(goal - this.s) > 120) { this.s = goal; busy = true; const p = this.path.point(goal); this.slip = was && dist(was, p) < 150 ? [was[0] - p[0], was[1] - p[1]] : null; }
      let d = v * dt, e = goal - this.s - d; d += e * ease(dt, .8); if (d < 0 && e > -30) d = 0; this.s = clamp(this.s + d, 0, this.path.len); if (abs(e) > .5 && d) busy = true;
      this.at = this.path.point(this.s); if (this.slip) { const k = exp(-dt / .45), q = this.slip = [this.slip[0] * k, this.slip[1] * k]; if (abs(q[0]) + abs(q[1]) < 2e-7) this.slip = null; else { this.at = [this.at[0] + q[0], this.at[1] + q[1]]; busy = true; } } const b = this.walk ? 1.6 : clamp(v * .45, 5, 14); want = this.path.dir(this.s, b, b); far = this.path.dir(this.s, this.walk ? 3 : 4, max(this.walk ? 7 : clamp(v, 9, 45), this.reach || 0)); // the camera stays right behind you
    } else {
      this.s = this.slip = null; let goal = this.v > .3 && this.track != null ? ahead(f.at, this.track, this.v * min(age, 4)) : this.rest?.at || f.at; const off = dist(this.at, goal);
      if (off > 150) { this.at = goal; busy = true; } else if (v > 0 || off > max(4, f.acc * .4) || this.gliding) { const k = ease(dt, .7); this.at = [this.at[0] + (goal[0] - this.at[0]) * k, this.at[1] + (goal[1] - this.at[1]) * k]; this.gliding = off > 1; busy ||= this.gliding; }
      want = far = this.track;
    }
    if (this.compass != null && (v === 0 || want == null) && (this.walk || want == null)) want = this.compass; // standing still: face the way the phone points
    if (want != null) { if (this.head == null) this.head = want; const e = wrap(want - this.head), rate = e * ease(dt, this.walk ? .16 : .22); this.head = (this.head + rate + 360) % 360; if (abs(e) > .6) busy = true; if (dt > 0) this.turn += (clamp(rate / dt, -120, 120) - this.turn) * ease(dt, .2); }
    if (far != null && (v > 0 || this.view == null || this.s != null)) { // on a route the camera always ends up behind you, also when you stop in a bend
      if (this.view == null) this.view = far; const e = wrap(far - this.view); this.view = (this.view + e * ease(dt, .6) + 360) % 360; if (abs(e) > .4) busy = true; }
    const sv = v - this.shown; this.shown = abs(sv) < .02 ? v : this.shown + sv * ease(dt, .45); if (this.shown !== v) busy = true;
    const b = this.slow && !lost ? 1 : 0; this.brake += (b - this.brake) * ease(dt, .12); if (abs(b - this.brake) < .02) this.brake = b; else busy = true; if (abs(this.turn) > .5 && dt > 0) busy = true;
    return { at: this.at, head: this.head ?? 0, known: this.head != null, view: this.view, v, shown: this.shown, turn: this.turn, brake: this.brake, s: this.s, lost, moved: was !== this.at, busy, dt };
  }
}

// On foot or in a car? Decided from speed, slowly enough that a traffic light does not turn you into a walker.
export class Travel {
  constructor(mode = 'walk') { this.mode = mode; this.fast = this.slow = this.idle = 0; }
  fix(v, dt) { dt = clamp(dt, 0, 5); this.fast = v > 5 ? this.fast + dt : 0; this.slow = v > .5 && v < 2.6 ? this.slow + dt : v >= 2.6 ? 0 : this.slow; this.idle = v <= .5 ? this.idle + dt : 0; if (this.fast > 3) this.mode = 'drive'; else if (this.slow > 14 || this.idle > 240) this.mode = 'walk'; return this.mode; }
}

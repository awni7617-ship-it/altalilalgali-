// Plays a trip before you make it: slows down for every turn, skips quickly over the long dull parts, and shows the speeds you would really do.
import { clamp } from './motion.js';
const { min, max, sqrt, exp } = Math, SLOW = { turn: 5.5, roundabout: 7, uturn: 3, exit: 16, arrive: 1.2 };
const EASY = 40; // seconds a preview may take before it is played faster
export class Preview {
  constructor(guide, path, motion) {
    this.g = guide; this.path = path; this.motion = motion; this.walk = guide.r.mode === 'walk'; this.s = 0; this.last = null; this.rate = 1; this.k = 1; this.paused = this.ended = false;
    this.stops = guide.r.steps.slice(1).filter(s => SLOW[s.type] || s.type === 'keep').map(s => ({ at: guide.cum[s.i], v: this.walk ? 1.1 : SLOW[s.type] ?? 99 }));
    let t = 0; while (this.s < path.len - .5 && t < 3600) { this.move(this.speed(this.s), .1); t += .1; } this.k = t > EASY ? t / (EASY + (t - EASY) * .12) : 1; this.time = t / this.k; this.s = 0; this.rate = 1; // play it once in the head to know how long it takes
    motion.reset(); motion.along(path, this.walk);
  }
  // speed you would really do here, m/s
  speed(s) { const st = this.g.r.steps; let k = 0; while (k < st.length - 1 && this.g.cum[st[k + 1].i] <= s) k++; const q = st[k], cruise = this.walk ? 1.4 : clamp(q.time > 0 ? q.dist / q.time : 12, 5, 36); if (this.walk) return s >= this.path.len - .5 ? 0 : cruise; let v = min(cruise, sqrt(3.2 * s) + 2); for (const p of this.stops) { const d = p.at - s; if (d > 600) break; v = min(v, d >= 0 ? sqrt(p.v * p.v + 3.4 * d) : sqrt(p.v * p.v + 3 * -d)); } return s >= this.path.len - .5 ? 0 : max(1.2, v); }
  // forward by dt seconds: calmly past a turn, and across a long gap in a few seconds however long it is
  move(v, dt) {
    const before = this.walk ? 40 : 130, after = this.walk ? 14 : 45; let d = this.path.len - this.s, near = this.s < after || d < before; for (const p of this.stops) { const x = p.at - this.s; if (x < before && x > -after) near = true; if (x >= before) { d = min(d, x); break; } }
    const base = max(1.5, (this.walk ? 7 : 24) / v), want = this.k * (near ? base : base + max(0, d - before) / (v * 1.25)); this.rate += (want - this.rate) * (1 - exp(-dt / (want > this.rate ? .9 : .12))); this.s = min(this.path.len, this.s + v * dt * this.rate);
  }
  frame(now) {
    const dt = clamp((now - (this.last ?? now)) / 1000, 0, .1); this.last = now; const v = this.speed(this.s), m = this.motion; if (!this.paused && v) this.move(v, dt);
    const V = this.paused ? 0 : v; m.f = { at: this.path.point(this.s), acc: 5, t: now, done: this.s }; m.s = this.s; m.slow = V < m.v - .02 && V > 0 || V === 0 && !this.walk ? 1 : 0; m.v = V; m.at ??= m.f.at; const f = m.frame(now); this.s = max(this.s, f.s); this.ended = this.s >= this.path.len - .5; const rush = this.paused || this.ended ? 0 : v * this.rate; m.reach = rush * .8; return { ...f, rush, busy: f.busy || !(this.paused || this.ended) };
  }
}

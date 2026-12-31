// Turn-by-turn guidance along a route, from GPS alone.
import { dist, bearing, fmtDist } from './geo.js';
const nameOf = (s, pref) => { const [n, en, ref] = (s || '').split('\t'); return (pref === 'en' && en) || n || ref || ''; };
export function stepText(s, pref) {
  const n = nameOf(s.name, pref), onto = n ? ` onto ${n}` : '';
  switch (s.type) {
    case 'depart': return n ? `Head along ${n}` : 'Head to the road';
    case 'turn': return s.mod.startsWith('sharp') ? `Sharp ${s.mod.slice(6)}${onto}` : `Turn ${s.mod}${onto}`;
    case 'keep': return `Keep ${s.mod}${n ? ` for ${n}` : ''}`;
    case 'exit': return `Take the exit on the ${s.mod}${n ? `, ${n}` : ''}`;
    case 'roundabout': return `At the roundabout, take exit ${s.exit}${onto}`;
    case 'continue': return `Continue${onto}`;
    case 'uturn': return `Make a U-turn${onto}`;
    default: return 'You have arrived';
  }
}
export const stepIcon = s => ({ depart: 'arrow-up', continue: 'arrow-up', roundabout: 'rotate-ccw', uturn: 'undo-2', arrive: 'flag' }[s.type] || (s.type === 'turn' ? (s.mod.endsWith('left') ? 'corner-up-left' : 'corner-up-right') : s.mod === 'left' ? 'arrow-up-left' : 'arrow-up-right'));

export class Guide {
  constructor(route, { say, pref, imperial }) { this.r = route; this.say = say; this.pref = pref; this.imperial = imperial; this.k = 0; this.off = 0; this.said = {}; const c = this.cum = [0]; for (let i = 1; i < route.line.length; i++) c.push(c[i - 1] + dist(route.line[i - 1], route.line[i])); this.len = c[c.length - 1]; }
  // -> {at, bearing, step, next, toStep, left, time, off, arrived}. s: metres along the route, when they are already known
  update(p, acc = 10, known = null) {
    const L = this.r.line, scan = (a, b) => { let best = 1e9, bi = a, bt = 0; const kx = Math.cos(p[1] * Math.PI / 180); for (let i = a; i < b; i++) { const x0 = L[i][0], y0 = L[i][1], dx = (L[i + 1][0] - x0) * kx, dy = L[i + 1][1] - y0, l = dx * dx + dy * dy; let t = l ? ((p[0] - x0) * kx * dx + (p[1] - y0) * dy) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = (p[0] - x0) * kx - t * dx, ey = p[1] - y0 - t * dy, d = Math.hypot(ex, ey) * 111320; if (d < best - .01) { best = d; bi = i; bt = t; } } return [best, bi, bt]; };
    let hi = this.k; while (hi < L.length - 1 && this.cum[hi] < this.cum[this.k] + 600) hi++;
    let lo = this.k; while (lo > 0 && this.cum[lo] > this.cum[this.k] - 40) lo--;
    let [d, i, t] = known == null ? scan(lo, Math.max(hi, lo + 1)) : this.on(known); const lim = 35 + Math.min(acc, 60);
    if (d > lim) { const g = scan(0, L.length - 1); if (g[0] < 20) [d, i, t] = g; }
    this.off = d > lim ? this.off + 1 : 0; if (d <= lim) this.k = i;
    const at = [L[i][0] + t * (L[i + 1][0] - L[i][0]), L[i][1] + t * (L[i + 1][1] - L[i][1])], done = this.cum[i] + t * (this.cum[i + 1] - this.cum[i]), left = this.len - done;
    let s = 1; while (s < this.r.steps.length - 1 && this.cum[this.r.steps[s].i] <= done + 3) s++;
    const step = this.r.steps[s], toStep = Math.max(0, this.cum[step.i] - done), prev = this.r.steps[s - 1];
    let time = prev.dist ? prev.time * Math.min(1, toStep / prev.dist) : 0; for (let j = s; j < this.r.steps.length; j++) time += this.r.steps[j].time;
    const arrived = left < (this.r.mode === 'walk' ? 12 : 25) && d < lim + 20;
    this.speak(step, s, toStep, arrived);
    return { at, bearing: bearing(L[i], L[i + 1]), step, next: this.r.steps[s + 1], toStep, left, time, off: this.off >= 3, away: d, arrived, s, done };
  }
  on(s) { const c = this.cum; let a = 0, b = c.length - 1; while (b - a > 1) { const m = a + b >> 1; c[m] <= s ? a = m : b = m; } return [0, a, c[a + 1] > c[a] ? Math.min(1, Math.max(0, (s - c[a]) / (c[a + 1] - c[a]))) : 0]; }
  speak(step, s, d, arrived) {
    const say = (k, t) => { if (!this.said[k]) { this.said[k] = 1; this.say(t); } };
    if (arrived) return say('end', 'You have arrived.'); if (step.type === 'arrive') return; const w = this.r.mode === 'walk';
    const t = stepText(step, this.pref), far = w ? 60 : 400, now = w ? 15 : 70;
    if (d < now) { this.said[s + 'far'] = 1; say(s + 'now', t); } else if (d < far) say(s + 'far', `In ${fmtDist(d, this.imperial).replace(/ m$/, ' metres').replace(/ km$/, ' kilometres').replace(/ ft$/, ' feet').replace(/ mi$/, ' miles')}, ${t[0].toLowerCase()}${t.slice(1)}`);
  }
}
// Local emergency numbers. Anywhere not listed: 112, which mobile networks route in most countries.
export const SOS = { US: '911', CA: '911', MX: '911', AR: '911', EC: '911', UY: '911', PY: '911', CR: '911', PA: '911', DO: '911', PR: '911', JM: '119', BR: '190', CL: '133', CO: '123', PE: '105', GB: '999', IE: '112', SA: '911', AE: '999', KW: '112', QA: '999', BH: '999', OM: '9999', JO: '911', EG: '122', IL: '100', IN: '112', PK: '15', BD: '999', LK: '119', CN: '110', JP: '110', KR: '112', TW: '110', HK: '999', SG: '999', MY: '999', TH: '191', ID: '112', PH: '911', VN: '113', AU: '000', NZ: '111', ZA: '112', KE: '999', NG: '112', GH: '112' };
export const AMB = { BR: '192', CL: '131', PE: '106', AE: '998', EG: '123', IL: '101', PK: '1122', LK: '1990', CN: '120', JP: '119', KR: '119', TW: '119', SG: '995', TH: '1669', VN: '115' };

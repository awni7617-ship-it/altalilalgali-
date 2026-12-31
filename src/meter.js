// The speed meter: a round gauge with the number inside.
const NS = 'http://www.w3.org/2000/svg', el = (t, a, ...k) => { const e = document.createElementNS(NS, t); for (const n in a) e.setAttribute(n, a[n]); e.append(...k); return e; };
const C = 50, R = 41, FROM = 135, SWEEP = 270, ARC = 2 * Math.PI * R * SWEEP / 360, spot = (deg, r) => [C + r * Math.cos(deg * Math.PI / 180), C + r * Math.sin(deg * Math.PI / 180)], arc = r => { const a = spot(FROM, r), b = spot(FROM + SWEEP, r); return `M${a.map(n => n.toFixed(2))}A${r} ${r} 0 1 1 ${b.map(n => n.toFixed(2))}`; };
export const scale = (walk, imperial, top = 0) => walk ? (imperial ? (top > 5 ? 12 : 5) : top > 8 ? 20 : 8) : imperial ? (top > 100 ? 160 : 100) : top > 160 ? 260 : 160;
export const speedIn = (v, imperial) => v * (imperial ? 2.23694 : 3.6);
export class Meter {
  constructor(root) {
    this.root = root; this.num = el('text', { x: C, y: 57, class: 'n' }); this.unit = el('text', { x: C, y: 72, class: 'u' }); this.bar = el('path', { d: arc(R), class: 'v', 'stroke-dasharray': `${ARC} 999`, 'stroke-dashoffset': ARC }); this.tip = el('circle', { r: 4.2, class: 'tip' }); this.ticks = el('g', { class: 'k' }); for (let i = 0; i <= 8; i++) { const a = FROM + SWEEP * i / 8, p = spot(a, i % 2 ? 32 : 30), q = spot(a, 34); this.ticks.append(el('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1] })); }
    root.replaceChildren(el('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' }, el('path', { d: arc(R), class: 't' }), this.ticks, this.bar, this.tip, this.num, this.unit)); root.setAttribute('role', 'img'); this.top = 0;
  }
  set(v, { walk, imperial, lost }) { // v in metres a second
    const s = speedIn(v, imperial); if (walk !== this.walk || imperial !== this.imperial) { this.walk = walk; this.imperial = imperial; this.top = 0; this.root.classList.toggle('walk', !!walk); }
    this.top = Math.max(this.top, s); const full = scale(walk, imperial, this.top), part = Math.min(1, s / full), text = lost ? '--' : walk && s < 9.95 ? s < .3 ? '0' : s.toFixed(1) : String(Math.round(s)), unit = imperial ? 'mph' : 'km/h';
    if (Math.abs(part - (this.part ?? -1)) > .002) { this.part = part; this.bar.setAttribute('stroke-dashoffset', (ARC * (1 - part)).toFixed(2)); const p = spot(FROM + SWEEP * part, R); this.tip.setAttribute('cx', p[0].toFixed(2)); this.tip.setAttribute('cy', p[1].toFixed(2)); this.root.style.setProperty('--p', part.toFixed(3)); }
    if (text !== this.text) { this.text = text; this.num.textContent = text; } if (unit !== this.u) { this.u = unit; this.unit.textContent = unit; }
    const label = lost ? 'Speed unknown, looking for GPS' : `Speed ${text} ${imperial ? 'miles' : 'kilometres'} per hour`; if (label !== this.label) { this.label = label; this.root.setAttribute('aria-label', label); }
  }
}

// The help list: every hospital, police and fire station, fuel station, pharmacy, drinking water point and public
// toilet on earth, square by square, so the closest one is known with no signal and nothing saved. Made by tools/build-help.mjs.
import { lon2x, x2lon, y2lat, dist, fold } from './geo.js';
const Z = 8, GRAIN = 16384, KIND = [['hospital', 'Hospital'], ['hospital', 'Hospital or clinic'], ['police', 'Police'], ['police', 'Fire station'], ['fuel', 'Fuel'], ['pharmacy', 'Pharmacy'], ['water', 'Drinking water'], ['toilets', 'Toilets']];
export const HELPS = new Set(KIND.map(k => k[0]));
const dec = new TextDecoder();

export class Help {
  // slice(a, b) -> bytes of the file, unzip(bytes) -> bytes
  constructor(slice, unzip) { Object.assign(this, { slice, unzip, held: new Map() }); }
  async open() {
    const h = await this.slice(0, 8); if (dec.decode(h.slice(0, 4)) !== 'NBH1') throw new Error('Help list damaged'); const n = new Uint32Array(h)[1], ix = new Uint32Array(await this.slice(8, 8 + n * 12)), base = 8 + n * 12;
    this.squares = Array.from({ length: n }, (_, i) => { const x = ix[3 * i] >> 8, y = ix[3 * i] & 255; return { x, y, a: base + ix[3 * i + 1], b: base + ix[3 * i + 1] + ix[3 * i + 2], w: x2lon(x, Z), e: x2lon(x + 1, Z), n: y2lat(y, Z), s: y2lat(y + 1, Z) }; }); return this;
  }
  // every square with something in it, closest first
  around(at, reach) {
    const o = []; for (const q of this.squares) { let lon = at[0]; if (lon < q.w || lon > q.e) { const a = Math.abs((q.w - lon + 540) % 360 - 180), b = Math.abs((q.e - lon + 540) % 360 - 180); lon = a < b ? q.w : q.e; } const d = dist(at, [lon, Math.min(q.n, Math.max(q.s, at[1]))]); if (d <= reach) o.push({ q, d }); } return o.sort((a, b) => a.d - b.d);
  }
  square(q) {
    let c = this.held.get(q); if (c) { this.held.delete(q); this.held.set(q, c); return c; }
    c = (async () => {
      const b = await this.unzip(new Uint8Array(await this.slice(q.a, q.b))), u = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), k = KIND.length, count = new Uint32Array(u, 0, k), from = [0]; for (const n of count) from.push(from[from.length - 1] + n); const n = from[k];
      const x = new Uint16Array(u, 4 * k, n), y = new Uint16Array(u, 4 * k + 2 * n, n), t = dec.decode(new Uint8Array(u, 4 * k + 4 * n)), end = this.end(t, n), names = t.slice(0, end).split('\n'), tels = t.slice(end + 2).split('\n');
      for (let g = 0; g < k; g++) for (let i = from[g] + 1; i < from[g + 1]; i++) if (names[i] === names[i - 1]) x[i] += x[i - 1]; return { x, y, from, names, tels };
    })(); c.catch(() => this.held.delete(q)); this.held.set(q, c); while (this.held.size > 24) this.held.delete(this.held.keys().next().value); return c;
  }
  // nameless places leave empty lines, so the end of the names is the nth line break
  end(t, n) { let o = -1; for (let i = 0; i < n; i++) o = t.indexOf('\n', o + 1); return o < 0 ? 0 : o; }
  at(q, c, i) { return [x2lon(q.x + (c.x[i] + .5) / GRAIN, Z), y2lat(q.y + (c.y[i] + .5) / GRAIN, Z)]; }
  row(q, c, i, d) { let k = 0; while (i >= c.from[k + 1]) k++; const [n, en = ''] = c.names[i].split('\t'); return { kind: 'place', name: n || KIND[k][1], en, group: KIND[k][0], at: this.at(q, c, i), dist: d, cat: KIND[k][1], addr: '', tel: k < 2 ? c.tels[i] || '' : '', help: true, sure: k !== 1 }; }

  // the closest of a group, however far away. part: only police, or only fire stations
  async near(group, at, max = 20, part, reach = 3e6) {
    let best = []; for (const { q, d } of this.around(at, reach)) {
      if (best.length >= max && d > best[max - 1].d) break; const c = await this.square(q);
      for (let k = 0; k < KIND.length; k++) if (KIND[k][0] === group && (!part || KIND[k][1] === part)) for (let i = c.from[k]; i < c.from[k + 1]; i++) best.push({ q, c, i, d: dist(at, this.at(q, c, i)) });
      best.sort((a, b) => a.d - b.d); best.length = Math.min(best.length, max * 2);
    }
    return best.slice(0, max).map(r => this.row(r.q, r.c, r.i, r.d));
  }
  // everything within reach whose name has all these words
  async named(words, at, reach, max = 200) {
    const key = words.slice().sort((a, b) => b.length - a.length)[0], out = []; if (!key) return out;
    for (const { q } of this.around(at, reach)) {
      const c = await this.square(q); if (!c.text) { c.text = fold(c.names.join('\n')); c.start = new Uint32Array(c.names.length); let o = 0; for (let i = 0; i < c.names.length; i++) { c.start[i] = o; o = c.text.indexOf('\n', o) + 1; } }
      let o = -1; while ((o = c.text.indexOf(key, o + 1)) >= 0 && out.length < max) { let a = 0, b = c.start.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (c.start[m] <= o) a = m; else b = m - 1; } const e = c.start[a + 1] ? c.start[a + 1] - 1 : c.text.length, f = c.text.slice(c.start[a], e); if (words.every(w => f.includes(w))) { const r = this.row(q, c, a, dist(at, this.at(q, c, a))); if (r.dist <= reach) out.push([f.replace('\t', ' / '), r]); } o = e; }
    } return out;
  }
}

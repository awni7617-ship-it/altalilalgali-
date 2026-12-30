// Directions, worked out on the phone from saved road tiles.
import { EXT, lon2x, lat2y, x2lon, y2lat, unitMetres, dist } from './geo.js';
const B = 2 ** 21; // code = tileIndex * 2^21 + edge * 2 + direction

export function indexGraph(g, tx, ty) {
  const nE = g.a.length, nN = g.id.length;
  const pts = g.pts; for (let e = 0; e < nE; e++) for (let i = g.ps[e] * 2 + 2, end = (g.ps[e] + g.pn[e]) * 2; i < end; i++) pts[i] += pts[i - 2];
  const deg = new Uint32Array(nN + 1);
  for (let e = 0; e < nE; e++) { deg[g.a[e] + 1]++; deg[g.b[e] + 1]++; }
  for (let i = 0; i < nN; i++) deg[i + 1] += deg[i];
  const at = deg.slice(), adj = new Uint32Array(nE * 2);
  for (let e = 0; e < nE; e++) { adj[at[g.a[e]]++] = e * 2; adj[at[g.b[e]]++] = e * 2 + 1; } // leaving along dir 0 from a, dir 1 from b
  const rim = []; for (let i = 0; i < nN; i++) if (g.x[i] <= 8 || g.y[i] <= 8 || g.x[i] >= EXT - 8 || g.y[i] >= EXT - 8) rim.push(i);
  const ban = new Map(); for (const [s, h, via, to, fh] of g.rest) { const k = s + ':' + h; let l = ban.get(k); if (!l) ban.set(k, l = []); l.push([via, to, fh]); }
  return Object.assign(g, { tx, ty, off: deg, adj, rim, ban, cost: null, prev: null, um: unitMetres(ty) });
}

const DRIVE = { ok: (fl, d) => fl & (d ? 2 : 1), v: g => e => { const k = g.kph[e], c = g.cls[e]; return Math.max(8, k * (c <= 2 ? .9 : c <= 5 ? .72 : .65)) / 3.6; }, top: 27, extra: (g, e) => (g.fl[e] & 8 ? 60 : 0) + (g.cls[e] === 7 ? 6 : 0) + (g.cls[e] === 8 ? 20 : 0), mul: () => 1 };
const WALK = { ok: fl => fl & 4, v: g => e => g.cls[e] === 11 ? .7 : 1.33, top: 1.34, extra: () => 0, mul: (g, e) => g.cls[e] <= 2 ? 1.6 : g.cls[e] <= 4 ? 1.1 : 1 };

class Heap {
  constructor() { this.f = []; this.c = []; this.g = []; }
  push(f, c, g) { const F = this.f, C = this.c, G = this.g; let i = F.length; F.push(f); C.push(c); G.push(g); while (i) { const p = (i - 1) >> 1; if (F[p] <= f) break; F[i] = F[p]; C[i] = C[p]; G[i] = G[p]; i = p; } F[i] = f; C[i] = c; G[i] = g; }
  pop() { const F = this.f, C = this.c, G = this.g, r = [F[0], C[0], G[0]], f = F.pop(), c = C.pop(), g = G.pop(), n = F.length; if (n) { let i = 0; for (;;) { let k = 2 * i + 1; if (k >= n) break; if (k + 1 < n && F[k + 1] < F[k]) k++; if (F[k] >= f) break; F[i] = F[k]; C[i] = C[k]; G[i] = G[k]; i = k; } F[i] = f; C[i] = c; G[i] = g; } return r; }
  get size() { return this.f.length; }
}

// load(tx,ty) -> indexed graph or null (area not saved)
export async function route(from, to, mode, load, onProgress) {
  const M = mode === 'walk' ? WALK : DRIVE;
  const tiles = [], byKey = new Map();
  const get = async (tx, ty) => {
    const k = tx * 65536 + ty; let t = byKey.get(k); if (t !== undefined) return t;
    t = await load(tx, ty); byKey.set(k, t || null);
    if (t) { t.i = tiles.length; tiles.push(t); t.cost = new Float64Array(t.a.length * 2).fill(Infinity); t.prev = new Float64Array(t.a.length * 2).fill(-1); t.done = new Uint8Array(t.a.length * 2); t.v = M.v(t); }
    return t || null;
  };
  const start = await snap(from, M, get), goal = await snap(to, M, get);
  if (!start.length) return { error: 'start' }; if (!goal.length) return { error: 'end' };

  let res = await search(start, goal, true) || await search(start, goal, false);
  if (!res) return { error: 'none' };
  return assemble(res, from, to, mode);

  async function search(start, goal, prune) {
    for (const t of tiles) { t.cost.fill(Infinity); t.prev.fill(-1); t.done.fill(0); }
    const heap = new Heap(), gx = goal[0].X, gy = goal[0].Y, sx = start[0].X, sy = start[0].Y, um = goal[0].t.um;
    const h = (X, Y) => Math.hypot(X - gx, Y - gy) * um / M.top;
    const targets = new Map(); // edge code -> [fraction along travel, penalty]
    for (const s of goal) for (const d of [0, 1]) if (M.ok(s.t.fl[s.e], d)) targets.set(s.t.i * B + s.e * 2 + d, [d ? 1 - s.f : s.f, s.w]);
    let best = Infinity, bestCode = -1, near = 5000 / um, pops = 0;
    const edgeCost = (t, e) => (t.len[e] / t.v(e) * M.mul(t, e)) + M.extra(t, e);
    for (const s of start) for (const d of [0, 1]) {
      if (!M.ok(s.t.fl[s.e], d)) continue;
      const c = s.t.i * B + s.e * 2 + d, rem = d ? s.f : 1 - s.f, k = edgeCost(s.t, s.e), g = s.w + rem * k;
      const tg = targets.get(c); if (tg && tg[0] >= 1 - rem) { const w = s.w + (tg[0] - (1 - rem)) * k + tg[1]; if (w < best) { best = w; bestCode = c; s.t.direct = true; } }
      if (g < s.t.cost[s.e * 2 + d]) { s.t.cost[s.e * 2 + d] = g; s.t.prev[s.e * 2 + d] = -2; const n = d ? s.t.a[s.e] : s.t.b[s.e]; heap.push(g + h(s.t.tx * EXT + s.t.x[n], s.t.ty * EXT + s.t.y[n]), c, g); }
    }
    let viaDirect = bestCode;
    while (heap.size) {
      const [f, code, g] = heap.pop(); if (f >= best) break;
      const t = tiles[Math.floor(code / B)], ed = code % B, e = ed >> 1, d = ed & 1;
      if (t.done[ed]) continue; t.done[ed] = 1;
      if ((++pops & 32767) === 0) { onProgress?.(pops); if (pops > 4e6) break; }
      const n = d ? t.a[e] : t.b[e], x = t.x[n], y = t.y[n];
      const relax = (T, N, cross) => {
        const ban = !cross || T === t ? t.ban.get(t.seg[e] + ':' + d) : t.ban.get(t.seg[e] + ':' + d);
        const exits = T.off[N + 1] - T.off[N];
        for (let q = T.off[N]; q < T.off[N + 1]; q++) {
          const ne = T.adj[q] >> 1, nd = T.adj[q] & 1, nc = T.adj[q];
          if (!M.ok(T.fl[ne], nd) || T.done[nc]) continue;
          let turn = 0;
          if (T.seg[ne] === t.seg[e] && nd !== d && (T === t ? ne === e : true)) { if (M === WALK) continue; if (exits > 1 || cross) continue; turn = 60; }
          else if (!cross && M === DRIVE) {
            if (ban && t.id[n] >= 0 && ban.some(b => b[0] === t.id[n] && b[1] === T.seg[ne] && b[2] === nd)) continue;
            if (exits > 2) { const a = Math.abs(turnAngle(t, e, d, T, ne, nd)); turn = a > 150 ? 40 : a > 50 ? (t.cls[e] <= 4 || T.cls[ne] <= 4 ? 9 : 4) : a > 25 ? 1 : 0; }
          }
          if (prune && T.cls[ne] >= 6 && M === DRIVE) { const X = T.tx * EXT + T.x[N], Y = T.ty * EXT + T.y[N]; if (Math.hypot(X - gx, Y - gy) > near && Math.hypot(X - sx, Y - sy) > near) continue; }
          const k = edgeCost(T, ne), ng = g + turn + k, gcode = T.i * B + nc, tg = targets.get(gcode);
          if (tg) { const w = g + turn + tg[0] * k + tg[1]; if (w < best) { best = w; bestCode = gcode; viaDirect = -1; T.endPrev = code; } }
          if (ng < T.cost[nc]) { T.cost[nc] = ng; T.prev[nc] = code; const m = nd ? T.a[ne] : T.b[ne]; heap.push(ng + h(T.tx * EXT + T.x[m], T.ty * EXT + T.y[m]), gcode, ng); }
        }
      };
      if (t.k[n] === 0) relax(t, n, false);
      // step into the next tile
      if (x <= 2 || y <= 2 || x >= EXT - 2 || y >= EXT - 2) {
        const sides = [[x <= 2, -1, 0], [x >= EXT - 2, 1, 0], [y <= 2, 0, -1], [y >= EXT - 2, 0, 1]];
        for (const [on, dx, dy] of sides) {
          if (!on) continue;
          const T = await get(t.tx + dx, t.ty + dy); if (!T) continue;
          const X = x - dx * EXT, Y = y - dy * EXT; let bn = -1, bd = 90;
          for (const r of T.rim) { const D = Math.abs(T.x[r] - X) + Math.abs(T.y[r] - Y); if (D >= bd) continue;
            if (t.k[n] === 0 ? (T.k[r] === 0 && T.id[r] === t.id[n]) : touches(T, r, t.seg[e])) { bn = r; bd = D; } }
          if (bn >= 0) relax(T, bn, t.k[n] !== 0);
        }
      }
    }
    if (best === Infinity) return null;
    const path = []; let c = bestCode, first = true;
    for (;;) { path.push(c); const t = tiles[Math.floor(c / B)]; const p = first ? (viaDirect === bestCode ? -2 : t.endPrev) : t.prev[c % B]; first = false; if (p < 0 || p === undefined) break; c = p; if (path.length > 2e5) break; }
    path.reverse();
    const last = tiles[Math.floor(bestCode / B)], sCode = path[0];
    const S = start.find(s => s.t.i * B + s.e * 2 === sCode - (sCode & 1)), G = goal.find(s => s.t === last && s.e === (bestCode % B) >> 1);
    return { path, S, G, pops };
  }

  function touches(T, r, seg) { for (let q = T.off[r]; q < T.off[r + 1]; q++) if (T.seg[T.adj[q] >> 1] === seg) return true; return false; }

  function assemble({ path, S, G, pops }, from, to, mode) {
    const pt = (t, i) => [x2lon(t.tx + t.pts[2 * i] / EXT, 14), y2lat(t.ty + t.pts[2 * i + 1] / EXT, 14)];
    const line = [], legs = []; let total = 0, time = 0;
    path.forEach((c, k) => {
      const t = tiles[Math.floor(c / B)], e = (c % B) >> 1, d = c & 1, n = t.pn[e], s = t.ps[e]; let p = [];
      for (let i = 0; i < n; i++) p.push(pt(t, s + (d ? n - 1 - i : i)));
      let f0 = 0, f1 = 1; if (k === 0) f0 = d ? 1 - S.f : S.f; if (k === path.length - 1) f1 = d ? 1 - G.f : G.f;
      if (f0 > 0 || f1 < 1) p = cut(p, f0, f1);
      const len = t.len[e] * Math.max(0, f1 - f0), sec = len / t.v(e) + (mode === 'walk' ? 0 : t.cls[e] <= 5 ? .6 : 1);
      legs.push({ t, e, d, at: line.length ? line.length - 1 : 0, len, sec, nm: t.strings[t.nm[e]], cls: t.cls[e], fl: t.fl[e], kph: t.kph[e] });
      for (const q of p) { const l = line[line.length - 1]; if (!l || Math.abs(l[0] - q[0]) > 1e-7 || Math.abs(l[1] - q[1]) > 1e-7) line.push(q); }
      total += len; time += sec;
    });
    return { line, dist: total, time, steps: steps(legs, line, M), mode, pops, from, to, gapStart: S.d, gapEnd: G.d };
  }
}

function cut(p, f0, f1) {
  let L = 0; const s = [0]; for (let i = 1; i < p.length; i++) s.push(L += dist(p[i - 1], p[i])); const a = f0 * L, b = Math.max(a, f1 * L), o = [];
  const at = v => { let i = 1; while (i < p.length - 1 && s[i] < v) i++; const t = s[i] > s[i - 1] ? (v - s[i - 1]) / (s[i] - s[i - 1]) : 0; return [p[i - 1][0] + t * (p[i][0] - p[i - 1][0]), p[i - 1][1] + t * (p[i][1] - p[i - 1][1])]; };
  o.push(at(a)); for (let i = 0; i < p.length; i++) if (s[i] > a && s[i] < b) o.push(p[i]); o.push(at(b)); return o;
}

// heading in degrees when leaving (or arriving at) the end of an edge, looking ~15 m along
function head(t, e, d, arriving) {
  const n = t.pn[e], s = t.ps[e], P = i => [t.pts[2 * (s + i)], t.pts[2 * (s + i) + 1]];
  const fromStart = arriving ? d === 1 : d === 0, need = 15 / t.um; let i0 = fromStart ? 0 : n - 1, st = fromStart ? 1 : -1, a = P(i0), b = a, acc = 0;
  for (let i = i0 + st; i >= 0 && i < n; i += st) { const q = P(i); acc += Math.hypot(q[0] - b[0], q[1] - b[1]); b = q; if (acc >= need) break; }
  const h = Math.atan2(b[0] - a[0], a[1] - b[1]) * 57.29578; return arriving ? h + 180 : h;
}
const norm = a => ((a + 540) % 360 + 360) % 360 - 180;
const turnAngle = (t, e, d, T, ne, nd) => norm(head(T, ne, nd, false) - head(t, e, d, true));

async function snap(p, M, get) {
  const X = lon2x(p[0], 14), Y = lat2y(p[1], 14), cx = Math.floor(X), cy = Math.floor(Y), c = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const t = await get(cx + dx, cy + dy); if (!t) continue; const px = (X - t.tx) * EXT, py = (Y - t.ty) * EXT;
    for (let e = 0; e < t.a.length; e++) {
      if (!(M.ok(t.fl[e], 0) || M.ok(t.fl[e], 1))) continue;
      if (M === DRIVE && (t.fl[e] & 32 || t.cls[e] === 1)) continue;
      let acc = 0, bd = 1e9, ba = 0; const s = t.ps[e], n = t.pn[e];
      for (let i = s; i < s + n - 1; i++) { const x0 = t.pts[2 * i], y0 = t.pts[2 * i + 1], ex = t.pts[2 * i + 2] - x0, ey = t.pts[2 * i + 3] - y0, l2 = ex * ex + ey * ey, l = Math.sqrt(l2); let f = l2 ? ((px - x0) * ex + (py - y0) * ey) / l2 : 0; f = f < 0 ? 0 : f > 1 ? 1 : f; const D = Math.hypot(x0 + f * ex - px, y0 + f * ey - py); if (D < bd) { bd = D; ba = acc + f * l; } acc += l; }
      const d = bd * t.um; if (d < 1500) c.push({ t, e, d: d * (t.cls[e] === 7 && M === DRIVE ? 1.3 : 1), f: acc ? ba / acc : 0, X: X * EXT, Y: Y * EXT });
    }
  }
  c.sort((a, b) => a.d - b.d);
  // Several options, so a closed-off yard or private lane next to you is not a dead end.
  // Being further from the point costs time, so the closest usable road still wins.
  const o = c.filter((s, i) => i < 4 || (i < 60 && s.d < c[0].d + 700));
  for (const s of o) s.w = M === WALK ? s.d / 1.2 : s.d / .4;
  return o;
}

const side = a => a > 0 ? 'right' : 'left';
function steps(legs, line, M) {
  const out = [{ type: 'depart', name: legs[0].nm, i: 0, dist: 0, time: 0 }]; let cur = out[0], ring = null;
  const name = s => s.split('\t')[0] || s.split('\t')[2] || '';
  for (let k = 0; k < legs.length; k++) {
    const L = legs[k];
    if (k) {
      const P = legs[k - 1], n = L.d ? L.t.b[L.e] : L.t.a[L.e], sameTile = P.t === L.t, junction = L.t.k[n] === 0;
      const ringIn = L.fl & 16 && M === DRIVE, ringWas = P.fl & 16 && M === DRIVE; let step = null;
      if (ringIn && !ringWas) { step = { type: 'roundabout', exit: 1, name: '' }; ring = step; }
      else if (ringIn && ring && junction) { // count exits we pass
        for (let q = L.t.off[n]; q < L.t.off[n + 1]; q++) { const e = L.t.adj[q] >> 1, d = L.t.adj[q] & 1; if (!(L.t.fl[e] & 16) && M.ok(L.t.fl[e], d)) { ring.exit++; break; } }
      } else if (ringWas && !ringIn && ring) { ring.name = L.nm; ring = null; }
      else if (junction) {
        const a = turnAngle(P.t, P.e, P.d, L.t, L.e, L.d), A = Math.abs(a); let others = 0, rival = false;
        for (let q = L.t.off[n]; q < L.t.off[n + 1]; q++) { const e = L.t.adj[q] >> 1, d = L.t.adj[q] & 1; if ((sameTile && e === P.e) || e === L.e || !M.ok(L.t.fl[e], d)) continue; if (M === DRIVE && L.t.cls[e] === 7 && L.cls < 7) continue; others++; const b = turnAngle(P.t, P.e, P.d, L.t, e, d); if (Math.abs(b) < 45 && L.t.cls[e] <= L.cls + 1) rival = b < a ? 'right' : 'left'; }
        const na = name(P.nm), nb = name(L.nm), diff = nb && na !== nb, ramp = L.fl & 32 && !(P.fl & 32) && P.cls <= 3 && M === DRIVE;
        if (A > 155) step = { type: 'uturn' };
        else if (A > 42 && (others || diff)) step = { type: 'turn', mod: (A > 115 ? 'sharp ' : '') + side(a) };
        else if (ramp && others) step = { type: 'exit', mod: rival || side(a) };
        else if (rival && others && (A > 12 || L.cls !== P.cls || diff) && M === DRIVE) step = { type: 'keep', mod: rival };
        else if (diff && na && others && M === DRIVE && L.cls <= 5) step = { type: 'continue' };
        if (step) step.name = L.nm;
      }
      if (step) { step.i = L.at; step.dist = 0; step.time = 0; out.push(step); cur = step; }
    }
    if (!name(cur.name) && L.nm && cur.type !== 'roundabout') cur.name = L.nm;
    cur.dist += L.len; cur.time += L.sec;
  }
  // tidy very short hops that only repeat the same road
  const o = []; for (const s of out) { const p = o[o.length - 1]; if (p && s.type === 'continue' && (name(p.name) === name(s.name) || p.dist < 25)) { p.dist += s.dist; p.time += s.time; if (name(s.name)) p.name = s.name; } else o.push(s); }
  for (let i = o.length - 2; i > 0; i--) if (o[i].type === 'keep' && o[i].dist < 30 && o[i + 1].type === 'keep') { o[i + 1].i = o[i].i; o[i + 1].dist += o[i].dist; o[i + 1].time += o[i].time; o.splice(i, 1); }
  o.push({ type: 'arrive', name: '', i: line.length - 1, dist: 0, time: 0 });
  for (const s of o) s.at = line[Math.min(s.i, line.length - 1)];
  return o;
}

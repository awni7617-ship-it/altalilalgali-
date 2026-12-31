// Background worker: search, nearby places and directions, all from the phone's own storage.
import * as S from './store.js';
import { gunzip } from './save.js';
import { unpack } from './trim.js';
import { route, indexGraph } from './route.js';
import { fold, lon2x, lat2y, x2lon, y2lat, dist, EXT, GROUPS } from './geo.js';

const dec = new TextDecoder(), PLACES = '__PLACES__';
// ------------------------------------------------------------ world places
// One line per city, airport and district, biggest first. `text` holds every name
// folded for searching: "\n|name|english|other|other|".
const ALIAS = { uk: 'GB', britain: 'GB', 'great britain': 'GB', usa: 'US', america: 'US', 'united states of america': 'US', uae: 'AE', emirates: 'AE', ksa: 'SA', saudi: 'SA', korea: 'KR', holland: 'NL', czech: 'CZ', turkey: 'TR', drc: 'CD', بريطانيا: 'GB', امريكا: 'US', السعوديه: 'SA', الامارات: 'AE' };
let world;
const loadWorld = () => world ??= (async () => {
  const r = await caches.match(PLACES) || await fetch(PLACES); if (!r.ok) throw new Error('World list missing');
  const lines = dec.decode(await gunzip(new Uint8Array(await r.arrayBuffer()))).split('\n');
  const [release, cs, rs] = lines.splice(0, 3);
  const countries = cs.split('\t').map(c => { const [cc, name, side, lon, lat, local] = c.split('|'); return { cc, name, side, lon: +lon, lat: +lat, local, f: [fold(name), fold(local)] }; });
  const regions = rs.split('\t').map(c => { const [name, cc, lon, lat, local, code, pop] = c.split('|'); return { name, cc, lon: +lon, lat: +lat, local, code: code.toLowerCase(), pop: +pop || 0, f: [fold(name), fold(local)] }; });
  const N = lines.length, pos = new Float32Array(N * 2), start = new Uint32Array(N), pop = new Float32Array(N); const f = []; let o = 0, cities = N;
  for (let i = 0; i < N; i++) { const p = lines[i].split('\t'); pos[2 * i] = p[4]; pos[2 * i + 1] = p[5]; pop[i] = +p[6] || 0; if (p[9] && i < cities) cities = i; const k = '\n|' + fold(p[0]) + '|' + (p[1] ? fold(p[1]) + '|' : '') + (p[7] ? p[7].replaceAll('/', '|') + '|' : ''); start[i] = o; o += k.length; f.push(k); }
  return { release, lines, countries, byCC: new Map(countries.map(c => [c.cc, c])), regions, pos, pop, start, cities, text: f.join('') };
})().catch(e => { world = null; throw e; });
const rowAt = (start, o) => { let a = 0, b = start.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (start[m] <= o) a = m; else b = m - 1; } return a; };
// How much ground a place covers, as [west, south, east, north]
function extent(at, pop, half, box) {
  const k = 111.32 * Math.cos(at[1] * Math.PI / 180), r = half || Math.min(24, Math.max(2.4, Math.sqrt(pop / 14000) * 1.1)), grow = box ? 1.6 : 1, b = [at[0] - r * grow / k, at[1] - r * grow / 111.32, at[0] + r * grow / k, at[1] + r * grow / 111.32];
  if (!box) return b; const [w, s, e, n] = box.split(',').map(v => v / 100); return [Math.max(b[0], at[0] - w), Math.max(b[1], at[1] - s), Math.min(b[2], at[0] + e), Math.min(b[3], at[1] + n)];
}
function cityOf(w, i) {
  const p = w.lines[i].split('\t'), at = [+p[4], +p[5]], land = w.byCC.get(p[2])?.name, reg = w.regions[p[3]]?.name, kind = p[9] === 'a' ? 'airport' : p[9] === 'h' ? 'hood' : 'city', pop = +p[6] || 0;
  const sub = kind === 'airport' ? `Airport ${p[10]}` : [...new Set([kind === 'hood' ? p[10] : '', reg, land])].filter(Boolean).join(', ');
  return { kind, name: p[0], en: p[1], cc: p[2], sub, at, pop, box: extent(at, pop, kind === 'hood' ? Math.max(1.6, Math.min(5, Math.sqrt(pop / 14000))) : kind === 'airport' ? 4 : 0, p[8]) };
}
const weight = (w, i) => { const k = i < w.cities ? w.pop[i] : w.lines[i].split('\t')[9] === 'a' ? 3e6 : Math.max(w.pop[i], 6000); return Math.log10(k + 30) * 7; };
// "uk", "tx", "saudi arabia" -> a test for a line's country or region
function qualifier(w, q) {
  const cc = new Set([ALIAS[q]]), rg = new Set(); const hit = f => f.some(v => v === q || (q.length > 2 && v.startsWith(q)));
  for (const c of w.countries) if (c.cc.toLowerCase() === q || hit(c.f)) cc.add(c.cc);
  w.regions.forEach((r, i) => { if (r.code === q || hit(r.f) || (q.length > 3 && r.f.some(v => v.includes(' ' + q)))) rg.add(String(i)); }); cc.delete(undefined);
  return cc.size || rg.size ? i => { const p = w.lines[i].split('\t', 11); return cc.has(p[2]) || rg.has(p[3]) || (p[9] === 'h' && p[10] && fold(p[10]).startsWith(q)); } : q.length > 2 ? i => { const p = w.lines[i].split('\t', 11); return p[9] === 'h' && !!p[10] && fold(p[10]).startsWith(q); } : null;
}
function match(w, q, max, test) { // -> Map row -> how well the name fits
  const hit = new Map(), T = w.text;
  for (const [pat, sc, cap] of [['|' + q + '|', 100, 60], ['|' + q, 62, max], [' ' + q + '|', 72, max], [' ' + q + ' ', 66, max], [' ' + q, 42, max]]) {
    let o = -1, n = 0, seen = 0; while (n < cap && seen < 6000 && (o = T.indexOf(pat, o + 1)) >= 0) { seen++; const i = rowAt(w.start, o); if (test && !test(i)) continue; const first = T.charCodeAt(o - 1) === 10; const s = sc - (sc === 100 && q.length < 4 && i < w.cities && w.pop[i] < 5e4 ? 40 : 0) - (sc === 100 && !first && !w.lines[i].split('\t', 2).some(v => fold(v) === q) ? 6 : 0); if ((hit.get(i) || 0) < s) { if (!hit.has(i)) n++; hit.set(i, s); } }
  } return hit;
}
function osa(a, b, max) { // spelling distance, giving up past max
  if (Math.abs(a.length - b.length) > max) return 9; let p2, p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const c = [i]; let lo = i; for (let j = 1; j <= b.length; j++) { let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1); c[j] = v; if (v < lo) lo = v; } if (lo > max) return 9; p2 = p; p = c; }
  return p[b.length];
}
function guess(w, q, test) {
  const max = q.length > 7 ? 2 : 1, out = []; if (q.length < 4) return out;
  for (let i = 0; i < w.cities && w.pop[i] >= 15000; i++) { const a = w.start[i] + 2, e = w.start[i + 1] ?? w.text.length; let best = 9; for (const v of w.text.slice(a, e).split('|', 24)) if (v && v[0] === q[0] || max > 1) best = Math.min(best, osa(q, v, max)); if (best <= max && (!test || test(i))) out.push([i, 58 - best * 9]); }
  return out.sort((x, y) => y[1] + weight(w, y[0]) - x[1] - weight(w, x[0])).slice(0, 8);
}
async function searchWorld(q, max, at) {
  const w = await loadWorld(), T = q.split(' '), out = [], add = (l, close) => { for (const [i, s] of l) { const c = cityOf(w, i); c.score = s + weight(w, i) + (at && dist(at, c.at) < 15e4 ? 6 : 0); if (close) c.close = true; if (c.kind === 'airport' && c.sub.endsWith(' ' + q.toUpperCase())) c.score += 14; if (c.kind === 'airport' && w.text.slice(w.start[i], w.start[i + 1]).includes('|' + q + ' airport|')) c.score += 22; if (c.kind === 'hood') c.score -= 4; out.push(c); } };
  add(match(w, q, max)); const st = q.replace(/^(st|ste) /, m => m === 'st ' ? 'saint ' : 'sainte '); if (st !== q) add(match(w, st, max));
  // "london uk", "paris texas", "uk london"
  if (T.length > 1) for (let k = T.length - 1; k > 0 && out.length < max; k--) for (const [name, tail] of [[T.slice(0, k), T.slice(k)], [T.slice(-k), T.slice(0, -k)]]) { const test = qualifier(w, tail.join(' ')); if (test) add([...match(w, name.join(' '), max, test)].filter(h => h[1] >= 62).map(([i, s]) => [i, s - 4])); }
  const full = f => f.includes(q) ? 100 : q.length > 2 && f.some(v => v.startsWith(q)) ? 62 : 0;
  for (const c of w.countries) { const s = ALIAS[q] === c.cc ? 100 : full(c.f); if (s) out.push({ kind: 'country', name: c.local, en: c.name !== c.local ? c.name : '', sub: 'Country', at: [c.lon, c.lat], cc: c.cc, score: s + (s > 90 ? 52 : 38) }); }
  w.regions.forEach((r, i) => { const s = full(r.f); if (s) out.push({ kind: 'region', name: r.local, en: r.name !== r.local ? r.name : '', sub: ['Region', w.byCC.get(r.cc)?.name].filter(Boolean).join(', '), at: [r.lon, r.lat], cc: r.cc, rid: i, score: s + Math.min(44, Math.log10(r.pop + 30) * 6) }); });
  if (!out.length) { add(guess(w, q), true); if (!out.length && T.length > 1) for (let k = T.length - 1; k > 0 && !out.length; k--) { const test = qualifier(w, T.slice(k).join(' ')); if (test) add(guess(w, T.slice(0, k).join(' '), test), true); } }
  return dedupe(out.sort((a, b) => b.score - a.score));
}
async function lights() { const w = await loadWorld(), o = []; for (let i = 0; i < w.cities && w.pop[i] >= 45000; i++) o.push(w.pos[2 * i], w.pos[2 * i + 1], w.pop[i]); return o; }
async function citiesIn({ cc, rid }) { const w = await loadWorld(), o = []; for (let i = 0; i < w.cities && o.length < 40; i++) { const p = w.lines[i].split('\t', 4); if (rid != null ? p[3] === String(rid) : p[2] === cc) o.push(cityOf(w, i)); } return o; }
// What a frame on the map should be called: the biggest place inside it, or else the nearest one
async function framed(b) { const w = await loadWorld(); for (let i = 0; i < w.cities; i++) { const x = w.pos[2 * i], y = w.pos[2 * i + 1]; if (x > b[0] && x < b[2] && y > b[1] && y < b[3]) return { ...cityOf(w, i), inside: true }; }
  const m = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; for (let i = 0; i < w.cities && w.pop[i] > 1e5; i++) { if (Math.abs(w.pos[2 * i + 1] - m[1]) > .4 || Math.abs(w.pos[2 * i] - m[0]) > .8) continue; const c = cityOf(w, i), e = c.box; if (m[0] > e[0] && m[0] < e[2] && m[1] > e[1] && m[1] < e[3]) return { ...c, inside: true }; } // part of a big city
  return near([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]); }
// The big city a spot lies in, or else the closest town
async function where(at) { const c = await framed([at[0] - 1e-6, at[1] - 1e-6, at[0] + 1e-6, at[1] + 1e-6]), w = await loadWorld(); return { ...c, country: w.byCC.get(c.cc)?.name, dist: dist(at, c.at) }; }
export async function near(at, big) { // nearest known town, for "where am I"
  const w = await loadWorld(), k = Math.cos(at[1] * Math.PI / 180); let b = -1, bd = 1e9;
  for (let i = 0; i < w.cities; i++) { let dx = Math.abs(w.pos[2 * i] - at[0]); if (dx > 180) dx = 360 - dx; dx *= k; const dy = w.pos[2 * i + 1] - at[1], d = (dx * dx + dy * dy) / (big ? w.pop[i] + 3000 : 1); if (d < bd) { bd = d; b = i; } }
  const c = cityOf(w, b); return { ...c, country: w.byCC.get(c.cc)?.name, side: w.byCC.get(c.cc)?.side, dist: dist(at, c.at) };
}

// ------------------------------------------------------------- saved areas
let lists = null; const texts = new Map(); let held = 0;
async function tilesOf(kind, at) { // saved text tiles, closest first
  lists ??= {}; const z = kind === 'w' ? 13 : 14;
  const l = lists[kind] ??= (await S.keys('tiles', kind + '/')).map(k => { const p = k.split('/'); return { k, z, x: +p[2], y: +p[3] }; });
  const X = lon2x(at[0], z), Y = lat2y(at[1], z), u = 40075016.7 * Math.cos(at[1] * Math.PI / 180) / 2 ** z;
  return l.map(t => ({ ...t, d: Math.hypot(Math.max(0, t.x - X, X - t.x - 1), Math.max(0, t.y - Y, Y - t.y - 1)) * u })).sort((a, b) => a.d - b.d);
}
async function textOf(t) {
  let s = texts.get(t.k); if (s !== undefined) { texts.delete(t.k); texts.set(t.k, s); return s; }
  const b = await S.get('tiles', t.k); s = b ? dec.decode(await gunzip(b)) : '';
  texts.set(t.k, s); held += s.length; while (held > 4e7 && texts.size > 1) { const [k, v] = texts.entries().next().value; texts.delete(k); held -= v.length; }
  return s;
}
const lonlat = (t, x, y) => [x2lon(t.x + x / EXT, t.z), y2lat(t.y + y / EXT, t.z)];
function placeRow(t, l) { const p = l.split('\t'); return p[3] === 'street' ? { kind: 'street', name: p[1], en: p[2], sub: 'Street', at: lonlat(t, +p[4], +p[5]), cls: +p[6] } : { kind: 'place', name: p[1], en: p[2], group: p[3], at: lonlat(t, +p[4], +p[5]), cat: p[6], addr: p[7], tel: p[8] }; }

async function scan(kind, q, at, stop, out, max) {
  const toks = q.split(' ').filter(Boolean), key = toks.slice().sort((a, b) => b.length - a.length)[0]; if (!key) return;
  const tiles = await tilesOf(kind, at);
  for (let i = 0; i < tiles.length && !stop(); i += 4) {
    const ts = tiles.slice(i, i + 4), ss = await Promise.all(ts.map(textOf));
    ss.forEach((s, j) => {
      let o = -1;
      while ((o = s.indexOf(key, o + 1)) >= 0) {
        const a = s.lastIndexOf('\n', o) + 1; let e = s.indexOf('\n', o); if (e < 0) e = s.length;
        const tab = s.indexOf('\t', a); if (o >= tab) { o = e; continue; }
        const f = s.slice(a, tab); if (toks.every(k => f.includes(k))) {
          const r = placeRow(ts[j], s.slice(a, e)), d = dist(at, r.at);
          const parts = f.split(' / '), word = (' ' + f).includes(' ' + q); r.dist = d;
          r.score = (parts.includes(q) ? 72 : parts.some(v => v.startsWith(q)) ? 56 : word ? 44 : 22) - Math.log10(d / 300 + 1) * 11 + (r.kind === 'street' ? 6 - r.cls * .5 : 3 - (GROUPS[r.group]?.[3] ?? 9) * .5); out.push(r);
        }
        o = e;
      }
    });
    if (out.length > max) break;
  }
}
async function scanAddresses(q, at, stop, out) {
  const m = q.match(/(^|\s)(\d+[a-z]?(?:-\d+)?)(?=\s|$)/); if (!m) return; const num = m[2], st = q.replace(m[0], ' ').trim(); if (st.length < 3) return; const toks = st.split(' ').filter(Boolean);
  for (const t of await tilesOf('a', at)) { if (stop() || out.length > 40) break; const s = await textOf(t); if (!s.includes(toks[0])) continue;
    for (const l of s.split('\n')) { const [f, name, list] = l.split('\t'); if (!toks.every(k => f.includes(k))) continue;
      for (const e of list.split(';')) { const [n, x, y] = e.split(','); if (n.toLowerCase() === num) { const a = lonlat(t, +x, +y), d = dist(at, a); out.push({ kind: 'address', name: `${n} ${name}`, en: '', sub: 'Address', at: a, dist: d, score: 80 - Math.log10(d / 300 + 1) * 11 }); } } } }
}

const WORDS = { hospital: 'hospital emergency er doctor', clinic: 'clinic dentist', pharmacy: 'pharmacy chemist drugstore medicine', police: 'police fire station', water: 'water drinking water tap', toilets: 'toilet toilets restroom bathroom wc', fuel: 'fuel gas petrol gas station petrol station', charging: 'ev charging charger', grocery: 'groceries grocery supermarket shop store convenience', food: 'food restaurant restaurants eat', cafe: 'cafe coffee', hotel: 'hotel hotels motel hostel', money: 'bank atm cash', mosque: 'mosque masjid مسجد', worship: 'church temple synagogue', transit: 'station train metro subway', bus: 'bus bus stop', airport: 'airport', parking: 'parking car park', park: 'park', camp: 'camping campground' };
const phrases = Object.entries(WORDS).flatMap(([g, w]) => { const t = w.split(' '); return [...t.map(x => [x, g]), ...t.slice(1).map((x, i) => [t[i] + ' ' + x, g])]; });
const groupFor = q => q.length > 2 && phrases.find(([w]) => w === q || w === q.replace(/s$/, ''))?.[1];

async function nearby(group, at, max = 25) {
  const out = []; const kinds = ['t', 'w'];
  for (const kind of kinds) { const mine = []; for (const t of await tilesOf(kind, at)) {
    if (t.d > 60000) break; if (mine.length >= max) { mine.sort((a, b) => a.dist - b.dist); if (t.d > mine[max - 1].dist) break; }
    const s = await textOf(t); const tag = '\t' + group + '\t'; let o = -1; while ((o = s.indexOf(tag, o + 1)) >= 0) { const a = s.lastIndexOf('\n', o) + 1; let e = s.indexOf('\n', o); if (e < 0) e = s.length; const r = placeRow(t, s.slice(a, e)); r.dist = dist(at, r.at); if (r.group === group) mine.push(r); o = e; }
  } out.push(...mine); }
  return dedupe(out.sort((a, b) => a.dist - b.dist)).slice(0, max);
}
const WIDE = { city: 1, hood: 1, region: 1 };
function dedupe(l) { const o = [], at = new Map(); for (const r of l) { const k = fold(r.name), p = at.get(k); if (p && p.some(q => WIDE[q.kind] && WIDE[r.kind] ? dist(q.at, r.at) < 12000 && !(q.kind === 'region' || r.kind === 'region') : dist(q.at, r.at) < (r.kind === 'street' ? 4000 : 90) && q.kind === r.kind)) continue; if (p) p.push(r); else at.set(k, [r]); o.push(r); } return o; }

let run = 0;
async function search(q0, at, reply, only) {
  const me = ++run, q = fold(q0).replace(/[,\s]+/g, ' ').trim(), t0 = Date.now(), stop = () => me !== run || Date.now() - t0 > 4000;
  const ll = q0.match(/^\s*(-?\d{1,2}(?:\.\d+)?)[°\s,]+\s*(-?\d{1,3}(?:\.\d+)?)°?\s*$/); if (ll && Math.abs(ll[1]) <= 90 && Math.abs(ll[2]) <= 180) return [{ kind: 'point', name: `${ll[1]}, ${ll[2]}`, sub: 'Coordinates', at: [+ll[2], +ll[1]] }];
  if (!q) return [];
  const out = await searchWorld(q, 25, at); if (me !== run) return null; out.forEach(r => r.dist = dist(at, r.at)); const fin = l => dedupe(l.slice().sort((a, b) => b.score - a.score)).slice(0, 30);
  if (only) return fin(out); reply(fin(out)); const g = groupFor(q); if (g && !stop()) { (await nearby(g, at, 12)).forEach((r, i) => out.push({ ...r, score: 90 - i })); reply(fin(out)); }
  const loc = []; await scanAddresses(q, at, stop, loc); await scan('t', q, at, stop, loc, 400); const st = []; await scan('s', q, at, stop, st, 200);
  if (me !== run) return null; return fin([...out, ...loc, ...st]);
}

// Details for a tapped map symbol
async function detail(kind, z, x, y, i) { const t = { k: `${kind}/${z}/${x}/${y}`, z, x, y }, l = (await textOf(t)).split('\n')[i]; return l ? placeRow(t, l) : null; }

const graphs = new Map();
async function graph(tx, ty) {
  const k = tx + '/' + ty; let g = graphs.get(k); if (g !== undefined) { graphs.delete(k); graphs.set(k, g); return g; }
  const b = await S.get('tiles', `g/14/${tx}/${ty}`); g = b ? indexGraph(unpack(await gunzip(b)), tx, ty) : null;
  graphs.set(k, g); while (graphs.size > 500) graphs.delete(graphs.keys().next().value); return g;
}
let queue = Promise.resolve();
onmessage = ({ data: m }) => {
  const reply = r => postMessage({ id: m.id, part: true, r });
  const go = async () => {
    if (m.type === 'search') return search(m.q, m.at, reply, m.only);
    if (m.type === 'framed') return framed(m.box);
    if (m.type === 'lights') return lights();
    if (m.type === 'cities') return citiesIn(m);
    if (m.type === 'nearby') return nearby(m.group, m.at, m.max);
    if (m.type === 'near') return near(m.at, m.big);
    if (m.type === 'where') return where(m.at);
    if (m.type === 'detail') return detail(m.kind, m.z, m.x, m.y, m.i);
    if (m.type === 'changed') { lists = null; texts.clear(); held = 0; graphs.clear(); return true; }
    if (m.type === 'route') { const p = queue.then(() => route(m.from, m.to, m.mode, graph)); queue = p.catch(() => {}); return p; }
    if (m.type === 'warm') return (await loadWorld()).release;
  };
  go().then(r => postMessage({ id: m.id, ok: true, r }), e => postMessage({ id: m.id, ok: false, error: e.message }));
};

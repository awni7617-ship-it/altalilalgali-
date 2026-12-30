// Background worker: search, nearby places and directions, all from the phone's own storage.
import * as S from './store.js';
import { gunzip } from './save.js';
import { unpack } from './trim.js';
import { route, indexGraph } from './route.js';
import { fold, lon2x, lat2y, x2lon, y2lat, dist, EXT, GROUPS } from './geo.js';

const dec = new TextDecoder();
// ------------------------------------------------------------ world places
let world;
const loadWorld = () => world ??= (async () => {
  const r = await caches.match('/world/places.bin', { ignoreSearch: true }) || await fetch('/world/places.bin'); if (!r.ok) throw new Error('World list missing');
  const lines = dec.decode(await gunzip(new Uint8Array(await r.arrayBuffer()))).split('\n');
  const [release, cs, rs] = lines.splice(0, 3);
  const countries = cs.split('\t').map(c => { const [cc, name, side, lon, lat, local] = c.split('|'); return { cc, name, side, lon: +lon, lat: +lat, local }; });
  const byCC = new Map(countries.map(c => [c.cc, c])), regions = rs.split('\t'), pos = new Float32Array(lines.length * 2), start = new Uint32Array(lines.length), pop = new Float32Array(lines.length); const f = []; let o = 0;
  lines.forEach((l, i) => { const p = l.split('\t'); pos[2 * i] = p[4]; pos[2 * i + 1] = p[5]; pop[i] = (+p[6] || 0) + 3000; const k = '\n' + fold(p[1] ? p[0] + ' ' + p[1] : p[0]); start[i] = o; o += k.length; f.push(k); });
  return { release, lines, countries, byCC, regions, pos, pop, start, text: f.join('') };
})().catch(e => { world = null; throw e; });
const rowAt = (start, o) => { let a = 0, b = start.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (start[m] <= o) a = m; else b = m - 1; } return a; };
function cityOf(w, i) { const p = w.lines[i].split('\t'); return { kind: 'city', name: p[0], en: p[1], cc: p[2], sub: [w.regions[p[3]], w.byCC.get(p[2])?.name].filter(Boolean).join(', '), at: [+p[4], +p[5]], pop: +p[6] || 0 }; }
async function searchWorld(q, max) {
  const w = await loadWorld(), hit = new Set();
  const out = w.countries.filter(c => q.length > 2 && (fold(c.name).startsWith(q) || fold(c.local).startsWith(q))).slice(0, 2).map(c => ({ kind: 'country', name: c.local, en: c.name !== c.local ? c.name : '', sub: 'Country', at: [c.lon, c.lat], cc: c.cc, score: 60 }));
  for (const [pre, sc] of [['\n' + q, 50], [' ' + q, 34]]) { let o = -1, n = 0; while (n < max && (o = w.text.indexOf(pre, o + 1)) >= 0) { const i = rowAt(w.start, o); if (hit.has(i)) continue; hit.add(i); n++; const c = cityOf(w, i), exact = fold(c.name) === q || fold(c.en) === q; c.score = sc + (exact ? 25 : 0) + Math.log10(c.pop + 10) * 5; out.push(c); } }
  return out;
}
export async function near(at, big) { // nearest known town, for "where am I"
  const w = await loadWorld(), k = Math.cos(at[1] * Math.PI / 180); let b = -1, bd = 1e9;
  for (let i = 0; i < w.pos.length; i += 2) { let dx = Math.abs(w.pos[i] - at[0]); if (dx > 180) dx = 360 - dx; dx *= k; const dy = w.pos[i + 1] - at[1], d = (dx * dx + dy * dy) / (big ? w.pop[i / 2] : 1); if (d < bd) { bd = d; b = i / 2; } }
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
function dedupe(l) { const o = [], at = new Map(); for (const r of l) { const k = fold(r.name), p = at.get(k); if (p && p.some(q => dist(q.at, r.at) < (r.kind === 'street' ? 4000 : 90) && (q.kind === r.kind || r.kind !== 'city'))) continue; if (p) p.push(r); else at.set(k, [r]); o.push(r); } return o; }

let run = 0;
async function search(q0, at, reply) {
  const me = ++run, q = fold(q0).replace(/[,\s]+/g, ' ').trim(), t0 = Date.now(), stop = () => me !== run || Date.now() - t0 > 4000;
  const ll = q0.match(/^\s*(-?\d{1,2}(?:\.\d+)?)[°\s,]+\s*(-?\d{1,3}(?:\.\d+)?)°?\s*$/); if (ll && Math.abs(ll[1]) <= 90 && Math.abs(ll[2]) <= 180) return [{ kind: 'point', name: `${ll[1]}, ${ll[2]}`, sub: 'Coordinates', at: [+ll[2], +ll[1]] }];
  if (!q) return [];
  const out = await searchWorld(q, 25); out.forEach(r => r.dist = dist(at, r.at)); const fin = l => dedupe(l.slice().sort((a, b) => b.score - a.score)).slice(0, 30);
  reply(fin(out)); const g = groupFor(q); if (g && !stop()) { (await nearby(g, at, 12)).forEach((r, i) => out.push({ ...r, score: 90 - i })); reply(fin(out)); }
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
    if (m.type === 'search') return search(m.q, m.at, reply);
    if (m.type === 'nearby') return nearby(m.group, m.at, m.max);
    if (m.type === 'near') return near(m.at, m.big);
    if (m.type === 'detail') return detail(m.kind, m.z, m.x, m.y, m.i);
    if (m.type === 'changed') { lists = null; texts.clear(); held = 0; graphs.clear(); return true; }
    if (m.type === 'route') { const p = queue.then(() => route(m.from, m.to, m.mode, graph)); queue = p.catch(() => {}); return p; }
    if (m.type === 'warm') return (await loadWorld()).release;
  };
  go().then(r => postMessage({ id: m.id, ok: true, r }), e => postMessage({ id: m.id, ok: false, error: e.message }));
};

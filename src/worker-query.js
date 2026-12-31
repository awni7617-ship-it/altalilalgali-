// Background worker: search, nearby places and directions, all from the phone's own storage.
import * as S from './store.js';
import { gunzip } from './save.js';
import { unpack } from './trim.js';
import { route, indexGraph } from './route.js';
import { fold, lon2x, lat2y, x2lon, y2lat, dist, EXT, GROUPS } from './geo.js';
import { asked, wanted, wantedIn, realGroup, slip } from './kinds.js';
import { Help, HELPS } from './help.js';

const dec = new TextDecoder(), PLACES = '__PLACES__', HELP = '__HELP__';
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
const weight = (w, i) => { const k = i < w.cities ? w.pop[i] || 800 : w.lines[i].split('\t')[9] === 'a' ? 3e6 : Math.max(w.pop[i], 6000); return Math.log10(k + 30) * 7; };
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
function guess(w, q, test) {
  const max = q.length > 7 ? 2 : 1, out = []; if (q.length < 4) return out;
  for (let i = 0; i < w.cities && w.pop[i] >= 15000; i++) { const a = w.start[i] + 2, e = w.start[i + 1] ?? w.text.length; let best = 9; for (const v of w.text.slice(a, e).split('|', 24)) if (v && v[0] === q[0] || max > 1) best = Math.min(best, slip(q, v, max)); if (best <= max && (!test || test(i))) out.push([i, 58 - best * 9]); }
  return out.sort((x, y) => y[1] + weight(w, y[0]) - x[1] - weight(w, x[0])).slice(0, 8);
}
async function searchWorld(q, max, at) {
  const w = await loadWorld(), T = q.split(' '), out = [], land = at && (await near(at)).cc, off = (p, cc) => at ? 6 * Math.log10(dist(at, p) / 1e5 + 1) - (cc === land ? 5 : 0) : 0, add = (l, close) => { for (const [i, s] of l) { const c = cityOf(w, i); c.fit = s; c.score = s + weight(w, i) + (at && dist(at, c.at) < 15e4 ? 6 : 0) - off(c.at, c.cc); if (close) c.close = true; if (c.kind === 'airport' && c.sub.endsWith(' ' + q.toUpperCase())) c.score += 14; if (c.kind === 'airport' && w.text.slice(w.start[i], w.start[i + 1]).includes('|' + q + ' airport|')) c.score += 22; if (c.kind === 'hood') c.score -= 4; out.push(c); } };
  add(match(w, q, max)); if (!out.some(r => r.fit > 90)) for (const v of new Set([q.replace(/ /g, '-'), q.replace(/-/g, ' ')])) if (v !== q) add(match(w, v, max)); const st = q.replace(/^(st|ste) /, m => m === 'st ' ? 'saint ' : 'sainte '); if (st !== q) add(match(w, st, max));
  // "london uk", "paris texas", "uk london"
  if (T.length > 1) for (let k = T.length - 1; k > 0 && out.length < max; k--) for (const [name, tail] of [[T.slice(0, k), T.slice(k)], [T.slice(-k), T.slice(0, -k)]]) { const test = qualifier(w, tail.join(' ')); if (test) add([...match(w, name.join(' '), max, test)].filter(h => h[1] >= 62).map(([i, s]) => [i, s - 4])); }
  const full = f => f.includes(q) ? 100 : q.length > 2 && f.some(v => v.startsWith(q)) ? 62 : 0;
  for (const c of w.countries) { const s = ALIAS[q] === c.cc ? 100 : full(c.f); if (s) out.push({ kind: 'country', name: c.local, en: c.name !== c.local ? c.name : '', sub: 'Country', at: [c.lon, c.lat], cc: c.cc, fit: s, score: s + (s > 90 ? 52 : 38) - off([c.lon, c.lat], c.cc) }); }
  w.regions.forEach((r, i) => { const s = full(r.f); if (s) out.push({ kind: 'region', name: r.local, en: r.name !== r.local ? r.name : '', sub: ['Region', w.byCC.get(r.cc)?.name].filter(Boolean).join(', '), at: [r.lon, r.lat], cc: r.cc, rid: i, pop: r.pop, fit: s, score: s + Math.min(44, Math.log10(r.pop + 30) * 6) - off([r.lon, r.lat], r.cc) }); });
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
let nearest = null;
export async function near(at, big) { // nearest known town, for "where am I"
  if (!big && nearest && nearest.at[0] === at[0] && nearest.at[1] === at[1]) return nearest.r;
  const w = await loadWorld(), k = Math.cos(at[1] * Math.PI / 180); let b = -1, bd = 1e9;
  for (let i = 0; i < w.cities; i++) { let dx = Math.abs(w.pos[2 * i] - at[0]); if (dx > 180) dx = 360 - dx; dx *= k; const dy = w.pos[2 * i + 1] - at[1], d = (dx * dx + dy * dy) / (big ? w.pop[i] + 3000 : 1); if (d < bd) { bd = d; b = i; } }
  const c = cityOf(w, b), r = { ...c, country: w.byCC.get(c.cc)?.name, side: w.byCC.get(c.cc)?.side, dist: dist(at, c.at) }; if (!big) nearest = { at, r }; return r;
}

// ------------------------------------------------------------- around you
// What is known around a spot comes from three places: the help list (whole world, always there), the areas
// saved on this phone, and with a connection the live map, which the map's own worker fetches for us.
let help; const openHelp = () => help ??= (async () => { const r = await caches.match(HELP) || await fetch(HELP); if (!r.ok) throw new Error('Help list missing'); const b = await r.blob(); return new Help((x, y) => b.slice(x, y).arrayBuffer(), gunzip).open(); })().catch(e => { help = null; throw e; });
let lists = null, ranges = null; const texts = new Map(); let held = 0;
const savedAreas = () => ranges ??= S.get('meta', 'areas').then(l => (l || []).filter(a => a.ready)).catch(() => { ranges = null; return []; });
const isSaved = (l, x, y, layer = 'places') => l.some(a => (!a.layers || a.layers.includes(layer)) && x >= a.range.x0 && x <= a.range.x1 && y >= a.range.y0 && y <= a.range.y1);
const gap = (t, X, Y, u) => Math.hypot(Math.max(0, t.x - X, X - t.x - 1), Math.max(0, t.y - Y, Y - t.y - 1)) * u; // metres from a spot to a square
const wide = (at, z) => 40075016.7 * Math.cos(at[1] * Math.PI / 180) / 2 ** z;
async function tilesOf(kind, at, reach = Infinity) { // saved text tiles, closest first
  lists ??= {}; const z = kind === 'w' ? 13 : 14, X = lon2x(at[0], z), Y = lat2y(at[1], z), u = wide(at, z);
  const l = lists[kind] ??= (await S.keys('tiles', kind + '/').catch(() => [])).map(k => { const p = k.split('/'); return { k, z, x: +p[2], y: +p[3] }; });
  return l.map(t => ({ ...t, d: gap(t, X, Y, u) })).filter(t => t.d <= reach).sort((a, b) => a.d - b.d);
}
const LAYER = { t: 'places', s: 'transportation', a: 'addresses', w: 'base', g: 'transportation' };
async function unsaved(kind, at, reach) { // squares around a spot that are not on this phone, closest first
  const l = await savedAreas(), z = kind === 'w' ? 13 : 14, X = lon2x(at[0], z), Y = lat2y(at[1], z), u = wide(at, z), r = Math.min(14, Math.ceil(reach / u)), o = [], n = 2 ** z;
  for (let x = Math.floor(X) - r; x <= X + r; x++) for (let y = Math.max(0, Math.floor(Y) - r); y <= Y + r && y < n; y++) { const t = { x, y }; t.d = gap(t, X, Y, u); if (t.d > reach) continue; if (isSaved(l, z === 13 ? 2 * x : x, z === 13 ? 2 * y : y, LAYER[kind])) continue; const w = ((x % n) + n) % n; o.push({ k: `${kind}/${z}/${w}/${y}`, kind, z, x: w, y, d: t.d, live: true }); }
  return o.sort((a, b) => a.d - b.d);
}
const hold = (k, s) => { texts.set(k, s); held += s.length; while (held > 4e7 && texts.size > 1) { const [i, v] = texts.entries().next().value; texts.delete(i); held -= v.length; } return s; };
const again = k => { const s = texts.get(k); if (s !== undefined) { texts.delete(k); texts.set(k, s); } return s; };
async function textOf(t) { return again(t.k) ?? hold(t.k, await S.get('tiles', t.k).then(async b => b ? dec.decode(await gunzip(b)) : '')); }

// The map's worker, on the other end of this port, fetches live squares and remembers them for the map as well
let port = null, talks = 0; const waiting = new Map();
function plug(p) { port = p; p.onmessage = ({ data: m }) => { waiting.get(m.id)?.(m); waiting.delete(m.id); }; }
const talk = (m, ms) => new Promise(ok => { if (!port) return ok({ state: 'off' }); const id = ++talks, timer = setTimeout(() => { waiting.delete(id); ok({ state: 'failed' }); }, ms); waiting.set(id, r => { clearTimeout(timer); ok(r); }); port.postMessage({ ...m, id }); });
const fromMap = (t, want, ms = 14000) => talk({ kind: t.kind, x: t.x, y: t.y, want }, ms);
// How much mobile data one search may use
const PURSE = 6e6; let purse = PURSE;
async function liveText(t, st, want, ms) { const s = again('live ' + t.k); if (s !== undefined) return s; const m = await fromMap(t, want, ms); if (m.state === 'ok') return hold('live ' + t.k, m.b ? dec.decode(m.b) : ''); if (m.state !== 'none') st.live = m.state; return null; }
// Goes through squares from near to far. take(t, text) collects, enough(d) says that nothing further than d is needed
async function through(tiles, take, enough, stop, tell) { for (let i = 0; i < tiles.length && !stop() && !enough(tiles[i].d); i += 6) { const l = tiles.slice(i, i + 6); (await Promise.all(l.map(textOf))).forEach((s, j) => s && take(l[j], s)); tell?.(); } }
async function throughLive(tiles, st, take, enough, stop, tell) { // in lots that get bigger, so that the closest is there soonest
  st.live = 'ok'; let bad = 0, lot = 3e5, on = new Map(); const t0 = Date.now();
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i], key = 'live ' + t.k; if (stop() || enough(t.d)) return;
    if (!texts.has(key) && !on.has(key)) {
      if (purse <= 0 || Date.now() - t0 > 12000) { st.live = 'spent'; return; }
      const l = tiles.slice(i, i + 400).filter(t => !texts.has('live ' + t.k)), r = await talk({ list: l.map(t => [t.kind, t.x, t.y]), lot, max: purse }, 25000); if (stop()) return; if (r.state !== 'ok') { st.live = r.state; return; }
      purse -= r.bytes; lot = Math.min(PURSE, lot * 4); on = new Map(l.slice(0, r.n).map(t => ['live ' + t.k, liveText(t, st, null, 20000 + r.bytes / 20)]));
    }
    const s = await (on.get(key) ?? again(key)); if (s === null) { if (st.live === 'off' || ++bad > 2) return; st.live = 'ok'; } else { if (s) take(t, s); if (!bad) st.reach = tiles[i + 1]?.d ?? st.end; } tell?.();
  }
  st.live = bad ? 'failed' : 'end';
}
const lonlat = (t, x, y) => [x2lon(t.x + x / EXT, t.z), y2lat(t.y + y / EXT, t.z)];
const LABEL = { clinic: ['hospital', 'clinic'], other: ['pharmacy|drug|police|fire|hospital', ''] }; // a corrected group must not keep the wrong label
function placeRow(t, l) { const p = l.split('\t'), at = lonlat(t, +p[4], +p[5]); return p[3] === 'street' ? { kind: 'street', name: p[1], en: p[2], sub: 'Street', at, cls: +p[6] } : { kind: 'place', name: p[1], en: p[2], ...sorted(p, at), at, addr: p[7], tel: p[8] }; }
function sorted(p, at) { const group = realGroup(p[3], p[1], p[2], p[6], at), l = LABEL[group]; return { group, cat: l && new RegExp(l[0]).test(p[6]) ? l[1] : p[6] }; }
const lineAt = (s, o) => { const a = s.lastIndexOf('\n', o) + 1; let e = s.indexOf('\n', o); if (e < 0) e = s.length; return [a, e]; };
// Places of one group in a square
const ALSO = { charging: ['charging', 'fuel'], clinic: ['clinic', 'hospital'] }, isPart = (r, part) => !part || (part === 'Fire station') === /fire/i.test(r.cat);
function ofGroup(t, s, group, part, at, out) { for (const g of ALSO[group] || [group]) { const tag = '\t' + g + '\t'; let o = -1; while ((o = s.indexOf(tag, o + 1)) >= 0) { const [a, e] = lineAt(s, o), r = placeRow(t, s.slice(a, e)); r.dist = dist(at, r.at); if (r.group === group && isPart(r, part)) out.push(r); o = e; } } }

// How well a name fits what was typed, and how much closer beats better: ten times as far costs 12 points
const FAR = 1e5, fade = d => 12 * Math.log10(d / 250 + 1), open = s => s.replace(/[-–]/g, ' '), tight = s => s.replace(/[ \-–]/g, ''), esc = c => /[\\^$.*+?()[\]{}|]/.test(c) ? '\\' + c : c;
function fits(f, q, toks) { let best = 26; const t = tight(q); for (const v of open(f).split(/ [/|] /)) { const w = ' ' + v + ' ', s = tight(v), n = s === t ? 62 : v.startsWith(q + ' ') ? 57 : w.includes(' ' + q + ' ') ? 54 : s.startsWith(t) ? 52 : w.includes(' ' + q) ? 49 : toks.length > 1 && toks.every(k => w.includes(' ' + k)) ? 48 : 26; if (n > best) best = n; } return best; }
// What was typed can be the name of one place, which then comes first, or of many: then only the distance counts
const isAirport = (r, q) => [r.name, r.en].some(n => { const f = ' ' + fold(n || '').replace(/-/g, ' ') + ' ', i = f.indexOf(' ' + q + ' '); return i >= 0 && (/^ (international |intl |regional |city )*(airport|aeroport|aeropuerto|aeroporto|flughafen|luchthaven)/.test(f.slice(i + q.length + 1)) || f.endsWith(' airport ' + q + ' ')); }); // "heathrow" is, "hilton" is not Hilton Head Island Airport
function rank(l, kinds) {
  const same = l.filter(r => r.kind === 'place' && r.fit >= 62), chain = same.some(r => dist(r.at, same[0].at) > 500), kin = new Set(same.map(r => r.group)); // kin: a bicycle shop named after the park is not another park
  for (const r of l) if (r.kind !== 'address') r.score = (kinds ? (r.kindly || r.fit > 52 ? 57 : r.fit) : chain ? (r.fit > 51 && kin.has(r.group) ? 60 : r.fit) : r.fit > 61 ? 70 : r.fit) - fade(r.dist) + (kinds || chain ? 0 : r.kind === 'street' ? 1 - r.cls * .3 : 1.5 - (GROUPS[r.group]?.[3] ?? 9) * .3);
}
// Everything in a square whose name has all the words typed, or that is that kind of place ("pizza", "gym", "barber")
function finder(q, toks, by = []) { // "mcdonalds" is also "Mc Donald's". by: "shell petrol station" is also a fuel station called Shell
  const loose = k => [...k].map(esc).join(k.length > 4 ? '[ -]?' : ''), long = l => l.slice().sort((a, b) => b.length - a.length)[0], key = toks.slice().sort((a, b) => b.length - a.length)[0] || q, one = q.length > 4 ? q.replace(/s$/, '') : q, look = key === q ? one : key, all = toks.map(k => k.length > 4 ? new RegExp([...k].map(esc).join('[ -]?')) : null);
  by = by.filter(b => b.own && b.rest.length > 2).map(b => ({ ...b, toks: b.rest.split(' ') }));
  return { q, toks, by, one: ' ' + one, whole: new RegExp(` ${[...one].map(esc).join('')}(e?s)? `), rx: new RegExp([look, ...by.map(b => long(b.toks))].map(loose).join('|'), 'g'), has: f => toks.every((k, i) => f.includes(k) || all[i]?.test(f)) };
}
function ofName(t, s, w, at, out) {
  let m; w.rx.lastIndex = 0; while ((m = w.rx.exec(s))) {
    const [a, e] = lineAt(s, m.index), l = s.slice(a, e), f = l.slice(0, l.indexOf('\t')), c = l.split('\t'), says = c[3] !== 'street' && !!c[6] && (' ' + c[6]).includes(w.one); w.rx.lastIndex = e;
    let named = w.has(f) ? fits(f, w.q, w.toks) : 0; for (const b of w.by) if (c[3] === b.group && b.toks.every(k => f.includes(k))) named = Math.max(named, fits(f, b.rest, b.toks)); if (!named && !says) continue;
    const r = placeRow(t, l), kind = says && (' ' + r.cat).includes(w.one), fit = Math.max(named, kind ? 50 : 0);
    if (fit) { r.dist = dist(at, r.at); r.fit = fit; if (kind) r.kindly = w.whole.test(` ${r.cat} `) ? 2 : 1; r.score = fit - fade(r.dist) + (r.kind === 'street' ? 1 - r.cls * .3 : 1.5 - (GROUPS[r.group]?.[3] ?? 9) * .3); out.push(r); }
  }
}
const STREET = /(^| )(st|street|rd|road|ave|avenue|blvd|boulevard|lane|ln|drive|dr|way|highway|hwy|expressway|motorway|square|rue|strasse|\S+strasse|calle|avenida|via|viale|corso|rua|jalan|jl|cadde|caddesi|sokak|ulitsa|улица|проспект|شارع|طريق|درب)( |$)/;
const houseOf = q => { const m = q.match(/(^|\s)(\d+[a-z]?(?:-\d+)?)(?=\s|$)/), st = m && q.replace(m[0], ' ').trim(); return m && st.length > 2 ? { num: m[2], toks: st.split(' ').filter(Boolean) } : null; };
function ofHouse(t, s, w, at, out) {
  if (s.includes(w.toks[0])) for (const l of s.split('\n')) { const [f, name, list] = l.split('\t'); if (!list || !w.toks.every(k => f.includes(k))) continue;
    for (const e of list.split(';')) { const [n, x, y] = e.split(','); if (n.toLowerCase() === w.num) { const a = lonlat(t, +x, +y), d = dist(at, a); out.push({ kind: 'address', name: `${n} ${name}`, en: '', sub: 'Address', at: a, dist: d, fit: 66, score: 70 - fade(d) }); } } }
}

const WIDE = { city: 1, hood: 1, region: 1 };
function dedupe(l) { const o = [], at = new Map(); for (const r of l) { const k = fold(r.name), p = at.get(k); if (p && p.some(q => WIDE[q.kind] && WIDE[r.kind] ? dist(q.at, r.at) < 12000 && !(q.kind === 'region' || r.kind === 'region') : dist(q.at, r.at) < (r.kind === 'street' ? 4000 : 90) && q.kind === r.kind)) continue; if (p) p.push(r); else at.set(k, [r]); o.push(r); } return o; }
// The help list and a saved or live square can both know a place. Keep one, with the address
function joined(list, more) { const o = list.slice(); for (const r of more) { const p = list.find(q => q.help && q.group === r.group && Math.abs(q.at[1] - r.at[1]) < .003 && dist(q.at, r.at) < (fold(q.name) === fold(r.name) ? 300 : 60)); if (p) { p.addr ||= r.addr; p.tel ||= r.tel; if (r.fit > (p.fit || 0)) { p.fit = r.fit; p.score = Math.max(p.score || 0, r.score); } } else o.push(r); } return o; }

const MAPPED = new Set(['bus', 'charging', 'camp', 'water', 'toilets', 'sight', 'transit', 'money', 'fuel']); // kinds the map itself also marks, outside the list of places
const NEARBY = 25000, state = async (at, more = 0) => { const X = lon2x(at[0], 14), Y = lat2y(at[1], 14); return { saved: isSaved(await savedAreas(), Math.floor(X), Math.floor(Y)), live: '', reach: 0, end: NEARBY * (1 + more) }; };
// The closest places of one group. st tells how far was looked and why it ended
async function closest({ group, part }, at, max, st, stop = () => false, tell) {
  const rows = []; let fixed = []; const now = () => dedupe(joined(fixed, rows).sort((a, b) => a.dist - b.dist)).slice(0, max), full = d => { const l = now(); return l.length >= max && l[max - 1].dist < d; };
  if (group === 'airport') { const w = await loadWorld(); for (let i = w.cities; i < w.lines.length; i++) if (w.lines[i].split('\t', 10)[9] === 'a') { const d = dist(at, [w.pos[2 * i], w.pos[2 * i + 1]]); if (d < 2e6) fixed.push({ i, d }); } st.known = true; return fixed.sort((a, b) => a.d - b.d).slice(0, max).map(r => ({ ...cityOf(w, r.i), dist: r.d })); }
  const h = HELPS.has(group) && await openHelp().catch(() => null); if (h) { fixed = await h.near(group, at, max, part); st.known = true; if (group === 'hospital') return fixed; if (stop()) return []; tell?.(now()); } // the list of hospitals has been checked, a saved square has not
  const take = (t, s) => ofGroup(t, s, group, part, at, rows), both = async f => (await Promise.all((MAPPED.has(group) ? ['t', 'w'] : ['t']).map(f))).flat().sort((a, b) => a.d - b.d);
  await through(await both(k => tilesOf(k, at, 6e4)), take, full, stop); if (stop()) return []; if (h || st.quiet) return now(); tell?.(now());
  await throughLive(await both(k => k === 'w' && group !== 'bus' && group !== 'charging' ? [] : unsaved(k, at, st.end)), st, take, d => full(d) || enoughOf(rows, d), stop, () => tell?.(now())); return now();
}
const enoughOf = (rows, d) => { if (rows.length < 5) return false; const l = rows.map(r => r.dist).sort((a, b) => a - b); return l[14] < d || (d > 5000 && l[4] < d); }; // fifteen, or five when the next ones are a drive away
const inTown = async r => { const t = await where(r.at); r.town = [t.en || t.name, r.dist > FAR ? t.country : ''].filter(Boolean).join(', '); return r; };
const placeIt = async l => { for (const r of l) if (!WIDE[r.kind] && r.kind !== 'airport' && r.dist > (r.addr ? FAR : 3000)) await inTown(r); return l; }; // further than a walk: say which town
async function nearby(m, reply) {
  const me = ++run, st = await state(m.at, m.more); st.quiet = m.quiet; purse = PURSE; let told = 0; const near = await closest(m, m.at, m.max || 25, st, () => !m.quiet && me !== run, m.quiet ? null : l => { if (Date.now() - told < 140) return; told = Date.now(); reply({ group: m.group, sure: true, near: l, st: { ...st }, busy: true }); });
  return !m.quiet && me !== run ? null : { group: m.group, sure: true, near: await placeIt(near), st };
}

// The search itself. What is close to you always comes before what is far away, however well a far name fits.
// -> { top: what was clearly meant, near, world: towns, far: saved areas elsewhere, group: the kind of place asked for, focus: a town named with it, st }
let run = 0; const within = (b, at) => !!b && at[0] > b[0] && at[0] < b[2] && at[1] > b[1] && at[1] < b[3], pause = ms => new Promise(r => setTimeout(r, ms));
async function search({ q: q0, at, only, more = 0, meant: told0 }, reply, me = ++run) {
  const typed = fold(q0).replace(/[,\s]+/g, ' ').trim(), q1 = asked(typed), q = open(q1).replace(/ +/g, ' ').trim(), stop = () => me !== run;
  const ll = q0.match(/^\s*(-?\d{1,2}(?:\.\d+)?)[°\s,]+\s*(-?\d{1,3}(?:\.\d+)?)°?\s*$/); if (ll && Math.abs(ll[1]) <= 90 && Math.abs(ll[2]) <= 180) { const p = [{ kind: 'point', name: `${ll[1]}, ${ll[2]}`, sub: 'Coordinates', at: [+ll[2], +ll[1]] }]; return only ? p : { top: p, near: [], world: [], far: [] }; }
  if (!q) return only ? [] : null;
  const world = await searchWorld(q1, 25, at); if (stop()) return null; for (const r of world) r.dist = dist(at, r.at); if (only) return dedupe(world).slice(0, 30);
  let ask = wanted(q), focus = null; if (ask?.slip && world.some(r => r.fit > 90)) ask = null; // Paris is a town, not a slip for "parks"
  let maybe = null, lost = null; const two = told0 || ask?.sure ? [] : wantedIn(q); if (told0) { ask = { ...told0, sure: true }; focus = told0.focus; }
  for (const w of two) {
    const kin = w.said > 1 && wanted(w.rest); let c = kin?.sure && (kin.group === 'airport' || HELPS.has(kin.group)) ? (await closest(kin, at, 1, { quiet: true }))[0] : null; // "hotels near the airport"
    if (!c) { const l = await searchWorld(w.rest, 8, at); c = l.find(r => (r.kind === 'city' || r.kind === 'hood') && r.fit > 90 && (r.pop >= 15000 || dist(at, r.at) < FAR)) || (w.said && !w.own && l.find(r => r.kind === 'airport' && (r.fit > 90 || isAirport(r, w.rest)))); } if (!c) { if (w.said) lost ??= w; continue; } const f = { ...w, sure: true, focus: within(c.box, at) ? null : c };
    if (w.said) { ask = f; focus = f.focus; break; } if (c.kind === 'city' && c.pop >= (dist(at, c.at) < FAR ? 3e4 : 3e5)) { maybe = f; ask = null; break; } // "kingston hospital" and "hyde park" are names first, a kind of place in a big town second
  }
  if (lost?.said > 1 && !ask?.sure && !maybe) { // "parking near tower bridge": find that place first, then look around it
    reply({ near: [], world: [], st: { ...await state(at), live: 'ok' }, seeking: lost.rest, busy: true }); const r = await search({ q: lost.rest, at, more }, () => {}, me), p = r && (r.top[0] || r.near.find(x => r.sure || x.fit >= 50)); if (stop()) return null; return search({ q: q0, at, more, meant: { ...lost, focus: p || null, missed: p ? '' : lost.rest } }, reply, me);
  }
  const spot = focus ? focus.at : at, st = await state(spot, more), toks = q.split(' ').filter(Boolean), words = finder(q, toks, two), house = houseOf(q), plain = /^[\x00-\x7f]*$/.test(q), names = [], rows = [], land = (await near(at)).cc; let group = [];
  const count = (fit, d) => { let n = 0; for (const r of names) if (r.fit >= fit && r.dist < d) n++; return n; };
  const make = busy => {
    const g = group.map(r => ({ ...r, score: (ask?.sure ? 80 : 57) - fade(r.dist) })), all = names.filter(r => r.dist < FAR && !(ask?.sure && r.fit < 48)), exact = all.some(r => r.kind === 'place' && r.fit >= 62), good = all.filter(r => r.fit >= 48 && !(exact && r.kindly === 1 && r.fit === 50)), close = plain && good.length ? good : all, some = g.length > 0 || close.some(r => r.fit >= 48), kinds = !ask && close.filter(r => r.kindly > (exact ? 1 : 0)).length > 2, towns = world.filter(r => !r.close || (!busy && !some));
    rank(close, kinds); // kinds: "pizza" is a kind of place, so the closest first, whatever it is called. A photo booth is not a kind of "boots"
    const best = !ask?.sure && towns.find(r => r.fit > 90 && !r.close && (r.kind !== 'airport' || r.fit > 95 || (r.dist < FAR && r.sub.endsWith(' ' + q.toUpperCase())))), meant = best && (best.kind === 'country' || best.dist < FAR || best.pop >= (ask ? 1e6 : best.cc === land && best.fit > 95 ? 3e4 : 3e5) || (!ask && !busy && !some && best.cc === land && best.fit > 95)) ? best : null; // a big town typed in full is what you meant, even if a shop here has that name
    const home = ask?.sure ? [] : towns.filter(r => r !== meant && (r.kind === 'city' || r.kind === 'hood') && !r.close && r.dist < 6e4).map(r => ({ ...r, score: ({ 100: 66, 96: 64, 72: 54, 66: 52, 62: 58, 42: 44 }[r.fit] ?? 50) + Math.log10((r.pop || 0) + 10) * .7 - (within(r.box, at) ? 0 : fade(r.dist)) }));
    const near = dedupe(joined(g, close).concat(home).sort((a, b) => b.score - a.score)).slice(0, 24), far = ask ? [] : dedupe(names.filter(r => r.dist >= FAR && r.fit >= 48).sort((a, b) => b.score - a.score)).slice(0, 6);
    const others = towns.filter(r => r !== meant && !home.some(x => x.at[0] === r.at[0] && x.at[1] === r.at[1] && x.name === r.name) && (!ask?.sure || (r.fit > 90 && r.dist < FAR))).slice(0, ask?.sure ? 2 : some ? 6 : 25);
    return { group: ask?.group, part: ask?.part, sure: !!ask?.sure, focus, missed: told0?.missed, asks: q1 !== typed || !!focus || !!told0?.missed, top: meant ? [meant] : [], near, world: others, far, st: { ...st }, busy };
  };
  let told = 0; const tell = () => { if (stop() || Date.now() - told < 120) return; told = Date.now(); reply(make(true)); }, first = () => { if (!stop()) { told = Date.now(); reply(make(true)); } };
  const known = ask && (HELPS.has(ask.group) || ask.group === 'airport'), needy = ask && !known; // needy: a kind that only saved and live squares know
  if (known) { group = await closest(ask, spot, 20, st, stop, l => { group = l; first(); }); if (stop()) return null; } if (!ask?.sure || known) first();
  if (!ask?.sure) { // the help list knows names too: any hospital or fuel station by name, saved or not
    await openHelp().then(async h => { const got = new Map(); for (const b of [{ rest: q, toks }, ...words.by.filter(b => HELPS.has(b.group))]) for (const [f, r] of await h.named(b.toks, spot, 1.5e5)) { if (b.group && r.group !== b.group) continue; r.fit = fits(f, b.rest, b.toks); r.score = r.fit - fade(r.dist) + 1; const k = r.at.join(), p = got.get(k); if (!p || p.fit < r.fit) got.set(k, r); } names.push(...got.values()); }).catch(() => {}); if (stop()) return null; }
  // what is saved on this phone, near to far, for at most four seconds
  const t0 = Date.now(), late = () => stop() || Date.now() - t0 > 4000, take = (t, s) => { if (!known || !ask.sure) ofName(t, s, words, spot, names); if (needy) ofGroup(t, s, ask.group, ask.part, spot, rows); }, house1 = (t, s) => ofHouse(t, s, house, spot, names);
  const plenty = d => enoughOf(rows, d), step = () => { if (needy) group = dedupe(rows.slice().sort((a, b) => a.dist - b.dist)).slice(0, 20); tell(); };
  if (house) await through(await tilesOf('a', spot), house1, () => names.length > 40, late);
  if (!known || !ask.sure) {
    const mine = [...await tilesOf('t', spot, ask ? 6e4 : Infinity), ...(ask?.sure ? [] : await tilesOf('s', spot)), ...(needy && MAPPED.has(ask.group) ? await tilesOf('w', spot, 6e4) : [])].sort((a, b) => a.d - b.d);
    await through(mine, take, d => needy && ask.sure ? plenty(d) : names.length > 400, late, step); if (stop()) return null; step();
    // and what the live map has around you, once you have stopped typing
    // Every hospital there is has been looked at by name already: finding "kingston hospital" costs no data
    const found = !ask && two.some(w => HELPS.has(w.group)) && names.some(r => r.help && r.fit >= 54 && r.dist < FAR);
    if (q.length > 1 && !found && !(maybe && HELPS.has(maybe.group))) {
      // The name of a town: do not search far around you for a shop called that
      st.end = (needy ? NEARBY : maybe || world.some(r => r.fit > 90 && !r.close && r.kind !== 'airport' && (r.kind === 'country' || r.kind === 'region' || r.dist < FAR || r.pop >= (r.cc === land ? 3e4 : 3e5))) ? 2500 : 12000) * (1 + more);
      st.live = 'ok'; first(); if (!ask?.sure) await pause(380); if (stop()) return null; purse = told0 ? Math.max(purse, PURSE / 2) : PURSE;
      const done = d => needy ? plenty(d) : (count(48, d) >= 6 && (toks.length < 2 || d > 4000)) || (count(62, d) > 0 && (d > 4000 || count(48, d) >= 3)), lay = { ...st };
      if (house && count(66, FAR) < 1) { await throughLive(await unsaved('a', spot, 1500), lay, house1, () => count(66, FAR) > 0, stop, step); if (stop()) return null; }
      const street = fit => names.some(r => r.kind === 'street' && r.fit >= fit && r.dist < 5000), streets = async () => { if (!street(48)) await throughLive(await unsaved('s', spot, 1800 * (1 + more)), lay, take, () => street(48), stop, step); };
      if (!ask) { for (const t of await unsaved('s', spot, 5000)) { const s = await liveText(t, lay, 'seen'); if (s) take(t, s); } if (stop()) return null; step(); } // what the map has already fetched costs nothing
      const road = !ask && STREET.test(q); if (road) { await streets(); if (stop()) return null; }
      if (!(house && count(66, 5000) > 0) && !(road && street(57))) await throughLive([...await unsaved('t', spot, st.end), ...(needy && (ask.group === 'bus' || ask.group === 'charging') ? await unsaved('w', spot, st.end) : [])].sort((a, b) => a.d - b.d), st, take, done, stop, step); if (stop()) return null;
      if (!ask && !road && q.length > 3 && count(48, FAR) < 3 && st.live !== 'off' && st.live !== 'failed') { await streets(); if (stop()) return null; }
      if (road && lay.live === 'failed') st.live = 'failed';
    }
  }
  if ((maybe || (lost && !ask)) && !names.some(r => r.fit >= 54 && r.dist < FAR)) return stop() ? null : search({ q: q0, at, more, meant: maybe || { ...lost, missed: lost.rest } }, reply, me); // nothing around you is called that
  const r = make(false); await placeIt(r.near); await placeIt(r.far); return stop() ? null : r;
}

// Details for a tapped map symbol
async function detail(kind, z, x, y, i) { const t = { k: `${kind}/${z}/${x}/${y}`, kind, z, x, y }; let s = await textOf(t); if (!s) { const m = await fromMap(t, 'seen', 1500); s = m.b ? dec.decode(m.b) : ''; } const l = s.split('\n')[i]; return l ? placeRow(t, l) : null; }

const graphs = new Map(), roads = new Set(); // roads: squares of a trip that may come from the live map when they are not saved
// Fetches the unsaved squares of a trip side by side, so that the way can then be worked out in one go
async function fetchRoads(l, tell) { const need = []; for (const [x, y] of l) { const k = x + '/' + y; roads.add(k); if (!graphs.get(k)) { graphs.delete(k); need.push([x, y]); } } let n = 0; await Promise.all(need.map(([x, y]) => graph(x, y).then(() => tell({ got: ++n, of: need.length })))); }
async function graph(tx, ty) {
  const k = tx + '/' + ty; let g = graphs.get(k); if (g !== undefined) { graphs.delete(k); graphs.set(k, g); return g; }
  const b = await S.get('tiles', `g/14/${tx}/${ty}`); let raw = b ? await gunzip(b) : null; if (!raw && roads.has(k)) { const m = await fromMap({ kind: 'g', x: tx, y: ty }, null, 40000); if (m.state !== 'ok') return null; raw = m.b; }
  g = raw ? indexGraph(unpack(raw), tx, ty) : null;
  graphs.set(k, g); while (graphs.size > 500) graphs.delete(graphs.keys().next().value); return g;
}
let queue = Promise.resolve();
onmessage = ({ data: m }) => {
  if (m.type === 'port') return plug(m.port);
  const reply = r => postMessage({ id: m.id, part: true, r });
  const go = async () => {
    if (m.type === 'search') return search(m, reply);
    if (m.type === 'framed') return framed(m.box);
    if (m.type === 'lights') return lights();
    if (m.type === 'cities') return citiesIn(m);
    if (m.type === 'nearby') return nearby(m, reply);
    if (m.type === 'stop') { run++; return true; }
    if (m.type === 'near') return near(m.at, m.big);
    if (m.type === 'where') return where(m.at);
    if (m.type === 'detail') return detail(m.kind, m.z, m.x, m.y, m.i);
    if (m.type === 'changed') { lists = null; ranges = null; texts.clear(); held = 0; graphs.clear(); return true; }
    if (m.type === 'route') { const p = queue.then(async () => { if (m.roads) await fetchRoads(m.roads, reply); return route(m.from, m.to, m.mode, graph); }); queue = p.catch(() => {}); return p; }
    if (m.type === 'warm') return (await loadWorld()).release;
  };
  go().then(r => postMessage({ id: m.id, ok: true, r }), e => postMessage({ id: m.id, ok: false, error: e.message }));
};

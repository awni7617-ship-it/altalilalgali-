// Turns the raw, very heavy live map tiles into small ones, plus a road
// network for directions and a text index for search. Runs on the phone.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Reader } from 'pbf';
import { encodeTile } from './mvt.js';
import { EXT, fold, groupOf, GROUPS, unitMetres } from './geo.js';
const LIM = 4096;

const open = raw => new VectorTile(new Reader(raw)).layers;
const parse = s => { if (!s) return null; if (typeof s !== 'string') return s; try { return JSON.parse(s); } catch { return null; } };
const flat = f => f.loadGeometry().map(r => { const o = new Array(r.length * 2); for (let i = 0; i < r.length; i++) { o[2 * i] = Math.round(r[i].x); o[2 * i + 1] = Math.round(r[i].y); } return o; });
const plain = s => s && /[<&]/.test(s) ? s.replace(/<\/?[a-z][^>]*>/gi, '').replace(/&(amp|quot|apos|#39);/g, (m, k) => ({ amp: '&', quot: '"' })[k] || "'").trim() : s; // some shops put web page code in their name
const names = p => { const j = parse(p.names); let n = plain(p['@name'] || j?.primary || ''); if (/^[a-z]+_\d+$/i.test(n)) n = ''; const en = plain(j?.common?.en); return en && en !== n ? { n, en } : { n: n || undefined }; };

// ------------------------------------------------------------------- packing
// {key: TypedArray | plain JSON} <-> one ArrayBuffer
const TYPES = { Float64Array, Float32Array, Uint32Array, Int32Array, Uint16Array, Int16Array, Uint8Array };
export function pack(o) {
  const head = {}, parts = []; let off = 0;
  for (const k in o) {
    const v = o[k];
    if (ArrayBuffer.isView(v)) { head[k] = [v.constructor.name, off, v.length]; const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength); parts.push([off, b]); off += (b.length + 7) & ~7; } else head[k] = v;
  }
  const h = new TextEncoder().encode(JSON.stringify(head)), start = (4 + h.length + 7) & ~7;
  const out = new Uint8Array(start + off);
  new DataView(out.buffer).setUint32(0, h.length, true); out.set(h, 4);
  for (const [p, b] of parts) out.set(b, start + p);
  return out;
}
export function unpack(buf) {
  const u = buf instanceof Uint8Array ? buf.slice().buffer : buf;
  const n = new DataView(u).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(u, 4, n))), start = (4 + n + 7) & ~7;
  for (const k in head) { const v = head[k]; if (Array.isArray(v) && v.length === 3 && TYPES[v[0]]) head[k] = new TYPES[v[0]](u, start + v[1], v[2]); }
  return head;
}

// --------------------------------------------------------------------- roads
const CLS = { motorway: 1, trunk: 2, primary: 3, secondary: 4, tertiary: 5, residential: 6, unclassified: 6, living_street: 6, unknown: 6, service: 7, track: 8, pedestrian: 9, footway: 10, path: 10, cycleway: 10, bridleway: 10, steps: 11 };
const KPH = [0, 105, 85, 60, 50, 45, 32, 16, 15];
const hash = id => parseInt(id.slice(0, 8) + id.slice(9, 13), 16); // 48 bits of the UUID

const CARISH = new Set(['vehicle', 'motor_vehicle', 'car']);
function covers(rule, lo, hi) { // does a partial rule apply to this stretch?
  const b = rule.between; if (!b) return true;
  const mid = (lo + hi) / 2; return mid >= (b[0] ?? 0) && mid <= (b[1] ?? 1);
}
// -> bit flags: 1 drive forward, 2 drive back, 4 walk, 8 only for access
export function access(cls, rules, lo, hi) {
  let f = cls <= 8 && cls !== 0, b = f, w = cls !== 1, dest = false;
  for (const r of rules || []) {
    if (!covers(r, lo, hi)) continue;
    const q = r.when || {}, ok = r.access_type !== 'denied';
    if (q.during || q.vehicle) continue;
    if (ok && q.recognized) continue; // private / permit holders only
    const modes = q.mode, forCar = !modes || modes.some(m => CARISH.has(m)), forFoot = modes ? modes.includes('foot') : !q.heading;
    if (ok && q.using) { if (forCar && !(q.using.every(u => u === 'as_customer' || u === 'at_destination' || u === 'to_deliver'))) continue; dest = true; }
    if (forCar) { if (q.heading !== 'backward') f = ok; if (q.heading !== 'forward') b = ok; if (ok && modes === undefined && r.access_type === 'designated') f = b = true; }
    if (forFoot) w = ok;
  }
  return (f ? 1 : 0) | (b ? 2 : 0) | (w ? 4 : 0) | (dest ? 8 : 0);
}
function speed(cls, link, rules, lo, hi) {
  for (const r of rules || []) if (covers(r, lo, hi) && !r.when && r.max_speed) return Math.min(250, Math.round(r.max_speed.value * (r.max_speed.unit === 'mph' ? 1.609 : 1)));
  return link ? Math.min(50, KPH[cls] || 16) : KPH[cls] || 16;
}

// strict clip of a flat line to the tile square; returns [{p:[..], a:side, b:side}]
// side: 0 = not on an edge, 1 W, 2 E, 3 N, 4 S
function clipLine(l) {
  const out = []; let cur = null;
  const inside = (x, y) => x >= 0 && x <= LIM && y >= 0 && y <= LIM;
  for (let i = 0; i + 3 < l.length; i += 2) {
    const x0 = l[i], y0 = l[i + 1], x1 = l[i + 2], y1 = l[i + 3], dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1, s0 = 0, s1 = 0, ok = true;
    for (const [p, q, s] of [[-dx, x0, 1], [dx, LIM - x0, 2], [-dy, y0, 3], [dy, LIM - y0, 4]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } } else {
        const r = q / p;
        if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) { t0 = r; s0 = s; } } else { if (r < t0) { ok = false; break; } if (r < t1) { t1 = r; s1 = s; } }
      }
    }
    if (!ok || (t0 === t1 && (dx || dy))) { if (cur) { out.push(cur); cur = null; } continue; }
    if (!cur) cur = { p: [Math.round(x0 + t0 * dx), Math.round(y0 + t0 * dy)], a: t0 > 0 ? s0 : 0, b: 0 };
    cur.p.push(Math.round(x0 + t1 * dx), Math.round(y0 + t1 * dy));
    if (t1 < 1) { cur.b = s1; out.push(cur); cur = null; } else if (!inside(x1, y1)) { cur.b = s1; out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}

export function trimRoads(raw, ty) {
  const L = open(raw), seg = L.segment, con = L.connector;
  const um = unitMetres(ty);
  const conAt = new Map();
  if (con) for (let i = 0; i < con.length; i++) { const f = con.feature(i), g = f.loadGeometry()[0][0]; conAt.set(hash(f.properties.id), [Math.round(g.x), Math.round(g.y)]); }

  const roads = new Map(), rail = [], ferry = [], strings = [''], sIdx = new Map([['', 0]]), streets = new Map();
  const str = s => { let i = sIdx.get(s); if (i === undefined) { i = strings.length; strings.push(s); sIdx.set(s, i); } return i; };
  // graph
  const nId = [], nX = [], nY = [], nK = [], nMap = new Map();
  const eA = [], eB = [], eLen = [], eSeg = [], eCls = [], eFl = [], eKph = [], eNm = [], eP = [], eN = [], pts = [], rest = [];
  const node = (id, x, y, kind) => {
    if (kind === 0) { const k = nMap.get(id); if (k !== undefined) return k; nMap.set(id, nId.length); }
    nId.push(id); nX.push(x); nY.push(y); nK.push(kind); return nId.length - 1;
  };
  // big roads, kept for the zoomed-out view
  const mC = [], mN = [], mP = [], mL = [];

  for (let i = 0; seg && i < seg.length; i++) {
    const f = seg.feature(i), p = f.properties;
    if (f.type !== 2) continue;
    const parts = flat(f);
    if (p.subtype === 'rail') { rail.push({ type: 2, geom: parts, tags: { s: /subway|light_rail/.test(p.class) ? 1 : 0 } }); continue; }
    if (p.subtype === 'water') { ferry.push({ type: 2, geom: parts, tags: { ...names(p) } }); continue; }
    if (p.subtype !== 'road') continue;
    const c = CLS[p.class] || 6, link = p.subclass === 'link';
    const nm = names(p), ref = (parse(p.routes) || []).map(r => r.ref).find(Boolean) || '';
    const rulesA = parse(p.access_restrictions), rulesS = parse(p.speed_limits), flags = parse(p.road_flags) || [];
    const has = v => flags.some(r => r.values?.includes(v) && (!r.between || (r.between[1] ?? 1) - (r.between[0] ?? 0) > .5));
    const whole = access(c, rulesA, 0, 1), ow = (whole & 3) === 1 ? 1 : (whole & 3) === 2 ? 2 : 0;
    const tags = { c, l: link ? 1 : undefined, ...nm, ref: c <= 5 ? ref : undefined, o: ow && c <= 7 ? ow : undefined, b: has('is_bridge') ? 1 : undefined, t: has('is_tunnel') ? 1 : undefined };
    const key = JSON.stringify(tags), e = roads.get(key);
    if (e) e.geom.push(...parts); else roads.set(key, { type: 2, geom: parts.slice(), tags });
    const label = str([nm.n || '', nm.en || '', ref].join('\t'));
    if (nm.n && !streets.has(nm.n)) { const g = parts[0], m = (g.length >> 2) << 1; streets.set(nm.n, [nm.en || '', Math.max(0, Math.min(LIM, g[m])), Math.max(0, Math.min(LIM, g[m + 1])), c]); }
    if (c <= 5) for (const g of parts) { mC.push(c | (link ? 16 : 0)); mN.push(label); mL.push(g.length / 2); for (const v of g) mP.push(v); }

    // --- road network
    const sid = hash(p.id), cons = (parse(p.connectors) || []).map(k => ({ id: hash(k.connector_id), at: k.at }));
    const loop = cons.length > 2 && cons[0].id === cons[cons.length - 1].id && ow && c <= 7;
    for (const t of parse(p.prohibited_transitions) || []) {
      const s = t.sequence; if (!s || s.length !== 1 || t.when?.during || t.when?.vehicle || t.when?.using || t.when?.recognized) continue;
      if (t.when?.mode && !t.when.mode.some(m => CARISH.has(m))) continue;
      rest.push([sid, t.when?.heading === 'backward' ? 1 : 0, hash(s[0].connector_id), hash(s[0].segment_id), t.final_heading === 'backward' ? 1 : 0]);
    }
    for (const g of parts) for (const cl of clipLine(g)) {
      const q = cl.p, n = q.length / 2; if (n < 2) continue;
      // find junctions along this stretch
      const cuts = [];
      for (let k = 0; k < cons.length; k++) {
        const pos = conAt.get(cons[k].id); if (!pos) continue;
        const [cx, cy] = pos; if (cx < -2 || cy < -2 || cx > LIM + 2 || cy > LIM + 2) continue;
        let best = 1e9, bi = 0, bt = 0;
        const first = k === 0, last = k === cons.length - 1;
        for (let j = 0; j < n - 1; j++) {
          const x0 = q[2 * j], y0 = q[2 * j + 1], dx = q[2 * j + 2] - x0, dy = q[2 * j + 3] - y0, l2 = dx * dx + dy * dy;
          let t = l2 ? ((cx - x0) * dx + (cy - y0) * dy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(x0 + t * dx - cx, y0 + t * dy - cy);
          if (d < best - 1e-6 || (last && !first && d <= best + 1e-6)) { best = d; bi = j; bt = t; }
        }
        if (best <= 6) cuts.push({ i: bi, t: bt, s: bi + bt, id: cons[k].id, x: cx, y: cy, k });
      }
      cuts.sort((a, b) => a.s - b.s || a.k - b.k);
      const ends = cuts.slice();
      if (!ends.length || ends[0].s > 1e-6) ends.unshift({ i: 0, t: 0, s: 0, id: cl.a ? sid : -1, x: q[0], y: q[1], side: cl.a || 5, k: ends.length ? ends[0].k - 1 : 0 });
      if (ends[ends.length - 1].s < n - 1 - 1e-6 || ends.length === 1) ends.push({ i: n - 2, t: 1, s: n - 1, id: cl.b ? sid : -1, x: q[2 * n - 2], y: q[2 * n - 1], side: cl.b || 5, k: ends[ends.length - 1].k + 1 });
      for (let j = 0; j + 1 < ends.length; j++) {
        const A = ends[j], B = ends[j + 1]; if (B.s - A.s < 1e-6) continue;
        const start = pts.length / 2, line = [A.x, A.y];
        for (let v = Math.floor(A.s + 1e-6) + 1; v < B.s - 1e-6; v++) line.push(q[2 * v], q[2 * v + 1]);
        line.push(B.x, B.y);
        let len = 0; for (let v = 2; v < line.length; v += 2) len += Math.hypot(line[v] - line[v - 2], line[v + 1] - line[v - 1]);
        const lo = cons[A.k]?.at ?? 0, hi = cons[B.k]?.at ?? 1;
        const fl = access(c, rulesA, lo, hi) | (loop ? 16 : 0) | (link ? 32 : 0);
        if (!(fl & 7)) continue;
        for (let v = 0; v < line.length; v++) pts.push(v < 2 ? line[v] : line[v] - line[v - 2]); // stored as steps, unzips smaller
        eA.push(node(A.id, A.x, A.y, A.side || 0)); eB.push(node(B.id, B.x, B.y, B.side || 0));
        eLen.push(len * um); eSeg.push(sid); eCls.push(c); eFl.push(fl); eKph.push(speed(c, link, rulesS, lo, hi)); eNm.push(label); eP.push(start); eN.push(line.length / 2);
      }
    }
  }
  const tile = encodeTile({ ferry, rail, road: [...roads.values()].sort((a, b) => b.tags.c - a.tags.c) });
  const graph = pack({ v: 1, id: Float64Array.from(nId), x: Int16Array.from(nX), y: Int16Array.from(nY), k: Uint8Array.from(nK),
    a: Uint32Array.from(eA), b: Uint32Array.from(eB), len: Float32Array.from(eLen), seg: Float64Array.from(eSeg), cls: Uint8Array.from(eCls), fl: Uint8Array.from(eFl), kph: Uint8Array.from(eKph), nm: Uint32Array.from(eNm), ps: Uint32Array.from(eP), pn: Uint32Array.from(eN), pts: Int16Array.from(pts), rest, strings });
  const major = pack({ c: Uint8Array.from(mC), n: Uint32Array.from(mN), l: Uint32Array.from(mL), p: Int16Array.from(mP), strings: mC.length ? strings : [] });
  const text = [...streets].map(([n, [en, x, y, c]]) => [fold(en ? n + ' / ' + en : n), n, en, 'street', x, y, c].join('\t')).join('\n');
  return { tile, graph, major, text };
}

// ----------------------------------------------------------------- buildings
// Buildings of the same height share one feature. h: height in metres, b: where a part starts,
// k: 1 = drawn flat only (its parts stand in for it in 3D), 2 = part, drawn in 3D only.
export function trimBuildings(raw) {
  const L = open(raw), l = L.building, q = L.building_part, by = new Map(), whole = new Set(); const num = v => +v > 0 ? +v : 0, step = v => v < 100 ? Math.round(v / 3) * 3 : Math.round(v / 10) * 10;
  const put = (f, h, b, k) => { const id = h + '/' + b + '/' + k; let m = by.get(id); if (!m) by.set(id, m = { type: 3, geom: [], tags: { ...(h && { h }), ...(b && { b }), ...(k && { k }) } }); m.geom.push(...flat(f)); };
  const tall = p => step(num(p.height) || num(p.num_floors) * 3.3);
  for (let i = 0; q && i < q.length; i++) { const f = q.feature(i), p = f.properties; if (f.type !== 3 || p.is_underground) continue; const h = tall(p), b = step(num(p.min_height)); if (h <= b) continue; whole.add(p.building_id); put(f, h, b, 2); }
  for (let i = 0; l && i < l.length; i++) { const f = l.feature(i), p = f.properties; if (f.type === 3 && !p.is_underground) put(f, tall(p), 0, whole.has(p.id) ? 1 : 0); }
  return by.size ? encodeTile({ building: [...by.values()] }) : null;
}

// -------------------------------------------------------------------- places
// The live data files many small clinics under "hospital". When it matters most
// that is dangerous, so a hospital must also call itself one.
const HOSPITAL = /hospi|h[oô]pital|ospedal|krankenhaus|klinikum|infirmary|medical (city|cent)|emergency|ziekenhuis|sjukhus|sygehus|sykehus|sairaala|k[oó]rh[aá]z|nemocnic|szpital|spital|hastane|bolnic|rumah sakit|bệnh viện|مستشف|المدينة الطبية|طوارئ|بیمارستان|ہسپتال|בית.?חולים|больниц|лікарн|болниц|νοσοκομ|अस्पताल|হাসপাতাল|โรงพยาบาล|병원|医院|醫院|病院/i;
const realGroup = (g, nm) => g === 'hospital' && !HOSPITAL.test(nm.n + ' ' + (nm.en || '')) ? 'clinic' : g;
const clean = s => String(s || '').replace(/[\t\n\r]+/g, ' ').trim();
export function trimPlaces(raw) {
  const l = open(raw).place, rows = [];
  for (let i = 0; l && i < l.length; i++) {
    const f = l.feature(i), p = f.properties;
    if ((p.confidence ?? 1) < .5 || p.operating_status === 'permanently_closed') continue;
    const g = f.loadGeometry()[0][0]; if (g.x < 0 || g.y < 0 || g.x >= EXT || g.y >= EXT) continue;
    const nm = names(p); if (!nm.n) continue;
    const tax = parse(p.taxonomy), h = tax?.hierarchy || [], cat = h.length ? h.join('>') : p.basic_category || '';
    const ad = parse(p.addresses)?.[0], group = realGroup(groupOf(cat), nm);
    rows.push({ nm, group, x: Math.round(g.x), y: Math.round(g.y), conf: p.confidence ?? .6, cat: clean((h[h.length - 1] || p.basic_category || '').replace(/_/g, ' ')),
      addr: clean([ad?.freeform, ad?.locality].filter(Boolean).join(', ')), tel: clean(parse(p.phones)?.[0]) });
  }
  return placeRows(rows);
}
function placeRows(rows) {
  rows.sort((a, b) => GROUPS[a.group][3] - GROUPS[b.group][3] || b.conf - a.conf);
  const poi = rows.map((r, i) => ({ type: 1, geom: [[r.x, r.y]], tags: { ...r.nm, g: r.group, r: GROUPS[r.group][3], i } }));
  const text = rows.map(r => [fold(r.nm.en ? r.nm.n + ' / ' + r.nm.en : r.nm.n), clean(r.nm.n), clean(r.nm.en), r.group, r.x, r.y, r.cat, r.addr, r.tel].join('\t')).join('\n');
  return { tile: poi.length ? encodeTile({ poi }) : null, text };
}

// ----------------------------------------------------------------- addresses
export function trimAddresses(raw) {
  const l = open(raw).address, by = new Map();
  for (let i = 0; l && i < l.length; i++) {
    const f = l.feature(i), p = f.properties; if (!p.number || !p.street) continue;
    const g = f.loadGeometry()[0][0]; if (g.x < 0 || g.y < 0 || g.x >= EXT || g.y >= EXT) continue;
    const k = clean(p.street); let e = by.get(k); if (!e) by.set(k, e = [new Set(), []]);
    const n = clean(p.number).replace(/[,;]/g, ' '); if (e[0].has(n)) continue; e[0].add(n); e[1].push(`${n},${Math.round(g.x)},${Math.round(g.y)}`);
  }
  return [...by].map(([s, [, a]]) => fold(s) + '\t' + s + '\t' + a.join(';')).join('\n');
}

// -------------------------------------------------- land, water, small amenities
const GREEN = { park: 1, garden: 1, village_green: 1, dog_park: 1, playground: 1, recreation_ground: 1, golf_course: 1, nature_reserve: 2, national_park: 2, protected: 2, forest: 2, wood: 2, orchard: 3, vineyard: 3, farmland: 3, farm: 3, allotments: 3, meadow: 3, grass: 3, grassland: 3, scrub: 4, shrub: 4, heath: 4, wetland: 5, mangrove: 5, sand: 6, beach: 6, dune: 6, desert: 6, bare_rock: 7, scree: 7, glacier: 8 };
const USE = { residential: 10, commercial: 11, retail: 11, industrial: 12, railway: 12, port: 12, military: 13, hospital: 14, clinic: 14, school: 15, university: 15, college: 15, kindergarten: 15, cemetery: 16, grave_yard: 16, pitch: 17, stadium: 17, track: 17, airport: 18, aerodrome: 18, runway: 19, taxiway: 19, apron: 18, pedestrian: 20, pier: 20, plaza: 20 };
const COVER = { forest: 2, shrub: 4, grass: 3, wetland: 5, mangrove: 5, barren: 6, snow: 8 };
const INFRA = { drinking_water: 'water', water_point: 'water', toilets: 'toilets', bus_stop: 'bus', bus_station: 'bus', railway_station: 'transit', subway_station: 'transit', railway_halt: 'transit', ferry_terminal: 'transit', atm: 'money', charging_station: 'charging', camp_site: 'camp', viewpoint: 'sight', fuel: 'fuel' };
function area(r) { let a = 0; for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return a / 2; }

export function trimBase(raw) {
  const L = open(raw), cover = new Map(), use = new Map(), wat = { type: 3, geom: [], tags: {} }, stream = new Map(), wl = [], rows = [], runway = [];
  const put = (m, k, g) => { const e = m.get(k); if (e) e.geom.push(...g); else m.set(k, { type: 3, geom: g.slice(), tags: { k } }); };
  const each = (n, fn) => { const l = L[n]; for (let i = 0; l && i < l.length; i++) fn(l.feature(i)); };
  each('land_cover', f => { const k = COVER[f.properties.subtype]; if (k && f.type === 3) put(cover, k, flat(f)); });
  each('land', f => { const p = f.properties, k = GREEN[p.class] || GREEN[p.subtype]; if (k && f.type === 3) put(use, k, flat(f)); });
  each('land_use', f => { const p = f.properties, k = GREEN[p.class] || USE[p.class] || USE[p.subtype]; if (!k) return;
    if (f.type === 3) put(use, k, flat(f)); else if (f.type === 2 && k === 19) runway.push({ type: 2, geom: flat(f), tags: { k } });
    if (f.type === 3 && k <= 2 && p['@name']) { const r = flat(f)[0], a = Math.abs(area(r)); if (a > 4000) { let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; } x = Math.round(x / r.length * 2); y = Math.round(y / r.length * 2); if (x >= 0 && y >= 0 && x < EXT && y < EXT) wl.push({ type: 1, geom: [[x, y]], tags: { ...names(p), k: 2, a: Math.min(9, Math.round(Math.log2(a / 4000))) } }); } } });
  each('water', f => { const p = f.properties;
    if (f.type === 3) { if (p.class === 'swimming_pool' && Math.abs(area(flat(f)[0])) < 60) return; const g = flat(f); wat.geom.push(...g);
      const a = Math.abs(area(g[0])); if (p['@name'] && a > 6000) { let x = 0, y = 0; const r = g[0]; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; } x = Math.round(x / r.length * 2); y = Math.round(y / r.length * 2); if (x >= 0 && y >= 0 && x < EXT && y < EXT) wl.push({ type: 1, geom: [[x, y]], tags: { ...names(p), k: 1, a: Math.min(9, Math.round(Math.log2(a / 4000))) } }); } } else if (f.type === 2) {
      const tags = { r: /river|canal/.test(p.subtype) ? 1 : 0, ...names(p) }, k = JSON.stringify(tags), e = stream.get(k), g = flat(f); if (e) e.geom.push(...g); else stream.set(k, { type: 2, geom: g, tags }); } });
  each('infrastructure', f => { const p = f.properties, k = INFRA[p.class];
    if (!k) { if (USE[p.class] >= 18) { if (f.type === 3) put(use, USE[p.class], flat(f)); else if (f.type === 2) runway.push({ type: 2, geom: flat(f), tags: { k: 19 } }); } return; }
    const r = flat(f)[0]; if (r[0] < 0 || r[1] < 0 || r[0] >= EXT || r[1] >= EXT) return;
    const nm = names(p); rows.push({ nm: nm.n ? nm : { n: GROUPS[k][0] }, group: k, x: r[0], y: r[1], conf: 1, cat: p.class.replace(/_/g, ' '), addr: '', tel: '' }); });
  const order = [...use.values()].sort((a, b) => ord(a.tags.k) - ord(b.tags.k));
  const S = EXT, bg = [{ type: 3, geom: [[-1, -1, S + 1, -1, S + 1, S + 1, -1, S + 1, -1, -1]], tags: {} }];
  const { tile: _, text } = placeRows(rows);
  const amen = rows.map((r, i) => ({ type: 1, geom: [[r.x, r.y]], tags: { ...r.nm, g: r.group, r: GROUPS[r.group][3], i } }));
  // kept for the zoomed-out view: only shapes that would still be visible
  const big = g => { const o = []; let keep = false; for (const r of g) { const a = area(r); if (a > 0) keep = a > 9000; if (keep && Math.abs(a) > 9000) o.push(simplify(r, 8)); } return o.filter(r => r.length >= 8); };
  const over = { water: big(wat.geom), green: {} };
  for (const e of [...cover.values()].filter(e => e.tags.k === 2 || e.tags.k === 6).concat(order)) { if (e.tags.k > 6) continue; const g = big(e.geom); if (g.length) (over.green[e.tags.k] ??= []).push(...g); }
  over.river = [...stream.values()].filter(s => s.tags.r).flatMap(s => s.geom.map(g => simplify(g, 8)));
  return { tile: encodeTile({ bg, cover: [...cover.values()], use: order, water: wat.geom.length ? [wat] : [], runway, stream: [...stream.values()], label: wl, amenity: amen }), over: new TextEncoder().encode(JSON.stringify(over)), text };
}
const ord = k => k === 10 ? 0 : k >= 11 && k <= 13 ? 1 : k <= 8 ? 2 : 3;

export function simplify(p, tol) { // Douglas-Peucker on a flat line
  const n = p.length / 2; if (n < 3) return p;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1; const st = [[0, n - 1]], t2 = tol * tol;
  while (st.length) {
    const [a, b] = st.pop(); let m = 0, mi = -1; const ax = p[2 * a], ay = p[2 * a + 1], dx = p[2 * b] - ax, dy = p[2 * b + 1] - ay, l = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) { let ex = p[2 * i] - ax, ey = p[2 * i + 1] - ay; if (l) { let t = (ex * dx + ey * dy) / l; t = t < 0 ? 0 : t > 1 ? 1 : t; ex -= t * dx; ey -= t * dy; } const d = ex * ex + ey * ey; if (d > m) { m = d; mi = i; } }
    if (m > t2) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  const o = []; for (let i = 0; i < n; i++) if (keep[i]) o.push(p[2 * i], p[2 * i + 1]); return o;
}

// ----------------------------------------------------------- zoomed-out tiles
// Combine saved street tiles into one z10 or z12 tile. `get(kind,z,x,y)` reads
// a stored (already unzipped) record or null.
export async function overview(z, x, y, get) {
  const out = { bg: [], green: [], water: [], river: [], road: [] }, roads = new Map(), greens = {};
  const wat = { type: 3, geom: [], tags: {} }, riv = { type: 2, geom: [], tags: {} };
  { // z13 land and water
    const s = 13 - z, n = 1 << s; let any = false;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const b = await get('o', 13, x * n + i, y * n + j); if (!b) continue; any = true;
      const o = JSON.parse(new TextDecoder().decode(b)), tol = z === 10 ? 2 : 1;
      const T = r => { const q = new Array(r.length); for (let k = 0; k < r.length; k += 2) { q[k] = Math.round((r[k] + i * EXT) / n); q[k + 1] = Math.round((r[k + 1] + j * EXT) / n); } return tol > 1 ? simplify(q, tol) : q; };
      const u = EXT / n; out.bg.push({ type: 3, geom: [[i * u - 1, j * u - 1, (i + 1) * u + 1, j * u - 1, (i + 1) * u + 1, (j + 1) * u + 1, i * u - 1, (j + 1) * u + 1, i * u - 1, j * u - 1]], tags: {} });
      for (const k in o.green) (greens[k] ??= []).push(...o.green[k].map(T).filter(r => r.length >= 8));
      wat.geom.push(...o.water.map(T).filter(r => r.length >= 8)); riv.geom.push(...o.river.map(T));
    }
    if (!any) return null;
  }
  const s = 14 - z, n = 1 << s, maxC = z === 10 ? 4 : 5, tol = z === 10 ? 3 : 2;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const b = await get('m', 14, x * n + i, y * n + j); if (!b) continue; const m = unpack(b);
    for (let k = 0, o = 0; k < m.c.length; o += m.l[k] * 2, k++) {
      const c = m.c[k] & 15; if (c > maxC) continue;
      const q = []; for (let v = 0; v < m.l[k]; v++) { const X = Math.round((m.p[o + 2 * v] + i * EXT) / n), Y = Math.round((m.p[o + 2 * v + 1] + j * EXT) / n), e = q.length; if (!e || q[e - 2] !== X || q[e - 1] !== Y) q.push(X, Y); }
      if (q.length < 4) continue;
      const [nm, en, ref] = (m.strings[m.n[k]] || '').split('\t'), tags = { c, l: m.c[k] & 16 ? 1 : undefined, ref: ref || undefined, n: z === 12 ? nm || undefined : undefined, en: z === 12 ? en || undefined : undefined };
      const key = JSON.stringify(tags), e = roads.get(key), g = simplify(q, tol); if (e) e.geom.push(g); else roads.set(key, { type: 2, geom: [g], tags });
    }
  }
  out.green = Object.entries(greens).map(([k, geom]) => ({ type: 3, geom, tags: { k: +k } }));
  out.water = wat.geom.length ? [wat] : []; out.river = riv.geom.length ? [riv] : [];
  out.road = [...roads.values()].sort((a, b) => b.tags.c - a.tags.c);
  return encodeTile(out);
}

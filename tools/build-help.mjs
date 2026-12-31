// Builds public/world/help.bin: every hospital, police and fire station, fuel station, pharmacy, drinking
// water point and public toilet on earth, so that the closest one is known anywhere with no signal at all.
// Usage: node tools/build-help.mjs <dir with ground.tsv, places.tsv and infra.tsv made by world-help.py>
//
// The file: "NBH1", number of squares, then per square (zoom 8) its key x*256+y, offset and length; then the squares.
// A square, unpacked: how many of each kind (8 numbers), all x, all y (16384 steps across the square), then the names.
import fs from 'fs'; import zlib from 'zlib'; import { fold, dist, lon2x, lat2y } from '../src/geo.js'; import { isHospital, kindOf } from '../src/kinds.js';
const D = process.argv[2], Z = 8, GRAIN = 16384, KINDS = ['mapped hospital', 'listed hospital', 'police', 'fire', 'fuel', 'pharmacy', 'water', 'toilets'];
const read = (f, each) => { for (const l of fs.readFileSync(`${D}/${f}`, 'utf8').split('\n')) if (l) each(l.split('\t')); }, clean = s => (s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 90), latin = s => /[a-z]/i.test(s) && !/[^\u0000-\u024f\u1e00-\u1eff\u2010-\u2027]/.test(s);
const all = KINDS.map(() => []);
// what is already kept, to find it again by position
class Near { m = new Map(); k(x, y) { return Math.floor(x * 100) * 40000 + Math.floor(y * 100); } add(r, e = 0) { for (let i = Math.floor((r.x - e) * 100); i <= Math.floor((r.x + e) * 100); i++) for (let j = Math.floor((r.y - e) * 100); j <= Math.floor((r.y + e) * 100); j++) { const k = i * 40000 + j, l = this.m.get(k); l ? l.push(r) : this.m.set(k, [r]); } }
  *at(x, y) { const i = Math.floor(x * 100), j = Math.floor(y * 100); for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) yield* this.m.get((i + a) * 40000 + j + b) || []; } }
const outside = (g, x, y) => { const k = Math.cos(y * Math.PI / 180), dx = Math.max(0, Math.abs(x - g.x) - g.w / 2) * k, dy = Math.max(0, Math.abs(y - g.y) - g.h / 2); return Math.hypot(dx, dy) * 111320; }; // metres outside a mapped ground

const listed = [], rest = [[], [], [], []]; let seen = 0;
const NOPOLICE = /credit union|association|benevolent|museum|academy|suppl(y|ies)|foundation|federation|\bclub\b|golf|retired|\bunion\b|memorial|equipment|extinguisher|alarm|sprinkler|protection (co|inc|ltd|llc|service)|security (co|ltd|llc|service)/i, NOFUEL = /heating oil|heiz[oö]l|propane|lubricant|corporate|headquarter|head office|\bsmog\b|car ?wash only|refinery|terminal$|\batm\b|bitcoin|charging station|charge ?point|mercedes[- ]benz|dealer network|service mercedes|aquarium|water tank|septic/i, SAYFUEL = /mercedes|\bbmw\b|toyota|hyundai|nissan|\bhonda\b|\bford\b|volkswagen|\bkia\b|suzuki|yamaha|car ?wash|\bwash$|\bauto ?(repair|parts|spare)|car (service|repair|care)|tyre|\btires?\b|\bhotel|restaurant|\bbank\b|\bsalon\b|\bschool\b/i;
const FUEL = /fuel|petrol|\bgas\b|benz|bensin|essence|carbur|station|estaci[oó]n|tank|diesel|азс|агзс|бензин|заправ|محط|وقود|بنزين|بترول|gasolin|posto|combust|spbu|pertamina|xăng|ปั๊ม|ปั้ม|น้ำมัน|ปตท|加油|中油|주유|칼텍스|에너지|油|\bSS\b|पेट्रोल|pump|filling|petro|shell|esso|mobil|chevron|texaco|exxon|\bbp\b|aral|repsol|total|pemex|citgo|\b76\b|husky|cenex|sinclair|sunoco|valero|circle k|caltex|petron|orlen|lukoil|opet|adnoc|enoc|eppco|sasco|الدريس|ساسكو/i;
const OIL = /fuel|petrol|\bgas\b|bensin|essence|carbur|estaci[oó]n|diesel|азс|агзс|бензин|заправ|محط|وقود|بنزين|بترول|gasolin|posto|combust|spbu|pertamina|xăng|ปั๊ม|ปั้ม|น้ำมัน|ปตท|加油|中油|주유|칼텍스|에너지|油|\bSS\b|पेट्रोल|pump|filling|petro|shell|esso|mobil|chevron|texaco|exxon|\bbp\b|aral|repsol|\btotal|agip|\beni\b|gulf|\bgas\+|canadian tire gas|jet\b|\bq8\b|\bomv\b|\bmol\b|avia\b|engen|sasol|puma|ampol|agrola|coop pronto|phillips 66|conoco|marathon|speedway|murphy|casey|wawa|sheetz|racetrac|현대오일|oilbank|هيونداي|pemex|citgo|\b76\b|husky|cenex|sinclair|sunoco|valero|circle k|caltex|petron|orlen|lukoil|opet|adnoc|enoc|eppco|sasco|الدريس|ساسكو/i;
read('places.tsv', ([n0, en0, cat, x, y, c, tel, cc]) => {
  seen++; const n = clean(n0), en = clean(en0), at = [+x, +y], conf = +c; if (!n || conf < .6 || /ambulance/.test(cat)) return; const g = kindOf(cat, n, en, at), r = { n, en: en === n ? '' : en, x: at[0], y: at[1], conf, cc, tel: tel.replace(/[^+\d]/g, '') };
  if (g === 'hospital') listed.push(r); else if (g === 'police' && !NOPOLICE.test(n)) rest[/fire_station/.test(cat) ? 1 : 0].push(r); else if (g === 'fuel' && !NOFUEL.test(n) && (SAYFUEL.test(n) ? OIL.test(n) : conf >= .77 || FUEL.test(n))) rest[2].push(r); else if (g === 'pharmacy') rest[3].push(r);
});
listed.sort((a, b) => b.conf - a.conf); const LN = new Near(); for (const r of listed) LN.add(r);

// 1. grounds that people have mapped as a hospital: these are certain
const G = []; read('ground.tsv', ([n, en, x, y, w, h]) => { const r = { n: clean(n), en: clean(en), x: +x, y: +y, w: +w, h: +h }; r.size = r.w * r.h; if (r.en === r.n) r.en = ''; if (r.n && !/hospi|clinic|klinik/i.test(r.n) && /^(block|building|ward|parking|car park|entrance|gate|wing|annex|bloque|pabell|pavilion|bâtiment|haus|gebäude|geb\.?)\b/i.test(r.n)) r.n = ''; G.push(r); });
const vet = n => /veterin|\bvets?\b|animal|tierklinik|tierarzt|ветерин|بيطر|สัตว์|動物|动物|宠物|동물|\(fmr\)|\bformer\b|ehemalig|abandoned|disused|\bruins?\b/i.test(n);
G.sort((a, b) => !!b.n - !!a.n || b.size - a.size); const GN = new Near();
for (const g of G) {
  if (vet(g.n + ' ' + g.en) || g.w > .08 || g.h > .08) continue; let same = false; const f = fold(g.n);
  for (const o of GN.at(g.x, g.y)) { const d = outside(o, g.x, g.y); if (d < (g.n ? 40 : 250) || (g.n && d < 900 && fold(o.n) === f)) { same = true; if (!o.en && g.en && fold(o.n) === f) o.en = g.en; break; } } if (same) continue;
  // its name in Latin letters and its phone number, from the listing on the same ground
  const words = s => new Set(fold(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3 && !/^(hospi|mustashfa|clini|klini|center|centre|medical|مستشف|general|centr|kranken)/.test(w))), mine = words(g.n + ' ' + g.en); let best = null, tel = '';
  for (const r of LN.at(g.x, g.y)) { const d = outside(g, r.x, r.y); if (d > 60) continue; const w = words(r.n + ' ' + r.en), alike = [...w].some(v => mine.has(v)); if (!tel && r.tel && (alike || !g.n)) tel = r.tel; if (!best && (alike || !g.n || !latin(g.n))) best = r; }
  if (!g.n) { if (best) { g.n = best.n; g.en = best.en; } else if (g.size < 2.5e-7) continue; } // a small nameless building is not worth sending anyone to
  else if (!g.en && !latin(g.n)) for (const r of LN.at(g.x, g.y)) { const l = latin(r.n) ? r.n : latin(r.en) && r.en ? r.en : ''; if (l && r.conf >= .7 && outside(g, r.x, r.y) < 60 && isHospital(l) && l.length < 60) { g.en = l; break; } }
  g.tel = tel; GN.add(g, Math.max(g.w, g.h) / 2); all[0].push(g);
}
// 2. what is only listed as one, and is not on such a ground
const thin = (rows, reach, mine) => { const N = new Near(), o = []; rows.sort((a, b) => b.conf - a.conf); for (const r of rows) { const f = r.n && fold(r.n); let dup = false; for (const q of N.at(r.x, r.y)) { const d = dist([q.x, q.y], [r.x, r.y]); if (d < reach || (f && d < mine && q.f === f)) { dup = true; break; } } if (dup) continue; r.f = f; N.add(r); o.push(r); } return o; };
// In these countries nearly every hospital is mapped, so a listing in between is an office, a branch or a mistake: only believed where nothing is mapped for miles around
const MAPPED = new Set('US GB DE FR IT ES PL RU UA BY AU NZ IE ZA CH BE NL LU DK SE NO FI IS EE LV LT CZ SK HU RO BG GR PT HR SI RS TW MY TR CL IR VN'.split(' ')), lonely = r => { const k = Math.cos(r.y * Math.PI / 180); for (let i = Math.floor((r.x - .11 / k) * 10); i <= (r.x + .11 / k) * 10; i++) for (let j = Math.floor((r.y - .11) * 10); j <= (r.y + .11) * 10; j++) for (const g of wide.get(i + ',' + j) || []) if (dist([g.x, g.y], [r.x, r.y]) < 12000) return false; return true; };
// A hospital that answers the phone in another country is not where the listing puts it
const DIAL = Object.fromEntries('SA966 AE971 EG20 PK92 IN91 BD880 ID62 TH66 PH63 NG234 BR55 MX52 CO57 AR54 JP81 KR82 CN86 IQ964 JO962 KW965 QA974 BH973 OM968 YE967 LB961 SY963 PS970 IL972 MA212 DZ213 TN216 LY218 SD249 ET251 KE254 TZ255 UG256 RW250 GH233 CI225 SN221 CM237 CD243 AO244 MZ258 ZM260 ZW263 LK94 NP977 MM95 KH855 LA856 HK852 SG65 PE51 EC593 VE58 BO591 PY595 UY598 CR506 PA507 GT502 HN504 SV503 NI505 AZ994 GE995 AM374 UZ998 KG996 TJ992 AF93 MN976 FJ679'.split(' ').map(v => [v.slice(0, 2), v.slice(2)])), abroad = r => DIAL[r.cc] && /^\+\d{8}/.test(r.tel) && !r.tel.startsWith('+' + DIAL[r.cc]) && !/^\+(800|1800)/.test(r.tel);
// One name in two countries, and only the other one answers a phone of its own country: then this one was put in the wrong place
const twins = new Map(); for (const r of listed) { const f = fold(r.n); twins.set(f, [...(twins.get(f) || []), r]); }
const misplaced = r => { const f = fold(r.n), l = twins.get(f); return !r.tel && l.length === 2 && f.includes(' ') && l.some(o => o !== r && o.cc !== r.cc && o.tel && !abroad(o)); };
const wide = new Map(); for (const g of all[0]) { const k = Math.floor(g.x * 10) + ',' + Math.floor(g.y * 10), l = wide.get(k); l ? l.push(g) : wide.set(k, [g]); }
all[1] = thin(listed.filter(r => r.conf >= .75 && !abroad(r) && !misplaced(r) && (!MAPPED.has(r.cc) || (r.conf >= .85 && lonely(r))) && ![...GN.at(r.x, r.y)].some(g => outside(g, r.x, r.y) < 250)), 120, 900);
all[2] = thin(rest[0], 60, 500); all[3] = thin(rest[1], 60, 500); all[4] = thin(rest[2], 40, 300); all[5] = thin(rest[3], 35, 300);
const water = [], wc = []; read('infra.tsv', ([c, n, x, y]) => (c === 'toilets' ? wc : water).push({ n: /^(toilets?|wc|restrooms?|public toilets?|toilettes?|toiletten|drinking water|water|trinkwasser|trinkbrunnen|eau potable|agua potable)$/i.test(clean(n)) ? '' : clean(n), en: '', x: +x, y: +y, conf: n ? 1 : .5 })); all[6] = thin(water, 25, 60); all[7] = thin(wc, 25, 60);
for (const k of [2, 3, 4, 5, 6, 7]) for (const r of all[k]) r.tel = '';

// 3. pack it square by square
const cells = new Map(); all.forEach((l, k) => { for (const r of l) { const X = lon2x(r.x, Z), Y = lat2y(r.y, Z), key = Math.floor(X) * 256 + Math.floor(Y); if (!cells.has(key)) cells.set(key, KINDS.map(() => [])); cells.get(key)[k].push({ ...r, X: Math.floor(X % 1 * GRAIN), Y: Math.floor(Y % 1 * GRAIN) }); } });
const keys = [...cells.keys()].sort((a, b) => a - b), parts = [], index = new Uint32Array(keys.length * 3); let off = 0, raw = 0, big = 0;
keys.forEach((key, i) => {
  const c = cells.get(key); for (const l of c) l.sort((a, b) => a.n < b.n ? -1 : a.n > b.n ? 1 : a.X - b.X); const rows = c.flat(), n = rows.length, head = new Uint32Array(KINDS.length), xs = new Uint16Array(n), ys = new Uint16Array(n); c.forEach((l, k) => { head[k] = l.length; });
  let at = 0; for (const l of c) l.forEach((r, j) => { const p = l[j - 1]; xs[at] = p && p.n === r.n ? r.X - p.X : r.X; ys[at++] = r.Y; }); // same name as the one before: only the step in x
  const names = rows.map(r => r.en ? r.n + '\t' + r.en : r.n).join('\n'), tels = [...c[0], ...c[1]].map(r => r.tel).join('\n'), b = Buffer.concat([Buffer.from(head.buffer), Buffer.from(xs.buffer), Buffer.from(ys.buffer), Buffer.from(names + '\n\n' + tels)]), z = zlib.gzipSync(b, { level: 9 });
  index.set([key, off, z.length], i * 3); off += z.length; raw += b.length; big = Math.max(big, b.length); parts.push(z);
});
fs.writeFileSync('public/world/help.bin', Buffer.concat([Buffer.from('NBH1'), Buffer.from(new Uint32Array([keys.length]).buffer), Buffer.from(index.buffer), ...parts]));
console.log(seen, 'listings,', G.length, 'hospital grounds'); KINDS.forEach((k, i) => console.log(' ', k.padEnd(16), all[i].length)); console.log(keys.length, 'squares,', (fs.statSync('public/world/help.bin').size / 1e6).toFixed(1), 'MB packed,', (raw / 1e6).toFixed(1), 'MB unpacked, largest square', (big / 1e3 | 0), 'KB');

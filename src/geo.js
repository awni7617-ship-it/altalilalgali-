// Shared geometry, naming and category helpers (page, workers and tests).
export const EXT = 4096;
export const D2R = Math.PI / 180;

export const lon2x = (lon, z) => (lon + 180) / 360 * 2 ** z;
export const lat2y = (lat, z) => { const r = Math.max(-85.05, Math.min(85.05, lat)) * D2R; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z; };
export const x2lon = (x, z) => x / 2 ** z * 360 - 180;
export const y2lat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) / D2R;

export function dist(a, b) { // metres, [lon,lat]
  const dla = (b[1] - a[1]) * D2R, dlo = (b[0] - a[0]) * D2R;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin(dlo / 2) ** 2;
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a, b) {
  const y = Math.sin((b[0] - a[0]) * D2R) * Math.cos(b[1] * D2R);
  const x = Math.cos(a[1] * D2R) * Math.sin(b[1] * D2R) - Math.sin(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.cos((b[0] - a[0]) * D2R);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}
// metres per tile unit at z14 for a tile row
export const unitMetres = (ty, z = 14) => 40075016.7 * Math.cos(y2lat(ty + .5, z) * D2R) / 2 ** z / EXT;

// Case-, accent- and Arabic-variant-insensitive text for searching
export function fold(s) {
  s = s.toLowerCase();
  if (/^[\x00-\x7f]*$/.test(s)) return s.replace(/['’.]/g, '');
  return s.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640'’.]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ı/g, 'i').normalize('NFC');
}

// Place groups: [key, label, icon, colour, map priority (low = shows earlier)]
export const GROUPS = {
  hospital: ['Hospital', 'cross', '#c8323c', 0],
  clinic: ['Clinic', 'stethoscope', '#c8323c', 4],
  pharmacy: ['Pharmacy', 'pill', '#c8323c', 3],
  police: ['Police or fire', 'shield', '#2c4f9e', 1],
  water: ['Drinking water', 'droplet', '#1f86b8', 3],
  toilets: ['Toilets', 'toilet', '#1f86b8', 5],
  fuel: ['Fuel', 'fuel', '#a3560c', 2],
  charging: ['EV charging', 'plug-zap', '#a3560c', 5],
  grocery: ['Groceries', 'shopping-basket', '#8a6a00', 4],
  food: ['Food', 'utensils', '#b8480f', 6],
  cafe: ['Cafe', 'coffee', '#b8480f', 6],
  hotel: ['Place to stay', 'bed', '#7a4aa8', 4],
  money: ['Bank or ATM', 'banknote', '#3f6b57', 6],
  mosque: ['Mosque', 'moon-star', '#5a6470', 3],
  worship: ['Place of worship', 'church', '#5a6470', 5],
  transit: ['Station', 'train-front', '#2c4f9e', 2],
  bus: ['Bus stop', 'bus', '#2c4f9e', 8],
  airport: ['Airport', 'plane', '#2c4f9e', 0],
  parking: ['Parking', 'circle-parking', '#2c4f9e', 7],
  park: ['Park', 'trees', '#2f7a3d', 3],
  sight: ['Sight', 'landmark', '#7a5230', 2],
  school: ['School', 'graduation-cap', '#5a6470', 6],
  shop: ['Shop', 'shopping-bag', '#8a6a00', 8],
  camp: ['Campground', 'tent', '#2f7a3d', 4],
  other: ['Place', 'map-pin', '#5a6470', 9],
};
const RULES = [
  [/pharmacy|drug_store/, 'pharmacy'], [/hospital|emergency|urgent_care/, 'hospital'],
  [/health_care|clinic|dental|doctor|medical/, 'clinic'], [/police|fire_station|public_safety/, 'police'],
  [/fueling_station|gas_station|fuel/, 'fuel'], [/ev_charging|charging_station/, 'charging'],
  [/drinking_water/, 'water'], [/toilet|restroom/, 'toilets'],
  [/mosque|muslim/, 'mosque'], [/worship|church|temple|synagogue|religious/, 'worship'],
  [/air_transport|airport/, 'airport'], [/bus_stop|bus_station/, 'bus'],
  [/ground_transport|train_station|metro|subway|railway_station|ferry|water_transport/, 'transit'],
  [/parking/, 'parking'], [/coffee|cafe|tea_room|non_alcoholic/, 'cafe'], [/campground|camp_site/, 'camp'],
  [/food_and_beverage_store|grocery|supermarket|convenience|warehouse_club|superstore|market/, 'grocery'],
  [/food_and_drink|restaurant|eatery|bakery/, 'food'], [/lodging|hotel|hostel|resort/, 'hotel'],
  [/bank|atm|credit_union|currency_exchange/, 'money'], [/>park\b|national_park|nature_reserve|beach/, 'park'],
  [/museum|historic|monument|memorial|landmark|attraction|cultural_center|stadium|viewpoint/, 'sight'],
  [/college|university|place_of_learning|school|library|education/, 'school'], [/^shopping/, 'shop'],
];
export function groupOf(cat) { for (const [r, g] of RULES) if (r.test(cat)) return g; return 'other'; }

export const fmtDist = (m, imperial) => {
  if (imperial) { const ft = m * 3.28084; if (ft < 1000) return `${Math.max(10, Math.round(ft / 10) * 10)} ft`; const mi = m / 1609.344; return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`; }
  if (m < 1000) return `${m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10} m`;
  const k = m / 1000; return `${k < 10 ? k.toFixed(1) : Math.round(k).toLocaleString('en')} km`;
};
export const fmtBytes = b => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e7 ? `${Math.round(b / 1e6)} MB` : b >= 1e5 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;
export const fmtTime = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim(); };

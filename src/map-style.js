// The map's look, by day and by night.
const DAY = { sea: '#a9c9f2', land: '#eef2f9', saved: '#f5f8fd', ice: '#ffffff', urban: '#dde4f1', border: '#7c86a8', region: '#aab4cc',
  park: '#c5e6cd', wood: '#b6ddc3', farm: '#e2ecda', scrub: '#d5e6d3', wet: '#c8e0e2', sand: '#f0e6cc', rock: '#dfe3ea', homes: '#ecf0f8', busy: '#f0e9f0', works: '#e2e6f2', army: '#e6e0e0', health: '#fadbe0', school: '#f1ead2', grave: '#d3e0d4', pitch: '#abdcb8', air: '#dfe5f2', runway: '#c5cee2', square: '#e6ebf6',
  building: '#d3dcec', edge: '#bcc8de', r1: '#ff9d3d', r2: '#ffb865', r3: '#ffd998', r4: '#ffecc6', r5: '#ffffff', case: '#b9c5dc', caseBig: '#d97a1c', path: '#93a0bd', rail: '#8f9ab3', ferry: '#4a7fd0',
  ink: '#101a33', soft: '#46536f', halo: '#ffffffe0', waterInk: '#2456a8', greenInk: '#246b42', wroad: '#f0a44f', wroad2: '#c0cadf', tall: '#c3cfe6', sky: '#8fb8f0', haze: '#dfeafc' };
const NIGHT = { sea: '#050a1a', land: '#101b34', saved: '#13203d', ice: '#2c3d63', urban: '#1b2745', border: '#7d8fc4', region: '#36456f',
  park: '#10332f', wood: '#0f2e2b', farm: '#152842', scrub: '#142a39', wet: '#10303f', sand: '#2b2b3d', rock: '#1c2742', homes: '#15233f', busy: '#1d2445', works: '#1b2a4c', army: '#25263c', health: '#3a2140', school: '#272a3f', grave: '#16303a', pitch: '#14443c', air: '#1a2a4e', runway: '#33477a', square: '#1d2d52',
  building: '#1f305a', edge: '#35508c', r1: '#ff9340', r2: '#d67f45', r3: '#8a7bb0', r4: '#5a70ad', r5: '#38508a', case: '#091022', caseBig: '#091022', path: '#5b6ea3', rail: '#4d5f8f', ferry: '#3f77c4',
  ink: '#e9f0ff', soft: '#a9b9dd', halo: '#070d1ee6', waterInk: '#74b8ff', greenInk: '#76d6a4', wroad: '#b8763f', wroad2: '#33436e', tall: '#274079', sky: '#0b1a3f', haze: '#274b9c' };

export function mapStyle(night, names) {
  const C = night ? NIGHT : DAY, F = ['NB Medium'], FB = ['NB Bold'];
  const nm = names === 'en' ? ['coalesce', ['get', 'en'], ['get', 'n']] : names === 'both' ? ['case', ['has', 'en'], ['concat', ['get', 'n'], '\n', ['get', 'en']], ['get', 'n']] : ['get', 'n'];
  const one = names === 'local' ? ['get', 'n'] : names === 'en' ? ['coalesce', ['get', 'en'], ['get', 'n']] : ['get', 'n'];
  const src = (kind, a, b) => ({ type: 'vector', tiles: [`nb://${kind}/{z}/{x}/{y}`], minzoom: a, maxzoom: b });
  const zi = (...s) => ['interpolate', ['exponential', 1.6], ['zoom'], ...s];
  const kc = d => ['match', ['get', 'k'], 1, C.park, 2, C.wood, 3, C.farm, 4, C.scrub, 5, C.wet, 6, C.sand, 7, C.rock, 8, C.ice, 10, C.homes, 11, C.busy, 12, C.works, 13, C.army, 14, C.health, 15, C.school, 16, C.grave, 17, C.pitch, 18, C.air, 19, C.runway, 20, C.square, d];
  const col = ['match', ['get', 'c'], 1, C.r1, 2, C.r2, 3, C.r3, 4, C.r4, C.r5], cas = ['match', ['get', 'c'], [1, 2], C.caseBig, C.case];
  const w = (a, b, c, d) => ['match', ['get', 'c'], [1, 2], a, 3, b, [4, 5], c, d];
  const road = ['<=', ['get', 'c'], 8], L = [];
  const fill = (id, source, layer, color, o = {}) => L.push({ id, type: 'fill', source, 'source-layer': layer, ...o, paint: { 'fill-color': color, 'fill-antialias': false, ...o.paint } });
  const line = (id, source, layer, paint, o = {}) => L.push({ id, type: 'line', source, 'source-layer': layer, ...o, layout: { 'line-cap': 'round', 'line-join': 'round', ...o.layout }, paint });
  const text = (id, source, layer, layout, paint, o = {}) => L.push({ id, type: 'symbol', source, 'source-layer': layer, ...o, layout: { 'text-font': F, 'text-size': 12, ...layout }, paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 1.4, ...paint } });

  // --- the whole world, always there
  L.push({ id: 'sea', type: 'background', paint: { 'background-color': C.sea } });
  fill('w-land', 'world', 'land', C.land); fill('w-ice', 'world', 'ice', C.ice); fill('w-urban', 'world', 'urban', C.urban, { maxzoom: 11.5, paint: { 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 1, 11, 0] } });
  if (night) L.push({ id: 'lights', type: 'circle', source: 'lights', maxzoom: 9, paint: { 'circle-color': ['interpolate', ['linear'], ['get', 'p'], 4.6, '#ff9d4f', 6, '#ffd08a', 7.2, '#fff1d6'], 'circle-blur': 1, 'circle-radius': ['interpolate', ['exponential', 1.5], ['zoom'], 0, ['interpolate', ['linear'], ['get', 'p'], 4.6, .7, 7.3, 4], 6, ['interpolate', ['linear'], ['get', 'p'], 4.6, 4, 7.3, 34]], 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 0, .85, 5, .6, 8.8, 0], 'circle-pitch-alignment': 'map' } });
  fill('w-lake', 'world', 'lake', C.sea); line('w-river', 'world', 'river', { 'line-color': C.sea, 'line-width': zi(3, ['*', .12, ['get', 'r']], 10, ['*', .55, ['get', 'r']]) });
  line('w-rail', 'world', 'rail', { 'line-color': C.rail, 'line-width': .7, 'line-opacity': .5 }, { minzoom: 6 });
  line('w-road', 'world', 'road', { 'line-color': ['match', ['get', 'c'], 1, C.wroad, C.wroad2], 'line-width': zi(3, ['match', ['get', 'c'], 1, .5, .3], 7, ['match', ['get', 'c'], 1, 1.7, 2, 1, .7], 12, ['match', ['get', 'c'], 1, 4, 2, 2.6, 1.8]) }, { minzoom: 3.5 });
  // --- saved areas, zoomed out
  for (const [s, a, b] of [['n10', 10, 12], ['n12', 12, 13]]) {
    const z = { minzoom: a, maxzoom: b };
    fill(s + '-bg', s, 'bg', C.saved, z); fill(s + '-green', s, 'green', kc(C.saved), z); fill(s + '-water', s, 'water', C.sea, z);
    line(s + '-river', s, 'river', { 'line-color': C.sea, 'line-width': 1.4 }, z);
    line(s + '-case', s, 'road', { 'line-color': cas, 'line-width': zi(10, w(2.4, 1.6, 1, .6), 13, w(6, 4.6, 3.4, 2)) }, z);
    line(s + '-road', s, 'road', { 'line-color': col, 'line-width': zi(10, w(1.6, 1, .6, .4), 13, w(4.4, 3.2, 2.2, 1.2)) }, z);
  }
  // --- saved areas, street level
  const z13 = { minzoom: 13 };
  fill('b-bg', 'b', 'bg', C.saved, z13); fill('b-cover', 'b', 'cover', kc(C.saved), { ...z13, paint: { 'fill-opacity': .55 } }); fill('b-use', 'b', 'use', kc(C.saved), z13);
  line('b-stream', 'b', 'stream', { 'line-color': C.sea, 'line-width': zi(13, ['match', ['get', 'r'], 1, 2, .7], 18, ['match', ['get', 'r'], 1, 9, 3]) }, z13);
  fill('b-water', 'b', 'water', C.sea, z13); line('b-runway', 'b', 'runway', { 'line-color': C.runway, 'line-width': zi(12, 2, 17, 40) }, z13);
  fill('h-building', 'h', 'building', C.building, { minzoom: 14, filter: ['!=', ['get', 'k'], 2], paint: { 'fill-antialias': true, 'fill-outline-color': C.edge, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.6, 1] } });
  line('r-ferry', 'r', 'ferry', { 'line-color': C.ferry, 'line-width': 1.4, 'line-dasharray': [4, 3] }, z13);
  line('r-path', 'r', 'road', { 'line-color': C.path, 'line-width': zi(14, .7, 18, 3), 'line-dasharray': [2, 1.4] }, { minzoom: 14.5, filter: ['>=', ['get', 'c'], 10], layout: { 'line-cap': 'butt' } });
  const tun = ['match', ['get', 't'], 1, .45, 1], big = zi(13, w(5.6, 4.4, 3.2, 1.5), 15, w(9, 8, 6.6, 4.2), 18, w(34, 30, 25, 18)), small = zi(13, w(4.2, 3.1, 2, .9), 15, w(7.2, 6.2, 5, 3), 18, w(30, 26, 22, 15));
  line('r-case', 'r', 'road', { 'line-color': cas, 'line-width': big, 'line-opacity': tun }, { ...z13, filter: ['<=', ['get', 'c'], 9] });
  line('r-road', 'r', 'road', { 'line-color': ['match', ['get', 'c'], 9, C.square, col], 'line-width': small, 'line-opacity': tun }, { ...z13, filter: ['<=', ['get', 'c'], 9] });
  line('r-rail', 'r', 'rail', { 'line-color': C.rail, 'line-width': zi(13, .8, 18, 3), 'line-opacity': ['match', ['get', 's'], 1, .35, .9] }, z13);
  L.push({ id: 'r-oneway', type: 'symbol', source: 'r', 'source-layer': 'road', minzoom: 15.5, filter: ['all', ['has', 'o'], road], layout: { 'symbol-placement': 'line', 'symbol-spacing': 120, 'icon-image': 'oneway', 'icon-size': .5, 'icon-rotate': ['match', ['get', 'o'], 2, 180, 0], 'icon-rotation-alignment': 'map' }, paint: { 'icon-opacity': .55 } });
  line('w-border2', 'world', 'border', { 'line-color': C.region, 'line-width': .9, 'line-dasharray': [3, 2] }, { filter: ['==', ['get', 'l'], 2], minzoom: 3 });
  line('w-border', 'world', 'border', { 'line-color': C.border, 'line-width': zi(1, .6, 10, 2.2) }, { filter: ['==', ['get', 'l'], 0] });
  line('w-border1', 'world', 'border', { 'line-color': C.border, 'line-width': 1, 'line-dasharray': [2, 2] }, { filter: ['==', ['get', 'l'], 1] });
  const tall = ['coalesce', ['get', 'h'], 6];
  L.push({ id: 'h-3d', type: 'fill-extrusion', source: 'h', 'source-layer': 'building', minzoom: 14.5, filter: ['!=', ['get', 'k'], 1], paint: { 'fill-extrusion-color': ['interpolate', ['linear'], tall, 0, night ? '#1a2a52' : C.building, 40, C.tall, 200, night ? '#4069bd' : '#9db4e0'], 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.3, tall], 'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.3, ['coalesce', ['get', 'b'], 0]], 'fill-extrusion-opacity': night ? .82 : .85, 'fill-extrusion-vertical-gradient': true } });
  // overlays are inserted before 'labels'
  L.push({ id: 'labels', type: 'background', paint: { 'background-opacity': 0 } });

  text('r-name', 'r', 'road', { 'symbol-placement': 'line', 'text-field': one, 'text-size': zi(13, 10.5, 18, 15), 'text-padding': 6, 'symbol-sort-key': ['get', 'c'] }, {}, { minzoom: 13.5, filter: ['step', ['zoom'], ['<=', ['get', 'c'], 5], 15, ['<=', ['get', 'c'], 9]] });
  text('n12-name', 'n12', 'road', { 'symbol-placement': 'line', 'text-field': one, 'text-size': 10.5, 'symbol-sort-key': ['get', 'c'] }, {}, { minzoom: 12, maxzoom: 13, filter: ['<=', ['get', 'c'], 3] });
  const shield = (id, s, o) => text(id, s, 'road', { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'ref'], 'text-font': FB, 'text-size': 10, 'icon-image': 'shield', 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 2, 5], 'text-rotation-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' }, { 'text-color': '#fff', 'text-halo-width': 0 }, o);
  const ref = ['all', ['has', 'ref'], ['<=', ['get', 'c'], 3], ['<=', ['length', ['to-string', ['get', 'ref']]], 8]];
  shield('w-ref', 'world', { minzoom: 6.5, maxzoom: 10, filter: ['all', ['has', 'ref'], ['==', ['get', 'c'], 1], ['<=', ['length', ['to-string', ['get', 'ref']]], 6]] }); shield('n10-ref', 'n10', { minzoom: 10, maxzoom: 12, filter: ref }); shield('n12-ref', 'n12', { minzoom: 12, maxzoom: 13, filter: ref }); shield('r-ref', 'r', { minzoom: 13, filter: ref });
  text('b-label', 'b', 'label', { 'text-field': nm, 'text-size': 11.5, 'text-max-width': 7, 'symbol-sort-key': ['-', 0, ['get', 'a']] }, { 'text-color': ['match', ['get', 'k'], 1, C.waterInk, C.greenInk] }, { minzoom: 13 });
  const poi = (id, s, l, extra) => text(id, s, l, { 'text-field': nm, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, .95], 'text-max-width': 8, 'text-optional': true, 'icon-image': ['concat', 'g-', ['get', 'g']], 'icon-size': .5, 'symbol-sort-key': ['+', ['*', ['get', 'r'], 1000], ['get', 'i']], 'icon-padding': 3 }, { 'text-color': C.soft }, extra);
  poi('b-amenity', 'b', 'amenity', { minzoom: 15.5, filter: ['step', ['zoom'], ['<=', ['get', 'r'], 5], 17, true] });
  poi('p-poi', 'p', 'poi', { minzoom: 14, filter: ['step', ['zoom'], ['<=', ['get', 'r'], 2], 15, ['<=', ['get', 'r'], 5], 16, ['<=', ['get', 'r'], 8], 17, true] });
  const rk = ['get', 'r'];
  text('w-place', 'world', 'place', { 'text-field': nm, 'text-font': FB, 'text-size': zi(3, ['match', rk, [2, 3], 12, 10.5], 8, ['match', rk, [2, 3], 18, [4, 5], 15, [6, 7], 12.5, 11], 14, ['match', rk, [2, 3], 22, [4, 5], 18, 14]), 'text-max-width': 8, 'symbol-sort-key': rk, 'text-padding': 4 }, { 'text-color': C.ink, 'text-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 15.5, .25] }, { minzoom: 2.5, maxzoom: 15.5, filter: ['step', ['zoom'], ['<=', rk, 2], 4, ['<=', rk, 3], 5, ['<=', rk, 5], 6.5, ['<=', rk, 6], 7.5, ['<=', rk, 8], 9, true] });
  text('w-region', 'world', 'region', { 'text-field': nm, 'text-size': 12, 'text-max-width': 7 }, { 'text-color': C.soft, 'text-opacity': .8 }, { minzoom: 5, maxzoom: 8 });
  text('w-country', 'world', 'country', { 'text-field': nm, 'text-font': FB, 'text-size': zi(1, 10.5, 5, 17), 'text-max-width': 7, 'symbol-sort-key': ['-', 0, ['get', 'pop']] }, { 'text-color': C.soft }, { maxzoom: 7 });

  return { version: 8, projection: { type: 'globe' }, light: { anchor: 'viewport', color: night ? '#b9ccff' : '#ffffff', intensity: night ? .22 : .3, position: [1.2, 200, 35] },
    sky: { 'sky-color': C.sky, 'horizon-color': C.haze, 'fog-color': C.haze, 'fog-ground-blend': .75, 'horizon-fog-blend': .6, 'sky-horizon-blend': .8, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, .8, 8, 0] },
    sources: { lights: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, world: src('v', 0, 6), n10: src('n', 10, 10), n12: src('n', 12, 12), b: src('b', 13, 13), r: src('r', 13, 14), h: src('h', 14, 14), p: src('p', 14, 14) }, layers: L };
}

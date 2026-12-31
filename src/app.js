import * as maplibregl from 'maplibre-gl';
import ICONS from 'virtual:icons';
import { mapStyle } from './map-style.js';
import { Areas, boundsToRange, rangeBounds, tileCount, MAX_TILES, KEEP } from './areas.js';
import { LAYERS } from './live.js';
import { Guide, stepText, stepIcon, SOS, AMB } from './guide.js';
import { GROUPS, dist, bearing, fold, fmtDist as fd, fmtBytes, fmtTime } from './geo.js';
import * as S from './store.js';
import { You } from './you.js';
import { Path, Travel, clamp } from './motion.js';
import { Preview } from './preview.js';
import { Meter } from './meter.js';
import { Portrait } from './portrait.js';
import { LOOK, CARS, PAINTS, STYLES, SKINS, HAIRS, JACKETS } from './looks.js';

// For a minute after an update is published, the page and this program can come from different versions. Look again in a moment rather than start with a mix
if (document.documentElement.dataset.build !== '__BUILD__') { let n = 9; try { n = +sessionStorage.again || 0; sessionStorage.again = n + 1; } catch { /* nothing to count with: start as it is */ } if (n < 8) { setTimeout(() => location.reload(), 1000 + 1500 * n); await new Promise(() => {}); } } else try { delete sessionStorage.again; } catch { /* nothing to forget */ }

const $ = s => document.querySelector(s), root = document.documentElement;
const icon = (n, cls = 'i') => { const t = document.createElement('template'); t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ICONS['map-pin']}</svg>`; return t.content.firstChild; };
// h('div.cls', {onclick}, ...children): text is always text, never markup
function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split('.'), e = document.createElement(t); if (cls.length) e.className = cls.join(' '); if (t === 'button') e.type = 'button';
  for (const k in props || {}) { const v = props[k]; if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') Object.assign(e.style, v); else e.setAttribute(k, v === true ? '' : v); }
  e.append(...kids.flat().filter(k => k != null && k !== false)); return e;
}
document.querySelectorAll('[data-i]').forEach(e => e.append(icon(e.dataset.i)));
// anything that goes wrong is noted on the phone, so it can be shared from Settings
let problems = (await S.get('meta', 'log').catch(() => null)) || []; const noteProblem = (w, e) => { const m = `${w}: ${e?.message || e}`.slice(0, 300); if (/AbortError|aborted/i.test(m)) return; const l = problems[problems.length - 1]; if (l?.m === m) { l.n++; l.t = Date.now(); } else problems.push({ t: Date.now(), m, n: 1 }); problems = problems.slice(-40); S.put('meta', 'log', problems).catch(() => {}); };
addEventListener('error', e => noteProblem('page', e.error || e.message)); addEventListener('unhandledrejection', e => noteProblem('page', e.reason));
let toastT; const toast = (m, ms = 3200, act) => { const t = $('#toast'); t.replaceChildren(m, ...(act ? [h('button.link', { onclick: () => { t.hidden = true; act[1](); } }, act[0])] : [])); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms); };

const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const region = (navigator.language.split('-')[1] || '').toUpperCase();
const set = Object.assign({ names: /^en/i.test(navigator.language) ? 'en' : 'local', units: ['US', 'GB', 'LR', 'MM'].includes(region) ? 'imperial' : 'metric', theme: 'night', voice: true, mode: 'drive', three: true, v: 2 }, await S.get('meta', 'settings').then(o => o && (o.v ? o : { ...o, theme: o.theme === 'auto' ? 'night' : o.theme, v: 2 })).catch(() => null));
set.look = { ...LOOK, ...set.look };
const saveSet = () => S.put('meta', 'settings', { ...set });
const fmtDist = m => fd(m, set.units === 'imperial');
const mapName = r => (set.names === 'en' && r.en) || r.name;
const title = r => r.label || mapName(r); // the name you gave it comes first
const second = r => r.label ? (r.kind !== 'mine' && r.kind !== 'point' && r.label !== mapName(r) ? mapName(r) : '') : r.en && r.en !== r.name ? (set.names === 'en' ? r.name : r.en) : '';
const mq = matchMedia('(prefers-color-scheme: dark)'); const isNight = () => set.theme === 'night' || (set.theme === 'auto' && mq.matches);
const applyTheme = () => root.classList.toggle('night', isNight()); applyTheme();

// ---------------------------------------------------------------- workers
function rpc(url) { const w = new Worker(url, { type: 'module' }), m = new Map(); let n = 0; w.onmessage = ({ data: d }) => { const p = m.get(d.id); if (!p) return; if (d.part) return p.part?.(d.r); m.delete(d.id); if (!d.ok) noteProblem('search', d.error); d.ok ? p.ok(d.r) : p.no(new Error(d.error)); }; w.onerror = e => { noteProblem('worker', e.message); for (const p of m.values()) p.no(new Error('Background worker stopped')); m.clear(); }; return Object.assign((type, args, part) => new Promise((ok, no) => { m.set(++n, { ok, no, part }); w.postMessage({ type, ...args, id: n }); }), { w }); }
const ask = rpc('/worker-query.js');
const tileW = new Worker('/worker-tiles.js', { type: 'module' }), tileQ = new Map(); let tileN = 0;
tileW.onmessage = ({ data: d }) => { tileQ.get(d.id)?.(d.b); tileQ.delete(d.id); };
maplibregl.addProtocol('nb', (p, abort) => new Promise((ok, no) => { const id = ++tileN; tileQ.set(id, b => ok({ data: b })); tileW.postMessage({ id, key: p.url.slice(5).split('?')[0] }); abort?.signal?.addEventListener('abort', () => { if (!tileQ.delete(id)) return; tileW.postMessage({ type: 'cancel', id }); no(new DOMException('Aborted', 'AbortError')); }); }));
{ const c = new MessageChannel(); ask.w.postMessage({ type: 'port', port: c.port1 }, [c.port1]); tileW.postMessage({ type: 'port', port: c.port2 }, [c.port2]); } // the search asks the map's worker for what is around you
const liveTiles = () => tileW.postMessage({ type: 'live', on: set.live !== false }); liveTiles();
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

// your own places: icon, colour, what it stands for, and the name it suggests
const MARKS = { star: ['star', '#d99a00', 'Star'], home: ['house', '#1f9d6b', 'Home', 'Home'], work: ['briefcase', '#5a6fd8', 'Work', 'Work'], heart: ['heart', '#e0457b', 'Favourite'], people: ['users', '#b0589f', 'Friends and family'], car: ['car', '#2f7be0', 'Car', 'My car'], food: ['utensils', '#d8692a', 'Food'], bed: ['bed', '#8a55c7', 'Place to sleep'], camp: ['tent', '#2f8f4e', 'Camp'], sight: ['mountain', '#4f7f8f', 'Nature'], sea: ['anchor', '#1f86b8', 'By the water'], school: ['graduation-cap', '#7a5fb0', 'School', 'School'] };
const art = {}; // the pictures of these pins, ready before the map asks for them
const drawArt = () => Promise.all(Object.entries(MARKS).map(([k, [ic, col]]) => new Promise(ok => { const im = new Image(80, 96); im.onload = () => { art[k] = im; ok(); }; im.onerror = ok; im.src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="96" viewBox="0 0 40 48"><path d="M20 46C15 38 4 30 4 19a16 16 0 0 1 32 0c0 11-11 19-16 27z" fill="${col}" stroke="#fff" stroke-width="2.4"/><g transform="translate(10.4 9.4) scale(.8)" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[ic]}</g></svg>`); })));
let full = {}; // place filters as they are outside navigation

// -------------------------------------------------------------------- map
const areas = new Areas(); await areas.init().catch(e => console.warn(e));
let pins = (await S.get('meta', 'pins').catch(() => null)) || []; const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6); for (const p of pins) { p.id ??= newId(); p.ic = MARKS[p.ic] ? p.ic : 'star'; }
await Promise.race([Promise.all([drawArt(), ...['NB Medium', 'NB Bold'].map(f => document.fonts.load(`16px "${f}"`))]).catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
const last = await S.get('meta', 'last').catch(() => null), view = (await S.get('meta', 'view').catch(() => null)) || { center: [30, 24], zoom: 2.2 };
const map = new maplibregl.Map({ container: 'map', style: mapStyle(isNight(), set.names), center: view.center, zoom: view.zoom, bearing: view.bearing || 0, attributionControl: false, maxPitch: 68, dragRotate: true, fadeDuration: 150, renderWorldCopies: true });
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap contributors, Overture Maps Foundation, Natural Earth' }), 'bottom-left');
{ const shut = () => { const d = document.querySelector('.maplibregl-ctrl-attrib'); d?.classList.remove('maplibregl-compact-show'); d?.removeAttribute('open'); }; shut(); map.once('load', shut); }
map.on('error', e => { console.warn('map', e.error?.message || e); noteProblem('map', e.error || 'unknown'); }); globalThis.nobars = { map, areas, set, route: () => cur.route, nav: () => nav, pins: () => pins };
function addImages() {
  const px = 44;
  for (const g in GROUPS) { if (map.hasImage('g-' + g)) continue; const [, ic, col] = GROUPS[g]; const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 44 44"><circle cx="22" cy="22" r="20" fill="${col}" stroke="${isNight() ? '#17211f' : '#fff'}" stroke-width="3"/><g transform="translate(11 11) scale(.917)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[ic]}</g></svg>`; const im = new Image(px, px); im.onload = () => { if (!map.hasImage('g-' + g)) map.addImage('g-' + g, im); }; im.src = 'data:image/svg+xml,' + encodeURIComponent(svg); }
  const c = document.createElement('canvas'); c.width = 40; c.height = 24; const x = c.getContext('2d'); x.fillStyle = '#25634f'; x.beginPath(); x.roundRect(1, 1, 38, 22, 6); x.fill(); if (!map.hasImage('shield')) map.addImage('shield', x.getImageData(0, 0, 40, 24), { stretchX: [[10, 30]], stretchY: [[8, 16]], content: [4, 3, 36, 21], pixelRatio: 2 });
  const a = document.createElement('canvas'); a.width = 40; a.height = 24; const y = a.getContext('2d'); y.strokeStyle = isNight() ? '#c3cfca' : '#5c6a64'; y.lineWidth = 4; y.lineCap = y.lineJoin = 'round'; y.beginPath(); y.moveTo(5, 12); y.lineTo(34, 12); y.moveTo(26, 5); y.lineTo(34, 12); y.lineTo(26, 19); y.stroke(); if (!map.hasImage('oneway')) map.addImage('oneway', y.getImageData(0, 0, 40, 24));
  const t = document.createElement('canvas'); t.width = t.height = 64; const q = t.getContext('2d'); q.fillStyle = isNight() ? '#05203c' : '#fff'; q.lineJoin = 'round'; q.beginPath(); q.moveTo(32, 9); q.lineTo(56, 51); q.lineTo(32, 41); q.lineTo(8, 51); q.closePath(); q.fill(); if (!map.hasImage('tip')) map.addImage('tip', q.getImageData(0, 0, 64, 64), { pixelRatio: 2 });
  for (const k in art) if (!map.hasImage('m-' + k)) map.addImage('m-' + k, art[k], { pixelRatio: 2 });
}
// Towns glow like city lights from orbit while the map is dark and zoomed out.
let LIGHTS = null; const drawLights = () => map.getSource('lights')?.setData(LIGHTS || EMPTY); const getLights = () => ask('lights').then(l => { const f = []; for (let i = 0; i < l.length; i += 3) f.push({ type: 'Feature', properties: { p: Math.log10(l[i + 2]) }, geometry: { type: 'Point', coordinates: [l[i], l[i + 1]] } }); LIGHTS = { type: 'FeatureCollection', features: f }; drawLights(); }).catch(() => {});
const EMPTY = { type: 'FeatureCollection', features: [] }; const line = c => c && c.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } } : EMPTY;
let cur = { route: null, track: [] }, nav = null;
function overlays() {
  addImages(); drawLights(); threeD(); const add = (id, d) => map.getSource(id) || map.addSource(id, { type: 'geojson', data: d });
  add('areas', areaShapes()); add('route', line(cur.route?.line)); add('gap', gapShape()); add('track', line(cur.track));
  const L = (id, source, paint, o = {}) => map.getLayer(id) || map.addLayer({ id, type: 'line', source, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint, ...o }, 'labels');
  L('areas', 'areas', { 'line-color': isNight() ? '#7fe0ff' : '#1550c8', 'line-width': 1.6, 'line-opacity': .8 }, { maxzoom: 13, layout: {} });
  L('track', 'track', { 'line-color': isNight() ? '#c79bff' : '#7a3fa0', 'line-width': 5, 'line-dasharray': [.2, 2] });
  const N = isNight(), w = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 8, a, 16, b, 18, c]; add('done', EMPTY); add('turn', EMPTY); add('mine', mineShapes());
  L('route-case', 'route', N ? { 'line-color': '#3fc6ff', 'line-width': w(14, 34, 46), 'line-blur': w(8, 20, 26), 'line-opacity': .55 } : { 'line-color': '#0b2f86', 'line-width': w(6, 14, 23) }); L('route', 'route', { 'line-color': N ? '#a8ecff' : '#1f6bff', 'line-width': w(4, 9, 17) }); L('gap', 'gap', { 'line-color': N ? '#a8ecff' : '#1f6bff', 'line-width': 4, 'line-dasharray': [.2, 2] });
  L('done', 'done', { 'line-color': N ? '#38598c' : '#8fa8d4', 'line-width': w(4, 9, 17) }); // where you have already been
  L('turn', 'turn', { 'line-color': N ? '#05203c' : '#ffffff', 'line-width': w(2, 5, 9) }, { filter: ['==', ['geometry-type'], 'LineString'] }); // the next turn, drawn on the road
  if (!map.getLayer('turn-tip')) map.addLayer({ id: 'turn-tip', type: 'symbol', source: 'turn', filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': 'tip', 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, .45, 18, 1] } }, 'labels');
  if (!map.getLayer('mine')) map.addLayer({ id: 'mine', type: 'symbol', source: 'mine', layout: { 'icon-image': ['concat', 'm-', ['get', 'ic']], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 9, ['get', 'n']], 'text-font': ['NB Bold'], 'text-size': 13, 'text-anchor': 'top', 'text-offset': [0, .15], 'text-max-width': 8, 'text-optional': true }, paint: { 'text-color': N ? '#e9f0ff' : '#101a33', 'text-halo-color': N ? '#070d1ee6' : '#ffffffe0', 'text-halo-width': 1.6 } });
  if (!map.getLayer('you')) map.addLayer(you.layer()); full = {}; calm(); if (nav) nav.turn = null;
}
const mineShapes = () => ({ type: 'FeatureCollection', features: pins.map(p => ({ type: 'Feature', properties: { i: p.id, n: title(p), ic: p.ic }, geometry: { type: 'Point', coordinates: p.at } })) });
const areaShapes = () => ({ type: 'FeatureCollection', features: areas.list.filter(a => a.ready).map(a => { const [w, s, e, n] = rangeBounds(a.range); return line([[w, s], [e, s], [e, n], [w, n], [w, s]]); }) });
const gapShape = () => { const r = cur.route; if (!r || r.straight) return EMPTY; return { type: 'FeatureCollection', features: [r.gapStart > 12 && line([r.from, r.line[0]]), r.gapEnd > 12 && line([r.line[r.line.length - 1], r.to])].filter(Boolean) }; };
map.on('style.load', () => { try { overlays(); } catch (e) { console.error('overlays', e); } });
const threeD = () => { if (!map.getLayer('h-3d')) return; map.setLayoutProperty('h-3d', 'visibility', set.three ? 'visible' : 'none'); $('#three').setAttribute('aria-pressed', String(set.three)); };
const restyle = () => { applyTheme(); map.setStyle(mapStyle(isNight(), set.names), { diff: false }); };
mq.addEventListener('change', () => set.theme === 'auto' && restyle());
let rev = 0;  const reloadTiles = () => { rev++; for (const s of ['n10', 'n12', 'b', 'r', 'h', 'p']) { const o = map.getSource(s); o?.setTiles([o.tiles[0].split('?')[0] + '?' + rev]); } map.getSource('areas')?.setData(areaShapes()); };
areas.addEventListener('tiles', () => { ask('changed'); reloadTiles(); });

// ------------------------------------------------------------- where am I
const me = { at: null, acc: 0, alt: null, heading: null, speed: null, t: 0, watch: null, follow: '', off: false, slow: false, last }; // last: where you were when the app was last open. off: you said no to sharing your position
const dot = h('div.me', null, h('b'), h('i')), dotM = new maplibregl.Marker({ element: dot, rotationAlignment: 'map', pitchAlignment: 'map' });
const you = new You(map, { look: () => set.look, night: isNight, frame: onFrame }), meter = new Meter($('#meter')), travel = new Travel(set.look.as === 'drive' ? 'drive' : 'walk'); globalThis.nobars.you = you;
you.camera = camera; you.onseen = on => { dot.classList.toggle('big', on); if (!on && you.f) dotM.setLngLat(you.f.at); }; you.ready.catch(e => noteProblem('figures', e));
const asNow = () => nav ? nav.g.r.mode : set.look.as === 'auto' ? travel.mode : set.look.as; // a car or on foot
const waiters = [];
function placed(p) { // every position from the phone ends up here
  const c = p.coords, before = me.t, now = Date.now(), late = now - p.timestamp; me.at = [c.longitude, c.latitude]; me.acc = c.accuracy; me.alt = c.altitude; me.speed = c.speed != null && c.speed >= 0 ? c.speed : null; me.course = c.heading != null && !isNaN(c.heading) && (c.speed || 0) > .8 ? c.heading : null; me.t = now; you.lost = false; dot.classList.remove('old'); if (!me.last || now - me.last.t > 20000 || dist(me.last.at, me.at) > 500) { me.last = { at: me.at, t: now }; S.put('meta', 'last', me.last).catch(() => {}); }
  if (nav?.demo) return; const fix = { at: me.at, acc: me.acc, speed: me.speed, course: me.course, t: performance.now() - (late > 0 && late < 2500 ? late : 0) };
  if (nav) stepNav(fix); else you.fix(fix); travel.fix(you.motion.v, (now - before) / 1000); you.as(asNow());
}
function startGPS() {
  if (me.watch !== null) return; const seen = () => !$('#search').hidden; if (!navigator.geolocation) { me.off = true; return seen() ? refind() : toast('This device does not share its location.'); }
  me.off = me.slow = false; setTimeout(() => { if (!me.at) { me.slow = true; refind(); } }, 9000);
  me.watch = navigator.geolocation.watchPosition(p => {
    me.fine = true; placed(p); $('#locate').classList.add('on'); while (waiters.length) waiters.shift().ok(me.at); if (cur.recording) addTrack(); live?.(); refind();
  }, e => {
    if (e.code === 1) { navigator.geolocation.clearWatch(me.watch); me.watch = null; me.off = true; $('#locate').classList.remove('on'); follow(''); while (waiters.length) waiters.shift().no(e); if (seen()) return refind(); toast(iOS ? 'Location is off. Turn it on in Settings, Privacy & Security, Location Services, Safari Websites.' : 'Location is blocked for this site. Allow it in your browser settings.', 6500); }
    else { if (me.at && !you.motion.v && Date.now() - me.t < 120000) return; dot.classList.add('old'); you.lost = true; you.wake(); map.triggerRepaint(); if (!me.at && !seen()) toast('Still looking for GPS. Go outside or near a window; with no signal the first fix can take a few minutes.', 6000); }
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
// Never leave anyone waiting: take a rough position if GPS is slow, and give up after 25 seconds.
const whereAmI = () => new Promise((ok, no) => {
  if (me.at && Date.now() - me.t < 60000) return ok(me.at); const w = { ok, no }; waiters.push(w); startGPS(); const drop = () => { const i = waiters.indexOf(w); if (i < 0) return false; waiters.splice(i, 1); return true; };
  setTimeout(() => waiters.includes(w) && navigator.geolocation?.getCurrentPosition(p => { if (!drop()) return; if (!me.at) placed(p); ok(me.at); live?.(); refind(); }, () => {}, { enableHighAccuracy: false, maximumAge: 6e5, timeout: 15000 }), 4000);
  setTimeout(() => { if (drop()) { toast('No position yet. Go outside or near a window and try again.', 5000); no(new Error('No position')); } }, 25000);
});
async function startCompass() { if (me.compass) return; const D = globalThis.DeviceOrientationEvent; if (!D) return; try { if (D.requestPermission && await D.requestPermission() !== 'granted') return; } catch { return; } me.compass = true;
  const on = e => { const a = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null); if (a == null) return; me.heading = (a + (screen.orientation?.angle || 0)) % 360; const m = you.motion; if (m.compass == null || Math.abs((me.heading - m.compass + 540) % 360 - 180) > 3) { m.compass = me.heading; you.wake(); } aimTick?.(); }; addEventListener('deviceorientationabsolute' in globalThis ? 'deviceorientationabsolute' : 'deviceorientation', on); }
let dotT = -1e9, movedT = -1e9, dotOn = false, room = { top: 0, bottom: 0, left: 0, right: 0 };
function onFrame(f, now) { // called for every new picture of you
  const gone = !nav?.demo && (f.lost || !!you.lost); if (!dotOn || (!you.on && (now - dotT > 120 || !f.busy))) { dotT = now; dotM.setLngLat(f.at).setRotation(f.head); dot.classList.toggle('aim', f.known); if (!dotOn) { dotOn = true; dotM.addTo(map); } }
  if (f.shown > .8) movedT = now; meter.set(f.shown, { walk: you.kind === 'walk', imperial: set.units === 'imperial', lost: gone }); const on = !!nav || !!me.follow || now - movedT < 15000; if ($('#meter').hidden === on) $('#meter').hidden = !on;
  if (!nav) return; if (nav.free && !you.touch && f.v > (nav.g.r.mode === 'walk' ? .5 : 2) && now - Math.max(you.touched, nav.freed) > (nav.g.r.mode === 'walk' ? 30000 : 15000)) recentre(); // nudged by accident? The map comes back to you
  if (now - (nav.drawn ?? -1e9) > 160) { nav.drawn = now; trail(f); if (nav.demo) stepNav(); } if (gone !== !!nav.lost) { nav.lost = gone; barNav(); }
}
// What the camera does while you move. Returns true while it is still settling
const chaseView = () => ({ walk: you.kind === 'walk', flat: !set.three, near: nav?.u && !nav.u.arrived ? nav.u.toStep : 1e9, pad: room });
function camera(f, dt) { if (nav) return nav.free ? false : you.chase(f, dt, chaseView()); if (me.follow === 'chase') return you.chase(f, dt, chaseView()); return me.follow ? hold(f, dt) : false; }
function hold(f, dt) { // keep you in the middle, gliding back after a pinch rather than snapping
  const c = map.getCenter(), a = map.project(c), b = map.project(f.at), d = Math.hypot(a.x - b.x, a.y - b.y); if (d < .4) return false; const k = d < 3 ? 1 : 1 - Math.exp(-dt / .12); map.jumpTo({ center: [c.lng + (((f.at[0] - c.lng + 540) % 360 + 360) % 360 - 180) * k, c.lat + (f.at[1] - c.lat) * k] }); return d >= 3; }
const column = () => innerWidth < 760 ? 0 : Math.max(0, ...['#sheet', '#dock', '#top'].map(s => $(s).getBoundingClientRect().right)) + 16; // on a wide screen everything stands in a column on the left
function measureRoom() { // keep you low in the free part of the screen, with the road ahead above
  const H = innerHeight, left = column(), top = left ? 0 : nav ? $('#sign').getBoundingClientRect().bottom : 74, low = left ? 0 : nav ? $('#sheet').offsetHeight : 90, y = top + (H - top - low) * .7; room = { top: Math.max(0, 2 * y - H), bottom: Math.max(0, H - 2 * y), left, right: 0 };
}
addEventListener('resize', () => { measureRoom(); you.wake(); });
const FLAT = { top: 0, bottom: 0, left: 0, right: 0 }, level = ms => { const p = map.getPadding(); if (p.top || p.bottom || p.left || p.right) map.easeTo({ center: map.unproject([innerWidth / 2, innerHeight / 2]), padding: FLAT, duration: ms || 0 }); }; // the middle of the map is the middle of the screen again
function follow(how, byHand) { const was = me.follow; me.follow = how || ''; $('#locate').classList.toggle('follow', !!me.follow); $('#locate span').replaceChildren(icon(me.follow === 'chase' ? 'navigation' : 'locate-fixed')); $('#locate').setAttribute('aria-label', me.follow === 'centre' ? 'Turn the map the way you face' : 'Show where I am'); calm(); if (was && !me.follow && !nav) byHand ? map.once('moveend', () => { if (!me.follow && !nav) level(260); }) : level(); you.wake(); }
$('#locate').onclick = async () => { // once: show me. Again: turn with me. Again: back to north
  startCompass(); if (nav) return recentre(); measureRoom(); if (me.follow === 'chase') { follow('centre'); you.hold = performance.now() + 750; map.easeTo({ pitch: 0, bearing: 0, padding: FLAT, center: you.f?.at, duration: 700 }); return; }
  if (me.follow && you.f) { follow('chase'); return you.glide(you.f, chaseView(), 1100); } follow('centre');
  try { const p = await whereAmI(); if (!me.follow) return; you.hold = performance.now() + 1250; map.flyTo({ center: p, zoom: Math.max(map.getZoom(), 16.8), pitch: set.three ? Math.max(48, map.getPitch()) : map.getPitch(), duration: 1200 }); } catch { follow(''); } };
map.on('dragstart', () => nav ? letGo() : me.follow && follow('', true)); map.on('movestart', e => { if (!e.originalEvent) return; if (nav) letGo(); else if (me.follow === 'chase') follow('centre'); });
function letGo() { if (nav.free) return; nav.free = true; nav.freed = performance.now(); $('#recentre').hidden = false; } // looking around: you keep moving, the map waits
function recentre() { if (!nav) return; nav.free = false; $('#recentre').hidden = true; const now = performance.now(), f = (nav.demo ? nav.demo.frame(now) : you.motion.frame(now)) || { at: nav.path.point(0), view: nav.path.dir(0, 1, 30), shown: 0 }; you.glide(f, chaseView()); }
$('#recentre').onclick = recentre;
$('#three').onclick = () => { if (nav) { set.three = !set.three; saveSet(); threeD(); return recentre(); } const tilted = map.getPitch() > 20; set.three = !(set.three && tilted); saveSet(); threeD(); map.easeTo({ pitch: set.three ? 60 : 0, zoom: set.three ? Math.max(map.getZoom(), areas.has(...map.getCenter().toArray()) ? 15.6 : 0) : map.getZoom(), duration: 900 }); };
$('#north').onclick = () => { if (me.follow === 'chase') follow('centre'); you.hold = performance.now() + 600; map.easeTo({ bearing: 0, pitch: 0 }); };
map.on('rotate', () => { const b = map.getBearing(); $('#north').hidden = Math.abs(b) < 1 || !!nav; $('#north svg').style.transform = `rotate(${-b}deg)`; });

// ---------------------------------------------------------------- sheets
let live = null, aimTick = null, onClose = null, sheetName = '';
function sheet(name, ...kids) { const s = $('#sheet'), same = sheetName === name && !s.hidden, top = s.scrollTop; sheetName = name; if (!same) { const f = onClose; onClose = null; f?.(); } s.className = name; s.replaceChildren(...kids.flat().filter(Boolean)); s.hidden = false; s.scrollTop = same ? top : 0; document.body.classList.add('sheet'); if (!same) { live = null; aimTick = null; } return s; }
function closeSheet() { $('#sheet').hidden = true; sheetName = ''; live = null; aimTick = null; document.body.classList.remove('sheet'); const f = onClose; onClose = null; f?.(); }
const X = (fn = closeSheet) => h('button.close', { 'aria-label': 'Close', onclick: fn }, icon('x'));
const btn = (cls, ic, text, fn, p = {}) => h('button.btn' + cls, { onclick: fn, ...p }, ic && icon(ic), text);
const row = (ic, col, t, s, d, fn) => h('button.row', { onclick: fn }, h('span.g', { style: { background: col } }, icon(ic)), h('span.t', null, h('b', { dir: 'auto' }, t), s && h('small', { dir: 'auto' }, s)), d && h('span.d', null, d));
const seg = (opts, val, fn) => { const e = h('div.seg', { role: 'group' }, opts.map(([v, t, ic]) => h('button', { 'aria-pressed': String(v === val), onclick: ev => { e.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === ev.currentTarget))); fn(v); } }, ic && icon(ic), t))); return e; };
const toggle = (t, sub, on, fn) => { const b = h('button.sw', { role: 'switch', 'aria-checked': String(on), onclick: () => { on = !on; b.setAttribute('aria-checked', String(on)); fn(on); } }, h('span', null, t, sub && h('small', null, sub)), h('i')); return b; };

// ------------------------------------------------------- coverage bar
function cover() {
  const c = map.getCenter(), a = areas.has(c.lng, c.lat), z = map.getZoom(), busy = areas.active, act = $('#cover-act'), n = areas.list.filter(x => x.ready).length; $('#cover').classList.toggle('ok', !!a);
  if (busy) { $('#cover-title').textContent = `Saving ${busy.name}`; $('#cover-sub').textContent = busy.state === 'finishing' ? 'Almost done' : busy.total ? `${Math.floor(busy.got / busy.total * 100)}% of ${fmtBytes(busy.total)}. Keep the app open` : 'Measuring'; act.textContent = 'View'; act.className = 'quiet'; act.onclick = offlineSheet; return; }
  $('#cover-title').textContent = a ? 'Streets saved' : z < 7 ? 'Whole world' : 'Not saved'; if (!worldOK) $('#cover-title').textContent = 'Not saved yet';
  $('#cover-sub').textContent = a ? a.name : z < 7 ? (n ? `${n} ${n === 1 ? 'area' : 'areas'} saved` : 'Zoom in to save') : navigator.onLine && set.live !== false ? (z >= 14 ? 'Live streets' : 'Zoom in for live streets') : 'Overview only';
  act.textContent = a || z < 7 ? 'My maps' : 'Save area'; act.className = a || z < 7 ? 'quiet' : ''; act.onclick = a || z < 7 ? offlineSheet : () => saveMode();
}
$('#cover').onclick = () => offlineSheet(); let coverT = 0, viewT = 0; map.on('move', () => { if (nav || coverT) return; coverT = setTimeout(() => { coverT = 0; cover(); }, 120); });
map.on('moveend', () => { if (viewT || nav) return; viewT = setTimeout(() => { viewT = 0; if (nav) return; const c = map.getCenter(); S.put('meta', 'view', { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing() }).catch(() => {}); }, me.follow ? 4000 : 700); });
areas.addEventListener('change', () => { cover(); if (sheetName === 'offline') offlineSheet(); });

// ------------------------------------------------------------ save an area
// Pick a real place first, see its name, country and outline, choose how much of it, then save.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const relDate = r => { if (!r) return ''; const [y, m, d] = r.slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const flag = cc => cc ? String.fromCodePoint(...[...cc].map(c => 127397 + c.charCodeAt(0))) : '';
const canSave = () => { if (iOS && !installed) { welcome(); return false; } if (!navigator.onLine) { toast('You need a connection to save a new area. Areas already saved keep working.'); return false; } return true; };
const pickArea = () => { if (canSave()) openSearch(r => saveMode(r.box ? r : { ...r, kind: 'hood', box: aroundBox(r.at, 5) }), 'area'); };
const kmBox = ([w, s, e, n]) => [dist([w, (s + n) / 2], [e, (s + n) / 2]) / 1000, dist([w, s], [w, n]) / 1000];
const scaleBox = ([w, s, e, n], f) => { const x = (w + e) / 2, y = (s + n) / 2; return [x - (e - w) / 2 * f, y - (n - s) / 2 * f, x + (e - w) / 2 * f, y + (n - s) / 2 * f]; };
function sizesOf(r) { // a town is saved whole; a big city also offers its centre
  const k = kmBox(r.box), mean = Math.sqrt(k[0] * k[1]), half = 6.5, c = [r.at[0] - half / (111.32 * Math.cos(r.at[1] * Math.PI / 180)), r.at[1] - half / 111.32, r.at[0] + half / (111.32 * Math.cos(r.at[1] * Math.PI / 180)), r.at[1] + half / 111.32];
  return r.kind === 'city' && mean > 17 ? [['centre', 'Centre', c], ['city', 'Whole city', r.box], ['wide', 'And around', scaleBox(r.box, 1.5)]] : [['city', r.kind === 'airport' ? 'Airport' : r.me ? 'Close by' : r.kind === 'hood' ? 'District' : 'Whole town', r.box], ['wide', 'And around', scaleBox(r.box, 2)], ['far', 'Wider', scaleBox(r.box, 3.5)]];
}
function saveMode(place) {
  if (!canSave()) return; if (sheetName === 'save') closeSheet(); if (!(place && place.box)) place = null; follow(''); mark(null); clearRoute();
  const sizes = place && sizesOf(place); let layers = new Set(Object.keys(LAYERS)), range, ctl, timer, size = place ? (sizes[0][0] === 'centre' && kmBox(place.box)[0] * kmBox(place.box)[1] > 900 ? 'centre' : 'city') : '', about = place;
  let own = ''; const head = h('h2', { dir: 'auto' }), where = h('p.where', { dir: 'auto' }), big = h('div.big', null, '…'), note = h('p', null, 'Measuring this area'), sub = r => [flag(r.cc), r.sub].filter(Boolean).join('  ');
  const label = () => { const n = about ? title(about) : 'This area'; head.textContent = own || (size === 'centre' ? `Central ${n}` : n); where.textContent = about ? (own ? [`${about.inside === false ? 'Near' : 'In'} ${n}`, about.sub].filter(Boolean).join(', ') : sub(about)) : ''; go.lastChild.textContent = `Save ${head.textContent}`; };
  const rename = h('button.ic', { 'aria-label': 'Give it your own name', onclick: () => { const q = h('input.field', { type: 'text', maxlength: 60, autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', 'aria-label': 'Your name for this area', dir: 'auto' }); q.value = head.textContent; const done = () => { if (!q.isConnected) return; own = q.value.trim(); label(); named.replaceChildren(head, rename); }; q.onblur = done; q.onkeydown = e => { if (e.key === 'Enter') q.blur(); }; named.replaceChildren(q, h('button.btn', { onclick: () => q.blur() }, 'Done')); q.focus(); q.select(); } }, icon('pencil')), named = h('div.headline', null, head, rename);
  const go = btn('.main.wide', 'download', 'Save', async () => { navigator.storage?.persist?.(); const r = range, l = [...layers], n = head.textContent, info = { sub: about?.sub || '', cc: about?.cc || '' }; closeSheet(); await areas.add(n, r, l, info); offlineSheet(); }, { disabled: true });
  const pick = place && seg(sizes.map(([k, t]) => [k, t]), size, v => { size = v; label(); show(500); });
  const s = sheet('save', X(), h('button.finder', { onclick: pickArea }, icon('search'), h('span', null, 'Search for another place')), named, where, pick, h('div.nums', null, big, note),
    h('details', null, h('summary', null, 'What to include'), toggle('Buildings', 'Outlines and heights', true, on => { on ? layers.add('buildings') : layers.delete('buildings'); measure(); }), toggle('Businesses and house numbers', 'Needed to search for shops and addresses', true, on => { for (const k of ['places', 'addresses']) on ? layers.add(k) : layers.delete(k); measure(); })), h('div.acts', null, go));
  document.body.classList.add('framing'); $('#frame').hidden = false; const rect = $('#frame i');
  const space = () => { const wide = innerWidth >= 760, top = 20 + parseFloat(getComputedStyle($('#top')).top) - 10; return { left: wide ? column() + 8 : 18, right: innerWidth - 18, top, bottom: wide ? innerHeight - 30 : Math.max(top + 150, innerHeight - s.offsetHeight - 16) }; };
  function lay(ratio) { const a = space(), W = a.right - a.left, H = a.bottom - a.top; let w = W, h = H; if (ratio) { w = Math.min(W, H * ratio); h = w / ratio; } const x = a.left + (W - w) / 2, y = a.top + (H - h) / 2; Object.assign(rect.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }); return { top: y, left: x, right: innerWidth - x - w, bottom: innerHeight - y - h }; }
  function show(ms) { const b = sizes.find(z => z[0] === size)[2], k = kmBox(b), pad = lay(Math.min(1.8, Math.max(.6, k[0] / k[1]))); map.fitBounds(b, { padding: pad, pitch: 0, bearing: 0, duration: ms, linear: false }); }
  function measure() { clearTimeout(timer); ctl?.abort(); go.disabled = true; big.textContent = '…'; note.textContent = 'Measuring'; note.className = ''; timer = setTimeout(async () => { if (map.isMoving()) return; // measured again as soon as the map rests
    const f = rect.getBoundingClientRect(), a = map.unproject([f.left, f.bottom]), b = map.unproject([f.right, f.top]); range = boundsToRange([a.lng, a.lat, b.lng, b.lat]); const my = ctl = new AbortController(), mid = [(a.lng + b.lng) / 2, (a.lat + b.lat) / 2];
    const inside = p => p[0] > a.lng && p[0] < b.lng && p[1] > a.lat && p[1] < b.lat; if (place && inside(place.at)) { about = place; label(); } else { const c = await ask('framed', { box: [a.lng, a.lat, b.lng, b.lat] }).catch(() => null); if (my !== ctl) return; about = c; if (!sizes || size) { size = ''; pick?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', 'false')); } label(); if (c && !c.inside && !own) { head.textContent = `Near ${title(c)}`; go.lastChild.textContent = 'Save this area'; } }
    const km = [dist([a.lng, mid[1]], [b.lng, mid[1]]), dist([a.lng, a.lat], [a.lng, b.lat])];
    if (tileCount(range) > MAX_TILES) { big.textContent = 'Too big'; note.textContent = 'Zoom in, or save it in several pieces.'; note.className = 'warn'; return; }
    try { const p = await areas.estimate(range, [...layers], my.signal); if (my !== ctl) return; const st = await navigator.storage?.estimate?.().catch(() => null), free = st?.quota ? st.quota - st.usage : Infinity;
      big.textContent = fmtBytes(p.bytes); const tight = p.bytes * KEEP > free * .95; note.textContent = !p.jobs.length ? 'There is no street data here.' : tight ? `Not enough space. About ${fmtBytes(free)} is free for this app.` : `download, about ${fmtBytes(p.bytes * KEEP)} kept. ${fmtDist(km[0])} by ${fmtDist(km[1])}. Use Wi-Fi.`; note.className = tight ? 'warn' : ''; go.disabled = tight || !p.jobs.length;
    } catch (e) { if (my !== ctl || e.name === 'AbortError') return; big.textContent = 'No answer'; note.replaceChildren('The map server could not be reached. ', h('button.link', { onclick: measure }, 'Try again')); note.className = 'warn'; }
  }, 350); }
  // moving the map by hand turns the chosen size into a free frame
  const moved = e => { if (e.originalEvent && size) { size = ''; pick?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', 'false')); label(); } }, resized = () => { size && sizes ? show(0) : lay(); measure(); };
  map.on('movestart', moved); map.on('moveend', measure); addEventListener('resize', resized);
  onClose = () => { ctl?.abort(); clearTimeout(timer); map.off('moveend', measure); map.off('movestart', moved); removeEventListener('resize', resized); $('#frame').hidden = true; document.body.classList.remove('framing'); };
  label(); if (place) show(map.getZoom() < 4 ? 2200 : 1400); else { lay(); map.easeTo({ pitch: 0, bearing: 0, duration: 0, ...(map.getZoom() < 8.5 && { zoom: 10.5 }) }); } measure();
}
async function saveAround() { if (!canSave()) return; closeSearch(); toast('Finding you', 20000); startCompass(); try { const at = await whereAmI(); $('#toast').hidden = true; const c = await ask('near', { at, big: true }).catch(() => null), box = aroundBox(at, 6); saveMode({ ...(c || { kind: 'hood', name: 'Around me', sub: '' }), kind: 'hood', me: true, at, box }); } catch { pickArea(); } }

// ---------------------------------------------------------------- my maps
const PACK = 'world', WORLD = __WORLD_FILES__, WORLD_BYTES = __WORLD_BYTES__;
let worldOK = false, worldGot = 0, worldBusy = null;
const SW = 'serviceWorker' in navigator && !location.search.includes('nosw') ? navigator.serviceWorker : null;
const storeApp = async () => { try { const r = await SW?.register('/sw.js'); if (r && navigator.onLine) r.update().catch(() => {}); } catch (e) { console.warn('sw', e); } };
const appStored = async () => !SW || !!(await SW.getRegistration().catch(() => null))?.active; // the map is no use without a signal unless the app itself is on the phone too
async function checkWorld() { try { const c = await caches.open(PACK); worldOK = (await Promise.all([appStored(), ...WORLD.map(f => c.match(f))])).every(Boolean); } catch { worldOK = false; } return worldOK; }
function getWorld() {
  return worldBusy ??= (async () => {
    if (await checkWorld()) return true; worldGot = 0; const c = await caches.open(PACK);
    await Promise.all(WORLD.map(async f => { for (let n = 0; ; n++) { let mine = 0; try {
      if (await c.match(f)) return; const r = await fetch(f, { cache: 'no-store' }); if (!r.ok) throw new Error('answered ' + r.status); const parts = [], rd = r.body.getReader(); let shown = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); mine += value.length; worldGot += value.length; if (Date.now() - shown > 150) { shown = Date.now(); if (sheetName === 'welcome') welcome(); else if (sheetName === 'offline') offlineSheet(); } }
      await c.put(f, new Response(new Blob(parts), { headers: { 'Content-Type': 'application/octet-stream' } })); return;
    } catch (e) { worldGot -= mine; if (n > 3) throw e; console.warn('world, trying again', e.message); await new Promise(r => setTimeout(r, 700 * 2 ** n)); } } }));
    worldGot = WORLD_BYTES; tileW.postMessage({ type: 'reload' }); const w = map.getSource('world'); w?.setTiles([w.tiles[0].split('?')[0] + '?' + (++rev)]); getLights(); if (sheetName === 'welcome') welcome();
    for (const t = Date.now(); !await appStored() && Date.now() - t < 90000; await new Promise(r => setTimeout(r, 500))) if (!await SW.getRegistration()) await storeApp(); // only then is it safe to say so
    await checkWorld(); cover(); if (!worldOK) throw new Error('the app itself is not stored yet'); return true;
  })().finally(() => { worldBusy = null; if (sheetName === 'welcome') welcome(); else if (sheetName === 'offline') offlineSheet(); });
}
const bar = f => h('div.bar', null, h('i', { style: { width: Math.min(100, f * 100) + '%' } }));
function areaRow(a) {
  const old = a.ready && areas.latest && a.release !== areas.latest, pct = a.total ? a.got / a.total : 0, busy = a.state === 'saving' || a.state === 'finishing';
  return h('div.row', null, h('button.t', { onclick: () => { closeSheet(); map.fitBounds(rangeBounds(a.range), { padding: 40 }); }, style: { textAlign: 'start' } }, h('b', { dir: 'auto' }, a.name), h('small', { dir: 'auto' }, [flag(a.cc), a.sub].filter(Boolean).join('  ')),
    a.ready && !busy && h('small', null, `${fmtBytes(a.kept)}. Map from ${relDate(a.release)}`), busy && h('small', null, a.state === 'finishing' ? 'Almost done' : a.total ? `${fmtBytes(a.got)} of ${fmtBytes(a.total)}` : 'Measuring'), a.queued && h('small', null, 'Waiting its turn'), !busy && !a.queued && !a.ready && h('small', null, a.total ? `Paused at ${Math.floor(pct * 100)}%` : 'Not started'), a.error && h('small.warn', null, a.error), (busy || (!a.ready && a.total > 0)) && bar(a.state === 'finishing' ? 1 : pct)),
    busy ? h('button.ic', { 'aria-label': `Pause ${a.name}`, onclick: () => areas.pause(a) }, icon('pause')) : !a.ready || a.done.length ? h('button.ic', { 'aria-label': `Resume ${a.name}`, onclick: () => areas.run(a) }, icon('play')) : old && h('button.ic', { 'aria-label': `Update ${a.name}`, onclick: () => areas.run(a) }, icon('refresh-cw')),
    h('button.ic', { 'aria-label': `More for ${a.name}`, onclick: () => areaSheet(a) }, icon('ellipsis')));
}
function areaSheet(a) {
  const busy = areas.active === a, old = a.ready && areas.latest && a.release !== areas.latest, q = h('input.field', { type: 'text', id: 'area-name', maxlength: 60, autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', dir: 'auto' }); q.value = a.name;
  const store = async e => { e?.preventDefault(); const n = q.value.trim().replace(/\s+/g, ' '); q.blur(); if (n && n !== a.name) { a.name = n; await areas.persist(); areas.emit(); toast('Renamed', 2500); } offlineSheet(); };
  sheet('name', X(offlineSheet), h('h2', { dir: 'auto' }, a.name), h('p', { dir: 'auto' }, [flag(a.cc), a.sub].filter(Boolean).join('  ')), a.ready && h('p', null, `${fmtBytes(a.kept)} on this phone. Map from ${relDate(a.release)}`), h('label', { for: 'area-name' }, 'Your name for it'), h('form.naming', { onsubmit: store }, q, btn('.main', null, 'Save', store)),
    h('div.acts', null, btn('', 'map', 'Show on the map', () => { closeSheet(); map.fitBounds(rangeBounds(a.range), { padding: 40 }); }), old && !busy && btn('', 'refresh-cw', 'Update', () => { areas.run(a); offlineSheet(); }), btn('', 'trash-2', 'Delete', () => confirmDelete(a))));
}
function confirmDelete(a) { sheet('delete', X(offlineSheet), h('h2', { dir: 'auto' }, `Delete ${a.name}?`), h('p', null, 'Its streets, search and directions will no longer work without a connection. You can save it again later.'), h('div.acts', null, btn('.go', 'trash-2', 'Delete area', async () => { await areas.remove(a); offlineSheet(); }), btn('', null, 'Keep it', offlineSheet))); }
async function offlineSheet() {
  for (const a of areas.list) if (a.sub == null) { a.sub = ''; const [w, s, e, n] = rangeBounds(a.range); ask('framed', { box: [w, s, e, n] }).then(c => { a.sub = `${c.inside ? 'Covers' : 'Near'} ${title(c)}, ${c.sub}`; a.cc = c.cc; areas.persist(); if (sheetName === 'offline') offlineSheet(); }).catch(() => { a.sub = null; }); }
  const old = areas.list.filter(a => a.ready && areas.latest && a.release !== areas.latest && !a.queued && areas.active !== a);
  sheet('offline', X(), h('h2', null, 'My offline maps'),
    h('div.row', { style: { marginTop: '10px' } }, h('span.t', null, h('b', null, 'The whole world'), h('small', null, worldOK ? `Countries, highways, cities and towns, and every hospital, police station, fuel, pharmacy, water point and toilet. ${fmtBytes(WORLD_BYTES)}` : worldBusy ? `${fmtBytes(worldGot)} of ${fmtBytes(WORLD_BYTES)}` : 'Not on this phone yet'), worldBusy && bar(worldGot / WORLD_BYTES)), worldOK ? h('span.tick', { 'aria-label': 'Saved' }, icon('check')) : !worldBusy && h('button.ic', { 'aria-label': 'Download the world map', onclick: () => { getWorld().catch(worldFail); offlineSheet(); } }, icon('download'))),
    ...areas.list.map(areaRow), !areas.list.length && h('p', { style: { padding: '12px 0' } }, 'No streets saved yet. Save each place you might need before you travel; everything in it then works with no signal.'),
    h('div.acts', null, btn('.main', 'square-plus', 'Save an area', pickArea), old.length > 0 && btn('', 'refresh-cw', `Update ${old.length === 1 ? old[0].name : `all ${old.length}`}`, () => old.forEach(a => areas.run(a)))),
    areas.latest && h('p', null, old.length ? `A newer map from ${relDate(areas.latest)} is out.` : areas.list.some(a => a.ready) ? `Up to date. The newest map is from ${relDate(areas.latest)}.` : `The newest map is from ${relDate(areas.latest)}.`),
    h('h3', null, 'Your places'), pins.map(p => row(...look(p), title(p), second(p) || (isOwn(p) ? p.sub : p.sub || p.cat) || '', me.at && fmtDist(dist(me.at, p.at)), () => { placeCard(p); goTo(p, 16.5); })), !pins.length && h('p', { style: { marginTop: 0 } }, 'Home, work, a campsite, where you parked. Any spot, any name.'), h('div.acts', null, btn(pins.length ? '' : '.main', 'map-pin-plus', 'Save a place', saveSheet)),
    h('h3', null, 'You on the map'), row(set.look.as === 'walk' ? 'footprints' : 'car', 'var(--flare)', 'Your car and your look', 'Choose the car, the colour, your jacket', '', () => lookSheet()),
    h('h3', null, 'Settings'),
    h('div.set', null, h('label', null, 'Names'), seg([['en', 'English'], ['local', 'Local'], ['both', 'Both']], set.names, v => { set.names = v; saveSet(); restyle(); })),
    h('div.set', null, h('label', null, 'Distance'), seg([['metric', 'km'], ['imperial', 'miles']], set.units, v => { set.units = v; saveSet(); })),
    h('div.set', null, h('label', null, 'Colours'), seg([['auto', 'Auto'], ['day', 'Day'], ['night', 'Night']], set.theme, v => { set.theme = v; saveSet(); restyle(); })),
    toggle('Live streets when online', 'Shows and searches what you have not saved. Uses mobile data: the map squares you look at or search around come from Overture Maps', set.live !== false, on => { set.live = on; saveSet(); liveTiles(); reloadTiles(); cover(); }),
    problems.length > 0 && h('div.acts', null, btn('.bare', 'share', `Share error report (${problems.length})`, shareProblems), btn('.bare', null, 'Clear', () => { problems = []; S.put('meta', 'log', []); offlineSheet(); })),
    h('p', { style: { fontSize: '14px', marginTop: '20px' } }, 'Version __APPV__. Map data © OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri, Foursquare, Meta, OpenAddresses, ESA WorldCover and Natural Earth. Live traffic and opening hours need a connection and are not included.'));
}
async function shareProblems() { const text = `No Bars __APPV__\n${navigator.userAgent}\n${problems.map(p => `${new Date(p.t).toISOString().slice(0, 16)} x${p.n} ${p.m}`).join('\n')}`; try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Report copied'); } } catch (e) { if (e.name !== 'AbortError') toast('Could not share the report'); } }
const worldFail = e => { noteProblem('world', e); console.warn('world', e?.message || e); return toast('The world map did not finish downloading. Open My maps to try again.', 5000); };

// ---------------------------------------------------------------- welcome
function welcome() {
  if (iOS && !installed) return sheet('welcome', X(), h('h2', null, 'Put No Bars on your Home Screen first'), h('p', null, 'iPhone keeps Home Screen apps and Safari pages apart. Maps you save from the Home Screen app stay there and open with no signal.'),
    h('ol.how', null, h('li', null, icon('share'), 'Tap the Share button in Safari'), h('li', null, icon('square-plus'), 'Choose Add to Home Screen, then Add'), h('li', null, icon('map'), 'Open No Bars from your Home Screen')), h('div.acts', null, btn('.bare', null, 'Look around here first', closeSheet)));
  const p = worldGot / WORLD_BYTES;
  sheet('welcome', X(() => { S.put('meta', 'seen', 1); closeSheet(); }), h('h2', null, worldOK ? 'The world is on your phone' : 'Putting the world on your phone'),
    h('p', null, worldOK ? 'Every country, highway, city and town now opens with no signal. So does the closest hospital, police, fuel, pharmacy, water and toilet, wherever you are.' : 'Countries, highways, cities and towns, and the closest help anywhere on earth. This happens once.'), !worldOK && [bar(p), h('p', null, p < 1 ? `${fmtBytes(worldGot)} of ${fmtBytes(WORLD_BYTES)}` : 'Almost done')],
    h('h3', null, 'Next: save your streets'), h('p', { style: { marginTop: 0 } }, 'Street maps of the whole planet are hundreds of gigabytes, more than any phone holds. Save the cities you live in and travel to, and search and directions work there with no signal.'),
    h('div.acts', null, btn('.main', 'locate-fixed', 'Save streets around me', () => { S.put('meta', 'seen', 1); saveAround(); }), btn('', 'search', 'Choose a city', () => { S.put('meta', 'seen', 1); closeSheet(); pickArea(); })),
    !worldOK && !worldBusy && h('div.acts', null, btn('.wide', 'download', 'Try the world download again', () => { getWorld().catch(worldFail); welcome(); })));
}

// ----------------------------------------------------------------- search
// What is closest to you comes first. The map may be showing another country, so what it shows only counts when you ask for that.
const CATS = ['hospital', 'pharmacy', 'police', 'fuel', 'water', 'toilets', 'grocery', 'food', 'cafe', 'hotel', 'mosque', 'money', 'charging', 'transit', 'parking'];
const MANY = { hospital: 'Hospitals', clinic: 'Clinics', pharmacy: 'Pharmacies', police: 'Police and fire', water: 'Drinking water', toilets: 'Toilets', fuel: 'Fuel', charging: 'EV charging', grocery: 'Groceries', food: 'Food', cafe: 'Cafes', hotel: 'Places to stay', money: 'Banks and ATMs', mosque: 'Mosques', worship: 'Places of worship', transit: 'Stations', bus: 'Bus stops', airport: 'Airports', parking: 'Parking', park: 'Parks', sight: 'Sights', school: 'Schools', camp: 'Campgrounds' };
let onPick = null, saving = false, naming = false; // naming: the search came from Save a place
let side = 'me', town = '', cat = null, found = null, used = null, finds = 0, deeper = 0, stood = '', qT; // side: closest to me, or to what the map shows. used: the spot the list is measured from
const centre = () => map.getCenter().wrap().toArray(), myPlace = () => me.at || me.last?.at, from = () => (side === 'me' && myPlace()) || centre();
const unsure = () => side === 'me' && !myPlace() && me.watch !== null && !me.slow; // your position is on its way: nothing is called close before it is known
const standing = () => side === 'map' ? 'map' : me.at ? 'me' : [me.last && 'last', me.off ? 'off' : me.watch !== null ? (me.slow ? 'slow' : 'looking') : ''].join();
const measured = () => side === 'me' && me.at ? 'closest to you' : side === 'me' && me.last ? 'closest to where you last were' : town ? `closest to ${town}` : 'closest to the middle of the map';
const townish = r => r.kind === 'city' || r.kind === 'hood', headOf = r => { const k = r.part === 'Police' ? 'Police' : r.part ? 'Fire stations' : r.sure ? MANY[r.group] : ''; return r.focus ? `${k} ${townish(r.focus) ? 'in' : 'near'} ${title(r.focus)}` : k ? `${k} ${measured()}` : measured().replace('c', 'C'); };
const sides = () => side === 'map' || (myPlace() && map.getZoom() >= 8.5 && dist(myPlace(), centre()) > 3e4) ? seg([['me', 'Near me', 'locate-fixed'], ['map', `Near ${town || 'the map'}`, 'map']], side, v => { side = v; found ? find() : blank(); }) : null;
const looking = t => h('p.looking', { role: 'status' }, t), working = on => $('#results').setAttribute('aria-busy', on); // working: more may still come, so VoiceOver waits with reading
// Without a position nothing can be close to you: say so, and offer to use it
const locateRow = () => side === 'map' || me.at ? null : me.watch !== null ? (me.slow ? h('p.note', null, `Still looking for your position${me.last ? '' : `, so this is around ${town || 'the middle of the map'} for now`}. Near a window or outside is fastest.`) : looking('Finding you')) : row(me.off ? 'locate-off' : 'locate-fixed', 'var(--flare)', 'Show what is closest to you', me.off ? (iOS ? 'Location is off. Turn it on in Settings, Privacy & Security, Location Services, Safari Websites, then tap here' : 'Location is blocked for this site. Allow it in your browser, then tap here') : 'Uses your position. The exact spot stays on this phone', '', () => { startGPS(); draw(); });
function openSearch(pick, how) {
  onPick = typeof pick === 'function' ? pick : null; saving = how === 'area'; naming = how === 'name'; side = 'me'; cat = found = null; deeper = 0; town = ''; finds++; $('#q').placeholder = saving ? 'City, district or airport' : how === 'go' ? 'City, town or street' : 'Search places, streets, cities'; $('#search').hidden = false; $('#toast').hidden = true; $('#q').value = '';
  if (!saving) { if (!me.off) startGPS(); if (map.getZoom() >= 8.5) ask('where', { at: centre() }).then(t => { town = title(t); if (!$('#search').hidden) draw(); }).catch(() => {}); } blank(); $('#q').focus(); }
function closeSearch() { finds++; $('#search').hidden = true; $('#q').blur(); if (found?.busy) ask('stop').catch(() => {}); found = null; }
$('#open-search').onclick = () => openSearch(); $('#search-close').onclick = closeSearch;
function blank() { found = null; used = from(); stood = standing(); working(false); if (saving) return $('#results').replaceChildren(h('h3', null, 'Which place do you want offline?'), row('locate-fixed', 'var(--flare)', 'Around me', 'Uses your position', '', saveAround), ...(map.getZoom() >= 7 ? [row('map', 'var(--sign)', 'What the map shows now', 'Then move the frame where you need it', '', () => { closeSearch(); saveMode(); })] : []), h('p.none', null, 'Or type any city, town, district or airport code in the world.')); const some = pins.slice(0, onPick ? 20 : 4), mine = some.length || !onPick ? [h('h3', null, 'Your places'), ...some.map(r => resultRow(r)), pins.length > some.length ? row('ellipsis', 'var(--soft)', `All ${pins.length} places`, '', '', () => { closeSearch(); offlineSheet(); }) : !onPick && row('map-pin-plus', 'var(--sign)', 'Save a place', pins.length ? '' : 'Home, work, a campsite: any spot, any name', '', () => { closeSearch(); saveSheet(); })] : [];
  $('#results').replaceChildren(...[onPick && !aiming() && row('map-pin-plus', 'var(--sign)', 'Point to it on the map', 'Move the map until the pin is on the spot', '', () => { const f = onPick; aimSheet({ title: 'Point to the spot', done: r => { closeSheet(); f({ ...r, name: r.sub }); } }); }), ...mine, ...(onPick ? [] : [h('h3', null, measured().replace('c', 'C')), sides(), locateRow(), h('div.cats', null, CATS.map(g => h('button', { onclick: () => nearby(g) }, h('span.g', { style: { background: GROUPS[g][2] } }, icon(GROUPS[g][1])), GROUPS[g][0])))])].filter(Boolean)); }
const aiming = () => document.body.classList.contains('aiming');
const WIDE = new Set(['city', 'hood', 'airport', 'region', 'country']);
const look = r => r.ic ? MARKS[r.ic].slice(0, 2) : r.kind === 'place' ? [GROUPS[r.group][1], GROUPS[r.group][2]] : r.kind === 'street' ? ['route', '#53615c'] : r.kind === 'airport' ? ['plane', '#3564d8'] : WIDE.has(r.kind) ? ['landmark', 'var(--sign)'] : ['map-pin', 'var(--flare)'];
const catOf = r => r.kind === 'place' ? r.cat && r.cat[0].toUpperCase() + r.cat.slice(1) : r.sub;
const subOf = r => [second(r), catOf(r) !== title(r) && catOf(r), r.addr || r.town].filter(Boolean).join(' · ');
function goTo(r, z) { follow(''); const a = openArea($('#sheet')); if (r.box) map.fitBounds(r.box, { padding: { left: a.left + 20, right: innerWidth - a.right + 20, top: a.top + 16, bottom: innerHeight - a.bottom + 20 }, duration: 1600, pitch: 0 }); else map.flyTo({ center: r.at, zoom: r.kind === 'country' ? 4.6 : r.kind === 'region' ? 6.5 : z || 16, offset: midOf(a), duration: 1600 }); }
const resultRow = (r, focus) => { const wide = WIDE.has(r.kind), away = focus ? '' : wide ? myPlace() && fmtDist(dist(myPlace(), r.at)) : fmtDist(dist(used || from(), r.at)), e = row(...look(r), title(r), [subOf(r), focus && !wide && `${fmtDist(r.dist)} from ${townish(focus) ? 'the centre' : 'there'}`].filter(Boolean).join(' · '), away, async () => {
  if (saving && (r.kind === 'country' || r.kind === 'region')) { $('#q').blur(); const l = await ask('cities', { cc: r.cc, rid: r.rid }).catch(() => []); return $('#results').replaceChildren(h('h3', null, `Largest places in ${title(r)}`), ...l.map(r => resultRow(r))); }
  closeSearch(); if (onPick) return onPick(r); placeCard(r); goTo(r, r.ic && 16.5); });
  if (r.cc && wide && !r.ic) { const g = e.querySelector('.g'); g.classList.add('flag'); g.textContent = flag(r.cc); } return e; };
// Not on the map? Then put it there yourself.
const addRow = q => row('map-pin-plus', 'var(--flare)', `Add “${q}” yourself`, saving ? 'Show where it is, name it, and keep its streets' : 'Show where it is and give it this name', '', () => { closeSearch(); aimSheet({ label: q, streets: saving }); });
// Under the list: how far it looked, and what to do if that was not enough
function note(r, near) {
  if (!found.busy && !near && r.top?.length) return null; const s = r.st || {}, say = t => h('p.note', null, t), here = r.focus ? title(r.focus) : side === 'me' && myPlace() ? 'you' : town || 'the middle of the map', what = r.sure ? MANY[r.group].toLowerCase() : `“${found.q.trim()}”`;
  if (found.busy) return looking(r.seeking ? `Looking for “${r.seeking}”` : near ? `Looking for more around ${here}` : `Looking around ${here}`); if (s.known && near && r.sure) return null;
  if (s.live === 'failed') return row('refresh-cw', 'var(--sign)', 'Try again', `The connection is too weak to look around ${here}`, '', find);
  if (s.live === 'spent' || (s.live === 'end' && !near)) return deeper > 3 ? say(`No ${what} found within ${fmtDist(s.end)} of ${here}.`) : row('search', 'var(--sign)', 'Look further', s.live === 'spent' ? `Looked ${fmtDist(Math.max(1000, s.reach))} around ${here}. Uses up to 6 MB more` : `No ${what} within ${fmtDist(s.end)} of ${here}`, '', () => { deeper++; find(); });
  if (s.live === 'off' && !s.saved) return say(navigator.onLine ? 'Live streets are off in My maps, so only what is on this phone was searched.' : `No connection, so only this phone was searched. It knows hospitals, police, fuel, pharmacies, water and toilets everywhere, and all there is in the areas you save.`);
  return near ? null : say(`No ${what} found around ${here}.`);
}
function draw() {
  if (!found) return $('#q').value.trim() ? undefined : blank(); stood = standing(); const { r, q, busy } = found, word = q.trim(), own = cat ? [] : ownPlaces(word), other = l => (l || []).filter(x => !own.some(p => p.name === x.name && dist(p.at, x.at) < 3)), mine = own.map(r => resultRow(r)), wait = unsure();
  if (saving) { const l = other(r), add = !busy && word.length > 1; return $('#results').replaceChildren(...[...mine, l[0]?.close && h('h3', null, 'Did you mean'), ...l.map(r => resultRow(r)), !mine.length && !l.length && h('div.none', null, busy ? 'Searching' : 'Nothing found. Check the spelling, or try the nearest bigger town.'), add && h('h3', null, l.length || mine.length ? 'Not what you meant?' : 'Not on the map?'), add && addRow(word)].filter(Boolean)); }
  const top = other(r.top), near = wait ? [] : other(r.near), world = other(r.world), far = wait ? [] : other(r.far), any = mine.length + top.length + near.length, add = !busy && !wait && !cat && !r.sure && !r.asks && word.length > 1 && (!onPick || naming) && top[0]?.kind !== 'point';
  $('#results').replaceChildren(...[!r.focus && sides(), ...mine, ...top.map(r => resultRow(r)), !r.focus && locateRow(), r.missed && near.length > 0 && h('p.note', null, `Could not find “${r.missed}”, so these are the ones ${measured()}.`), near.length > 0 && h('h3', null, headOf(r)), ...near.map(x => resultRow(x, r.focus)), !wait && top[0]?.kind !== 'point' && note(r, near.length + mine.length), world.length > 0 && h('h3', null, world[0].close ? 'Did you mean' : any ? 'Elsewhere in the world' : 'Cities and towns'), ...world.map(r => resultRow(r)), far.length > 0 && h('h3', null, 'Far away, on your saved maps'), ...far.map(r => resultRow(r)), add && h('h3', null, any + world.length + far.length ? 'Not what you meant?' : 'Not on the map?'), add && addRow(word)].filter(Boolean));
}
async function find() {
  clearTimeout(qT); working(true); const q = $('#q').value, n = ++finds, at = used = from(), show = (r, busy) => { if (n !== finds || $('#search').hidden || !r) return; found = { r, q, busy }; draw(); working(busy); };
  setTimeout(() => { if (n === finds && !found && !$('#search').hidden) $('#results').replaceChildren(looking('Searching')); }, 220);
  try { show(await (cat ? ask('nearby', { group: cat, at, more: deeper }, p => show(p, true)) : ask('search', { q, at, only: saving, more: deeper }, p => show(p, true))), false); } catch { show(saving ? [] : { near: [], st: { live: 'failed' }, group: cat, sure: !!cat, asks: true }, false); }
}
// Your position came, moved or was refused while the list is open: measure again
function refind() { if ($('#search').hidden || saving) return; if (side === 'me' && used && dist(used, from()) > 500) return $('#q').value.trim() ? find() : blank(); if (standing() !== stood) draw(); }
$('#q').oninput = () => { clearTimeout(qT); cat = null; deeper = 0; if (!$('#q').value.trim()) { finds++; ask('stop').catch(() => {}); return blank(); } working(true); qT = setTimeout(find, 140); };
$('#search-form').onsubmit = e => { e.preventDefault(); $('#q').blur(); };
function nearby(g) { cat = g; deeper = 0; $('#q').value = GROUPS[g][0]; $('#q').blur(); $('#results').scrollTop = 0; found = { r: { near: [], group: g, sure: true, st: {} }, q: '', busy: true }; draw(); find(); }

// ------------------------------------------------------------- place card
let spot = null; function mark(at) { spot?.remove(); spot = at && new maplibregl.Marker({ element: h('div.pin', null, icon('map-pin')), anchor: 'bottom' }).setLngLat(at).addTo(map); }
const pinOf = r => pins.find(p => p === r || (r.id != null && p.id === r.id)) || pins.find(p => p.name === r.name && p.kind === r.kind && dist(p.at, r.at) < 3);
const drawPins = () => map.getSource('mine')?.setData(mineShapes());
async function keepPins() { drawPins(); try { await S.put('meta', 'pins', pins); return true; } catch (e) { noteProblem('save place', e); toast('This place could not be stored. The phone may be out of space for this app.', 6000); return false; } }
const coord = at => `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`;
async function shareSpot(name, at) { const text = `${name}: ${coord(at)}`; try { if (navigator.share) await navigator.share({ text, url: `https://maps.apple.com/?ll=${at[1].toFixed(6)},${at[0].toFixed(6)}` }); else { await navigator.clipboard.writeText(text); toast('Coordinates copied'); } } catch (e) { if (e.name !== 'AbortError') toast(coord(at), 8000); } }
const aroundBox = (at, km) => { const k = km / 111.32, x = k / Math.cos(at[1] * Math.PI / 180); return [at[0] - x, at[1] - k, at[0] + x, at[1] + k]; };
const isOwn = r => r.kind === 'point' || r.kind === 'mine'; // a spot of yours, not something the map knows
// What a spot is close to, in words: the street if the map has it, and the town
const gapTo = (at, l) => { let best = 1e9; const k = Math.cos(at[1] * Math.PI / 180); for (let i = 1; i < l.length; i++) { const ax = (l[i - 1][0] - at[0]) * k, ay = l[i - 1][1] - at[1], bx = (l[i][0] - at[0]) * k, by = l[i][1] - at[1], dx = bx - ax, dy = by - ay, q = dx * dx + dy * dy, t = q ? clamp(-(ax * dx + ay * dy) / q) : 0; best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy) * 111320); } return best; };
function streetAt(at) {
  const p = map.project(at), ls = ['r-road', 'r-path'].filter(l => map.getLayer(l)); let best = null; if (!ls.length || map.getZoom() < 13.5) return null;
  for (const f of map.queryRenderedFeatures([[p.x - 90, p.y - 90], [p.x + 90, p.y + 90]], { layers: ls })) { const n = (set.names === 'en' && f.properties.en) || f.properties.n, g = f.geometry; if (!n || !/Line/.test(g.type)) continue; const d = Math.min(...(g.type === 'LineString' ? [g.coordinates] : g.coordinates).map(l => gapTo(at, l))); if (!best || d < best.d) best = { n, d }; } return best && best.d < 120 ? best.n : null;
}
async function whereabouts(at) { const st = streetAt(at), t = await ask('where', { at }).catch(() => null); if (!t) return st || coord(at); const town = [title(t), t.country].filter(Boolean).join(', '); return st ? `${st}, ${town}` : t.inside || t.dist < 4000 ? town : `${fmtDist(t.dist)} from ${town}`; }
// Say where a spot is as soon as the map there is drawn
function tellWhere(el, at, then) { const now = async () => { const t = await whereabouts(at); if (!el.isConnected) return; put(el, t); then?.(t); }; now(); map.once('idle', () => el.isConnected && now()); }

function placeCard(r) {
  const pin = pinOf(r), wide = WIDE.has(r.kind), saved = areas.has(...r.at), spotOf = isOwn(r); r = pin || r; clearRoute(); mark(pin ? null : r.at);
  const near = h('p', { dir: 'auto' }, spotOf ? r.sub || coord(r.at) : [catOf(r), r.addr || r.town].filter(Boolean).join(' · ') || coord(r.at));
  const go = r.kind !== 'country' && r.kind !== 'region' && btn(spotOf && !pin ? '' : '.main', 'corner-up-right', 'Directions', () => directions(r));
  const keep = pin ? btn('', 'pencil', 'Rename', () => nameSheet(pin)) : spotOf ? btn('.main', 'map-pin-plus', 'Name and save', () => nameSheet(r)) : btn('', 'map-pin-plus', 'Save', async () => { const p = await addPin(r); placeCard(p); toast('Saved with its name on the map', 5000, ['Rename', () => nameSheet(p)]); });
  sheet('place', X(), h('h2', { dir: 'auto' }, pin && h('span.badge', { style: { background: MARKS[pin.ic][1] } }, icon(MARKS[pin.ic][0])), title(r)), second(r) && h('div.alt', { dir: 'auto' }, second(r)), near, me.at && h('p', null, `${fmtDist(dist(me.at, r.at))} from you`),
    h('div.acts', null, ...(spotOf && !pin ? [keep, go] : [go, keep]), btn('', 'share', 'Share', () => shareSpot(title(r), r.at)), r.tel && h('a.btn', { href: 'tel:' + r.tel.replace(/[^+\d]/g, '') }, icon('phone'), 'Call'),
      !saved && r.kind !== 'country' && r.kind !== 'region' && btn('', 'download', 'Get its streets offline', () => saveMode(r.box ? r : { ...r, kind: 'hood', box: aroundBox(r.at, 5) })), pin && btn('', 'trash-2', 'Remove', () => dropPin(pin))));
  if (spotOf && !(pin && r.sub)) tellWhere(near, r.at, t => { r.sub = t; });
  onClose = () => { if (!cur.route && !cur.keep) mark(null); };
}
async function addPin(r, more = {}) { const p = { ...r, addr: r.addr || r.town, id: newId(), ic: 'star', t: Date.now(), ...more }; for (const k of ['score', 'dist', 'close', 'fit', 'help', 'sure', 'town']) delete p[k]; pins = [p, ...pins]; await keepPins(); return p; }
function dropPin(p) { const i = pins.indexOf(p); pins = pins.filter(x => x !== p); keepPins(); closeSheet(); toast(`Removed ${title(p)}`, 6500, ['Undo', () => { pins.splice(Math.max(0, i), 0, p); keepPins(); placeCard(p); }]); }

// --- save a place: one door for everything
function saveSheet() {
  const fresh = me.at && Date.now() - me.t < 60000; sheet('keep', X(), h('h2', null, 'Save a place'), h('p', null, 'Give it any name you like, even if the map does not know it.'),
    h('div', { style: { marginTop: '10px' } }, row('locate-fixed', 'var(--flare)', 'Where I am now', fresh ? `Known to within ${fmtDist(Math.max(5, me.acc))}` : 'Uses your position', '', saveHere), row('map-pin-plus', 'var(--sign)', 'Point to it on the map', 'Move the map until the pin is on the spot', '', () => aimSheet()), row('search', 'var(--sign)', 'Search for it', 'By name, street or coordinates', '', () => openSearch(r => nameSheet(r), 'name'))),
    h('h3', null, 'For when there is no signal'), row('square-plus', 'var(--sign)', 'A whole city or area', 'Its streets, search and directions, all offline', '', pickArea));
}
async function saveHere() { startCompass(); if (!(me.at && Date.now() - me.t < 60000)) toast('Finding you', 24000); try { const p = await whereAmI(), f = you.f, at = (f && !f.lost && dist(f.at, p) < 60 ? f.at : p).slice(); $('#toast').hidden = true; // where the figure stands
     nameSheet({ kind: 'point', name: 'Where you are', at }, { here: me.acc }); } catch { /* already explained */ } }

// Put a spot in the middle of the part of the map that is not covered
const openArea = s => { const wide = innerWidth >= 760, top = parseFloat(getComputedStyle($('#top')).top) + ($('#top').offsetHeight ? 58 : 0), low = s.hidden ? 90 : s.offsetHeight; return wide ? { left: column(), right: innerWidth, top: 0, bottom: innerHeight } : s.classList.contains('name') ? { left: 0, right: innerWidth, top: s.offsetHeight, bottom: innerHeight } : { left: 0, right: innerWidth, top, bottom: innerHeight - low }; };
const midOf = a => [(a.left + a.right) / 2 - innerWidth / 2, (a.top + a.bottom) / 2 - innerHeight / 2];
function lookAt(at, s, zoom, ms = 700) { const a = openArea(s); follow(''); map.easeTo({ center: at, zoom, offset: midOf(a), pitch: 0, bearing: 0, duration: ms }); }

// Move the map under a fixed pin. o: { label, at, streets, title, go, done }
function aimSheet(o = {}) {
  follow(''); clearRoute(); mark(null); closeSearch(); const near = h('p.where', { dir: 'auto' }), hint = h('p', null, 'Move the map until the pin is on the spot.'); let last = 0;
  const go = btn('.main', 'check', o.go || 'This is the spot', () => { const at = here(), done = o.done || (r => nameSheet(r, o)); done({ kind: 'point', name: 'Dropped pin', sub: near.textContent, at }); });
  const s = sheet('aim', X(), h('button.finder', { onclick: () => openSearch(r => aimSheet({ ...o, at: r.at, wide: WIDE.has(r.kind) }), 'go') }, icon('search'), h('span', null, 'Far away? Go to its city first')), h('h2', { dir: 'auto' }, o.title || (o.label ? `Where is ${o.label}?` : 'Point to the place')), hint, near, h('div.acts', null, go, btn('', 'locate-fixed', 'Where I am', async () => { startCompass(); try { lookAt(await whereAmI(), s, Math.max(17, map.getZoom())); } catch { /* already explained */ } })));
  document.body.classList.add('aiming'); calm(); const pin = $('#aim'); pin.hidden = false; let tip; const here = () => map.unproject(tip).toArray(), lay = () => { const a = openArea(s); tip = [(a.left + a.right) / 2, (a.top + a.bottom) / 2]; Object.assign(pin.style, { left: tip[0] + 'px', top: tip[1] + 'px' }); }; // what is saved is always what the pin points at
  const tell = async () => { const n = ++last, z = map.getZoom(); put(hint, z < 14 ? 'Zoom in and move the map until the pin is on the spot.' : 'Move the map until the pin is on the spot.'); go.disabled = z < 8; const t = await whereabouts(here()); if (n === last && near.isConnected) put(near, t); };
  lay(); map.on('moveend', tell); addEventListener('resize', lay); const lift = () => pin.classList.add('up'), rest = () => pin.classList.remove('up'); map.on('movestart', lift); map.on('moveend', rest); map.once('idle', () => near.isConnected && tell());
  onClose = () => { map.off('moveend', tell); map.off('movestart', lift); map.off('moveend', rest); removeEventListener('resize', lay); pin.hidden = true; pin.classList.remove('up'); document.body.classList.remove('aiming'); calm(); };
  const from = o.at || (me.at && Date.now() - me.t < 9e5 && (map.getZoom() < 12 || dist(me.at, map.getCenter().toArray()) < 3000) ? me.at : null); if (from) lookAt(from, s, o.wide ? 14.5 : Math.max(16.5, map.getZoom())); else { map.easeTo({ pitch: 0, bearing: 0, duration: 300 }); tell(); }
}

// Give a place your own name. r: a saved pin, a place from the map, or just a spot
function nameSheet(r, o = {}) {
  const pin = pinOf(r), own = isOwn(r); let ic = o.ic || pin?.ic || 'star', streets = null, plan = null;
  const q = h('input.field', { type: 'text', id: 'place-name', maxlength: 60, autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'done', placeholder: own ? 'Home, Grandma, good fishing spot' : mapName(r), dir: 'auto' }); q.value = o.label ?? (pin ? title(pin) : own ? '' : mapName(r));
  const near = h('p', { dir: 'auto' }, own ? r.sub || coord(r.at) : [r.label && mapName(r), catOf(r), r.addr || r.town].filter(Boolean).join(' · ') || coord(r.at)), miss = h('p.warn', { hidden: true, role: 'alert' }, 'Type a name first, or pick Home, Work or another picture below.');
  const names = Object.values(MARKS).map(m => m[3]).filter(Boolean), marks = h('div.marks', { role: 'group', 'aria-label': 'Picture on the map' }, Object.entries(MARKS).map(([k, [i, c, t, n]]) => h('button', { 'aria-label': t, title: t, 'aria-pressed': String(k === ic), style: { background: c }, onclick: e => { ic = k; for (const b of marks.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); if (n && (!q.value.trim() || names.includes(q.value.trim()))) { q.value = n; miss.hidden = true; } } }, icon(i))));
  const store = async e => {
    e?.preventDefault(); if (go.disabled) return; const name = q.value.trim().replace(/\s+/g, ' ') || (own ? '' : mapName(r)); if (!name) { miss.hidden = false; q.focus(); return; } q.blur(); const label = own || name !== mapName(r) ? name : undefined, get = streets && plan; go.disabled = true; navigator.storage?.persist?.();
    const change = { ic, label, at: r.at, ...(own && { kind: 'mine', name, en: '', sub: near.textContent }) }; let p = pin; if (p) { Object.assign(p, change); await keepPins(); } else p = await addPin(r, change);
    closeSheet(); placeCard(p); lookAt(p.at, $('#sheet'), map.getZoom(), 600); if (!get) return toast(pin ? 'Changed' : `${name} is saved. Find it in search or My maps`, 4000); const t = await ask('where', { at: r.at }).catch(() => null); areas.add(name, plan.range, plan.layers, { sub: t ? [`${t.inside || t.dist < 4000 ? 'In' : 'Near'} ${title(t)}`, t.sub].filter(Boolean).join(', ') : '', cc: t?.cc || '' }); toast(`${name} is saved. Its streets are downloading now, so keep the app open`, 5500);
  };
  const go = btn('.main', null, 'Save', store), form = h('form.naming', { onsubmit: store }, q, go), more = h('div');
  const s = sheet('name', X(() => { closeSheet(); mark(null); }), h('h2', null, pin ? 'Change this place' : 'Name this place'), near, h('label', { for: 'place-name' }, 'Your name for it'), form, miss, marks, more, own && h('div.acts', null, btn('', 'move', 'Move the pin', () => aimSheet({ label: q.value.trim() || undefined, ic, at: r.at, go: 'Put it here', streets: o.streets, done: n => nameSheet({ ...r, at: n.at, sub: n.sub }, { label: q.value, ic, streets: o.streets }) }))), o.here > 40 && h('p', null, `Your position is only known to about ${fmtDist(o.here)}, so check the pin.`));
  q.oninput = () => { miss.hidden = true; }; mark(r.at); lookAt(r.at, s, Math.max(r.box ? 13 : 16.5, map.getZoom())); if (own) tellWhere(near, r.at); if (!q.value) q.focus();
  // its streets too, so that directions work there with no signal
  if (!pin && navigator.onLine && !(iOS && !installed) && !areas.has(...r.at) && r.kind !== 'country' && r.kind !== 'region') { streets = true; const size = h('small', null, 'Measuring'), ctl = new AbortController(), range = boundsToRange(r.box && !own ? r.box : aroundBox(r.at, 5)), layers = Object.keys(LAYERS), sw = toggle('Keep the streets around it offline', ' ', true, on => { streets = on; }); sw.querySelector('small').replaceWith(size); more.replaceChildren(sw); onClose = () => ctl.abort();
    if (tileCount(range) > MAX_TILES) sw.remove(); else areas.estimate(range, layers, ctl.signal).then(p => { if (!p.jobs.length) return sw.remove(); plan = { range, layers }; put(size, `${fmtBytes(p.bytes)} download. Then directions work there with no signal`); }).catch(e => { if (e.name !== 'AbortError') sw.remove(); }); }
  else if (!pin && areas.has(...r.at)) more.replaceChildren(h('p.tickline', null, icon('check'), 'Its streets are already on this phone'));
}
const ownPlaces = q => { const f = fold(q.trim()); return f.length < 1 ? [] : pins.filter(p => [p.label, p.name, p.en].some(n => n && ` ${fold(n)}`.includes(` ${f}`))); };

let held = false, lifted = -1e9; // after a finger was held down, the tap reported as it lifts is not another wish
map.on('click', async e => {
  if (performance.now() - lifted < 700) return; if (nav || /framing|aiming/.test(document.body.className)) return; const b = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], fs = map.queryRenderedFeatures(b, { layers: ['mine', 'p-poi', 'b-amenity', 'w-place'].filter(l => map.getLayer(l)) }), own = fs.find(f => f.layer.id === 'mine'), pin = own && pins.find(p => p.id === own.properties.i);
  if (pin) return placeCard(pin); if (you.on && you.f && (q => Math.hypot(q.x - e.point.x, q.y - 16 - e.point.y) < 26)(map.project(you.f.at))) return lookSheet(you.kind, closeSheet);
  if (!fs.length) { if (['place', 'offline'].includes(sheetName)) closeSheet(); return; } const f = fs[0], at = f.geometry.coordinates;
  if (f.layer.id === 'w-place') { const r = { kind: 'city', name: f.properties.n, en: f.properties.en || '', sub: '', at }; placeCard(r); ask('near', { at }).then(c => { if (sheetName === 'place' && dist(c.at, at) < 5000) placeCard({ ...c }); }).catch(() => {}); return; }
  const amen = f.layer.id === 'b-amenity', z = amen ? 13 : 14, n = 2 ** z, x = Math.floor((at[0] + 180) / 360 * n), s = Math.sin(at[1] * Math.PI / 180), y = Math.floor((.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  const d = await ask('detail', { kind: amen ? 'w' : 't', z, x, y, i: f.properties.i }).catch(() => null); placeCard(d && d.name === f.properties.n ? d : { kind: 'place', group: f.properties.g, name: f.properties.n, en: f.properties.en || '', cat: GROUPS[f.properties.g]?.[0] || '', at });
});
{ let t, p0; const drop = ll => { if (nav || /framing|aiming/.test(document.body.className)) return; navigator.vibrate?.(10); placeCard({ kind: 'point', name: 'Dropped pin', sub: coord(ll), at: ll }); };
  map.on('touchstart', e => { clearTimeout(t); held = false; if (e.points.length > 1) return; p0 = e.point; t = setTimeout(() => { held = true; drop(e.lngLat.toArray()); }, 550); }); map.on('touchmove', e => { if (p0 && e.point.dist(p0) > 9) clearTimeout(t); }); for (const k of ['touchend', 'touchcancel', 'movestart']) map.on(k, () => { clearTimeout(t); if (held && k !== 'movestart') { held = false; lifted = performance.now(); } }); map.on('contextmenu', e => drop(e.lngLat.toArray())); }

// ------------------------------------------------------------- directions
function setRoute(r) { cur.route = r; map.getSource('route')?.setData(line(r?.line)); map.getSource('gap')?.setData(gapShape()); }
function clearRoute() { if (cur.route) setRoute(null); }
let trip = null;
async function directions(to, start, roads) { // roads: squares whose roads come from the live map, as they are not saved
  let origin = start; trip = { to, start }; const mine = trip; const swap = () => openSearch(r => directions(to, r));
  const head = () => [X(() => { trip = null; clearRoute(); closeSheet(); mark(null); }), h('h2', { dir: 'auto' }, `To ${title(to)}`), h('button.btn.bare', { onclick: swap, style: { padding: '6px 0', minHeight: '44px', justifyContent: 'start', textAlign: 'start' } }, icon('locate-fixed'), origin ? `From ${title(origin)}` : 'From where you are. Tap to change'), seg([['drive', 'Drive', 'car'], ['walk', 'Walk', 'footprints']], set.mode, v => { set.mode = v; saveSet(); directions(to, start); })];
  const doing = h('p', { style: { marginTop: '16px' }, role: 'status' }, roads ? 'Getting the roads for this trip' : origin || me.at ? 'Working out the way' : 'Finding where you are'); cur.keep = true; sheet('route', ...head(), doing); cur.keep = false; mark(to.at);
  if (!origin) { try { await whereAmI(); } catch { if (trip === mine) sheet('route', ...head(), h('p', { style: { marginTop: '16px' } }, 'Your location is not available. Choose a starting place instead.'), h('div.acts', null, btn('.main', 'search', 'Choose a start', swap))); return; } }
  if (trip !== mine) return; const a = origin ? origin.at : me.at, r = await ask('route', { from: a, to: to.at, mode: set.mode, roads }, p => put(doing, `Getting the roads for this trip, ${p.got} of ${p.of}`)).catch(e => ({ error: e.message })); if (trip !== mine) return;
  if (r.error) {
    clearRoute(); const more = !roads && navigator.onLine && set.live !== false && dist(a, to.at) < 1.2e5 ? await areas.roads(a, to.at).catch(() => null) : null; if (trip !== mine) return; if (more && more.bytes < 8e6) return directions(to, start, more.tiles);
    const why = roads ? { start: 'There is no road close to the start.', end: 'There is no road close to that place.', none: 'No way was found between the two.' }[r.error] || 'Directions could not be worked out.' : { start: areas.has(...a) ? 'There is no road close to the start.' : 'The streets where you start are not saved on this phone.', end: areas.has(...to.at) ? 'There is no road close to that place.' : `The streets around ${title(to)} are not saved on this phone.`, none: 'No saved roads connect the two. Save one area that covers the whole trip.' }[r.error] || 'Directions could not be worked out.';
    return sheet('route', ...head(), h('div.nums', null, h('div.big', null, fmtDist(dist(a, to.at))), h('span', null, 'in a straight line')), h('p', null, why), h('div.acts', null, more && more.bytes < 7e7 && btn('.main', 'route', `Use live roads, ${fmtBytes(more.bytes)}`, () => directions(to, start, more.tiles)), !origin && btn('.go', 'compass', 'Point me there', () => pointTo(to)), btn('', 'download', 'Save the area', () => { const b = new maplibregl.LngLatBounds(a, a).extend(to.at); map.fitBounds(b, { padding: { top: 90, bottom: 380, left: 60, right: 60 }, animate: false, maxZoom: 12 }); saveMode(); })));
  }
  setRoute(r); const b = r.line.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(r.line[0], r.line[0])), arrive = new Date(Date.now() + r.time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const list = h('div.steps', null, r.steps.map(s => row(stepIcon(s), 'var(--sign)', stepText(s, set.names), s.dist ? fmtDist(s.dist) : '', '', () => map.easeTo({ center: s.at, zoom: 16.5 }))));
  const again = () => directions(to, start), mini = h('button.mini', { 'aria-label': r.mode === 'drive' ? 'Change your car' : 'Change how you look', onclick: () => lookSheet(r.mode, again) }); picture(mini, r.mode);
  const sh = sheet('route', ...head(), h('div.nums.with', null, h('div', null, h('div.big', null, fmtTime(r.time)), h('span', null, `${fmtDist(r.dist)}, arrive ${arrive}`), h('p', null, r.mode === 'drive' ? 'Time without traffic. Live traffic needs a connection.' : 'At an easy walking pace.'), roads && h('p', null, 'These roads are not saved. Save the area to find your way there with no signal.')), mini),
    h('div.acts', null, origin ? btn('.go', 'play', 'Preview', () => startNav(r, to, again)) : [btn('.go', 'navigation', 'Start', () => startNav(r, to)), btn('', 'play', 'Preview', () => startNav(r, to, again))], btn('', 'compass', 'Point me there', () => pointTo(to))), h('h3', null, 'Turn by turn'), list);
  if (!origin) b.extend(me.at); map.fitBounds(b, { padding: innerWidth >= 760 ? { top: 90, bottom: 60, left: column() + 24, right: 80 } : { top: 124, bottom: Math.min(sh.offsetHeight, innerHeight * .55) + 26, left: 44, right: 44 }, maxZoom: 16, pitch: 0, bearing: 0, duration: 700 });
  onClose = () => { if (!nav && sheetName !== 'look') { trip = null; clearRoute(); mark(null); } };
}
function pointTo(to) {
  startCompass(); startGPS(); clearRoute(); const arrow = icon('navigation'), d = h('div.big', { style: { textAlign: 'center' } }), t = h('p', { style: { textAlign: 'center' } }); trip = null; const T = to.at;
  sheet('point', X(() => { closeSheet(); mark(null); }), h('h2', { dir: 'auto' }, title(to)), h('div.dial', null, arrow), d, t); mark(T); const dirs = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const tick = () => { if (!me.at) { d.textContent = 'Waiting for GPS'; return; } const b = bearing(me.at, T), hd = me.course ?? me.heading; arrow.style.transform = `rotate(${b - (hd ?? 0) - 45}deg)`; d.textContent = fmtDist(dist(me.at, T)); t.textContent = hd == null ? `Head ${dirs[Math.round(b / 45) % 8]}. The arrow shows the direction with north at the top.` : `Head ${dirs[Math.round(b / 45) % 8]}, following the arrow. This is a straight line, so watch for water and private land.`; }; live = tick; aimTick = tick; tick();
}

// ------------------------------------------------------------- navigation
function say(t) { if (!set.voice || !('speechSynthesis' in globalThis)) return; const u = new SpeechSynthesisUtterance(t); u.lang = 'en'; const v = speechSynthesis.getVoices().filter(v => v.localService && /^en/i.test(v.lang)); u.voice = v.find(x => x.lang === navigator.language) || v[0] || null; speechSynthesis.cancel(); speechSynthesis.speak(u); }
const guideFor = (r, quiet) => new Guide(r, { say: quiet ? () => {} : say, pref: set.names, imperial: set.units === 'imperial' });
// back: only for a preview, where to go when it ends. The trip is then played with made-up positions
async function startNav(r, to, back) {
  if (nav) stopNav(); follow(''); const g = guideFor(r, !!back), path = new Path(r.line, g.cum), mine = nav = { g, to, path, free: false, u: null, back, demo: null }; onClose = null; startCompass(); you.as(r.mode);
  if (back) { mine.demo = new Preview(g, path, you.motion); you.play = now => mine.demo.frame(now); } else { you.motion.along(path, r.mode === 'walk'); say(stepText(r.steps[0], set.names)); }
  document.body.classList.add('nav'); document.body.classList.toggle('demo', !!back); $('#sign').hidden = false; calm(); barNav(); stepNav(!back && me.at ? { at: me.at, acc: me.acc, speed: me.speed, course: me.course, t: performance.now() } : null); measureRoom(); recentre();
  const relock = async () => { if (nav === mine && document.visibilityState === 'visible') mine.lock = await navigator.wakeLock?.request('screen').catch(() => null); }; mine.relock = relock; document.addEventListener('visibilitychange', relock); await relock();
}
function stopNav() {
  const n = nav; document.removeEventListener('visibilitychange', n.relock); n.lock?.release?.().catch(() => {}); nav = null; document.body.classList.remove('nav', 'demo'); $('#sign').hidden = $('#recentre').hidden = true; globalThis.speechSynthesis?.cancel?.(); calm(); for (const k of ['done', 'turn']) map.getSource(k)?.setData(EMPTY); you.play = null;
  if (n.demo) you.motion.reset(); you.motion.along(null, you.kind === 'walk'); if (me.at) you.fix({ at: me.at, acc: me.acc, speed: n.demo ? 0 : me.speed, course: me.course, t: performance.now() }); else if (n.demo) { you.f = null; map.triggerRepaint(); } you.as(asNow());
}
function endNav() { const back = nav.back, there = !back && nav.u?.arrived && nav.to; stopNav(); movedT = -1e9; $('#meter').hidden = true; you.hold = performance.now() + 600; map.easeTo({ pitch: 0, bearing: 0, padding: FLAT, duration: back ? 0 : 500 }); if (back) return back(); trip = null; setRoute(null); mark(null); closeSheet(); if (there) placeCard(there); }
const put = (e, t) => { if (e.textContent !== t) e.textContent = t; };
function barNav() { // made once, then only its words change, so a tap is never lost
  const n = nav, u = n.u, r = n.g.r; if (!n.ui || sheetName !== 'nav') {
    n.ui = { big: h('div.big'), sub: h('p') }; const voice = h('button.ic', { onclick: () => { set.voice = !set.voice; saveSet(); if (!set.voice) globalThis.speechSynthesis?.cancel?.(); talk(); } }), talk = () => { voice.replaceChildren(icon(set.voice ? 'volume-2' : 'volume-x')); voice.setAttribute('aria-label', set.voice ? 'Turn voice off' : 'Turn voice on'); }; talk();
    const hold = h('button.ic', { onclick: () => { if (n.demo.ended) return startNav(r, n.to, n.back); n.demo.paused = !n.demo.paused; n.ui.pause(); you.wake(); } }); n.ui.pause = () => { const [ic, t] = n.demo?.ended ? ['rotate-ccw', 'Play again'] : n.demo?.paused ? ['play', 'Play'] : ['pause', 'Pause']; if (hold.getAttribute('aria-label') === t) return; hold.replaceChildren(icon(ic)); hold.setAttribute('aria-label', t); };
    sheet('nav', h('div.navbar', null, h('div.t', null, n.ui.big, n.ui.sub), n.demo ? hold : voice, n.demo && !trip?.start && btn('.go', null, 'Start', () => startNav(r, n.to), { style: { flex: 'none' } }), btn(n.demo ? '' : '.go', null, n.demo ? 'Close' : 'End', endNav, { style: { flex: 'none' } })));
  }
  const left = u ? u.left : r.dist, time = u ? u.time : r.time; put(n.ui.big, u?.arrived ? 'Arrived' : n.demo ? 'Preview' : fmtTime(time)); n.ui.pause(); const off = u?.arrived && !n.demo ? dist(me.at, n.to.at) : 0;
  put(n.ui.sub, n.lost && !n.demo ? 'Looking for GPS' : u?.arrived ? n.demo ? 'The end of this trip' : off > 25 ? `${fmtDist(off)} from the pin` : 'You are there' : n.demo ? `${fmtDist(left)} to go` : `${fmtDist(left)}, arrive ${new Date(Date.now() + time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
}
async function stepNav(fix) { // fix: a new position, ready for the figure
  const n = nav, at = n?.demo ? you.f?.at || n.path.point(0) : me.at; if (!n || !at) return; const u = n.u = n.g.update(at, n.demo ? 5 : me.acc, n.demo ? n.demo.s : null), lost = u.off, el = $('#sign'); if (fix) { n.fix = fix; you.fix({ ...fix, done: lost || (n.g.r.mode === 'walk' && u.away > Math.max(16, me.acc)) ? null : u.done }); }
  const name = u.arrived ? title(n.to) : lost ? `${fmtDist(u.away)} away. Finding a new way` : u.step.type === 'arrive' ? title(n.to) : stepText(u.step, set.names), far = u.arrived ? 'Arrived' : lost ? 'Off the route' : fmtDist(u.toStep), next = !lost && !u.arrived && u.next && u.step.dist < 150 && u.next.type !== 'arrive' ? stepText(u.next, set.names) : '', ic = u.arrived ? 'flag' : lost ? 'undo-2' : stepIcon(u.step), key = [name, far, next, ic].join('|');
  if (key !== n.key) { n.key = key; el.className = lost && !u.arrived ? 'lost' : ''; el.replaceChildren(icon(ic), h('div', null, h('div.d', null, far), h('div.n', { dir: 'auto' }, name), next && h('div.then', null, `Then ${next.toLowerCase().slice(0, 5)}${next.slice(5)}`))); } barNav();
  if (u.arrived || !lost || n.demo || n.busy || n.g.r.straight || Date.now() - (n.tried || 0) < 6000) return;
  n.busy = true; n.tried = Date.now(); const r = await ask('route', { from: me.at, to: n.to.at, mode: n.g.r.mode }).catch(() => null); if (nav !== n) return; n.busy = false; if (r && !r.error) { setRoute(r); n.g = guideFor(r); n.path = new Path(r.line, n.g.cum); n.turn = null; you.motion.along(n.path, r.mode === 'walk'); say('New route.'); stepNav(n.fix && { ...n.fix, at: me.at, t: performance.now() }); }
}
// The road already travelled fades, and an arrow on the road shows the next turn.
function trail(f) {
  const n = nav, w = n.path, u = n.u; map.getSource('done')?.setData(f.s > 2 ? line(w.slice(f.s - 700, f.s)) : EMPTY);
  const at = u && !u.arrived && !u.off && u.step.type !== 'arrive' ? n.g.cum[u.step.i] : null, mpp = 78271.5 * Math.cos(f.at[1] * Math.PI / 180) / 2 ** map.getZoom(), key = at == null || at - f.s > 90 * mpp * 8 ? '' : `${at}|${Math.round(map.getZoom() * 3)}`; if (key === n.turn) return; n.turn = key; if (!key) return map.getSource('turn')?.setData(EMPTY);
  const a = w.slice(at - 46 * mpp, at + 46 * mpp), end = at + 46 * mpp, tip = w.point(end); map.getSource('turn')?.setData({ type: 'FeatureCollection', features: [line(a), { type: 'Feature', properties: { b: w.dir(end, 6 * mpp, 0) ?? 0 }, geometry: { type: 'Point', coordinates: tip } }] });
}
// While you are on the way: only the places that matter for the trip, and buildings you can see the road through.
const CALM = { drive: ['fuel', 'charging', 'parking', 'hospital', 'police', 'airport'], walk: ['hospital', 'pharmacy', 'police', 'water', 'toilets', 'transit', 'mosque', 'grocery', 'park', 'sight'] };
function calm() {
  for (const id of ['p-poi', 'b-amenity']) { if (!map.getLayer(id)) continue; if (nav) { full[id] ??= map.getFilter(id); map.setFilter(id, ['in', ['get', 'g'], ['literal', CALM[nav.g.r.mode]]]); } else if (full[id]) { map.setFilter(id, full[id]); delete full[id]; } }
  const low = !!nav || me.follow === 'chase' || document.body.classList.contains('aiming'), T = (k, v) => map.setPaintProperty('h-3d', 'fill-extrusion-' + k, v); if (!map.getLayer('h-3d') || low === !!full.high) return; // no tower may stand between you and the road
  if (low) { full.high = ['height', 'base', 'opacity'].map(k => map.getPaintProperty('h-3d', 'fill-extrusion-' + k)); const upTo = (v, m) => ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.3, ['min', m, v]]; T('height', upTo(['coalesce', ['get', 'h'], 6], 14)); T('base', upTo(['coalesce', ['get', 'b'], 0], 13)); T('opacity', .5); } else { ['height', 'base', 'opacity'].forEach((k, i) => T(k, full.high[i])); full.high = null; }
}

// ------------------------------------------------------- your car, and you
let studio = null; const shots = new Map(); // one small canvas for the chooser and the pictures on buttons
async function getStudio() { const m = await you.ready; if (!studio || studio.gone) studio = new Portrait(m); return studio; }
async function picture(el, kind) { // a small still of your car or you
  const key = [kind, isNight(), JSON.stringify(set.look)].join(); try { if (!shots.has(key)) { const st = await getStudio(); st.draw({ kind, look: set.look, night: isNight(), az: kind === 'walk' ? 152 : 38, el: kind === 'walk' ? 8 : 20, pose: { go: 1, phase: .06 }, w: 264, h: 216, near: 1.04 }); shots.set(key, st.canvas.toDataURL()); } el.replaceChildren(h('img', { src: shots.get(key), alt: '' }), icon('pencil')); } catch (e) { noteProblem('picture', e); el.hidden = true; }
}
async function lookSheet(tab = asNow(), back = offlineSheet) {
  const L = set.look, stage = h('div.stage'), body = h('div'); let turn = 34, last = 0, drag = null, phase = 0, open = true, st = null; const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const change = (k, v) => { L[k] = v; saveSet(); you.wake(); map.triggerRepaint(); }, words = (list, k) => seg(list.map(([v, t]) => [v, t]), L[k], v => change(k, v));
  const colours = (label, list, k) => h('div.pick', { role: 'group', 'aria-label': label }, h('label', null, label), h('div.swatches', null, list.map(([v, n, c]) => h('button', { 'aria-label': n, 'aria-pressed': String(L[k] === v), style: { background: c }, onclick: e => { for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); change(k, v); } }))));
  const fill = () => body.replaceChildren(...(tab === 'walk' ? [words(STYLES, 'style'), colours('Jacket', JACKETS, 'jacket'), colours('Skin', SKINS, 'skin'), colours('Hair', HAIRS, 'hair')] : [words(CARS, 'car'), colours('Colour', PAINTS, 'paint')])); fill();
  sheet('look', X(back), h('h2', null, 'You on the map'), stage, seg([['drive', 'Your car', 'car'], ['walk', 'On foot', 'footprints']], tab, v => { tab = v; turn = v === 'walk' ? 150 : 34; fill(); }), body,
    h('div.pick', { style: { marginTop: '18px' } }, h('label', null, 'Show me as'), seg([['auto', 'Auto'], ['drive', 'Car'], ['walk', 'On foot']], L.as, v => { change('as', v); you.as(asNow()); })), h('p', null, 'Auto shows the car when you move fast and you when you walk. Directions always match the way you travel.'), h('div.acts', null, btn('.main', 'check', 'Done', back)));
  if (tab === 'walk') turn = 150; onClose = () => { open = false; if (st) st.canvas.remove(); };
  stage.addEventListener('pointerdown', e => { drag = [e.clientX, turn]; stage.setPointerCapture?.(e.pointerId); }); stage.addEventListener('pointermove', e => { if (drag) turn = drag[1] - (e.clientX - drag[0]) * .6; }); for (const k of ['pointerup', 'pointercancel']) stage.addEventListener(k, () => { drag = null; });
  try { st = await getStudio(); } catch (e) { noteProblem('studio', e); stage.hidden = true; return; } if (!open) return; stage.append(st.canvas);
  const spin = now => { if (!open) return; requestAnimationFrame(spin); if (now - last < 28) return; const dt = Math.min(.1, (now - last) / 1000); last = now; if (!drag && !still) turn += dt * 16; phase = (phase + dt * .93) % 1; const k = Math.min(2, devicePixelRatio || 1), w = Math.round(stage.clientWidth * k), g = Math.round(stage.clientHeight * k); if (!w || !g) return; if (st.gone) { open = false; return; } st.draw({ kind: tab, look: L, night: isNight(), az: turn, el: tab === 'walk' ? 8 : 17, pose: tab === 'walk' ? { go: still ? 0 : 1, phase } : {}, w, h: g }); }; requestAnimationFrame(spin);
}

// --------------------------------------------------------------- stranded
cur.track = (await S.get('meta', 'track').catch(() => null)) || [];
function addTrack() { const l = cur.track[cur.track.length - 1]; if (me.acc > 60 || (l && dist(l, me.at) < Math.max(8, me.acc / 2))) return; cur.track.push(me.at); map.getSource('track')?.setData(line(cur.track)); S.put('meta', 'track', cur.track).catch(() => {}); }
function followBack() { const l = cur.track.slice().reverse(); if (me.at) l.unshift(me.at); let d = 0; for (let i = 1; i < l.length; i++) d += dist(l[i - 1], l[i]); cur.recording = false; const s = { type: 'depart', name: '', i: 0, dist: d, time: d / 1.2, at: l[0] }, e = { type: 'arrive', name: '', i: l.length - 1, dist: 0, time: 0, at: l[l.length - 1] }, r = { line: l, dist: d, time: d / 1.2, steps: [s, e], mode: 'walk', straight: true, from: l[0], to: e.at }; trip = null; setRoute(r); startNav(r, { name: 'where your path began', at: e.at }); }
async function strandedSheet() {
  const c = h('div.coords', null, 'Finding you'), info = h('p', null, 'GPS works with no signal. Outside with open sky is fastest.'), town = h('p'), calls = h('div'), help = h('div'), rec = h('div'); let placed = null, cc = '';
  sheet('sos', X(), h('h2', null, 'Where you are'), c, info, town, calls, h('div.acts', null, btn('', 'message-square', 'Text my location', () => { if (!me.at) return toast('Waiting for GPS'); location.href = `sms:${iOS ? '&' : '?'}body=${encodeURIComponent(`I need help. I am at ${coord(me.at)} (within ${Math.round(me.acc)} m). https://maps.apple.com/?ll=${me.at[1].toFixed(6)},${me.at[0].toFixed(6)}`)}`; }), btn('', 'share', 'Share', () => me.at ? shareSpot('My location', me.at) : toast('Waiting for GPS'))), rec, h('h3', null, 'Closest help'), help, h('p', { style: { fontSize: '14px', marginTop: '16px' } }, 'A phone with no bars can still reach emergency services through any network in range. iPhone 14 and later can also text them by satellite: dial the emergency number and follow the prompt.'));
  const drawRec = () => { const n = cur.track.length; rec.replaceChildren(h('h3', null, 'Retrace your steps'), h('p', { style: { marginTop: 0 } }, cur.recording ? `Recording your path while the app is open. ${n} points so far.` : n > 1 ? `You have a recorded path with ${n} points.` : 'Record the way you walk, then follow it back.'), h('div.acts', { style: { marginTop: '10px' } }, btn('', cur.recording ? 'pause' : 'footprints', cur.recording ? 'Stop recording' : n > 1 ? 'Start a new path' : 'Record my path', () => { cur.recording = !cur.recording; if (cur.recording) { cur.track = []; map.getSource('track')?.setData(EMPTY); if (me.at) addTrack(); } drawRec(); }), n > 1 && btn('.main', 'undo-2', 'Follow it back', followBack))); };
  const drawCalls = () => { const n = SOS[cc] || '112', a = AMB[cc]; calls.replaceChildren(h('a.call', { href: 'tel:' + n }, icon('phone'), h('span', null, a ? 'Call police' : 'Call emergency services'), h('b', null, n)), ...(a ? [h('a.call', { href: 'tel:' + a }, icon('phone'), h('span', null, 'Call an ambulance'), h('b', null, a))] : [])); };
  drawRec(); drawCalls();
  live = async () => { if (!me.at) return; c.textContent = coord(me.at); info.textContent = `Accurate to about ${fmtDist(Math.max(5, me.acc))}${me.alt != null ? `. ${Math.round(set.units === 'imperial' ? me.alt * 3.28084 : me.alt).toLocaleString('en')} ${set.units === 'imperial' ? 'ft' : 'm'} above sea level` : ''}.`; if (cur.recording) drawRec();
    if (placed && dist(placed, me.at) < 300) return; placed = me.at; const at = me.at;
    ask('near', { at }).then(t => { town.textContent = `${fmtDist(t.dist)} from ${title(t)}, ${t.country || ''}`; cc = t.cc; drawCalls(); }).catch(() => {});
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], found = (await Promise.all([['hospital', 2], ['police', 1, 'Police'], ['police', 1, 'Fire station'], ['pharmacy', 1], ['water', 1], ['fuel', 1], ['grocery', 1]].map(([group, max, part]) => ask('nearby', { group, part, at, max, quiet: true }).then(r => r.near, () => [])))).flat();
    help.replaceChildren(...(found.length ? found.map(r => row(...look(r), title(r), [catOf(r) !== title(r) && catOf(r), r.addr || r.town].filter(Boolean).join(' · '), `${fmtDist(r.dist)} ${dirs[Math.round(bearing(at, r.at) / 45) % 8]}`, () => { map.jumpTo({ center: r.at, zoom: 15 }); placeCard(r); })) : [h('p', { style: { marginTop: 0 } }, 'The list of hospitals, police and water is not on this phone yet. Open My maps with a connection to get it.')])); };
  live(); startCompass(); whereAmI().catch(e => { if (me.at) return; c.textContent = 'No position yet'; info.textContent = e?.code === 1 ? 'Location is turned off for this app. Turn it on, then open this again.' : 'Still looking. Go outside with open sky, or near a window, and keep this open. With no signal the first fix can take a few minutes.'; });
}
$('#sos').onclick = strandedSheet; $('#add').onclick = saveSheet;

// ------------------------------------------------------------------ start
await checkWorld(); cover();
if (SW) { // A newer version may take over at any time, also while this page was still starting: then turn into it. After a first visit what was stored is usually what is running
  const turn = async () => { if (await fetch('/').then(async r => (await r.text()).includes('data-build="__BUILD__"'), () => true)) return;
    if (!nav && !areas.active && performance.now() < 30000 && $('#search').hidden && !document.body.classList.contains('framing')) location.reload(); else toast('No Bars was updated.', 9000, ['Restart', () => location.reload()]); };
  SW.addEventListener('controllerchange', turn); if (SW.controller) turn(); storeApp(); }
if (!(await S.get('meta', 'seen').catch(() => 0)) || (iOS && !installed)) welcome();
if (!worldOK && navigator.onLine) getWorld().catch(worldFail); else getLights();
if (navigator.onLine) areas.check().then(r => { const old = areas.list.filter(a => a.ready && a.release !== r); if (old.length) toast(`A newer map is out (${relDate(r)}). Update in My maps.`, 5000); }).catch(() => {});
areas.resume(); document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; cover(); setTimeout(() => areas.resume(), 1500); });
addEventListener('offline', cover); addEventListener('online', () => { reloadTiles(); cover(); if (found && !$('#search').hidden) find(); areas.resume(); if (!worldOK) getWorld().catch(worldFail); areas.check().catch(() => {}); });
if (navigator.permissions) navigator.permissions.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') startGPS(); else if (p.state === 'denied') me.off = true; }).catch(() => {});

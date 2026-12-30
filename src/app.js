import * as maplibregl from 'maplibre-gl';
import ICONS from 'virtual:icons';
import { mapStyle } from './map-style.js';
import { Areas, boundsToRange, rangeBounds, tileCount, MAX_TILES, KEEP } from './areas.js';
import { LAYERS } from './live.js';
import { Guide, stepText, stepIcon, SOS, AMB } from './guide.js';
import { GROUPS, dist, bearing, fmtDist as fd, fmtBytes, fmtTime } from './geo.js';
import * as S from './store.js';

const $ = s => document.querySelector(s), root = document.documentElement;
const icon = (n, cls = 'i') => { const t = document.createElement('template'); t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ICONS['map-pin']}</svg>`; return t.content.firstChild; };
// h('div.cls', {onclick}, ...children): text is always text, never markup
function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split('.'), e = document.createElement(t); if (cls.length) e.className = cls.join(' '); if (t === 'button') e.type = 'button';
  for (const k in props || {}) { const v = props[k]; if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') Object.assign(e.style, v); else e.setAttribute(k, v === true ? '' : v); }
  e.append(...kids.flat().filter(k => k != null && k !== false)); return e;
}
document.querySelectorAll('[data-i]').forEach(e => e.append(icon(e.dataset.i)));
let toastT; const toast = (m, ms = 3200) => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms); };

const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const region = (navigator.language.split('-')[1] || '').toUpperCase();
const set = Object.assign({ names: /^en/i.test(navigator.language) ? 'en' : 'local', units: ['US', 'GB', 'LR', 'MM'].includes(region) ? 'imperial' : 'metric', theme: 'auto', voice: true, mode: 'drive' }, await S.get('meta', 'settings').catch(() => null));
const saveSet = () => S.put('meta', 'settings', { ...set });
const fmtDist = m => fd(m, set.units === 'imperial');
const title = r => (set.names === 'en' && r.en) || r.name;
const second = r => r.en && r.en !== r.name ? (set.names === 'en' ? r.name : r.en) : '';
const mq = matchMedia('(prefers-color-scheme: dark)'); const isNight = () => set.theme === 'night' || (set.theme === 'auto' && mq.matches);
const applyTheme = () => root.classList.toggle('night', isNight()); applyTheme();

// ---------------------------------------------------------------- workers
function rpc(url) { const w = new Worker(url, { type: 'module' }), m = new Map(); let n = 0; w.onmessage = ({ data: d }) => { const p = m.get(d.id); if (!p) return; if (d.part) return p.part?.(d.r); m.delete(d.id); d.ok ? p.ok(d.r) : p.no(new Error(d.error)); }; return (type, args, part) => new Promise((ok, no) => { m.set(++n, { ok, no, part }); w.postMessage({ type, ...args, id: n }); }); }
const ask = rpc('/worker-query.js');
const tileW = new Worker('/worker-tiles.js', { type: 'module' }), tileQ = new Map(); let tileN = 0;
tileW.onmessage = ({ data: d }) => { tileQ.get(d.id)?.(d.b); tileQ.delete(d.id); };
maplibregl.addProtocol('nb', p => new Promise(ok => { tileQ.set(++tileN, b => ok({ data: b })); tileW.postMessage({ id: tileN, key: p.url.slice(5).split('?')[0] }); }));
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

// -------------------------------------------------------------------- map
const areas = new Areas(); await areas.init().catch(e => console.warn(e));
let pins = (await S.get('meta', 'pins').catch(() => null)) || [];
await Promise.all(['NB Medium', 'NB Bold'].map(f => document.fonts.load(`16px "${f}"`))).catch(() => {});
const view = (await S.get('meta', 'view').catch(() => null)) || { center: [30, 24], zoom: 2.2 };
const map = new maplibregl.Map({ container: 'map', style: mapStyle(isNight(), set.names), center: view.center, zoom: view.zoom, bearing: view.bearing || 0, attributionControl: false, maxPitch: 60, dragRotate: true, fadeDuration: 150, renderWorldCopies: true });
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap contributors, Overture Maps Foundation, Natural Earth' }), 'bottom-left');
{ const shut = () => { const d = document.querySelector('.maplibregl-ctrl-attrib'); d?.classList.remove('maplibregl-compact-show'); d?.removeAttribute('open'); }; shut(); map.once('load', shut); }
map.touchPitch.disable(); globalThis.nobars = { map, areas, set, route: () => cur.route };
function addImages() {
  const px = 44;
  for (const g in GROUPS) { if (map.hasImage('g-' + g)) continue; const [, ic, col] = GROUPS[g]; const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 44 44"><circle cx="22" cy="22" r="20" fill="${col}" stroke="${isNight() ? '#17211f' : '#fff'}" stroke-width="3"/><g transform="translate(11 11) scale(.917)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[ic]}</g></svg>`; const im = new Image(px, px); im.onload = () => { if (!map.hasImage('g-' + g)) map.addImage('g-' + g, im); }; im.src = 'data:image/svg+xml,' + encodeURIComponent(svg); }
  const c = document.createElement('canvas'); c.width = 40; c.height = 24; const x = c.getContext('2d'); x.fillStyle = '#25634f'; x.beginPath(); x.roundRect(1, 1, 38, 22, 6); x.fill(); if (!map.hasImage('shield')) map.addImage('shield', x.getImageData(0, 0, 40, 24), { stretchX: [[10, 30]], stretchY: [[8, 16]], content: [4, 3, 36, 21], pixelRatio: 2 });
  const a = document.createElement('canvas'); a.width = 40; a.height = 24; const y = a.getContext('2d'); y.strokeStyle = isNight() ? '#c3cfca' : '#5c6a64'; y.lineWidth = 4; y.lineCap = y.lineJoin = 'round'; y.beginPath(); y.moveTo(5, 12); y.lineTo(34, 12); y.moveTo(26, 5); y.lineTo(34, 12); y.lineTo(26, 19); y.stroke(); if (!map.hasImage('oneway')) map.addImage('oneway', y.getImageData(0, 0, 40, 24));
}
const EMPTY = { type: 'FeatureCollection', features: [] }; const line = c => c && c.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } } : EMPTY;
let cur = { route: null, track: [] };
function overlays() {
  addImages(); const add = (id, d) => map.getSource(id) || map.addSource(id, { type: 'geojson', data: d });
  add('areas', areaShapes()); add('route', line(cur.route?.line)); add('gap', gapShape()); add('track', line(cur.track));
  const L = (id, source, paint, o = {}) => map.getLayer(id) || map.addLayer({ id, type: 'line', source, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint, ...o }, 'labels');
  L('areas', 'areas', { 'line-color': isNight() ? '#4cc79c' : '#0a5a43', 'line-width': 2, 'line-dasharray': [3, 2.5], 'line-opacity': .75 }, { maxzoom: 13, layout: {} });
  L('track', 'track', { 'line-color': '#7a3fa0', 'line-width': 5, 'line-dasharray': [.2, 2] });
  const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 8, a, 16, b];
  L('route-case', 'route', { 'line-color': isNight() ? '#fff' : '#8f2300', 'line-width': w(6, 14) }); L('route', 'route', { 'line-color': '#f0561f', 'line-width': w(4, 10) }); L('gap', 'gap', { 'line-color': '#e8450f', 'line-width': 4, 'line-dasharray': [.2, 2] });
}
const areaShapes = () => ({ type: 'FeatureCollection', features: areas.list.filter(a => a.ready).map(a => { const [w, s, e, n] = rangeBounds(a.range); return line([[w, s], [e, s], [e, n], [w, n], [w, s]]); }) });
const gapShape = () => { const r = cur.route; if (!r || r.straight) return EMPTY; return { type: 'FeatureCollection', features: [r.gapStart > 12 && line([r.from, r.line[0]]), r.gapEnd > 12 && line([r.line[r.line.length - 1], r.to])].filter(Boolean) }; };
map.on('style.load', () => { try { overlays(); } catch (e) { console.error('overlays', e); } });
const restyle = () => { applyTheme(); map.setStyle(mapStyle(isNight(), set.names), { diff: false }); };
mq.addEventListener('change', () => set.theme === 'auto' && restyle());
let rev = 0; const reloadTiles = () => { rev++; for (const s of ['n10', 'n12', 'b', 'r', 'h', 'p']) { const o = map.getSource(s); o?.setTiles([o.tiles[0].split('?')[0] + '?' + rev]); } map.getSource('areas')?.setData(areaShapes()); };
areas.addEventListener('tiles', () => { ask('changed'); reloadTiles(); });

// ------------------------------------------------------------- where am I
const me = { at: null, acc: 0, alt: null, heading: null, speed: 0, t: 0, watch: null, follow: false, aim: null };
const dot = h('div.me', null, h('b'), h('i')), dotM = new maplibregl.Marker({ element: dot, rotationAlignment: 'map', pitchAlignment: 'map' });
const waiters = [];
function startGPS() {
  if (me.watch !== null) return; if (!navigator.geolocation) return toast('This device does not share its location.');
  me.watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords; me.at = [c.longitude, c.latitude]; me.acc = c.accuracy; me.alt = c.altitude; me.speed = c.speed || 0; if (c.heading != null && !isNaN(c.heading) && me.speed > 1.2) me.course = c.heading; else me.course = null; me.t = Date.now();
    dotM.setLngLat(me.at).addTo(map); dot.classList.remove('old'); $('#locate').classList.add('on'); drawAim(); while (waiters.length) waiters.shift().ok(me.at);
    if (nav) stepNav(); else if (me.follow) map.easeTo({ center: me.at, zoom: Math.max(map.getZoom(), 14.5), duration: 600 }); if (cur.recording) addTrack(); live?.();
  }, e => {
    if (e.code === 1) { navigator.geolocation.clearWatch(me.watch); me.watch = null; $('#locate').classList.remove('on', 'follow'); while (waiters.length) waiters.shift().no(e); toast(iOS ? 'Location is off. Turn it on in Settings, Privacy & Security, Location Services, Safari Websites.' : 'Location is blocked for this site. Allow it in your browser settings.', 6500); }
    else { dot.classList.add('old'); if (!me.at) toast('Still looking for GPS. Go outside or near a window; with no signal the first fix can take a few minutes.', 6000); }
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
const whereAmI = () => new Promise((ok, no) => { if (me.at && Date.now() - me.t < 60000) return ok(me.at); waiters.push({ ok, no }); startGPS(); });
async function startCompass() { if (me.compass) return; const D = globalThis.DeviceOrientationEvent; if (!D) return; try { if (D.requestPermission && await D.requestPermission() !== 'granted') return; } catch { return; } me.compass = true;
  const on = e => { const a = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null); if (a == null) return; me.heading = (a + (screen.orientation?.angle || 0)) % 360; drawAim(); aimTick?.(); }; addEventListener('deviceorientationabsolute' in globalThis ? 'deviceorientationabsolute' : 'deviceorientation', on); }
function drawAim() { const a = me.course ?? me.heading; dot.classList.toggle('aim', a != null); if (a != null) dotM.setRotation(a); }
function follow(on) { me.follow = on; $('#locate').classList.toggle('follow', on); }
$('#locate').onclick = async () => { startCompass(); if (nav) { nav.free = false; $('#locate').classList.add('follow'); return stepNav(); } follow(true); try { const p = await whereAmI(); map.flyTo({ center: p, zoom: Math.max(map.getZoom(), 15), duration: 1200 }); } catch { follow(false); } };
map.on('dragstart', () => { if (nav) { nav.free = true; $('#locate').classList.remove('follow'); } else follow(false); });
$('#north').onclick = () => map.easeTo({ bearing: 0, pitch: 0 });
map.on('rotate', () => { const b = map.getBearing(); $('#north').hidden = Math.abs(b) < 1 || !!nav; $('#north svg').style.transform = `rotate(${-b}deg)`; });

// ---------------------------------------------------------------- sheets
let live = null, aimTick = null, onClose = null, sheetName = '';
function sheet(name, ...kids) { const s = $('#sheet'), same = sheetName === name && !s.hidden, top = s.scrollTop; if (!same) { const f = onClose; onClose = null; f?.(); } sheetName = name; s.className = name; s.replaceChildren(...kids.flat().filter(Boolean)); s.hidden = false; s.scrollTop = same ? top : 0; document.body.classList.add('sheet'); if (!same) { live = null; aimTick = null; } return s; }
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
  $('#cover-title').textContent = a ? 'Streets saved' : z < 7 ? 'Whole world' : 'Overview only'; if (!worldOK) $('#cover-title').textContent = 'Not saved yet';
  $('#cover-sub').textContent = a ? a.name : z < 7 ? (n ? `${n} ${n === 1 ? 'area' : 'areas'} saved` : 'Zoom in to save') : 'No streets saved here';
  act.textContent = a || z < 7 ? 'My maps' : 'Save area'; act.className = a || z < 7 ? 'quiet' : ''; act.onclick = a || z < 7 ? offlineSheet : saveMode;
}
$('#cover').onclick = () => offlineSheet(); map.on('move', cover); map.on('moveend', () => { const c = map.getCenter(); S.put('meta', 'view', { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: nav ? 0 : map.getBearing() }).catch(() => {}); });
areas.addEventListener('change', () => { cover(); if (sheetName === 'offline') offlineSheet(); });

// ------------------------------------------------------------ save an area
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const relDate = r => { if (!r) return ''; const [y, m, d] = r.slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
async function saveMode() {
  if (iOS && !installed) return welcome();
  if (!navigator.onLine) return toast('You need a connection to save a new area. Areas already saved keep working.');
  document.body.classList.add('framing'); $('#frame').hidden = false; map.easeTo({ pitch: 0, bearing: 0, duration: 0 }); if (map.getZoom() < 8.5) map.easeTo({ zoom: 10.5 });
  let layers = new Set(Object.keys(LAYERS)), range, ctl, timer, estimate = 0, named = false;
  const name = h('input.field', { id: 'area-name', 'aria-label': 'Name for this area', placeholder: 'Name', maxlength: 40, oninput: () => { named = true; } }), size = h('div.big', null, '…'), note = h('p', null, 'Measuring this area');
  const go = btn('.main.wide', 'download', 'Save this area', async () => { const n = name.value.trim() || 'Saved area'; navigator.storage?.persist?.(); const r = range, l = [...layers]; closeSheet(); await areas.add(n, r, l); offlineSheet(); }, { disabled: true });
  const s = sheet('save', X(), h('h2', null, 'Save this area'), h('p', null, 'Move and zoom the map until the frame covers where you are going.'), h('div.nums', null, size, note), name,
    toggle('Buildings', 'Outlines of every building', true, on => { on ? layers.add('buildings') : layers.delete('buildings'); measure(); }), toggle('Businesses and house numbers', 'Needed to search for shops and addresses', true, on => { for (const k of ['places', 'addresses']) on ? layers.add(k) : layers.delete(k); measure(); }), h('div.acts', null, go));
  const wide = innerWidth >= 760; const fit = () => root.style.setProperty('--gap', wide ? '40px' : s.offsetHeight + 18 + 'px'); fit();
  function measure() { clearTimeout(timer); ctl?.abort(); go.disabled = true; size.textContent = '…'; note.textContent = 'Measuring'; note.className = ''; timer = setTimeout(async () => {
    const f = $('#frame i').getBoundingClientRect(), a = map.unproject([f.left, f.bottom]), b = map.unproject([f.right, f.top]); range = boundsToRange([a.lng, a.lat, b.lng, b.lat]); const my = ctl = new AbortController();
    const km = [dist([a.lng, a.lat], [b.lng, a.lat]), dist([a.lng, a.lat], [a.lng, b.lat])];
    if (!named) ask('near', { at: [(a.lng + b.lng) / 2, (a.lat + b.lat) / 2], big: true }).then(c => { if (!named && my === ctl) name.value = c.en || c.name; }).catch(() => {});
    if (tileCount(range) > MAX_TILES) { size.textContent = 'Too big'; note.textContent = 'Zoom in, or save it in several pieces.'; note.className = 'warn'; return; }
    try { const p = await areas.estimate(range, [...layers], my.signal); if (my !== ctl) return; estimate = p.bytes; const st = await navigator.storage?.estimate?.().catch(() => null), free = st?.quota ? st.quota - st.usage : Infinity;
      size.textContent = fmtBytes(p.bytes); const tight = p.bytes * KEEP > free * .95; note.textContent = !p.jobs.length ? 'There is no street data here.' : tight ? `Not enough space. About ${fmtBytes(free)} is free for this app.` : `to download, then about ${fmtBytes(p.bytes * KEEP)} kept. ${fmtDist(km[0])} by ${fmtDist(km[1])}. Use Wi-Fi.`; note.className = tight ? 'warn' : ''; go.disabled = tight || !p.jobs.length;
    } catch (e) { if (my !== ctl || e.name === 'AbortError') return; size.textContent = 'No answer'; note.textContent = 'The map server could not be reached. Check your connection and move the map to try again.'; note.className = 'warn'; }
    fit();
  }, 450); }
  map.on('moveend', measure); onClose = () => { ctl?.abort(); clearTimeout(timer); map.off('moveend', measure); $('#frame').hidden = true; document.body.classList.remove('framing'); }; measure();
}

// ---------------------------------------------------------------- my maps
const PACK = 'world-__WORLD__', WORLD = __WORLD_FILES__, WORLD_BYTES = __WORLD_BYTES__;
let worldOK = false, worldGot = 0, worldBusy = null;
async function checkWorld() { try { const c = await caches.open(PACK); worldOK = (await Promise.all(WORLD.map(f => c.match(f)))).every(Boolean); } catch { worldOK = false; } return worldOK; }
function getWorld() {
  return worldBusy ??= (async () => {
    if (await checkWorld()) return true; worldGot = 0; const c = await caches.open(PACK);
    await Promise.all(WORLD.map(async f => { if (await c.match(f)) return; const r = await fetch(f, { cache: 'no-store' }); if (!r.ok) throw new Error('world ' + r.status); const parts = [], rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); worldGot += value.length; if (sheetName === 'welcome') welcome(); else if (sheetName === 'offline') offlineSheet(); } await c.put(f, new Response(new Blob(parts), { headers: { 'Content-Type': 'application/octet-stream' } })); }));
    await Promise.race([navigator.serviceWorker?.ready, new Promise(r => setTimeout(r, 8000))]); // the app itself must be stored too before we say it is safe
    await checkWorld(); tileW.postMessage({ type: 'reload' }); const w = map.getSource('world'); w?.setTiles([w.tiles[0].split('?')[0] + '?' + (++rev)]); cover(); ask('warm').catch(() => {}); return worldOK;
  })().finally(() => { worldBusy = null; if (sheetName === 'welcome') welcome(); else if (sheetName === 'offline') offlineSheet(); });
}
const bar = f => h('div.bar', null, h('i', { style: { width: Math.min(100, f * 100) + '%' } }));
function areaRow(a) {
  const old = a.ready && areas.latest && a.release !== areas.latest, pct = a.total ? a.got / a.total : 0, busy = a.state === 'saving' || a.state === 'finishing';
  return h('div.row', null, h('button.t', { onclick: () => { closeSheet(); map.fitBounds(rangeBounds(a.range), { padding: 40 }); }, style: { textAlign: 'start' } }, h('b', { dir: 'auto' }, a.name),
    a.ready && !busy && h('small', null, `${fmtBytes(a.kept)}. Map from ${relDate(a.release)}`), busy && h('small', null, a.state === 'finishing' ? 'Almost done' : a.total ? `${fmtBytes(a.got)} of ${fmtBytes(a.total)}` : 'Measuring'), a.queued && h('small', null, 'Waiting its turn'), !busy && !a.queued && !a.ready && h('small', null, a.total ? `Paused at ${Math.floor(pct * 100)}%` : 'Not started'), a.error && h('small.warn', null, a.error), (busy || (!a.ready && a.total > 0)) && bar(a.state === 'finishing' ? 1 : pct)),
    busy ? h('button.ic', { 'aria-label': `Pause ${a.name}`, onclick: () => areas.pause(a) }, icon('pause')) : !a.ready || a.done.length ? h('button.ic', { 'aria-label': `Resume ${a.name}`, onclick: () => areas.run(a) }, icon('play')) : old && h('button.ic', { 'aria-label': `Update ${a.name}`, onclick: () => areas.run(a) }, icon('refresh-cw')),
    h('button.ic', { 'aria-label': `Delete ${a.name}`, onclick: () => confirmDelete(a) }, icon('trash-2')));
}
function confirmDelete(a) { sheet('delete', X(offlineSheet), h('h2', { dir: 'auto' }, `Delete ${a.name}?`), h('p', null, 'Its streets, search and directions will no longer work without a connection. You can save it again later.'), h('div.acts', null, btn('.go', 'trash-2', 'Delete area', async () => { await areas.remove(a); offlineSheet(); }), btn('', null, 'Keep it', offlineSheet))); }
async function offlineSheet() {
  const old = areas.list.filter(a => a.ready && areas.latest && a.release !== areas.latest && !a.queued && areas.active !== a);
  sheet('offline', X(), h('h2', null, 'My offline maps'),
    h('div.row', { style: { marginTop: '10px' } }, h('span.t', null, h('b', null, 'Whole world'), h('small', null, worldOK ? `Countries, highways, cities and towns. ${fmtBytes(WORLD_BYTES)}` : worldBusy ? `${fmtBytes(worldGot)} of ${fmtBytes(WORLD_BYTES)}` : 'Not on this phone yet'), worldBusy && bar(worldGot / WORLD_BYTES)), worldOK ? h('span.tick', { 'aria-label': 'Saved' }, icon('check')) : !worldBusy && h('button.ic', { 'aria-label': 'Download the world map', onclick: () => { getWorld().catch(worldFail); offlineSheet(); } }, icon('download'))),
    ...areas.list.map(areaRow), !areas.list.length && h('p', { style: { padding: '12px 0' } }, 'No streets saved yet. Save each place you might need before you travel; everything in it then works with no signal.'),
    h('div.acts', null, btn('.main', 'square-plus', 'Save an area', saveMode), old.length > 0 && btn('', 'refresh-cw', `Update ${old.length === 1 ? old[0].name : `all ${old.length}`}`, () => old.forEach(a => areas.run(a)))),
    areas.latest && h('p', null, old.length ? `A newer map from ${relDate(areas.latest)} is out.` : areas.list.some(a => a.ready) ? `Up to date. The newest map is from ${relDate(areas.latest)}.` : `The newest map is from ${relDate(areas.latest)}.`),
    pins.length > 0 && [h('h3', null, 'Saved places'), ...pins.map(p => row('bookmark', 'var(--sign)', title(p), p.sub || p.cat || '', me.at && fmtDist(dist(me.at, p.at)), () => { map.jumpTo({ center: p.at, zoom: Math.max(14, map.getZoom()) }); placeCard(p); }))],
    h('h3', null, 'Settings'),
    h('div.set', null, h('label', null, 'Names'), seg([['en', 'English'], ['local', 'Local'], ['both', 'Both']], set.names, v => { set.names = v; saveSet(); restyle(); })),
    h('div.set', null, h('label', null, 'Distance'), seg([['metric', 'km'], ['imperial', 'miles']], set.units, v => { set.units = v; saveSet(); })),
    h('div.set', null, h('label', null, 'Colours'), seg([['auto', 'Auto'], ['day', 'Day'], ['night', 'Night']], set.theme, v => { set.theme = v; saveSet(); restyle(); })),
    h('p', { style: { fontSize: '14px', marginTop: '20px' } }, 'Map data © OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri, Foursquare, Meta, OpenAddresses, ESA WorldCover and Natural Earth. Live traffic and opening hours need a connection and are not included.'));
}
const worldFail = () => toast('The world map did not finish downloading. Open My maps to try again.', 5000);

// ---------------------------------------------------------------- welcome
function welcome() {
  if (iOS && !installed) return sheet('welcome', X(), h('h2', null, 'Put No Bars on your Home Screen first'), h('p', null, 'iPhone keeps Home Screen apps and Safari pages apart. Maps you save from the Home Screen app stay there and open with no signal.'),
    h('ol.how', null, h('li', null, icon('share'), 'Tap the Share button in Safari'), h('li', null, icon('square-plus'), 'Choose Add to Home Screen, then Add'), h('li', null, icon('map'), 'Open No Bars from your Home Screen')), h('div.acts', null, btn('.bare', null, 'Look around here first', closeSheet)));
  const p = worldGot / WORLD_BYTES;
  sheet('welcome', X(() => { S.put('meta', 'seen', 1); closeSheet(); }), h('h2', null, worldOK ? 'The world is on your phone' : 'Putting the world on your phone'),
    h('p', null, worldOK ? 'Every country, highway, city and town now opens with no signal.' : 'Countries, highways, cities and towns. This happens once.'), !worldOK && [bar(p), h('p', null, `${fmtBytes(worldGot)} of ${fmtBytes(WORLD_BYTES)}`)],
    h('h3', null, 'Next: save your streets'), h('p', { style: { marginTop: 0 } }, 'Street maps of the whole planet are hundreds of gigabytes, more than any phone holds. Save the cities you live in and travel to, and search and directions work there with no signal.'),
    h('div.acts', null, btn('.main', 'locate-fixed', 'Save streets around me', async () => { S.put('meta', 'seen', 1); startCompass(); try { const at = await whereAmI(); map.jumpTo({ center: at, zoom: 11 }); saveMode(); } catch { /* message already shown */ } }), btn('', 'search', 'Find a city', () => { S.put('meta', 'seen', 1); closeSheet(); openSearch(); })),
    !worldOK && !worldBusy && h('div.acts', null, btn('.wide', 'download', 'Try the world download again', () => { getWorld().catch(worldFail); welcome(); })));
}

// ----------------------------------------------------------------- search
const CATS = ['hospital', 'pharmacy', 'police', 'fuel', 'water', 'toilets', 'grocery', 'food', 'cafe', 'hotel', 'mosque', 'money', 'charging', 'transit', 'parking'];
const from = () => me.at && Date.now() - me.t < 9e5 ? me.at : map.getCenter().toArray();
let onPick = null;
function openSearch(pick) { onPick = typeof pick === 'function' ? pick : null; $('#search').hidden = false; $('#q').value = ''; blank(); $('#q').focus(); }
function closeSearch() { $('#search').hidden = true; $('#q').blur(); }
$('#open-search').onclick = () => openSearch(); $('#search-close').onclick = closeSearch;
function blank() { $('#results').replaceChildren(...(onPick ? [] : [h('h3', null, me.at ? 'Closest to you' : 'Closest to the map centre'), h('div.cats', null, CATS.map(g => h('button', { onclick: () => nearby(g) }, h('span.g', { style: { background: GROUPS[g][2] } }, icon(GROUPS[g][1])), GROUPS[g][0])))]), ...(pins.length ? [h('h3', null, 'Saved places'), ...pins.map(resultRow)] : [])); }
const look = r => r.kind === 'place' ? [GROUPS[r.group][1], GROUPS[r.group][2]] : r.kind === 'street' ? ['route', '#53615c'] : r.kind === 'city' || r.kind === 'country' ? ['landmark', 'var(--sign)'] : ['map-pin', 'var(--flare)'];
const subOf = r => [second(r), r.kind === 'place' ? r.cat && r.cat[0].toUpperCase() + r.cat.slice(1) : r.sub, r.addr].filter(Boolean).join(' · ');
const resultRow = r => row(...look(r), title(r), subOf(r), fmtDist(dist(from(), r.at)), () => { closeSearch(); if (onPick) return onPick(r); follow(false); map.jumpTo({ center: r.at, zoom: r.kind === 'country' ? 5 : r.kind === 'city' ? (r.pop > 1e6 ? 11 : 13) : 16 }); placeCard(r); });
const needArea = () => areas.list.some(a => a.ready) ? 'Only cities and towns are searchable outside your saved areas.' : 'You have not saved any streets yet, so only cities and towns can be found. Save an area to search its shops, streets and services.';
function showResults(l, busy) { $('#results').replaceChildren(...(l.length ? l.map(resultRow) : [h('div.none', null, busy ? 'Searching your saved maps' : ['Nothing found. ', needArea()])])); }
let qT; $('#q').oninput = () => { clearTimeout(qT); const q = $('#q').value; if (!q.trim()) { ask('search', { q: '', at: from() }); return blank(); } qT = setTimeout(async () => { try { const r = await ask('search', { q, at: from() }, p => { if ($('#q').value === q) p.length && showResults(p, true); }); if (r && $('#q').value === q) showResults(r); } catch { showResults([]); } }, 140); };
$('#search-form').onsubmit = e => { e.preventDefault(); $('#q').blur(); };
async function nearby(g) { $('#q').blur(); $('#results').replaceChildren(h('div.none', null, 'Looking through your saved maps')); const l = await ask('nearby', { group: g, at: from() }).catch(() => []); $('#results').replaceChildren(h('h3', null, GROUPS[g][0]), ...(l.length ? l.map(resultRow) : [h('div.none', null, `None in your saved areas near here. `, areas.list.some(a => a.ready) ? '' : 'Save an area first; it brings its services with it.')])); }

// ------------------------------------------------------------- place card
const pinEl = cls => h('div.pin' + cls, null, icon('map-pin')); let spot = null; const keptMarks = [];
function mark(at) { spot?.remove(); spot = at && new maplibregl.Marker({ element: pinEl(''), anchor: 'bottom' }).setLngLat(at).addTo(map); }
function drawPins() { while (keptMarks.length) keptMarks.pop().remove(); for (const p of pins) { const e = pinEl('.kept'); e.addEventListener('click', ev => { ev.stopPropagation(); placeCard(p); }); keptMarks.push(new maplibregl.Marker({ element: e, anchor: 'bottom' }).setLngLat(p.at).addTo(map)); } }
const coord = at => `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`;
async function shareSpot(name, at) { const text = `${name}: ${coord(at)}`; try { if (navigator.share) await navigator.share({ text, url: `https://maps.apple.com/?ll=${at[1].toFixed(6)},${at[0].toFixed(6)}` }); else { await navigator.clipboard.writeText(text); toast('Coordinates copied'); } } catch (e) { if (e.name !== 'AbortError') toast(coord(at), 8000); } }
function placeCard(r) {
  clearRoute(); mark(r.at); const kept = pins.find(p => dist(p.at, r.at) < 3 && p.name === r.name), wide = r.kind === 'city' || r.kind === 'country', saved = areas.has(...r.at);
  sheet('place', X(), h('h2', { dir: 'auto' }, title(r)), second(r) && h('div.alt', { dir: 'auto' }, second(r)), h('p', { dir: 'auto' }, [r.kind === 'place' ? r.cat && r.cat[0].toUpperCase() + r.cat.slice(1) : r.sub, r.addr].filter(Boolean).join(' · ') || coord(r.at)), me.at && h('p', null, `${fmtDist(dist(me.at, r.at))} from you`),
    h('div.acts', null, btn('.main', 'corner-up-right', 'Directions', () => directions(r)), !saved && r.kind !== 'country' && btn('', 'download', 'Save streets here', () => { map.jumpTo({ center: r.at, zoom: 11 }); saveMode(); }),
      btn('', kept ? 'trash-2' : 'bookmark', kept ? 'Remove from saved' : 'Keep place', async () => { pins = kept ? pins.filter(p => p !== kept) : [{ ...r, score: undefined, dist: undefined }, ...pins]; await S.put('meta', 'pins', pins); drawPins(); placeCard(r); }), btn('', 'share', 'Share', () => shareSpot(title(r), r.at)), r.tel && h('a.btn', { href: 'tel:' + r.tel.replace(/[^+\d]/g, '') }, icon('phone'), 'Call')));
  onClose = () => { if (!cur.route && !cur.keep) mark(null); };
  if (wide && map.getZoom() < 4) map.easeTo({ zoom: 6 });
}
map.on('click', async e => {
  if (nav || document.body.classList.contains('framing')) return; const b = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], fs = map.queryRenderedFeatures(b, { layers: ['p-poi', 'b-amenity', 'w-place'].filter(l => map.getLayer(l)) });
  if (!fs.length) { if (['place', 'offline'].includes(sheetName)) closeSheet(); return; } const f = fs[0], at = f.geometry.coordinates;
  if (f.layer.id === 'w-place') { const r = { kind: 'city', name: f.properties.n, en: f.properties.en || '', sub: '', at }; placeCard(r); ask('near', { at }).then(c => { if (sheetName === 'place' && dist(c.at, at) < 5000) placeCard({ ...c }); }).catch(() => {}); return; }
  const amen = f.layer.id === 'b-amenity', z = amen ? 13 : 14, n = 2 ** z, x = Math.floor((at[0] + 180) / 360 * n), s = Math.sin(at[1] * Math.PI / 180), y = Math.floor((.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  const d = await ask('detail', { kind: amen ? 'w' : 't', z, x, y, i: f.properties.i }).catch(() => null); placeCard(d && d.name === f.properties.n ? d : { kind: 'place', group: f.properties.g, name: f.properties.n, en: f.properties.en || '', cat: GROUPS[f.properties.g]?.[0] || '', at });
});
{ let t, p0; const drop = ll => { if (nav || document.body.classList.contains('framing')) return; navigator.vibrate?.(10); placeCard({ kind: 'point', name: 'Dropped pin', sub: coord(ll), at: ll }); };
  map.on('touchstart', e => { clearTimeout(t); if (e.points.length > 1) return; p0 = e.point; t = setTimeout(() => drop(e.lngLat.toArray()), 550); }); map.on('touchmove', e => { if (p0 && e.point.dist(p0) > 9) clearTimeout(t); }); for (const k of ['touchend', 'touchcancel', 'movestart']) map.on(k, () => clearTimeout(t)); map.on('contextmenu', e => drop(e.lngLat.toArray())); }

// ------------------------------------------------------------- directions
function setRoute(r) { cur.route = r; map.getSource('route')?.setData(line(r?.line)); map.getSource('gap')?.setData(gapShape()); }
function clearRoute() { if (cur.route) setRoute(null); }
let trip = null;
async function directions(to, start) {
  let origin = start; trip = { to, start }; const mine = trip; const swap = () => openSearch(r => directions(to, r));
  const head = () => [X(() => { trip = null; clearRoute(); closeSheet(); mark(null); }), h('h2', { dir: 'auto' }, `To ${title(to)}`), h('button.btn.bare', { onclick: swap, style: { padding: '6px 0', minHeight: '44px', justifyContent: 'start' } }, icon('locate-fixed'), origin ? `From ${title(origin)}` : 'From where you are. Tap to change'), seg([['drive', 'Drive', 'car'], ['walk', 'Walk', 'footprints']], set.mode, v => { set.mode = v; saveSet(); directions(to, start); })];
  cur.keep = true; sheet('route', ...head(), h('p', { style: { marginTop: '16px' } }, origin || me.at ? 'Working out the way' : 'Finding where you are')); cur.keep = false; mark(to.at);
  if (!origin) { try { await whereAmI(); } catch { if (trip === mine) sheet('route', ...head(), h('p', { style: { marginTop: '16px' } }, 'Your location is not available. Choose a starting place instead.'), h('div.acts', null, btn('.main', 'search', 'Choose a start', swap))); return; } }
  if (trip !== mine) return; const a = origin ? origin.at : me.at, r = await ask('route', { from: a, to: to.at, mode: set.mode }).catch(e => ({ error: e.message })); if (trip !== mine) return;
  if (r.error) {
    clearRoute(); const why = { start: areas.has(...a) ? 'There is no road close to the start.' : 'The streets where you start are not saved on this phone.', end: areas.has(...to.at) ? 'There is no road close to that place.' : `The streets around ${title(to)} are not saved on this phone.`, none: 'No saved roads connect the two. Save one area that covers the whole trip.' }[r.error] || 'Directions could not be worked out.';
    return sheet('route', ...head(), h('div.nums', null, h('div.big', null, fmtDist(dist(a, to.at))), h('span', null, 'in a straight line')), h('p', null, why), h('div.acts', null, !origin && btn('.go', 'compass', 'Point me there', () => pointTo(to)), btn('', 'download', 'Save the area', () => { const b = new maplibregl.LngLatBounds(a, a).extend(to.at); map.fitBounds(b, { padding: { top: 90, bottom: 380, left: 60, right: 60 }, animate: false, maxZoom: 12 }); saveMode(); })));
  }
  setRoute(r); const b = r.line.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(r.line[0], r.line[0])), arrive = new Date(Date.now() + r.time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const list = h('div.steps', null, r.steps.map(s => row(stepIcon(s), 'var(--sign)', stepText(s, set.names), s.dist ? fmtDist(s.dist) : '', '', () => map.easeTo({ center: s.at, zoom: 16.5 }))));
  const sh = sheet('route', ...head(), h('div.nums', null, h('div.big', null, fmtTime(r.time)), h('span', null, `${fmtDist(r.dist)}, arrive ${arrive}`)), h('p', null, r.mode === 'drive' ? 'Time without traffic. Live traffic needs a connection.' : 'At an easy walking pace.'), h('div.acts', null, btn('.go', 'navigation', origin ? 'Preview' : 'Start', () => origin ? map.easeTo({ center: r.line[0], zoom: 16 }) : startNav(r, to)), btn('', 'compass', 'Point me there', () => pointTo(to))), h('h3', null, 'Turn by turn'), list);
  map.fitBounds(b, { padding: innerWidth >= 760 ? { top: 60, bottom: 60, left: 450, right: 60 } : { top: 80, bottom: Math.min(sh.offsetHeight, innerHeight * .55) + 20, left: 40, right: 40 }, maxZoom: 16, duration: 700 });
  onClose = () => { if (!nav && sheetName !== 'point') { trip = null; clearRoute(); mark(null); } };
}
function pointTo(to) {
  startCompass(); startGPS(); const arrow = icon('navigation'), d = h('div.big', { style: { textAlign: 'center' } }), t = h('p', { style: { textAlign: 'center' } }); trip = null; const T = to.at;
  sheet('point', X(() => { closeSheet(); mark(null); }), h('h2', { dir: 'auto' }, title(to)), h('div.dial', null, arrow), d, t); mark(T); const dirs = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const tick = () => { if (!me.at) { d.textContent = 'Waiting for GPS'; return; } const b = bearing(me.at, T), hd = me.course ?? me.heading; arrow.style.transform = `rotate(${b - (hd ?? 0) - 45}deg)`; d.textContent = fmtDist(dist(me.at, T)); t.textContent = hd == null ? `Head ${dirs[Math.round(b / 45) % 8]}. The arrow shows the direction with north at the top.` : `Head ${dirs[Math.round(b / 45) % 8]}, following the arrow. This is a straight line, so watch for water and private land.`; }; live = tick; aimTick = tick; tick();
}

// ------------------------------------------------------------- navigation
let nav = null;
function say(t) { if (!set.voice || !('speechSynthesis' in globalThis)) return; const u = new SpeechSynthesisUtterance(t); u.lang = 'en'; const v = speechSynthesis.getVoices().filter(v => v.localService && /^en/i.test(v.lang)); u.voice = v.find(x => x.lang === navigator.language) || v[0] || null; speechSynthesis.cancel(); speechSynthesis.speak(u); }
async function startNav(r, to) {
  nav = { g: new Guide(r, { say, pref: set.names, imperial: set.units === 'imperial' }), to, free: false }; const mine = nav; startCompass(); say(stepText(r.steps[0], set.names)); document.body.classList.add('nav'); $('#sign').hidden = false; $('#locate').classList.add('follow'); onClose = null; barNav(); stepNav();
  const relock = async () => { if (nav === mine && document.visibilityState === 'visible') nav.lock = await navigator.wakeLock?.request('screen').catch(() => null); }; nav.relock = relock; document.addEventListener('visibilitychange', relock); await relock();
}
function endNav() { document.removeEventListener('visibilitychange', nav.relock); nav.lock?.release?.().catch(() => {}); nav = null; trip = null; document.body.classList.remove('nav'); $('#sign').hidden = true; speechSynthesis?.cancel?.(); setRoute(null); mark(null); closeSheet(); $('#locate').classList.remove('follow'); map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); }
function barNav(u) { sheet('nav', h('div.navbar', null, h('div.t', null, h('div.big', null, u ? fmtTime(u.time) : fmtTime(nav.g.r.time)), h('p', null, u ? `${fmtDist(u.left)}, arrive ${new Date(Date.now() + u.time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : fmtDist(nav.g.r.dist))), h('button.ic', { 'aria-label': set.voice ? 'Turn voice off' : 'Turn voice on', onclick: () => { set.voice = !set.voice; saveSet(); if (!set.voice) speechSynthesis?.cancel?.(); barNav(u); } }, icon(set.voice ? 'volume-2' : 'volume-x')), btn('.go', null, 'End', endNav, { style: { flex: 'none' } }))); }
async function stepNav() {
  if (!nav || !me.at) return; const n = nav, u = n.g.update(me.at, me.acc), sign = $('#sign');
  if (u.arrived) { const to = n.to; sign.className = ''; sign.replaceChildren(icon('flag'), h('div', null, h('div.d', null, 'Arrived'), h('div.n', { dir: 'auto' }, title(to)))); barNav(u); return; }
  const lost = u.off; sign.className = lost ? 'lost' : '';
  sign.replaceChildren(icon(lost ? 'undo-2' : stepIcon(u.step)), h('div', null, h('div.d', null, lost ? 'Off the route' : fmtDist(u.toStep)), h('div.n', { dir: 'auto' }, lost ? `${fmtDist(u.away)} away. Finding a new way` : u.step.type === 'arrive' ? title(n.to) : stepText(u.step, set.names)), !lost && u.next && u.step.dist < 150 && u.next.type !== 'arrive' && h('div.then', null, `Then ${stepText(u.next, set.names).toLowerCase().slice(0, 5)}${stepText(u.next, set.names).slice(5)}`))); barNav(u);
  if (!n.free) { const walk = n.g.r.mode === 'walk', at = lost ? me.at : u.at; map.easeTo({ center: at, zoom: walk ? 17 : me.speed > 22 ? 14.8 : 16.2, bearing: lost ? me.course ?? map.getBearing() : u.bearing, pitch: walk ? 0 : 50, padding: { top: walk ? 60 : 220, bottom: 60, left: 0, right: 0 }, duration: 900, easing: t => t }); }
  if (lost && !n.busy && !n.g.r.straight && Date.now() - (n.tried || 0) > 6000) { n.busy = true; n.tried = Date.now(); const r = await ask('route', { from: me.at, to: n.to.at, mode: n.g.r.mode }).catch(() => null); if (nav !== n) return; n.busy = false; if (r && !r.error) { setRoute(r); n.g = new Guide(r, { say, pref: set.names, imperial: set.units === 'imperial' }); say('New route.'); stepNav(); } }
}

// --------------------------------------------------------------- stranded
cur.track = (await S.get('meta', 'track').catch(() => null)) || [];
function addTrack() { const l = cur.track[cur.track.length - 1]; if (me.acc > 60 || (l && dist(l, me.at) < Math.max(8, me.acc / 2))) return; cur.track.push(me.at); map.getSource('track')?.setData(line(cur.track)); S.put('meta', 'track', cur.track).catch(() => {}); }
function followBack() { const l = cur.track.slice().reverse(); if (me.at) l.unshift(me.at); let d = 0; for (let i = 1; i < l.length; i++) d += dist(l[i - 1], l[i]); cur.recording = false; const s = { type: 'depart', name: '', i: 0, dist: d, time: d / 1.2, at: l[0] }, e = { type: 'arrive', name: '', i: l.length - 1, dist: 0, time: 0, at: l[l.length - 1] }, r = { line: l, dist: d, time: d / 1.2, steps: [s, e], mode: 'walk', straight: true, from: l[0], to: e.at }; setRoute(r); startNav(r, { name: 'where your path began', at: e.at }); }
async function strandedSheet() {
  const c = h('div.coords', null, 'Finding you'), info = h('p', null, 'GPS works with no signal. Outside with open sky is fastest.'), town = h('p'), calls = h('div'), help = h('div'), rec = h('div'); let placed = null, cc = '';
  sheet('sos', X(), h('h2', null, 'Where you are'), c, info, town, calls, h('div.acts', null, btn('', 'message-square', 'Text my location', () => { if (!me.at) return toast('Waiting for GPS'); location.href = `sms:${iOS ? '&' : '?'}body=${encodeURIComponent(`I need help. I am at ${coord(me.at)} (within ${Math.round(me.acc)} m). https://maps.apple.com/?ll=${me.at[1].toFixed(6)},${me.at[0].toFixed(6)}`)}`; }), btn('', 'share', 'Share', () => me.at ? shareSpot('My location', me.at) : toast('Waiting for GPS'))), rec, h('h3', null, 'Closest help on your saved maps'), help, h('p', { style: { fontSize: '14px', marginTop: '16px' } }, 'A phone with no bars can still reach emergency services through any network in range. iPhone 14 and later can also text them by satellite: dial the emergency number and follow the prompt.'));
  const drawRec = () => { const n = cur.track.length; rec.replaceChildren(h('h3', null, 'Retrace your steps'), h('p', { style: { marginTop: 0 } }, cur.recording ? `Recording your path while the app is open. ${n} points so far.` : n > 1 ? `You have a recorded path with ${n} points.` : 'Record the way you walk, then follow it back.'), h('div.acts', { style: { marginTop: '10px' } }, btn('', cur.recording ? 'pause' : 'footprints', cur.recording ? 'Stop recording' : n > 1 ? 'Start a new path' : 'Record my path', () => { cur.recording = !cur.recording; if (cur.recording) { cur.track = []; map.getSource('track')?.setData(EMPTY); if (me.at) addTrack(); } drawRec(); }), n > 1 && btn('.main', 'undo-2', 'Follow it back', followBack))); };
  const drawCalls = () => { const n = SOS[cc] || '112', a = AMB[cc]; calls.replaceChildren(h('a.call', { href: 'tel:' + n }, icon('phone'), h('span', null, a ? 'Call police' : 'Call emergency services'), h('b', null, n)), ...(a ? [h('a.call', { href: 'tel:' + a }, icon('phone'), h('span', null, 'Call an ambulance'), h('b', null, a))] : [])); };
  drawRec(); drawCalls();
  live = async () => { if (!me.at) return; c.textContent = coord(me.at); info.textContent = `Accurate to about ${fmtDist(Math.max(5, me.acc))}${me.alt != null ? `. ${Math.round(set.units === 'imperial' ? me.alt * 3.28084 : me.alt).toLocaleString('en')} ${set.units === 'imperial' ? 'ft' : 'm'} above sea level` : ''}.`; if (cur.recording) drawRec();
    if (placed && dist(placed, me.at) < 300) return; placed = me.at; const at = me.at;
    ask('near', { at }).then(t => { town.textContent = `${fmtDist(t.dist)} from ${title(t)}, ${t.country || ''}`; cc = t.cc; drawCalls(); }).catch(() => {});
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], found = (await Promise.all(['hospital', 'police', 'water', 'fuel', 'grocery'].map(g => ask('nearby', { group: g, at, max: 1 }).catch(() => [])))).flat(); help.replaceChildren(...(found.length ? found.map(r => row(...look(r), title(r), GROUPS[r.group][0], `${fmtDist(r.dist)} ${dirs[Math.round(bearing(at, r.at) / 45) % 8]}`, () => { map.jumpTo({ center: r.at, zoom: 15 }); placeCard(r); })) : [h('p', { style: { marginTop: 0 } }, 'No streets are saved around here, so nearby services are unknown.')])); };
  live(); startGPS(); startCompass();
}
$('#sos').onclick = strandedSheet;

// ------------------------------------------------------------------ start
drawPins(); await checkWorld(); cover();
if ('serviceWorker' in navigator && !location.search.includes('nosw')) { const had = !!navigator.serviceWorker.controller; navigator.serviceWorker.register('/sw.js').then(r => { if (navigator.onLine) r.update().catch(() => {}); }).catch(e => console.warn('sw', e)); navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('No Bars was updated. The new version opens next time.'); }); }
if (!(await S.get('meta', 'seen').catch(() => 0)) || (iOS && !installed)) welcome();
if (!worldOK && navigator.onLine) getWorld().catch(worldFail); else ask('warm').catch(() => {});
if (navigator.onLine) areas.check().then(r => { const old = areas.list.filter(a => a.ready && a.release !== r); if (old.length) toast(`A newer map is out (${relDate(r)}). Update in My maps.`, 5000); }).catch(() => {});
addEventListener('online', () => { if (!worldOK) getWorld().catch(worldFail); areas.check().catch(() => {}); });
if (navigator.permissions) navigator.permissions.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') startGPS(); }).catch(() => {});

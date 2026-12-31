// Saved areas: planning, downloading (with pause and resume), updating, deleting.
import * as S from './store.js';
import { plan, alignRange, latestRelease, LAYERS } from './live.js';
import { lon2x, lat2y, x2lon, y2lat } from './geo.js';

export const MAX_TILES = 9000;
export const boundsToRange = b => alignRange({ x0: Math.floor(lon2x(b[0], 14)), y0: Math.floor(lat2y(b[3], 14)), x1: Math.floor(lon2x(b[2], 14)), y1: Math.floor(lat2y(b[1], 14)) });
export const rangeBounds = r => [x2lon(r.x0, 14), y2lat(r.y1 + 1, 14), x2lon(r.x1 + 1, 14), y2lat(r.y0, 14)];
export const tileCount = r => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
// The squares a trip is likely to need: a band along the straight line
export function band(a, b) {
  const X = lon2x(a[0], 14), Y = lat2y(a[1], 14), dx = lon2x(b[0], 14) - X, dy = lat2y(b[1], 14) - Y, L = Math.hypot(dx, dy), w = Math.min(2.3, Math.max(1.25, .5 + L * .12)), o = [];
  for (let x = Math.floor(Math.min(X, X + dx) - w); x <= Math.max(X, X + dx) + w; x++) for (let y = Math.floor(Math.min(Y, Y + dy) - w); y <= Math.max(Y, Y + dy) + w; y++) { const px = x + .5 - X, py = y + .5 - Y, t = L ? Math.min(1, Math.max(0, (px * dx + py * dy) / (L * L))) : 0; if (Math.hypot(px - t * dx, py - t * dy) <= w) o.push([x, y]); } return o;
}
// Trimmed maps end up far smaller than the download. Measured: roughly a quarter to a third.
export const KEEP = .3;

export class Areas extends EventTarget {
  list = []; latest = null; pool = []; wait = new Map(); seq = 0; active = null;
  async init() { this.list = (await S.get('meta', 'areas')) || []; for (const a of this.list) if (a.state === 'saving' || a.state === 'finishing') { a.state = 'paused'; a.auto = true; } this.latest = (await S.get('meta', 'latest')) || null; }
  emit() { this.dispatchEvent(new Event('change')); }
  persist() { return S.put('meta', 'areas', this.list.map(a => ({ ...a }))); }
  has(lon, lat) { const x = lon2x(lon, 14), y = lat2y(lat, 14); return this.list.find(a => a.ready && x >= a.range.x0 && x < a.range.x1 + 1 && y >= a.range.y0 && y < a.range.y1 + 1); }
  async check() { const r = await latestRelease(); if (r !== this.latest) { this.latest = r; await S.put('meta', 'latest', r); } this.emit(); return r; }
  async estimate(range, layers, signal) { const rel = this.latest || await this.check(); return plan(rel, range, layers, signal); }

  // What the roads of a trip that are not on this phone would cost to fetch
  async roads(a, b) { const l = band(a, b).filter(([x, y]) => !this.list.some(r => r.ready && x >= r.range.x0 && x <= r.range.x1 && y >= r.range.y0 && y <= r.range.y1)); if (!l.length) return null; const p = await plan(this.latest || await this.check(), l, ['transportation']); return { tiles: l, bytes: p.bytes }; }

  workers() { while (this.pool.length < 3) { const w = new Worker('/worker-save.js', { type: 'module' }); w.onmessage = ({ data: m }) => { const p = this.wait.get(m.id); if (!p) return; if (m.got !== undefined) return p.got?.(m.got); this.wait.delete(m.id); m.ok ? p.ok(m.r) : p.no(Object.assign(new Error(m.error), { name: m.name, gone: m.gone })); }; w.onerror = e => { for (const p of this.wait.values()) p.no(new Error(e.message || 'Background worker stopped')); this.wait.clear(); }; this.pool.push(w); } return this.pool; }
  send(i, msg, got) { const id = ++this.seq; return new Promise((ok, no) => { this.wait.set(id, { ok, no, got }); this.workers()[i % 3].postMessage({ ...msg, id }); }); }

  async add(name, range, layers = Object.keys(LAYERS), about = {}) {
    const a = { ...about, id: Date.now().toString(36), name, range, layers, state: 'paused', ready: false, done: [], got: 0, size: 0, total: 0, kept: 0, release: null };
    this.list.unshift(a); await this.persist(); this.emit(); this.run(a); return a;
  }
  async run(a) {
    if (this.active) { a.queued = true; this.emit(); return; }
    let lanes = [], dead = false; this.active = a; a.state = 'saving'; a.queued = false; a.auto = true; a.error = ''; this.emit(); const lock = await navigator.wakeLock?.request('screen').catch(() => null);
    try {
      const rel = await this.check(); if (a.target !== rel) { a.target = rel; a.done = []; a.keptNew = 0; }
      const p = await plan(rel, a.range, a.layers); a.total = p.bytes; const done = new Set(a.done); a.got = p.jobs.reduce((s, j, i) => s + (done.has(i) ? j.len : 0), 0); this.emit();
      let i = 0, saved = Date.now(); const next = () => { while (i < p.jobs.length && done.has(i)) i++; return i < p.jobs.length ? i++ : -1; };
      const lane = async w => { for (let k; !dead && a.state === 'saving' && (k = next()) >= 0;) { const n = await this.send(w, { type: 'job', release: rel, job: p.jobs[k] }, g => { a.got += g; this.emit(); }); done.add(k); a.done = [...done]; a.keptNew = (a.keptNew || 0) + n; if (Date.now() - saved > 1500) { saved = Date.now(); await this.persist(); } } };
      lanes = [0, 1, 2, 0, 1, 2].map(lane); await Promise.all(lanes);
      if (a.state !== 'saving') throw new DOMException('Paused', 'AbortError');
      a.state = 'finishing'; this.emit(); await this.overviews(a.range);
      Object.assign(a, { state: 'ready', ready: true, release: rel, kept: a.keptNew, done: [], auto: false, savedAt: Date.now() });
    } catch (e) {
      dead = true; for (const w of this.pool) w.postMessage({ type: 'cancel' }); await Promise.allSettled(lanes); // nothing may still be running when the next attempt starts
      if (a.state !== 'gone') { if (a.state !== 'paused') a.error = !navigator.onLine ? 'Connection lost. Resume when you are back online.' : /quota/i.test(e.name + e.message) ? 'Your phone is out of space for this app. Free some space, then resume.' : e.name === 'AbortError' ? '' : 'The download stopped. Resume to carry on where it left off.'; a.state = 'paused'; console.warn('save', e); }
    }
    lock?.release?.().catch(() => {}); this.active = null; if (a.state === 'gone') await this.wipe(a); await this.persist(); this.emit(); this.dispatchEvent(new Event('tiles'));
    const q = this.list.find(x => x.queued); if (q) this.run(q);
  }
  // Carry on with anything that was cut off, but never with what the person paused.
  resume() { if (this.active || !navigator.onLine) return; const a = this.list.find(x => x.auto && x.state === 'paused' && !/space/.test(x.error || '')); if (a) this.run(a); }
  pause(a) { a.queued = false; a.auto = false; if (this.active === a) { a.state = 'paused'; for (const w of this.pool) w.postMessage({ type: 'cancel' }); } this.emit(); }
  async overviews(r) { const l = []; for (const z of [12, 10]) { const s = 14 - z; for (let x = r.x0 >> s; x <= r.x1 >> s; x++) for (let y = r.y0 >> s; y <= r.y1 >> s; y++) l.push({ z, x, y }); } let i = 0; await Promise.all([0, 1, 2].map(async w => { while (i < l.length) await this.send(w, { type: 'overview', ...l[i++] }); })); }
  async remove(a) {
    this.list = this.list.filter(x => x !== a); const busy = this.active === a; a.state = 'gone';
    if (busy) { for (const w of this.pool) w.postMessage({ type: 'cancel' }); this.emit(); return; }
    await this.persist(); this.emit(); await this.wipe(a); this.dispatchEvent(new Event('tiles'));
  }
  async wipe(a) { // keep tiles that another saved area still needs
    const keep = (z, x, y) => this.list.some(b => { const s = 14 - z; return x >= b.range.x0 >> s && x <= b.range.x1 >> s && y >= b.range.y0 >> s && y <= b.range.y1 >> s; });
    const r = a.range, ks = []; for (const [z, kinds] of [[14, 'rgmshpta'], [13, 'bow']]) { const s = 14 - z; for (let x = r.x0 >> s; x <= r.x1 >> s; x++) for (let y = r.y0 >> s; y <= r.y1 >> s; y++) if (!keep(z, x, y)) for (const k of kinds) ks.push(`${k}/${z}/${x}/${y}`); }
    for (let i = 0; i < ks.length; i += 4000) await S.delMany('tiles', ks.slice(i, i + 4000)); await this.overviews(r);
  }
}

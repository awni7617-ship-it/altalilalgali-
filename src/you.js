// You on the map: a 3D car or a walking figure in place of a dot, drawn by the map's own engine, and the camera that follows.
import { Figure, models } from './figure.js';
import { carScene, walkScene } from './looks.js';
import { pace } from './walk.js';
import { Motion, clamp } from './motion.js';
import { D2R, lat2y } from './geo.js';
const { cos, sin, max, min, abs, exp, hypot, PI } = Math, ease = (dt, tau) => 1 - exp(-dt / tau), mix = (a, b, t) => a + (b - a) * t;
export const SEEN = 12.6; // from further away than this a dot has to do
const PER_METRE = { drive: 24, walk: 46 }; // size on screen, in points, whatever the zoom

export class You {
  constructor(map, { look, night, frame }) {
    this.map = map; this.look = look; this.night = night; this.onframe = frame; this.motion = new Motion(); this.kind = 'walk'; this.f = null; this.on = false; this.phase = 0; this.go = 0; this.run = 0; this.size = 1; this.spin = 0; this.steer = 0; this.tilt = 0; this.last = 0; this.raf = 0; this.camera = null; this.hold = 0; this.touch = 0; this.touched = 0; this.play = null;
    this.ready = models().then(m => { this.m = m; this.wake(); map.triggerRepaint(); return m; });
    const c = map.getCanvasContainer(), t = e => { const now = performance.now(), n = [...e.touches].filter(p => c.contains(p.target)).length; if (this.touch > 1) this.hold = max(this.hold, now + 450); if (n || this.touch) this.touched = now; this.touch = n; if (!n) this.wake(); };
    // Fingers on the map hold the camera, and a pinch may glide to its end. Heard on the whole page: a pin can vanish under a finger, and then its end is never told to the map
    for (const k of ['touchstart', 'touchend', 'touchcancel']) document.addEventListener(k, t, { passive: true, capture: true });
    c.addEventListener('mousedown', () => { this.touch = 1; }); addEventListener('mouseup', () => { if (this.touch) { this.touch = 0; this.touched = performance.now(); this.wake(); } }); c.addEventListener('wheel', () => { this.touched = performance.now(); this.hold = max(this.hold, this.touched + 350); }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.wake(); });
  }
  fix(p) { this.motion.fix(p); this.wake(); }
  as(kind) { if (this.kind === kind) return; this.kind = kind; this.motion.walk = kind === 'walk'; this.wake(); this.map.triggerRepaint(); }
  wake() { if (!this.raf && document.visibilityState !== 'hidden') this.raf = requestAnimationFrame(this.tick); }
  tick = now => {
    this.raf = 0; const walk = this.kind === 'walk'; if (now - this.last < (walk && !this.play ? 30 : 12)) return this.wake(); // walking looks right at half the pictures, and saves battery
    const f = this.f = this.play ? this.play(now) : this.motion.frame(now); this.last = now; if (!f) return; const dt = f.dt; let busy = f.busy;
    if (walk) {
      const p = pace(f.shown), on = f.shown > .35 ? 1 : 0; this.phase = (this.phase + dt * p.rate) % 1; this.go += (on - this.go) * ease(dt, on ? .16 : .2); if (abs(on - this.go) < .01) this.go = on; else busy = true; this.run += (p.run - this.run) * ease(dt, .25); this.size += (p.size - this.size) * ease(dt, .3);
    } else {
      this.spin = (this.spin + dt * min(f.shown / .34, 15)) % (2 * PI); const st = clamp(f.turn / max(f.shown, 4) * .09, -.42, .42); this.steer += (st - this.steer) * ease(dt, .15); const ln = clamp(f.turn * f.shown * .00035, -.05, .05); this.tilt += (ln - this.tilt) * ease(dt, .25); if (abs(this.steer) > .01 || abs(this.tilt) > .002) busy = true;
    }
    if (this.camera && !this.touch && now > this.hold) busy = this.camera(f, dt) || busy; else if (this.camera && (this.touch || now <= this.hold)) busy = busy || now <= this.hold;
    this.onframe?.(f, now); this.map.triggerRepaint(); if (busy) this.wake();
  };

  // --- the camera behind you
  view(f, { walk, flat, near = 1e9, pad }) { // where it should be
    const v = f.shown * 3.6, zoom = max(9.5, (walk ? 18.15 : mix(17.35, 15.5, clamp((v - 25) / 95))) - max(0, Math.log2((f.rush || 0) / (walk ? 9 : 70)) * .85)); return { center: f.at, zoom: (walk ? zoom : min(17.6, zoom + .6 * clamp(1 - near / 260))) - (flat ? .4 : 0), bearing: f.view ?? this.map.getBearing(), pitch: flat ? 0 : walk ? 58 : 60, padding: pad };
  }
  glide(f, o, ms = 1300) { const v = this.view(f, o); this.cz = v.zoom; this.hold = performance.now() + ms + 40; this.map.easeTo({ ...v, duration: ms, essential: true }); this.wake(); }
  chase(f, dt, o) { const v = this.view(f, o), z = this.cz ?? this.map.getZoom(); this.cz = z + (v.zoom - z) * ease(dt, f.rush ? .6 : 1.1); this.map.jumpTo({ ...v, zoom: this.cz }); return abs(v.zoom - this.cz) > .004; }

  // --- drawing
  layer() { return { id: 'you', type: 'custom', renderingMode: '2d', onAdd: () => { this.fig = null; }, onRemove: (m, gl) => { try { if (!gl.isContextLost()) this.fig?.dispose(); } catch { /* the graphics are already gone */ } this.fig = null; }, prerender: (gl, a) => this.shoot(gl, a), render: gl => this.draw(gl) }; }
  seen(on) { if (this.on !== on) { this.on = on; this.onseen?.(on); } }
  shoot(gl, args) {
    this.scene = null; const f = this.f, z = this.map.getZoom(), fade = clamp((z - SEEN + .3) / .3); if (!f || !this.m || this.off || !fade) return this.seen(false);
    try { this.fig ??= new Figure(gl, this.m); } catch (e) { this.off = true; console.warn('figure', e); return this.seen(false); }
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, M = args.defaultProjectionData.mainMatrix, walk = this.kind === 'walk', cx = (this.map.getCenter().lng + 180) / 360; let x = (f.at[0] + 180) / 360; x += Math.round(cx - x); const y = lat2y(f.at[1], 0);
    const at = (px, py) => { const w = M[3] * px + M[7] * py + M[15]; return [(M[0] * px + M[4] * py + M[12]) / w * W / 2, (M[1] * px + M[5] * py + M[13]) / w * H / 2, w]; }, b = this.map.getBearing() * D2R, o = at(x, y), e = 1e-7, r = at(x + cos(b) * e, y + sin(b) * e); if (o[2] <= 0) return this.seen(false);
    const metre = 1 / (40075016.686 * cos(f.at[1] * D2R)), per = hypot(r[0] - o[0], r[1] - o[1]) / e * metre, want = PER_METRE[this.kind] * W / this.map.getCanvas().clientWidth * mix(.55, 1, clamp((z - 13.6) / 2)), u = metre * max(1, want / per);
    // seen from straight above a person is only a hat, so lean the figure back until it can be recognised
    const pitch = this.map.getPitch(), l = max(0, 90 - pitch - (walk ? 48 : 62)) * D2R, place = lean => { const hd = f.head * D2R, S = [sin(b), cos(b)], R = [cos(b), -sin(b)], cl = cos(lean), sl = sin(lean); const turn = v => { const al = v[0] * R[0] + v[1] * R[1], be = v[0] * S[0] + v[1] * S[1], n = be * cl + v[2] * sl; return [al * R[0] + n * S[0], al * R[1] + n * S[1], v[2] * cl - be * sl]; };
      const cols = [turn([cos(hd), -sin(hd), 0]), turn([sin(hd), cos(hd), 0]), turn([0, 0, 1])], vp = new Float64Array(16); cols.forEach(([E, N, U], c) => { for (let k = 0; k < 4; k++) vp[c * 4 + k] = (M[k] * E - M[4 + k] * N + M[8 + k] * U) * u; }); for (let k = 0; k < 4; k++) vp[12 + k] = M[k] * x + M[4 + k] * y + M[12 + k]; return vp; };
    const floor = place(0), vp = l ? place(l) : floor, s = { vp, floor, night: this.night(), lost: f.lost || this.lost, alpha: fade * (this.lost ? .6 : 1) }, look = this.look();
    this.scene = walk ? walkScene(this.m, look, { ...s, pose: { phase: this.phase, go: this.go, run: this.run, size: this.size }, aim: f.known && this.go < .5 }) : carScene(this.m, look, { ...s, spin: this.spin, steer: this.steer, lean: this.tilt, nose: f.brake * -.008 * min(1, f.shown / 4), brake: f.brake }); this.fig.shoot(this.scene, W, H); this.seen(true);
  }
  draw(gl) { if (!this.scene || !this.fig) return; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.SCISSOR_TEST); gl.colorMask(true, true, true, true); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); this.fig.ground(this.scene); this.fig.paste(this.scene.alpha); }
}

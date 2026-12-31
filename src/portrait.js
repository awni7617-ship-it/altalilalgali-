// The 3D figure on its own small canvas: the chooser's turntable and the little pictures on buttons.
import { Figure } from './figure.js';
import { carScene, walkScene } from './looks.js';
const { sin, cos, tan, hypot } = Math;
const times = (a, b) => { const o = new Float64Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
export function lens(az, el, d, t, fov, wide) { // a camera d metres from t, az degrees round, el degrees up
  az *= Math.PI / 180; el *= Math.PI / 180; const e = [t[0] + d * cos(el) * sin(az), t[1] - d * cos(el) * cos(az), t[2] + d * sin(el)], z = [0, 1, 2].map(i => (e[i] - t[i]) / d), l = hypot(z[0], z[1]), x = [-z[1] / l, z[0] / l, 0], y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]], dot = a => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]), f = 1 / tan(fov * Math.PI / 360), n = .1, F = 100;
  return times([f / wide, 0, 0, 0, 0, f, 0, 0, 0, 0, (F + n) / (n - F), -1, 0, 0, 2 * F * n / (n - F), 0], [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, dot(x), dot(y), dot(z), 1]);
}
export class Portrait {
  constructor(m) { this.m = m; this.canvas = document.createElement('canvas'); this.gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); if (!this.gl) throw new Error('no graphics'); this.canvas.addEventListener('webglcontextlost', () => { this.gone = true; }); this.fig = new Figure(this.gl, m); }
  draw({ kind, look, night, az = 25, el = 16, pose = {}, w, h, near = 1 }) {
    if (this.gone) return; const gl = this.gl, c = this.canvas; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const wide = w / h, walk = kind === 'walk';
    const vp = walk ? lens(az, el, 6.2 / near, [0, 0, .93], 22, wide) : lens(az, el, Math.max(12.6, 19.5 / wide) / near, [0, -.05, .62], 22, wide), s = walk ? walkScene(this.m, look, { vp, night, pose }) : carScene(this.m, look, { vp, night, ...pose, beam: false });
    this.fig.shoot(s, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); this.fig.ground(s); this.fig.paste();
  }
}

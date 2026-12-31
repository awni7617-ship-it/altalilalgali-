// Draws the 3D figures that stand for you on the map: your car, or you on foot.
// Self-contained WebGL2, used inside the map's own canvas and for the small previews.
const { min, max, abs, sin, cos, hypot, PI } = Math;

// --- 3x4 transforms, row by row
export const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export const mul = (a, b) => { const o = new Array(12); for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0); return o; };
export const move = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const turnX = a => [1, 0, 0, 0, 0, cos(a), -sin(a), 0, 0, sin(a), cos(a), 0];
export const turnY = a => [cos(a), 0, sin(a), 0, 0, 1, 0, 0, -sin(a), 0, cos(a), 0];
export const turnZ = a => [cos(a), -sin(a), 0, 0, sin(a), cos(a), 0, 0, 0, 0, 1, 0];
export const size = k => [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0];
export const chain = (...m) => m.reduce(mul);
export const put = (m, p) => [0, 4, 8].map(r => m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2] + m[r + 3]);

let file; // the models are fetched once and shared by every canvas
export const models = () => file ??= fetch('/models.bin').then(r => { if (!r.ok) throw new Error('models ' + r.status); return r.arrayBuffer(); }).then(b => {
  const n = new DataView(b).getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 8, n))); let at = 8 + n; const pad = n => n + 3 & ~3;
  for (const p of head.parts) { p.v = new Uint8Array(b, at, p.points * 24); at += pad(p.points * 24); p.i = new Uint8Array(b, at, p.tris * 6); at += pad(p.tris * 6); } head.part = Object.fromEntries(head.parts.map(p => [p.name, p])); return head;
}).catch(e => { file = null; throw e; });

const BONES = 17;
const VERT = `#version 300 es
layout(location=0) in vec3 a_p; layout(location=1) in vec2 a_m; layout(location=2) in vec4 a_n; layout(location=3) in vec2 a_b; layout(location=4) in vec4 a_f;
uniform mat4 u_vp; uniform vec4 u_bone[${BONES * 3}]; uniform vec2 u_near;
out vec3 v_p, v_n, v_o; out vec4 v_f; out float v_ao; flat out int v_mat;
void main() {
  vec4 p = vec4(a_p * (32767. / 8000.), 1.); int i = int(a_b.x + .5) * 3, j = int(a_b.y + .5) * 3; float w = clamp(a_n.w * .5 + .5, 0., 1.);
  vec4 r0 = mix(u_bone[j], u_bone[i], w), r1 = mix(u_bone[j + 1], u_bone[i + 1], w), r2 = mix(u_bone[j + 2], u_bone[i + 2], w);
  v_p = vec3(dot(r0, p), dot(r1, p), dot(r2, p)); v_n = vec3(dot(r0.xyz, a_n.xyz), dot(r1.xyz, a_n.xyz), dot(r2.xyz, a_n.xyz)); v_o = p.xyz; v_f = a_f * 3.2767; v_ao = a_m.y / 255.; v_mat = int(a_m.x + .5);
  gl_Position = u_vp * vec4(v_p, 1.); gl_Position.z = clamp((gl_Position.w - u_near.x) * u_near.y, 0., 1.) * 2. * gl_Position.w - gl_Position.w;
}`;
const FRAG = `#version 300 es
precision highp float; precision highp int;
in vec3 v_p, v_n, v_o; in vec4 v_f; in float v_ao; flat in int v_mat; out vec4 o_c;
uniform vec3 u_eye; uniform vec2 u_fwd; uniform float u_night, u_brake, u_lit; uniform vec4 u_mat[16]; uniform vec3 u_trim; uniform vec4 u_cut[2];
vec3 cam(vec3 d) { return vec3(dot(d.xy, vec2(u_fwd.y, -u_fwd.x)), dot(d.xy, u_fwd), d.z); }
float edge(float d) { return clamp(d / max(fwidth(d), 1e-5) + .5, 0., 1.); }
// what the paint and glass mirror: a dusk sky with two long soft lights, or a bright day; a dark skyline under both
vec3 world(vec3 d, float r) {
  float h = d.z, soft = .03 + r * .55, sky = smoothstep(-soft, soft, h - .1);
  vec3 night = mix(vec3(.012, .02, .045), mix(vec3(.24, .46, .86), vec3(.035, .06, .17), smoothstep(.08, .55 + r, h)), sky);
  night += vec3(.92, 1.02, 1.2) * (1. - .8 * r) * 5. * smoothstep(.1 + r * .5, .02, abs(abs(d.x) - .42)) * smoothstep(.25, .8, h);
  vec3 day = mix(vec3(.10, .10, .11), mix(vec3(.98, .99, 1.), vec3(.30, .52, .9), smoothstep(.1, .8 + r, h)), sky);
  day += vec3(1., .97, .9) * 5. * (1. - .8 * r) * smoothstep(.12 + r * .5, .0, abs(d.x + .38)) * smoothstep(.45, .9, h);
  return mix(day, night, u_night);
}
void main() {
  vec3 N = normalize(v_n), V = normalize(u_eye - v_p); if (dot(N, V) < 0.) N = normalize(N - 1.02 * dot(N, V) * V);
  vec3 n = cam(N), v = cam(V), r = reflect(-v, n); float nv = clamp(dot(n, v), 0., 1.), ao = v_ao;
  vec3 col = u_mat[v_mat].rgb; float rough = u_mat[v_mat].a, coat = 0., f0 = .04, lines = 0.; vec3 glow = vec3(0.); float cloth = 0.;
  if (v_mat == 0) { // car body: paint, the gaps between panels, then glass, trim and lamps
    coat = 1.; rough = .42; float glass = edge(v_f.x), trim = edge(v_f.y), lamp = edge(v_f.z); vec3 o = v_o, q = abs(normalize(cross(dFdx(v_o), dFdy(v_o)))); float a = abs(o.x), g = 9.; vec4 c = u_cut[0], e = u_cut[1]; // c: doors front, middle, back, shoulder height. e: sill, boot, bonnet, half width
    if (q.x > .45) { if (o.z < c.w + .04) { float t = (o.z - e.x) * .05; g = min(min(abs(o.y - c.x + t), abs(o.y - c.y)), abs(o.y - c.z - t * 2.)); if (o.z < e.x + .13) g = 9.; if (o.y < c.x && o.y > c.z) g = min(g, abs(o.z - e.x - .13)); }
      for (int i = 0; i < 2; i++) { vec2 k = abs(vec2(o.y - (i == 0 ? c.y + .17 : c.z + .2), o.z - c.w + .13)) - vec2(.075, .004); g = min(g, max(k.x, k.y)); } } // flush handles
    else if (o.y < 0. && q.y > .45) { vec2 k = abs(vec2(a, o.z - e.y + .02)) - vec2(e.w - .2, .27); g = o.z < e.y ? abs(max(k.x, k.y)) : 9.; }
    else if (o.y > e.z) g = abs(a - e.w + .1 + .05 * (o.y - e.z));
    float w = fwidth(o.y) + fwidth(o.z) + fwidth(a); lines = (1. - smoothstep(.0035, .0035 + w * .7, g)) * min(1., .010 / max(w, 1e-4));
    col = mix(col, vec3(.010, .013, .02), glass); f0 = mix(.055, .075, glass); rough = mix(rough, .5, glass); lines *= (1. - glass) * (1. - trim) * (1. - lamp);
    col = mix(col, u_trim, trim); rough = mix(rough, .75, trim); coat *= 1. - .9 * trim;
    bool back = o.y < 0.; vec3 lens = back ? vec3(.5, .012, .016) : vec3(.75, .8, .86); col = mix(col, lens * .5, lamp); coat = max(coat, lamp);
    glow = lamp * (back ? vec3(1., .035, .03) * (.35 + .75 * u_night + 1.6 * u_brake) : vec3(1., .97, .9) * (.5 + 1.6 * u_night));
    col *= 1. - .8 * lines; coat *= 1. - lines;
  } else if (v_mat == 1) { float t = edge(v_f.y); col = mix(vec3(.42, .45, .5), vec3(.016, .017, .02), t); rough = mix(.35, .85, t); coat = .7 * (1. - t); f0 = mix(.45, .03, t); }
  else if (v_mat == 2) { col = u_trim; }
  else { // you: skin 4, hair 5, jacket 6, trousers 7, shoes 8, bag 9, scarf or cap 10
    cloth = 1.; float a = edge(v_f.x), b = edge(v_f.y), c = edge(v_f.z), x = abs(v_o.x); vec3 o = v_o;
    if (v_mat == 4) { coat = .12; rough = .5;
      if (o.y > .03 && o.z > 1.56) { // the face, drawn exactly
        col = mix(col, col * vec3(1.05, .68, .62), .55 * exp(-dot(vec2(x - .048, o.z - 1.643), vec2(x - .048, o.z - 1.643)) * 3200.));
        float brow = max(abs(o.z - 1.7115 + 9. * (x - .031) * (x - .031)) - .0031, abs(x - .035) - .0165), eye = (length(vec2((x - .0345) / .0088, (o.z - 1.6835) / .0128)) - 1.) * .0088, lip = max(abs(o.z - 1.6045 - 13. * x * x) - .0019, x - .0195);
        col = mix(col, u_mat[5].rgb * .7, edge(-brow)); col = mix(col, col * vec3(.5, .22, .22), edge(-lip)); float e = edge(-eye); col = mix(col, vec3(.018, .014, .016), e); coat = mix(coat, .8, e); glow += e * edge(.0027 - length(vec2(o.x - sign(o.x) * .0345 - .0028, o.z - 1.6885))) * .85; } }
    if (v_mat == 5) { coat = .16; rough = .62; }
    if (v_mat == 6) { float zip = o.y > .05 && o.z < 1.47 ? edge(.0032 - x) : o.y < -.05 && o.z > 1.4 ? edge(.0018 - x) * .6 : 0.; col = mix(col, col * .3, zip); col = mix(col, col * .42, b); float t = dot(vec3(x, o.yz) - vec3(.178, -.012, 1.43), vec3(.134, -.008, -.245)) / .078045, band = edge(.026 - abs(t - .56) * .28) * step(0., v_f.x); col = mix(col, vec3(.6, .68, .76), band); glow += band * vec3(.55, .8, 1.) * .35 * u_night; coat = .06 + .5 * band; }
    if (v_mat == 8) { // trainers: laces, a stripe, a pale sole with a dark tread
      float w = x - .114, lace = o.z > .062 && abs(w) < .024 && o.y > .005 && o.y < .112 ? edge(abs(fract(o.y / .0215) - .5) * .0215 - .0062) : 0., tongue = o.y > -.005 && o.y < .118 && o.z > .06 ? edge(.027 - abs(w)) : 0., stripe = o.z > .034 && abs(w) > .02 ? edge(.0052 - abs(abs(o.y - .035 - (o.z - .05) * .55) - .011)) : 0.;
      col = mix(col, u_mat[6].rgb, max(b, stripe)); col = mix(col, vec3(.10, .14, .22), tongue); col = mix(col, vec3(.8, .84, .9), lace); col = mix(col, vec3(.8, .82, .86), a); col = mix(col, vec3(.05, .06, .09), edge(.0085 - o.z)); coat = .12; }
    if (v_mat == 9) { col = mix(col, u_trim * .8, b); col = mix(col, vec3(.5, .56, .62), c); coat = .1 + .6 * c; rough = mix(.7, .3, c);
      if (o.y < -.24 && b < .5) { vec2 q = vec2(x, o.z - 1.168); float d = max(abs(q.y + q.x * .85 - .017) - .0115, q.x - .05), up = edge(-d); col = mix(col, vec3(.3, .75, .9), up); glow += up * vec3(.35, .85, 1.) * mix(.25, .9, u_night); glow += vec3(.1, .35, .5) * exp(-max(d, 0.) * 60.) * .35 * u_night * (1. - up); // the way ahead, lit on your back
        float seam = abs(max(abs(o.x) - .092, abs(o.z - 1.155) - .078)) - .0016; col *= 1. - .5 * edge(-seam); } }
    if (v_mat == 10) { col = mix(col, col * .72, a); rough = .7; }
  }
  vec3 L = normalize(vec3(-.62, -.34, .8)), H = normalize(L + v), L2 = normalize(vec3(.75, .45, .42));
  float nl = clamp(dot(n, L) * (1. - .25 * cloth) + .25 * cloth, 0., 1.), sh = smoothstep(.15, .75, ao);
  vec3 up = mix(vec3(.62, .70, .82), vec3(.26, .36, .62), u_night), down = mix(vec3(.26, .25, .25), vec3(.05, .065, .13), u_night), key = mix(vec3(1.5, 1.44, 1.32), vec3(1.06, 1.12, 1.28), u_night);
  vec3 amb = mix(down, up, n.z * .5 + .5) * ao, lit = col * (amb + key * nl * mix(.35, 1., sh) * .8 + mix(vec3(.16, .17, .2), vec3(.2, .42, .85), u_night) * clamp(dot(n, L2), 0., 1.) * ao);
  float fr = pow(1. - nv, 5.), F = f0 + (1. - f0) * fr; vec3 spec = vec3(0.);
  spec += world(r, rough * .25) * F * coat * mix(.25, 1., ao); // clear coat
  spec += world(r, .7) * (.05 + .1 * fr) * (1. - rough) * ao * mix(vec3(1.), col * 2., .5); // broad sheen
  float sp = pow(clamp(dot(n, H), 0., 1.), mix(220., 14., rough)); spec += key * sp * mix(.55 * coat, .06, rough) * sh;
  float rim = pow(1. - nv, 2.6); spec += mix(vec3(.5), vec3(.42, .72, 1.25), u_night) * rim * cloth * .55 * mix(.4, 1., ao) * smoothstep(-.7, .5, n.z + abs(n.x) * .4);
  vec3 c = lit + spec; c *= .74; c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14) + glow * u_lit; // film-like highlights
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); o_c = vec4(min(c, 1.), 1.);
}`;
const QUAD = `#version 300 es
uniform vec4 u_at, u_uv; out vec2 v_t; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); v_t = q * u_uv.xy + u_uv.zw; gl_Position = vec4(mix(u_at.xy, u_at.zw, q), 0., 1.); }`;
const PASTE = `#version 300 es
precision mediump float; in vec2 v_t; uniform sampler2D u_tex; uniform float u_a; out vec4 o_c; void main() { o_c = texture(u_tex, v_t) * u_a; }`;
// on the ground: a soft shadow, a halo that lifts the figure off a busy map, and light thrown ahead
const GVERT = `#version 300 es
uniform mat4 u_vp; uniform vec4 u_area; out vec2 v_g; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); v_g = mix(u_area.xy, u_area.zw, q); gl_Position = u_vp * vec4(v_g, 0., 1.); }`;
const GFRAG = `#version 300 es
precision highp float; in vec2 v_g; uniform vec4 u_foot; uniform vec3 u_halo; uniform vec4 u_beam; uniform float u_a, u_night, u_brake; uniform vec2 u_lampAt; out vec4 o_c;
float slab(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main() {
  vec2 p = v_g - vec2(0., u_foot.z); float d = slab(p, u_foot.xy, u_foot.w), R = min(u_foot.x, u_foot.y);
  float shade = (1. - smoothstep(-R * .8, R * .7, d)) * mix(.42, .62, u_night), ring = exp(-pow(max(d - R * .1, 0.) / (R * .75), 2.) * 1.4) * mix(.55, .62, u_night) * smoothstep(-R * .2, R * .2, d);
  float body = mix(.92, .55, u_night); vec3 c = u_halo * ring; float a = shade + ring * body * (1. - shade);
  if (u_beam.x > 0.) { // two headlights, or the way you face when on foot
    vec2 q = v_g - vec2(0., u_lampAt.y); float l = 0.; if (u_beam.y > .5) { for (float s = -1.; s < 2.; s += 2.) { vec2 b = q - vec2(s * u_lampAt.x, 0.); float w = .28 + b.y * .3; l += smoothstep(0., .5, b.y) * exp(-pow((b.x - s * b.y * .05) / w, 2.) * 1.7) * pow(max(1. - b.y / u_beam.z, 0.), 1.7); } }
    else { float t = length(q), g = abs(atan(q.x, q.y)); l = smoothstep(u_beam.w, u_beam.w * .35, g) * pow(max(1. - t / u_beam.z, 0.), 1.4) * 1.25; }
    c += (u_beam.y > .5 ? vec3(1., .93, .78) : u_halo) * l * u_beam.x; a = min(1., a + l * u_beam.x * .25); }
  if (u_beam.y > .5) { vec2 b = v_g + vec2(0., u_foot.y - u_foot.z); float l = exp(-dot(b * vec2(.8, 1.1), b * vec2(.8, 1.1)) * .9) * smoothstep(.4, -.6, b.y); c += vec3(1., .06, .05) * l * (.16 * u_night + .5 * u_brake); }
  o_c = vec4(c, a) * u_a;
}`;

export class Figure {
  constructor(gl, m) {
    this.gl = gl; this.m = m; this.buf = {}; const prog = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('figure shader: ' + gl.getShaderInfoLog(o)); gl.attachShader(p, o); gl.deleteShader(o); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('figure program: ' + gl.getProgramInfoLog(p)); const u = {}; return { p, u: n => u[n] ??= gl.getUniformLocation(p, n) }; };
    this.solid = prog(VERT, FRAG); this.quad = prog(QUAD, PASTE); this.floor = prog(GVERT, GFRAG); this.none = gl.createVertexArray(); this.size = 0;
  }
  part(n) { // sent to the graphics chip the first time it is needed
    if (this.buf[n]) return this.buf[n]; const gl = this.gl, p = this.m.part[n]; if (!p) throw new Error('no part ' + n); const a = gl.createVertexArray(), v = gl.createBuffer(), i = gl.createBuffer(); gl.bindVertexArray(a); gl.bindBuffer(gl.ARRAY_BUFFER, v); gl.bufferData(gl.ARRAY_BUFFER, p.v, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.i, gl.STATIC_DRAW);
    for (const [l, s, t, z, o] of [[0, 3, gl.SHORT, true, 0], [1, 2, gl.UNSIGNED_BYTE, false, 6], [2, 4, gl.BYTE, true, 8], [3, 2, gl.UNSIGNED_BYTE, false, 12], [4, 4, gl.SHORT, true, 16]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, t, z, 24, o); } gl.bindVertexArray(null);
    return this.buf[n] = { a, v, i, n: p.tris * 3 };
  }
  target(n) { // an off-screen picture with smooth edges, only as large as the figure
    const gl = this.gl, s = min(1024, Math.ceil(n / 128) * 128); if (this.size >= s) return; this.drop(); this.size = s;
    this.fbo = gl.createFramebuffer(); this.rbo = [gl.createRenderbuffer(), gl.createRenderbuffer()]; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([f, at], i) => { gl.bindRenderbuffer(gl.RENDERBUFFER, this.rbo[i]); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, min(4, gl.getParameter(gl.MAX_SAMPLES)), f, s, s); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, this.rbo[i]); });
    this.tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, s, s); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.out = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.out); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
  }
  drop() { const gl = this.gl; if (!this.size) return; gl.deleteFramebuffer(this.fbo); gl.deleteFramebuffer(this.out); gl.deleteTexture(this.tex); this.rbo.forEach(r => gl.deleteRenderbuffer(r)); this.size = 0; }
  dispose() { const gl = this.gl; this.drop(); for (const k in this.buf) { const b = this.buf[k]; gl.deleteVertexArray(b.a); gl.deleteBuffer(b.v); gl.deleteBuffer(b.i); } gl.deleteVertexArray(this.none); for (const p of [this.solid, this.quad, this.floor]) gl.deleteProgram(p.p); this.buf = {}; }

  // s: { draws: [[part, bones]], mats, trim, vp (figure -> clip, double precision), lo, hi (its bounds), night, brake, lit } and the canvas size in pixels
  shoot(s, W, H) {
    const gl = this.gl, m = s.vp; let x0 = 9, y0 = 9, x1 = -9, y1 = -9, w0 = 1e30, w1 = 0; this.rect = null;
    for (let i = 0; i < 8; i++) { const p = [i & 1 ? s.hi[0] : s.lo[0], i & 2 ? s.hi[1] : s.lo[1], i & 4 ? s.hi[2] : s.lo[2]], q = r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r], w = q(3); if (w <= 0) return; const x = q(0) / w, y = q(1) / w; x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y); w0 = min(w0, w); w1 = max(w1, w); }
    if (x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) return; // snapped to whole pixels, so a still figure stays perfectly still
    let a = Math.floor((x0 + 1) / 2 * W) - 2, b = Math.floor((y0 + 1) / 2 * H) - 2, pw = Math.ceil((x1 + 1) / 2 * W) + 2 - a, ph = Math.ceil((y1 + 1) / 2 * H) + 2 - b; const k = min(1, 1024 / max(pw, ph)), tw = Math.ceil(pw * k), th = Math.ceil(ph * k); this.target(max(tw, th));
    const cx = (a + pw / 2) / W * 2 - 1, cy = (b + ph / 2) / H * 2 - 1, hx = pw / W, hy = ph / H, vp = new Float32Array(16); for (let c = 0; c < 4; c++) { vp[c * 4] = (m[c * 4] - cx * m[c * 4 + 3]) / hx; vp[c * 4 + 1] = (m[c * 4 + 1] - cy * m[c * 4 + 3]) / hy; vp[c * 4 + 3] = m[c * 4 + 3]; }
    const eye = this.eye(m), mid = [(s.lo[0] + s.hi[0]) / 2, (s.lo[1] + s.hi[1]) / 2], fl = hypot(mid[0] - eye[0], mid[1] - eye[1]) || 1, fwd = fl < .02 * abs(eye[2]) ? [0, 1] : [(mid[0] - eye[0]) / fl, (mid[1] - eye[1]) / fl], P = this.solid;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, tw, th); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.depthRange(0, 1); gl.colorMask(true, true, true, true); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(P.p); gl.uniformMatrix4fv(P.u('u_vp'), false, vp); gl.uniform2f(P.u('u_near'), w0, 1 / max(1e-9, w1 - w0)); gl.uniform3fv(P.u('u_eye'), eye); gl.uniform2fv(P.u('u_fwd'), fwd); gl.uniform1f(P.u('u_night'), s.night ? 1 : 0); gl.uniform1f(P.u('u_brake'), s.brake || 0); gl.uniform1f(P.u('u_lit'), s.lit ?? 1); gl.uniform4fv(P.u('u_mat'), s.mats); gl.uniform3fv(P.u('u_trim'), s.trim); if (s.cut) gl.uniform4fv(P.u('u_cut'), s.cut);
    for (const [n, bones] of s.draws) { const p = this.part(n); gl.uniform4fv(P.u('u_bone'), bones); gl.bindVertexArray(p.a); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_SHORT, 0); }
    gl.bindVertexArray(null); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.out); gl.blitFramebuffer(0, 0, tw, th, 0, 0, tw, th, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    this.rect = [cx - hx, cy - hy, cx + hx, cy + hy, tw / this.size, th / this.size];
  }
  // where the camera is, in the figure's own space
  eye(m) { const r = i => [m[i], m[4 + i], m[8 + i], -m[12 + i]], [a, b, c] = [r(0), r(1), r(3)], det = (p, q, s) => p[0] * (q[1] * s[2] - q[2] * s[1]) - p[1] * (q[0] * s[2] - q[2] * s[0]) + p[2] * (q[0] * s[1] - q[1] * s[0]), D = det(a, b, c), col = k => { const s = v => { const o = v.slice(0, 3); o[k] = v[3]; return o; }; return det(s(a), s(b), s(c)) / D; }; return [col(0), col(1), col(2)]; }
  ground(s) {
    const gl = this.gl, P = this.floor, f = s.foot, far = s.beam ? s.beam[2] : 0, pad = 1.6 * min(f[0], f[1]) + (s.beam?.[1] ? 1.2 : 0); this.blend(); gl.useProgram(P.p); gl.uniformMatrix4fv(P.u('u_vp'), false, new Float32Array(s.floor || s.vp)); gl.uniform4f(P.u('u_area'), -f[0] - pad - far * .35, f[2] - f[1] - pad, f[0] + pad + far * .35, f[2] + f[1] + pad + far); gl.uniform4fv(P.u('u_foot'), f); gl.uniform3fv(P.u('u_halo'), s.halo); gl.uniform4fv(P.u('u_beam'), s.beam || [0, 0, 0, 0]); gl.uniform2fv(P.u('u_lampAt'), s.lampAt || [0, 0]); gl.uniform1f(P.u('u_a'), s.alpha ?? 1); gl.uniform1f(P.u('u_night'), s.night ? 1 : 0); gl.uniform1f(P.u('u_brake'), s.brake || 0);
    gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
  }
  paste(alpha = 1) { const r = this.rect; if (!r) return; const gl = this.gl, P = this.quad; this.blend(); gl.useProgram(P.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.bindSampler(0, null); gl.uniform1i(P.u('u_tex'), 0); gl.uniform1f(P.u('u_a'), alpha); gl.uniform4f(P.u('u_at'), r[0], r[1], r[2], r[3]); gl.uniform4f(P.u('u_uv'), r[4], r[5], 0, 0); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null); }
  blend() { const gl = this.gl; gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
}

// --- colours, given as the screen shows them
export const lin = c => { const n = parseInt(c.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255].map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); };
export function carDraws(m, kind, { spin = 0, steer = 0, nose = 0, lean = 0 } = {}) {
  const w = m.cars[kind].wheels, body = new Float32Array(BONES * 12), b0 = chain(move(0, 0, .35), turnX(nose), turnY(lean), move(0, 0, -.35)); for (let i = 0; i < BONES; i++) body.set(b0, i * 12); const out = [[kind, body]];
  for (const side of [1, -1]) for (const front of [true, false]) { const b = new Float32Array(BONES * 12), t = chain(move(side * w.x, front ? w.front : w.rear, w.R), turnZ((front ? -steer : 0) + (side < 0 ? PI : 0)), turnX(-side * spin), size(w.R / .345)); for (let i = 0; i < BONES; i++) b.set(t, i * 12); out.push(['wheel', b]); }
  return out;
}
export const carCut = c => [...c.cuts.doors, c.cuts.edge, c.cuts.low, c.cuts.boot, c.cuts.hood, c.cuts.half];
export { BONES };

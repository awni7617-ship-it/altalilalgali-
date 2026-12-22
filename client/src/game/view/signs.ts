// Signs on parts (SurfaceGui): drawn into a picture that sits on the part's face, so walls and
// players hide them properly. Also finds which button on a sign was tapped.

import * as THREE from 'three';
import type { StudioScene } from '../../studio/engine/scene';
import { Color3, type Font, Vector3 } from '../datatypes';
import type { Game } from '../game';
import { adornee, faceSize, shownText } from '../gui';
import type { Instance, Part } from '../instance';
import type { Mirror } from './mirror';
import { css, lookOf, name, zOf } from './style';
import { fontFor, wrap } from './text';

/** Out of the face, to its right and up, as you look at it. */
const FACES: Record<string, { n: [number, number, number]; r: [number, number, number]; u: [number, number, number] }> = {
  Front: { n: [0, 0, -1], r: [-1, 0, 0], u: [0, 1, 0] },
  Back: { n: [0, 0, 1], r: [1, 0, 0], u: [0, 1, 0] },
  Left: { n: [-1, 0, 0], r: [0, 0, 1], u: [0, 1, 0] },
  Right: { n: [1, 0, 0], r: [0, 0, -1], u: [0, 1, 0] },
  Top: { n: [0, 1, 0], r: [1, 0, 0], u: [0, 0, -1] },
  Bottom: { n: [0, -1, 0], r: [1, 0, 0], u: [0, 0, 1] },
};
const v3 = (a: [number, number, number]) => new Vector3(a[0], a[1], a[2]);

class Sign {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private canvas = document.createElement('canvas');
  private tex = new THREE.CanvasTexture(this.canvas);
  dirty = true;
  part?: Part;
  constructor(
    private g: Game,
    readonly root: Instance,
    scene: THREE.Scene,
  ) {
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false }));
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }
  place() {
    const p = this.root.get('Enabled') ? adornee(this.root) : undefined;
    this.part = p?.zone === this.g.workspace ? p : undefined;
    this.mesh.visible = !!this.part;
    if (!this.part) return;
    const f = name(this.root, 'Face');
    const { n, r, u } = FACES[f];
    const [w, h] = faceSize(this.part, f);
    const c = this.part.cf;
    const [N, R, U] = [c.dir(v3(n)), c.dir(v3(r)), c.dir(v3(u))];
    const s = this.part.size;
    const out = Math.abs(n[0]) * s.x * 0.5 + Math.abs(n[1]) * s.y * 0.5 + Math.abs(n[2]) * s.z * 0.5 + 0.01 + (this.root.get('ZOffset') as number) * 0.001;
    const at = c.pos.add(N.scale(out));
    this.mesh.matrix.set(R.x * w, U.x * h, N.x, at.x, R.y * w, U.y * h, N.y, at.y, R.z * w, U.z * h, N.z, at.z, 0, 0, 0, 1);
    this.mesh.matrixWorld.copy(this.mesh.matrix);
    this.mesh.material.depthTest = !this.root.get('AlwaysOnTop');
  }
  /** Where on the sign a line of sight meets it, in its own pixels. */
  hit(o: Vector3, d: Vector3): { x: number; y: number; dist: number } | undefined {
    if (!this.part) return undefined;
    const e = this.mesh.matrix.elements;
    const n = new Vector3(e[8], e[9], e[10]);
    const at = new Vector3(e[12], e[13], e[14]);
    const down = d.dot(n);
    if (down >= -1e-6) return undefined;
    const t = at.sub(o).dot(n) / down;
    if (t < 0) return undefined;
    const q = o.add(d.scale(t)).sub(at);
    const [R, U] = [new Vector3(e[0], e[1], e[2]), new Vector3(e[4], e[5], e[6])];
    const x = q.dot(R) / R.dot(R) + 0.5;
    const y = 0.5 - q.dot(U) / U.dot(U);
    if (x < 0 || y < 0 || x > 1 || y > 1) return undefined;
    const b = this.g.m.gui.box(this.root);
    return { x: x * b.w, y: y * b.h, dist: t };
  }
  draw() {
    this.dirty = false;
    const b = this.g.m.gui.box(this.root);
    if (b.w < 1 || b.h < 1) return;
    const k = Math.min(2, 1024 / Math.max(b.w, b.h));
    const [w, h] = [Math.max(1, Math.round(b.w * k)), Math.max(1, Math.round(b.h * k))];
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.tex.dispose();
    }
    const x = this.canvas.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, w, h);
    x.scale(k, k);
    for (const c of ordered(this.root)) this.object(x, c, 1);
    this.tex.needsUpdate = true;
  }
  private object(x: CanvasRenderingContext2D, i: Instance, alpha: number) {
    if (i.get('Visible') === false) return;
    const b = this.g.m.gui.box(i);
    const look = lookOf(i, b);
    x.save();
    x.translate(b.x, b.y);
    const turn = i.get('Rotation') as number;
    if (turn) {
      x.translate(b.w / 2, b.h / 2);
      x.rotate((turn * Math.PI) / 180);
      x.translate(-b.w / 2, -b.h / 2);
    }
    if (i.isA('CanvasGroup')) alpha *= 1 - (i.get('GroupTransparency') as number);
    x.globalAlpha = alpha;
    const shape = (grow = 0) => {
      x.beginPath();
      x.roundRect(-grow, -grow, b.w + grow * 2, b.h + grow * 2, Math.max(0, look.corner + (look.corner ? grow : 0)));
    };
    const paint = (c: Color3, a: number) => {
      const g = look.gradient;
      if (!g) return css(c, a);
      const rad = (g.turn * Math.PI) / 180;
      const [dx, dy] = [(Math.cos(rad) * b.w) / 2, (Math.sin(rad) * b.h) / 2];
      const [cx, cy] = [b.w / 2 + g.offset[0] * b.w, b.h / 2 + g.offset[1] * b.h];
      const l = x.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
      for (const s of g.stops) l.addColorStop(s.at, css(new Color3(c.r * s.r, c.g * s.g, c.b * s.b), a * s.a));
      return l;
    };
    if (look.fill) {
      x.fillStyle = paint(look.fill.c, look.fill.a);
      shape();
      x.fill();
    }
    const line = look.outline ?? look.border;
    if (line && line.w > 0) {
      x.strokeStyle = line.color;
      x.lineWidth = line.w;
      shape(line.w / 2);
      x.stroke();
    }
    if (i.cls.members.has('TextColor3')) this.words(x, i, b, look, paint);
    if (i.get('ClipsDescendants') || i.isA('ScrollingFrame')) {
      shape();
      x.clip();
    }
    if (i.isA('ScrollingFrame')) {
      const c = i.get('CanvasPosition') as { x: number; y: number };
      x.translate(-c.x, -c.y);
    }
    for (const c of ordered(i)) this.object(x, c, alpha);
    x.restore();
  }
  private words(x: CanvasRenderingContext2D, i: Instance, b: ReturnType<Game['m']['gui']['box']>, look: ReturnType<typeof lookOf>, paint: (c: Color3, a: number) => string | CanvasGradient) {
    let t = shownText(i);
    const n = i.get('MaxVisibleGraphemes') as number;
    if (n >= 0) t = [...t].slice(0, n).join('');
    if (!t) return;
    const font = fontFor(i.get('FontFace') as Font, b.text);
    const [l, top, r, bottom] = b.pad;
    const [w, h] = [b.w - l - r, b.h - top - bottom];
    const { lines } = wrap(t, font, i.get('TextWrapped') || i.get('TextScaled') ? w + 0.5 : Infinity);
    x.font = font;
    x.textBaseline = 'middle';
    const [ax, ay] = [name(i, 'TextXAlignment'), name(i, 'TextYAlignment')];
    x.textAlign = ax === 'Left' ? 'left' : ax === 'Right' ? 'right' : 'center';
    const px = ax === 'Left' ? l : ax === 'Right' ? l + w : l + w / 2;
    const lh = b.text * (i.get('LineHeight') as number);
    const all = lh * lines.length;
    let y = (ay === 'Top' ? top : ay === 'Bottom' ? top + h - all : top + (h - all) / 2) + lh / 2;
    const c = i.get('TextColor3') as Color3;
    const a = 1 - (i.get('TextTransparency') as number);
    x.fillStyle = look.fill ? css(c, a) : paint(c, a);
    for (const s of lines) {
      if (look.textStroke) {
        x.strokeStyle = look.textStroke.color;
        x.lineWidth = look.textStroke.w * 2;
        x.lineJoin = 'round';
        x.strokeText(s, px, y);
      }
      x.fillText(s, px, y);
      y += lh;
    }
  }
  end() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.tex.dispose();
  }
}
const ordered = (p: Instance) => p.children.filter((c) => c.cls.gui).map((c, n) => ({ c, n, z: zOf(c) })).sort((a, b) => a.z - b.z || a.n - b.n).map((e) => e.c);

export class Signs {
  private all = new Map<Instance, Sign>();
  constructor(
    private g: Game,
    private view: StudioScene,
    private mirror: Mirror,
  ) {}
  /** Before the screens take their list of changes. */
  mark() {
    if (!this.all.size) return;
    const seen = (i: Instance) => {
      const r = this.g.m.gui.rootOf(i);
      const s = r && this.all.get(r);
      if (s) s.dirty = true;
    };
    for (const i of this.mirror.touched.keys()) if (i.cls.screen) seen(i);
    for (const i of this.mirror.shuffled) if (i.cls.screen) seen(i);
    for (const i of this.g.m.gui.placed) seen(i);
    // Something was taken off a sign: there's nothing left to ask, so draw them all.
    if ([...this.mirror.shuffled].some((i) => i.cls.screen && !i.zone)) for (const s of this.all.values()) s.dirty = true;
  }
  again() {
    for (const s of this.all.values()) {
      this.g.m.gui.mark(s.root);
      s.dirty = true;
    }
  }
  step() {
    const want = this.mirror.kept.get('SurfaceGui')!;
    for (const [i, s] of this.all) if (!want.has(i)) {
      s.end();
      this.all.delete(i);
    }
    for (const i of want) if (!this.all.has(i)) {
      this.g.m.gui.mark(i);
      this.g.m.gui.settle();
      this.all.set(i, new Sign(this.g, i, this.view.scene));
    }
    let budget = 4;
    for (const s of this.all.values()) {
      s.place();
      if (s.dirty && s.mesh.visible && budget > 0) {
        budget--;
        s.draw();
      }
    }
  }
  /** The button (or anything that listens) on a sign under this line of sight, nearer than `max`. */
  under(o: Vector3, d: Vector3, max: number): Instance | undefined {
    let best: { i: Instance; dist: number } | undefined;
    for (const s of this.all.values()) {
      const h = s.hit(o, d);
      if (!h || h.dist > max + 0.05 || (best && best.dist < h.dist)) continue;
      const i = this.deepest(s.root, h.x, h.y);
      if (i) best = { i, dist: h.dist };
    }
    return best?.i;
  }
  private deepest(p: Instance, x: number, y: number): Instance | undefined {
    for (const c of ordered(p).reverse()) {
      if (c.get('Visible') === false) continue;
      const b = this.g.m.gui.box(c);
      const s = c.isA('ScrollingFrame') ? (c.get('CanvasPosition') as { x: number; y: number }) : { x: 0, y: 0 };
      const hit = this.deepest(c, x - b.x + s.x, y - b.y + s.y);
      if (hit) return hit;
      if (x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h && (c.isA('GuiButton') || c.get('Active') || c.hears('InputBegan'))) return c;
    }
    return undefined;
  }
  dispose() {
    for (const s of this.all.values()) s.end();
    this.all.clear();
  }
}

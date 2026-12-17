// In-world UI: canvas-textured panels, pressable buttons and floating popups.
import * as THREE from 'three';

export const FONT = '"Trebuchet MS", Roboto, "Helvetica Neue", Arial, sans-serif';

export class Panel {
  constructor(w, h, ppm = 400, { transparent = false, doubleSide = false } = {}) {
    const c = document.createElement('canvas');
    c.width = Math.min(2048, Math.round(w * ppm));
    c.height = Math.min(2048, Math.round(h * ppm));
    this.canvas = c;
    this.ctx = c.getContext('2d');
    this.W = c.width;
    this.H = c.height;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.material = new THREE.MeshBasicMaterial({
      map: this.tex, transparent, toneMapped: false,
      side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.material);
    this.key = null;
  }
  // Redraws only when key changes (pass undefined to always redraw).
  draw(fn, key) {
    if (key !== undefined) {
      if (key === this.key) return;
      this.key = key;
    }
    const g = this.ctx;
    g.clearRect(0, 0, this.W, this.H);
    fn(g, this.W, this.H);
    this.tex.needsUpdate = true;
  }
  dispose() {
    this.tex.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

export function rr(g, x, y, w, h, r, fill, stroke, lw = 4) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); }
}

export function text(g, str, x, y, size, color, align = 'center', weight = 'bold', maxW) {
  g.font = `${weight} ${Math.round(size)}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  if (maxW) g.fillText(str, x, y, maxW);
  else g.fillText(str, x, y);
}

function starPath(g, x, y, r) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r * 0.45 : r;
    g.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  g.closePath();
}

// Five stars centred at cx, partially filled to `val` (0..5).
export function drawStars(g, cx, cy, size, val) {
  const gap = size * 1.12;
  const x0 = cx - gap * 2;
  for (let i = 0; i < 5; i++) {
    const x = x0 + i * gap;
    starPath(g, x, cy, size / 2);
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fill();
    const f = Math.max(0, Math.min(1, val - i));
    if (f > 0) {
      g.save();
      g.beginPath();
      g.rect(x - size / 2, cy - size / 2, size * f, size);
      g.clip();
      starPath(g, x, cy, size / 2);
      g.fillStyle = '#ffc21a';
      g.fill();
      g.restore();
    }
  }
}

export const money = (v) => (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);

// A chunky physical button with a printed label. Faces +Z of its group.
export class Button {
  constructor(w, h, label, { color = '#ff7a1a', textColor = '#ffffff', depth = 0.03 } = {}, onPress) {
    this.group = new THREE.Group();
    this.depth = depth;
    this.body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, depth),
      new THREE.MeshLambertMaterial({ color: 0x2b2f36 }),
    );
    this.body.position.z = depth / 2;
    this.group.add(this.body);
    this.face = new Panel(w, h, 700);
    this.face.mesh.position.z = depth + 0.0015;
    this.group.add(this.face.mesh);
    this.label = label;
    this.color = color;
    this.textColor = textColor;
    this.onPress = onPress;
    this.hover = false;
    this.lit = false;
    this.pressT = 0;
    this.body.userData.button = this;
    this.face.mesh.userData.button = this;
    this.redraw();
  }
  setLabel(l) { this.label = l; this.redraw(); }
  setLit(v) { if (v !== this.lit) { this.lit = v; this.redraw(); } }
  setHover(v) { if (v !== this.hover) { this.hover = v; this.redraw(); } }
  redraw() {
    this.face.draw((g, W, H) => {
      const on = this.hover || this.lit;
      rr(g, 3, 3, W - 6, H - 6, H * 0.18, on ? '#ffffff' : this.color, on ? this.color : 'rgba(0,0,0,0.25)', on ? H * 0.08 : 4);
      const lines = String(this.label).split('\n');
      const longest = Math.max(...lines.map((l) => l.length));
      const fs = Math.min((H * 0.62) / lines.length, (W * 0.9) / (longest * 0.6));
      lines.forEach((l, i) => text(g, l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * fs * 1.08, fs, on ? this.color : this.textColor));
    }, `${this.label}|${this.hover}|${this.lit}`);
  }
  press() {
    this.pressT = 0.15;
    this.onPress?.(this);
  }
  update(dt) {
    if (this.pressT > 0) this.pressT -= dt;
    const push = this.pressT > 0 ? -this.depth * 0.6 : 0;
    this.body.position.z = this.depth / 2 + push;
    this.face.mesh.position.z = this.depth + 0.0015 + push;
  }
}

// Floating text that rises and fades, always facing the viewer.
export class Popups {
  constructor(scene, count = 6) {
    this.items = [];
    for (let i = 0; i < count; i++) {
      const p = new Panel(1.3, 0.3, 400, { transparent: true });
      p.mesh.visible = false;
      p.mesh.renderOrder = 10;
      p.material.depthTest = false;
      scene.add(p.mesh);
      this.items.push({ p, t: 0, life: 0, pos: new THREE.Vector3() });
    }
    this.next = 0;
  }
  spawn(msg, pos, color = '#ffffff', life = 2.2) {
    const it = this.items[this.next];
    this.next = (this.next + 1) % this.items.length;
    it.p.draw((g, W, H) => {
      g.font = `bold ${Math.round(H * 0.5)}px ${FONT}`;
      const tw = Math.min(W - 10, g.measureText(msg).width + H * 0.6);
      rr(g, (W - tw) / 2, H * 0.08, tw, H * 0.84, H * 0.3, 'rgba(15,20,28,0.85)');
      text(g, msg, W / 2, H / 2, H * 0.5, color, 'center', 'bold', W - 30);
    });
    it.pos.copy(pos);
    it.t = 0;
    it.life = life;
    it.p.mesh.visible = true;
  }
  update(dt, camPos) {
    for (const it of this.items) {
      if (!it.p.mesh.visible) continue;
      it.t += dt;
      if (it.t >= it.life) { it.p.mesh.visible = false; continue; }
      it.p.mesh.position.copy(it.pos);
      it.p.mesh.position.y += it.t * 0.18;
      it.p.mesh.lookAt(camPos);
      it.p.material.opacity = Math.min(1, (it.life - it.t) * 2);
    }
  }
}

// Screens: works out where every frame, label and button goes, the way Roblox does. The page
// draws the result (view/screens.ts); scripts read it as AbsolutePosition and AbsoluteSize.

import { num } from '@shared/luau/lualib';
import { LuaTable } from '@shared/luau/value';
import { Font, UDim, UDim2, Vector2 } from './datatypes';
import type { EnumItem } from './datatypes';
import { addModule, type Game, type System } from './game';
import { inst, Instance, Part } from './instance';
import { hooks, methods, prop } from './reflect';
import { ease, measure, tweenGui } from './services';

declare module './game' {
  interface Modules {
    gui: Screens;
  }
}

/** Where something is: from its parent's top left corner, in pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** How much its UIScale (and those above) enlarge it. */
  k: number;
  /** Room left for text and children inside the padding: left, top, right, bottom. */
  pad: [number, number, number, number];
  /** Text size in pixels, when it has text. */
  text: number;
  /** A scrolling frame's canvas. */
  canvas?: [number, number];
  shown: boolean;
}

const LAYOUT = new Set([
  'Position', 'Size', 'AnchorPoint', 'Visible', 'LayoutOrder', 'SizeConstraint', 'AutomaticSize', 'Name', 'Enabled', 'IgnoreGuiInset', 'ScreenInsets', 'CanvasSize', 'AutomaticCanvasSize', 'Scale', 'AspectRatio',
  'AspectType', 'DominantAxis', 'MinSize', 'MaxSize', 'MinTextSize', 'MaxTextSize', 'Padding', 'PaddingLeft', 'PaddingRight', 'PaddingTop', 'PaddingBottom', 'FillDirection', 'HorizontalAlignment',
  'VerticalAlignment', 'SortOrder', 'Wraps', 'HorizontalFlex', 'VerticalFlex', 'ItemLineAlignment', 'CellSize', 'CellPadding', 'FillDirectionMaxCells', 'StartCorner', 'FlexMode', 'GrowRatio', 'ShrinkRatio',
  'TextSize', 'TextScaled', 'FontFace', 'TextWrapped', 'LineHeight', 'RichText', 'CurrentPage', 'PixelsPerStud', 'SizingMode', 'ContentText',
]);
const plain = (t: string) => t.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export const shownText = (i: Instance): string => {
  const t = i.get('Text') as string;
  return i.get('RichText') ? plain(t) : t;
};
const name = (i: Instance, p: string) => (i.get(p) as EnumItem).name;
const box0 = (): Box => ({ x: 0, y: 0, w: 0, h: 0, k: 1, pad: [0, 0, 0, 0], text: 0, shown: false });

export class Screens implements System {
  /** Screens to lay out again. */
  private stale = new Set<Instance>();
  private boxes = new WeakMap<Instance, Box>();
  /** Things whose box changed since the page last drew. */
  readonly placed = new Set<Instance>();
  private pages = new Set<Instance>();
  /** Measures text the way the page draws it. */
  measure: (t: string, size: number, wide: number, font: Font) => Vector2 = (t, s, w) => measure(t, s, w);
  constructor(private g: Game) {}

  touch(i: Instance, prop: string) {
    if (LAYOUT.has(prop) || (prop === 'Text' && (name(i, 'AutomaticSize') !== 'None' || i.get('TextScaled') || i.hears('~TextBounds')))) this.mark(i);
  }
  mark(i: Instance) {
    const r = this.rootOf(i);
    if (r) this.stale.add(r);
  }
  rootOf(i: Instance): Instance | undefined {
    for (let a: Instance | null = i; a; a = a.parent) if (a.isA('LayerCollector')) return a;
    return undefined;
  }
  resized() {
    for (const s of this.g.m.local.child('PlayerGui')?.children ?? []) if (s.isA('LayerCollector')) this.stale.add(s);
  }
  step(dt: number) {
    for (const p of this.pages) if (!slidePage(p, dt)) this.pages.delete(p);
    this.settle();
  }
  late() {
    this.settle();
  }
  slide(p: Instance) {
    this.pages.add(p);
  }
  settle() {
    for (let round = 0; this.stale.size && round < 4; round++) {
      const l = [...this.stale];
      this.stale.clear();
      for (const r of l) if (r.zone) this.layout(r);
    }
  }
  /** Lay out now, because a script is asking. */
  box(i: Instance): Box {
    const r = this.rootOf(i);
    if (r && (this.stale.has(r) || !this.boxes.has(i))) {
      this.stale.delete(r);
      this.layout(r);
    }
    return this.boxes.get(i) ?? box0();
  }
  /** From the top left of the screen (a scrolled frame's content moves with it). */
  at(i: Instance): [number, number] {
    let [x, y] = [0, 0];
    this.box(i);
    for (let a: Instance | null = i; a; a = a.parent) {
      const b = this.boxes.get(a);
      if (b) [x, y] = [x + b.x, y + b.y];
      const up = a.parent;
      if (up?.isA('ScrollingFrame')) {
        const c = up.get('CanvasPosition') as Vector2;
        x -= c.x;
        y -= c.y;
      }
      if (a.isA('LayerCollector')) break;
    }
    return [x, y];
  }
  /** Can it be seen (it and everything it's in)? */
  visible(i: Instance): boolean {
    for (let a: Instance | null = i; a; a = a.parent) {
      if (a.cls.gui && a.get('Visible') === false) return false;
      if (a.isA('LayerCollector')) return !!a.get('Enabled');
    }
    return false;
  }

  /** The area a screen fills. */
  private area(r: Instance): [number, number, number, number] {
    const [W, H] = this.g.opts.size ?? [1280, 720];
    if (r.isA('ScreenGui')) {
      const inset = r.get('IgnoreGuiInset') || name(r, 'ScreenInsets') === 'None' || name(r, 'ScreenInsets') === 'DeviceSafeInsets' ? 0 : this.g.inset;
      return [0, inset - this.g.inset, W, H - inset];
    }
    if (r.isA('SurfaceGuiBase')) {
      const p = adornee(r);
      const face = name(r, 'Face');
      const c = r.get('CanvasSize') as Vector2;
      if (name(r, 'SizingMode') === 'PixelsPerStud' && p) {
        const k = r.get('PixelsPerStud') as number;
        const [w, h] = faceSize(p, face);
        return [0, 0, w * k, h * k];
      }
      return [0, 0, c.x, c.y];
    }
    // A billboard's scale is in studs; the page zooms it to size.
    const s = r.get('Size') as UDim2;
    const x = (r.x?.zoom as number) ?? 40;
    return [0, 0, s.xs * x + s.xo, s.ys * x + s.yo];
  }
  private layout(r: Instance) {
    const [x, y, w, h] = this.area(r);
    this.put(r, x, y, w, h, 1, true);
    this.inside(r);
  }
  private put(i: Instance, x: number, y: number, w: number, h: number, k: number, shown: boolean): Box {
    const old = this.boxes.get(i);
    const b: Box = { x, y, w: Math.max(0, w), h: Math.max(0, h), k, pad: [0, 0, 0, 0], text: 0, shown };
    this.boxes.set(i, b);
    b.pad = padding(i, b);
    if (i.cls.members.has('TextScaled')) b.text = this.textSize(i, b);
    if (i.isA('ScrollingFrame')) b.canvas = [0, 0];
    if (!old || old.x !== b.x || old.y !== b.y || old.w !== b.w || old.h !== b.h || old.k !== b.k || old.text !== b.text || old.shown !== b.shown) {
      this.placed.add(i);
      if (i.sigs) {
        if (!old || old.w !== b.w || old.h !== b.h) this.g.sched.defer(() => i.changed('AbsoluteSize'));
        if (!old || old.x !== b.x || old.y !== b.y) this.g.sched.defer(() => i.changed('AbsolutePosition'));
      }
    }
    return b;
  }

  private own(i: Instance): number {
    const s = i.children.length ? i.childOf('UIScale') : undefined;
    return s ? Math.max(0, s.get('Scale') as number) : 1;
  }
  /** Its size, in a space of w by h. */
  private size(i: Instance, w: number, h: number, k: number, given?: [number, number]): [number, number] {
    const own = this.own(i);
    let bw: number;
    let bh: number;
    if (given) [bw, bh] = given;
    else {
      const s = i.get('Size') as UDim2;
      const c = name(i, 'SizeConstraint');
      const rw = c === 'RelativeYY' ? h : w;
      const rh = c === 'RelativeXX' ? w : h;
      bw = s.xs * rw + s.xo * k;
      bh = s.ys * rh + s.yo * k;
    }
    const auto = name(i, 'AutomaticSize');
    if (auto !== 'None') {
      const [cw, ch] = this.content(i, bw, bh, k * own, auto);
      if (auto !== 'Y') bw = Math.max(bw, cw / own);
      if (auto !== 'X') bh = Math.max(bh, ch / own);
    }
    const lim = i.childOf('UISizeConstraint');
    if (lim) {
      const [lo, hi] = [lim.get('MinSize') as Vector2, lim.get('MaxSize') as Vector2];
      bw = Math.max(lo.x * k, Math.min(hi.x * k, bw));
      bh = Math.max(lo.y * k, Math.min(hi.y * k, bh));
    }
    const ar = i.childOf('UIAspectRatioConstraint');
    if (ar) {
      const ratio = Math.max(0.01, ar.get('AspectRatio') as number);
      if (name(ar, 'AspectType') === 'ScaleWithParentSize') {
        if (name(ar, 'DominantAxis') === 'Width') bh = bw / ratio;
        else bw = bh * ratio;
      } else if (bw / bh > ratio) bw = bh * ratio;
      else bh = bw / ratio;
    }
    return [Math.max(0, bw * own), Math.max(0, bh * own)];
  }
  /** How much room its text and children need (AutomaticSize). */
  private content(i: Instance, w: number, h: number, k: number, axis: string): [number, number] {
    const pad = padding(i, { ...box0(), w, h, k });
    let [cw, ch] = [0, 0];
    if (i.cls.members.has('TextScaled') && shownText(i)) {
      const wide = axis === 'Y' || i.get('TextWrapped') ? Math.max(1, (axis === 'X' ? Infinity : w || Infinity) - pad[0] - pad[2]) : Infinity;
      const s = this.measure(shownText(i), (i.get('TextSize') as number) * k, axis === 'XY' && w ? wide : axis === 'Y' ? wide : Infinity, i.get('FontFace') as Font);
      [cw, ch] = [Math.ceil(s.x), Math.ceil(s.y)];
    }
    const iw = Math.max(0, w - pad[0] - pad[2]);
    const ih = Math.max(0, h - pad[1] - pad[3]);
    for (const [, x, y, bw, bh] of this.arrange(i, iw, ih, k, axis)) {
      cw = Math.max(cw, x + bw);
      ch = Math.max(ch, y + bh);
    }
    return [cw + pad[0] + pad[2], ch + pad[1] + pad[3]];
  }

  private inside(i: Instance) {
    const b = this.boxes.get(i)!;
    const own = i.cls.gui ? 1 : this.own(i);
    const k = b.k * own;
    let [w, h] = [b.w - b.pad[0] - b.pad[2], b.h - b.pad[1] - b.pad[3]];
    if (i.isA('ScrollingFrame')) {
      const c = i.get('CanvasSize') as UDim2;
      let cw = c.xs * b.w + c.xo * k;
      let ch = c.ys * b.h + c.yo * k;
      const auto = name(i, 'AutomaticCanvasSize');
      if (auto !== 'None') {
        const [nw, nh] = this.content(i, auto === 'Y' ? Math.max(cw, b.w) : cw, auto === 'X' ? Math.max(ch, b.h) : ch, k, auto);
        if (auto !== 'Y') cw = Math.max(cw, nw);
        if (auto !== 'X') ch = Math.max(ch, nh);
      }
      const old = b.canvas;
      b.canvas = [Math.max(b.w, cw), Math.max(b.h, ch)];
      if (!old || old[0] !== b.canvas[0] || old[1] !== b.canvas[1]) this.placed.add(i);
      w = b.canvas[0] - b.pad[0] - b.pad[2];
      h = b.canvas[1] - b.pad[1] - b.pad[3];
    }
    for (const [c, x, y, cw, ch] of this.arrange(i, Math.max(0, w), Math.max(0, h), k)) {
      this.put(c, x + b.pad[0], y + b.pad[1], cw, ch, k * this.own(c), true);
      this.inside(c);
    }
    // Hidden things keep no size, except that scripts may still ask.
    for (const c of i.children) if (c.cls.gui && c.get('Visible') === false && !this.boxes.get(c)?.shown) this.hide(c, w, h, k, b);
  }
  private hide(c: Instance, w: number, h: number, k: number, b: Box) {
    if (this.boxes.has(c)) return;
    const [cw, ch] = this.size(c, w, h, k);
    const p = c.get('Position') as UDim2;
    const a = c.get('AnchorPoint') as Vector2;
    this.put(c, b.pad[0] + p.xs * w + p.xo * k - a.x * cw, b.pad[1] + p.ys * h + p.yo * k - a.y * ch, cw, ch, k * this.own(c), false);
    this.inside(c);
  }

  /** Where the children of something go: [child, x, y, w, h], from inside its padding. */
  private arrange(i: Instance, w: number, h: number, k: number, auto = ''): [Instance, number, number, number, number][] {
    const kids: Instance[] = [];
    let layout: Instance | undefined;
    for (const c of i.children) {
      if (c.cls.gui) {
        if (c.get('Visible') !== false) kids.push(c);
      } else if (!layout && c.isA('UILayout')) layout = c;
    }
    if (!kids.length) {
      if (layout) this.total(layout, 0, 0);
      return [];
    }
    if (!layout) {
      return kids.map((c) => {
        const [cw, ch] = this.size(c, w, h, k);
        const p = c.get('Position') as UDim2;
        const a = c.get('AnchorPoint') as Vector2;
        return [c, p.xs * w + p.xo * k - a.x * cw, p.ys * h + p.yo * k - a.y * ch, cw, ch];
      });
    }
    if (name(layout, 'SortOrder') === 'Name') kids.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    else kids.sort((a, b) => (a.get('LayoutOrder') as number) - (b.get('LayoutOrder') as number));
    if (auto === 'X' || auto === 'XY') w = w || 0;
    if (layout.isA('UIGridLayout')) return this.grid(layout, kids, w, h, k);
    if (layout.isA('UIPageLayout')) return this.paged(layout, kids, w, h, k);
    return this.list(layout, kids, w, h, k);
  }
  private total(l: Instance, w: number, h: number) {
    const x = (l.x ??= {}) as { w?: number; h?: number };
    if (x.w === w && x.h === h) return;
    x.w = w;
    x.h = h;
    if (l.sigs) this.g.sched.defer(() => l.changed('AbsoluteContentSize'));
  }

  private list(l: Instance, kids: Instance[], w: number, h: number, k: number): [Instance, number, number, number, number][] {
    const isList = l.isA('UIListLayout');
    const tall = isList ? name(l, 'FillDirection') !== 'Horizontal' : true;
    const p = isList ? (l.get('Padding') as UDim) : new UDim(0, 0);
    const main = tall ? h : w;
    const cross = tall ? w : h;
    const gap = p.s * main + p.o * k;
    const sizes = kids.map((c) => this.size(c, w, h, k));
    // One row (or column), or several when it wraps.
    const lines: number[][] = [[]];
    let run = 0;
    const wraps = isList && l.get('Wraps') === true;
    for (let n = 0; n < kids.length; n++) {
      const z = sizes[n][tall ? 1 : 0];
      const cur = lines[lines.length - 1];
      if (wraps && cur.length && run + gap + z > main + 0.01) {
        lines.push([n]);
        run = z;
      } else {
        run += (cur.length ? gap : 0) + z;
        cur.push(n);
      }
    }
    const [ha, va] = [name(l, 'HorizontalAlignment'), name(l, 'VerticalAlignment')];
    const at = (a: string) => (a === 'Center' ? 0.5 : a === 'Right' || a === 'Bottom' ? 1 : 0);
    const [am, ac] = tall ? [at(va), at(ha)] : [at(ha), at(va)];
    const flex = isList ? name(l, tall ? 'VerticalFlex' : 'HorizontalFlex') : 'None';
    const crossFlex = isList ? name(l, tall ? 'HorizontalFlex' : 'VerticalFlex') : 'None';
    const item = isList ? name(l, 'ItemLineAlignment') : 'Automatic';
    const out: [Instance, number, number, number, number][] = new Array(kids.length);
    const high = lines.map((r) => Math.max(...r.map((n) => sizes[n][tall ? 0 : 1])));
    const across = high.reduce((s, v) => s + v, 0) + gap * (lines.length - 1);
    let c0 = (cross - across) * ac;
    let longest = 0;
    lines.forEach((row, li) => {
      const m = row.map((n) => sizes[n][tall ? 1 : 0]);
      let used = m.reduce((s, v) => s + v, 0) + gap * (row.length - 1);
      longest = Math.max(longest, used);
      let left = main - used;
      let g0 = gap;
      let from = left * am;
      const grow = row.map((n) => {
        const f = kids[n].childOf('UIFlexItem');
        const mode = f ? name(f, 'FlexMode') : 'None';
        return mode === 'Fill' || mode === 'Grow' ? 1 : mode === 'Custom' ? (f!.get('GrowRatio') as number) : flex === 'Fill' && mode === 'None' && !f ? 1 : 0;
      });
      const all = grow.reduce((s, v) => s + v, 0);
      if (all > 0 && left > 0) {
        row.forEach((_n, q) => (m[q] += (left * grow[q]) / all));
        used = main;
        left = 0;
        from = 0;
      } else if (left < 0 && (flex === 'Fill' || row.some((n) => kids[n].childOf('UIFlexItem')))) {
        const s = Math.max(0, main - gap * (row.length - 1)) / Math.max(1e-6, m.reduce((a, v) => a + v, 0));
        row.forEach((_n, q) => (m[q] *= s));
        from = 0;
      } else if (left > 0 && flex.startsWith('Space')) {
        const n = row.length;
        const free = main - m.reduce((s, v) => s + v, 0);
        if (flex === 'SpaceBetween') {
          g0 = n > 1 ? free / (n - 1) : 0;
          from = 0;
        } else if (flex === 'SpaceAround') {
          g0 = free / n;
          from = g0 / 2;
        } else {
          g0 = free / (n + 1);
          from = g0;
        }
      }
      const wide = lines.length === 1 && (item === 'Stretch' || crossFlex === 'Fill') ? cross : high[li];
      if (lines.length === 1 && (item === 'Stretch' || crossFlex === 'Fill')) c0 = 0;
      row.forEach((n, q) => {
        const z = item === 'Stretch' || crossFlex === 'Fill' ? wide : sizes[n][tall ? 0 : 1];
        const inLine = item === 'Center' ? 0.5 : item === 'End' ? 1 : item === 'Start' ? 0 : ac;
        const c = c0 + (wide - z) * inLine;
        out[n] = tall ? [kids[n], c, from, z, m[q]] : [kids[n], from, c, m[q], z];
        from += m[q] + g0;
      });
      c0 += high[li] + gap;
    });
    if (tall) this.total(l, across, longest);
    else this.total(l, longest, across);
    return out;
  }
  private grid(l: Instance, kids: Instance[], w: number, h: number, k: number): [Instance, number, number, number, number][] {
    const [cs, cp] = [l.get('CellSize') as UDim2, l.get('CellPadding') as UDim2];
    let cw = cs.xs * w + cs.xo * k;
    let ch = cs.ys * h + cs.yo * k;
    const ar = l.childOf('UIAspectRatioConstraint');
    if (ar) {
      const ratio = Math.max(0.01, ar.get('AspectRatio') as number);
      if (cw / ch > ratio) cw = ch * ratio;
      else ch = cw / ratio;
    }
    const [gx, gy] = [cp.xs * w + cp.xo * k, cp.ys * h + cp.yo * k];
    const across = name(l, 'FillDirection') !== 'Vertical';
    const max = (l.get('FillDirectionMaxCells') as number) || Infinity;
    const fit = Math.max(1, Math.floor(across ? (w + gx + 0.01) / Math.max(1, cw + gx) : (h + gy + 0.01) / Math.max(1, ch + gy)));
    const per = Math.max(1, Math.min(max, fit));
    const n = kids.length;
    const lines = Math.ceil(n / per);
    const cols = across ? Math.min(n, per) : lines;
    const rows = across ? lines : Math.min(n, per);
    const [tw, th] = [cols * (cw + gx) - gx, rows * (ch + gy) - gy];
    this.total(l, tw, th);
    const at = (a: string) => (a === 'Center' ? 0.5 : a === 'Right' || a === 'Bottom' ? 1 : 0);
    const [ax, ay] = [at(name(l, 'HorizontalAlignment')), at(name(l, 'VerticalAlignment'))];
    const corner = name(l, 'StartCorner');
    return kids.map((c, q) => {
      const line = Math.floor(q / per);
      const pos = q % per;
      let [col, row] = across ? [pos, line] : [line, pos];
      // The last row is centred on its own.
      const inRow = across ? Math.min(per, n - line * per) : cols;
      const inCol = across ? rows : Math.min(per, n - line * per);
      const rw = inRow * (cw + gx) - gx;
      const rh = inCol * (ch + gy) - gy;
      if (corner.endsWith('Right')) col = inRow - 1 - col;
      if (corner.startsWith('Bottom')) row = inCol - 1 - row;
      return [c, (w - rw) * ax + col * (cw + gx), (h - rh) * ay + row * (ch + gy), cw, ch];
    });
  }
  private paged(l: Instance, kids: Instance[], w: number, h: number, k: number): [Instance, number, number, number, number][] {
    const x = (l.x ??= {}) as { page?: Instance; at?: number; pages?: Instance[] };
    x.pages = kids;
    if (!x.page || !kids.includes(x.page)) {
      x.page = kids[0];
      x.at = 0;
    }
    const tall = name(l, 'FillDirection') === 'Vertical';
    const p = l.get('Padding') as UDim;
    const gap = p.s * (tall ? h : w) + p.o * k;
    const at = x.at ?? kids.indexOf(x.page);
    return kids.map((c, n) => {
      const [cw, ch] = this.size(c, w, h, k);
      return tall ? [c, (w - cw) / 2, (n - at) * (h + gap), cw, ch] : [c, (n - at) * (w + gap), (h - ch) / 2, cw, ch];
    });
  }

  // ---- text ------------------------------------------------------------------------------------

  textSize(i: Instance, b: Box): number {
    const set = (i.get('TextSize') as number) * b.k;
    if (!i.get('TextScaled')) return set;
    const t = shownText(i) || (i.isA('TextBox') ? (i.get('PlaceholderText') as string) : '');
    if (!t) return Math.min(100, b.h);
    const w = Math.max(1, b.w - b.pad[0] - b.pad[2]);
    const h = Math.max(1, b.h - b.pad[1] - b.pad[3]);
    const lim = i.childOf('UITextSizeConstraint');
    const top = Math.min(100, h, lim ? (lim.get('MaxTextSize') as number) : 100);
    const low = lim ? (lim.get('MinTextSize') as number) : 1;
    const f = i.get('FontFace') as Font;
    // TextScaled text also wraps between words.
    const fits = (s: number) => {
      const m = this.measure(t, s, w, f);
      return m.x <= w + 0.5 && m.y <= h + 0.5;
    };
    if (fits(top)) return top;
    let [a, z] = [1, top];
    while (z - a > 0.5) {
      const m = (a + z) / 2;
      if (fits(m)) a = m;
      else z = m;
    }
    return Math.max(low, Math.floor(a));
  }
}
addModule((g) => {
  g.m.gui = new Screens(g);
  g.systems.push(g.m.gui);
});

function padding(i: Instance, b: Box): [number, number, number, number] {
  const p = i.children.length ? i.childOf('UIPadding') : undefined;
  if (!p) return [0, 0, 0, 0];
  const u = (n: string, of: number) => {
    const v = p.get(n) as UDim;
    return v.s * of + v.o * b.k;
  };
  return [u('PaddingLeft', b.w), u('PaddingTop', b.h), u('PaddingRight', b.w), u('PaddingBottom', b.h)];
}

/** The part a BillboardGui or SurfaceGui is on. */
export function adornee(r: Instance): Part | undefined {
  let a = (r.get('Adornee') as Instance | undefined) ?? r.parent ?? undefined;
  if (a?.isA('Attachment')) a = a.parent ?? undefined;
  if (a?.isA('Model')) a = (a.get('PrimaryPart') as Instance | undefined) ?? [...a.below()].find((c) => c instanceof Part);
  return a instanceof Part ? a : undefined;
}
export function faceSize(p: Part, face: string): [number, number] {
  const s = p.size;
  return face === 'Top' || face === 'Bottom' ? [s.x, s.z] : face === 'Left' || face === 'Right' ? [s.z, s.y] : [s.x, s.y];
}

const gui = (i: Instance) => i.g.m.gui;
prop('GuiBase2d', 'AbsolutePosition', { get: (i) => { const [x, y] = gui(i).at(i); return new Vector2(x, y); } });
prop('GuiBase2d', 'AbsoluteSize', { get: (i) => { const b = gui(i).box(i); return new Vector2(b.w, b.h); } });
prop('GuiBase2d', 'AbsoluteRotation', {
  get: (i) => {
    let r = 0;
    for (let a: Instance | null = i; a?.cls.gui; a = a.parent) r += a.get('Rotation') as number;
    return r;
  },
});
prop('UICorner', 'CornerRadius', { def: new UDim(0, 8) });
prop('ScrollingFrame', 'AbsoluteCanvasSize', { get: (i) => { const c = gui(i).box(i).canvas; return new Vector2(c?.[0] ?? 0, c?.[1] ?? 0); } });
prop('ScrollingFrame', 'AbsoluteWindowSize', { get: (i) => { const b = gui(i).box(i); return new Vector2(b.w, b.h); } });
prop('UIGridStyleLayout', 'AbsoluteContentSize', {
  get: (i) => {
    if (i.parent) gui(i).box(i.parent);
    return new Vector2((i.x?.w as number) ?? 0, (i.x?.h as number) ?? 0);
  },
});
for (const c of ['TextLabel', 'TextButton', 'TextBox']) {
  prop(c, 'TextBounds', {
    get: (i) => {
      const b = gui(i).box(i);
      const w = i.get('TextWrapped') || i.get('TextScaled') ? b.w - b.pad[0] - b.pad[2] : Infinity;
      return gui(i).measure(shownText(i), gui(i).textSize(i, b), w, i.get('FontFace') as Font);
    },
  });
  prop(c, 'TextFits', { get: (i) => { const [t, b] = [i.get('TextBounds') as Vector2, gui(i).box(i)]; return t.x <= b.w + 0.5 && t.y <= b.h + 0.5; } });
  prop(c, 'ContentText', { get: shownText });
  prop(c, 'Font', { get: (i) => (i.get('FontFace') as Font).item, set: (i, v: EnumItem) => i.set('FontFace', Font.fromEnum(v)) });
  prop(c, 'TextWrap', { get: (i) => i.get('TextWrapped'), set: (i, v) => i.set('TextWrapped', v) });
}

// Which screens to lay out again when things come and go.
const mark = (i: Instance) => void i.g.m.gui?.mark(i);
for (const c of ['GuiBase2d', 'UIBase'])
  hooks(c, {
    enter: mark,
    move: mark,
    leave: (i) => void (i.parent && mark(i.parent)),
  });

const tween = (i: Instance, goals: Record<string, unknown>, a: unknown[]) => tweenGui(i, goals, a[0], a[1], a[2], a[3], a[4]);
methods('GuiObject', {
  TweenPosition: (i, p, ...a) => tween(i, { Position: p }, a),
  TweenSize: (i, s, ...a) => tween(i, { Size: s }, a),
  TweenSizeAndPosition: (i, s, p, ...a) => tween(i, { Size: s, Position: p }, a),
});
const under = (root: Instance, x: number, y: number) => {
  const out: Instance[] = [];
  for (const i of root.below()) {
    if (!i.cls.gui || !gui(i).visible(i)) continue;
    const [ax, ay] = gui(i).at(i);
    const b = gui(i).box(i);
    if (x >= ax && y >= ay && x < ax + b.w && y < ay + b.h) out.unshift(i);
  }
  return out;
};
methods('BasePlayerGui', { GetGuiObjectsAtPosition: (i, x, y) => LuaTable.from(under(i, num(x, 1, 'GetGuiObjectsAtPosition'), num(y, 2, 'GetGuiObjectsAtPosition'))) });
methods('LayerCollector', { GetGuiObjectsAtPosition: (i, x, y) => LuaTable.from(under(i, num(x, 1, 'GetGuiObjectsAtPosition'), num(y, 2, 'GetGuiObjectsAtPosition'))) });
methods('UIGridStyleLayout', { ApplyLayout: (i) => (mark(i), []), SetCustomSortFunction: () => [] });

// ---- pages ---------------------------------------------------------------------------------------

function slidePage(l: Instance, dt: number): boolean {
  const x = l.x as { page: Instance; at: number; from: number; to: number; t: number; pages: Instance[] };
  const time = l.get('Animated') ? Math.max(0.01, l.get('TweenTime') as number) : 0.01;
  x.t += dt;
  const k = Math.min(1, x.t / time);
  x.at = x.from + (x.to - x.from) * ease(k, name(l, 'EasingStyle'), name(l, 'EasingDirection'));
  mark(l);
  if (k < 1) return true;
  x.at = x.to;
  l.fire('Stopped', x.page);
  return false;
}
function page(l: Instance, to: Instance | undefined) {
  if (l.parent) gui(l).box(l.parent);
  const x = l.x as { page?: Instance; at: number; from: number; to: number; t: number; pages?: Instance[] } | undefined;
  if (!to || !x?.pages?.includes(to) || x.page === to) return [];
  l.fire('PageLeave', x.page);
  x.from = x.at ?? 0;
  x.to = x.pages.indexOf(to);
  x.t = 0;
  x.page = to;
  l.fire('PageEnter', to);
  l.changed('CurrentPage');
  gui(l).slide(l);
  return [];
}
const by = (l: Instance, d: number) => {
  if (l.parent) gui(l).box(l.parent);
  const p = (l.x?.pages as Instance[]) ?? [];
  const n = p.indexOf(l.x?.page as Instance) + d;
  return page(l, l.get('Circular') ? p[(n + p.length) % p.length] : p[n]);
};
prop('UIPageLayout', 'CurrentPage', { get: (l) => (l.parent && gui(l).box(l.parent), l.x?.page) });
methods('UIPageLayout', {
  JumpTo: (l, p) => page(l, inst(p, 1, 'JumpTo')),
  JumpToIndex: (l, n) => (l.parent && gui(l).box(l.parent), page(l, (l.x?.pages as Instance[] | undefined)?.[num(n, 1, 'JumpToIndex')])),
  Next: (l) => by(l, 1),
  Previous: (l) => by(l, -1),
});

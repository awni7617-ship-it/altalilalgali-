// Lays out StarterGui ScreenGuis the way Roblox does (UDim2, AnchorPoint, UIPadding,
// UIListLayout, UIGridLayout, UIAspectRatioConstraint, ZIndex, clipping) so the editor can
// preview UI over the viewport and draw it into screenshots for Claude.

import { FONT_CSS, isGui } from '@shared/classes';
import { getService } from '@shared/doc';
import type { Doc, Inst } from '@shared/types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GuiBox extends Rect {
  inst: Inst;
  depth: number;
  clip?: Rect;
  cornerPx: number;
  stroke?: { color: number[]; thickness: number; transparency: number; mode: string };
  gradient?: { c1: number[]; c2: number[]; rotation: number };
  /** Content box after padding (for text). */
  inner: Rect;
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const arr = (v: unknown, d: number[]) => (Array.isArray(v) ? (v as number[]) : d);

function kids(doc: Doc, inst: Inst): Inst[] {
  return inst.children.map((c) => doc.inst[c]).filter((c): c is Inst => !!c);
}

function intersect(a: Rect | undefined, b: Rect): Rect {
  if (!a) return b;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}

export function layoutGui(doc: Doc, width: number, height: number): GuiBox[] {
  const out: GuiBox[] = [];
  const sg = getService(doc, 'StarterGui');
  if (!sg) return out;
  const guis = kids(doc, sg)
    .filter((g) => g.cls === 'ScreenGui' && g.p.Enabled !== false)
    .sort((a, b) => num(a.p.DisplayOrder) - num(b.p.DisplayOrder));
  for (const g of guis) layoutChildren(doc, g, { x: 0, y: 0, w: width, h: height }, undefined, 0, out);
  return out;
}

function padded(doc: Doc, inst: Inst, r: Rect): Rect {
  const pad = kids(doc, inst).find((c) => c.cls === 'UIPadding');
  if (!pad) return r;
  const u = (k: string, total: number) => {
    const v = arr(pad.p[k], [0, 0]);
    return v[0] * total + v[1];
  };
  const l = u('PaddingLeft', r.w), rr = u('PaddingRight', r.w), t = u('PaddingTop', r.h), b = u('PaddingBottom', r.h);
  return { x: r.x + l, y: r.y + t, w: Math.max(0, r.w - l - rr), h: Math.max(0, r.h - t - b) };
}

function sizeOf(doc: Doc, inst: Inst, area: Rect): { w: number; h: number } {
  const s = arr(inst.p.Size, [0, 100, 0, 100]);
  let w = s[0] * area.w + s[1];
  let h = s[2] * area.h + s[3];
  const ar = kids(doc, inst).find((c) => c.cls === 'UIAspectRatioConstraint');
  if (ar) {
    const ratio = Math.max(0.01, num(ar.p.AspectRatio, 1));
    if (w / h > ratio) w = h * ratio;
    else h = w / ratio;
  }
  return { w: Math.max(0, w), h: Math.max(0, h) };
}

function layoutChildren(doc: Doc, parent: Inst, area: Rect, clip: Rect | undefined, depth: number, out: GuiBox[]) {
  const children = kids(doc, parent);
  const content = padded(doc, parent, area);
  const objs = children.filter((c) => isGui(c.cls) && c.p.Visible !== false);
  const list = children.find((c) => c.cls === 'UIListLayout');
  const grid = children.find((c) => c.cls === 'UIGridLayout');
  const placed = new Map<string, Rect>();

  if (list || grid) {
    const layout = (list ?? grid)!;
    const sorted = objs.slice().sort((a, b) =>
      layout.p.SortOrder === 'Name' ? a.name.localeCompare(b.name) : num(a.p.LayoutOrder) - num(b.p.LayoutOrder),
    );
    const hAlign = String(layout.p.HorizontalAlignment ?? 'Left');
    const vAlign = String(layout.p.VerticalAlignment ?? 'Top');
    if (list) {
      const vertical = list.p.FillDirection !== 'Horizontal';
      const pad = arr(list.p.Padding, [0, 0]);
      const gap = pad[0] * (vertical ? content.h : content.w) + pad[1];
      const sizes = sorted.map((o) => sizeOf(doc, o, content));
      const total = sizes.reduce((s, z) => s + (vertical ? z.h : z.w), 0) + gap * Math.max(0, sizes.length - 1);
      let cursor = vertical
        ? content.y + (vAlign === 'Center' ? (content.h - total) / 2 : vAlign === 'Bottom' ? content.h - total : 0)
        : content.x + (hAlign === 'Center' ? (content.w - total) / 2 : hAlign === 'Right' ? content.w - total : 0);
      sorted.forEach((o, i) => {
        const z = sizes[i];
        if (vertical) {
          const x = content.x + (hAlign === 'Center' ? (content.w - z.w) / 2 : hAlign === 'Right' ? content.w - z.w : 0);
          placed.set(o.id, { x, y: cursor, w: z.w, h: z.h });
          cursor += z.h + gap;
        } else {
          const y = content.y + (vAlign === 'Center' ? (content.h - z.h) / 2 : vAlign === 'Bottom' ? content.h - z.h : 0);
          placed.set(o.id, { x: cursor, y, w: z.w, h: z.h });
          cursor += z.w + gap;
        }
      });
    } else if (grid) {
      const cs = arr(grid.p.CellSize, [0, 100, 0, 100]);
      const cp = arr(grid.p.CellPadding, [0, 5, 0, 5]);
      const cw = cs[0] * content.w + cs[1], ch = cs[2] * content.h + cs[3];
      const gx = cp[0] * content.w + cp[1], gy = cp[2] * content.h + cp[3];
      const perRow = Math.max(1, Math.floor((content.w + gx) / (cw + gx)));
      const rowW = Math.min(sorted.length, perRow) * (cw + gx) - gx;
      const x0 = content.x + (hAlign === 'Center' ? (content.w - rowW) / 2 : hAlign === 'Right' ? content.w - rowW : 0);
      sorted.forEach((o, i) => {
        placed.set(o.id, { x: x0 + (i % perRow) * (cw + gx), y: content.y + Math.floor(i / perRow) * (ch + gy), w: cw, h: ch });
      });
    }
  }

  const ordered = objs.slice().sort((a, b) => num(a.p.ZIndex, 1) - num(b.p.ZIndex, 1));
  for (const o of ordered) {
    let r = placed.get(o.id);
    if (!r) {
      const z = sizeOf(doc, o, content);
      const pos = arr(o.p.Position, [0, 0, 0, 0]);
      const ap = arr(o.p.AnchorPoint, [0, 0]);
      r = { x: content.x + pos[0] * content.w + pos[1] - ap[0] * z.w, y: content.y + pos[2] * content.h + pos[3] - ap[1] * z.h, w: z.w, h: z.h };
    }
    const mods = kids(doc, o);
    const corner = mods.find((c) => c.cls === 'UICorner');
    const stroke = mods.find((c) => c.cls === 'UIStroke');
    const grad = mods.find((c) => c.cls === 'UIGradient');
    const cr = corner ? arr(corner.p.CornerRadius, [0, 8]) : undefined;
    const gc = grad ? arr(grad.p.Color, [1, 1, 1]) : undefined;
    out.push({
      ...r,
      inst: o,
      depth,
      clip,
      cornerPx: cr ? Math.min(Math.min(r.w, r.h) / 2, cr[0] * Math.min(r.w, r.h) + cr[1]) : 0,
      stroke: stroke
        ? { color: arr(stroke.p.Color, [0, 0, 0]), thickness: num(stroke.p.Thickness, 1), transparency: num(stroke.p.Transparency), mode: String(stroke.p.ApplyStrokeMode ?? 'Contextual') }
        : undefined,
      gradient: gc ? { c1: gc.slice(0, 3), c2: gc.length >= 6 ? gc.slice(3, 6) : gc.slice(0, 3), rotation: num(grad!.p.Rotation) } : undefined,
      inner: padded(doc, o, r),
    });
    let childArea = r;
    if (o.cls === 'ScrollingFrame') {
      const cs = arr(o.p.CanvasSize, [0, 0, 2, 0]);
      childArea = { x: r.x, y: r.y, w: Math.max(r.w, cs[0] * r.w + cs[1]), h: Math.max(r.h, cs[2] * r.h + cs[3]) };
    }
    const clipNext = o.p.ClipsDescendants || o.cls === 'ScrollingFrame' ? intersect(clip, r) : clip;
    layoutChildren(doc, o, childArea, clipNext, depth + 1, out);
  }
}

// ---- text -----------------------------------------------------------------------------------

let measureCtx: CanvasRenderingContext2D | undefined;
export function fontCss(inst: Inst, size: number): string {
  const w = { Thin: 100, ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700, ExtraBold: 800, Heavy: 900 }[String(inst.p.FontWeight ?? 'Regular')] ?? 400;
  return `${w} ${size}px ${FONT_CSS[String(inst.p.Font ?? 'BuilderSans')] ?? 'sans-serif'}`;
}

/** Font size Roblox would use for this text object inside `r`. */
export function textSize(inst: Inst, r: Rect): number {
  const text = String(inst.p.Text ?? '');
  if (!inst.p.TextScaled) return num(inst.p.TextSize, 14);
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!;
  let lo = 1, hi = Math.min(100, Math.max(1, r.h));
  const lines = text.split('\n');
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2;
    measureCtx.font = fontCss(inst, mid);
    const widest = Math.max(...lines.map((l) => measureCtx!.measureText(l).width));
    const fits = inst.p.TextWrapped ? widest * mid * lines.length <= r.w * r.h * 0.9 && mid * 1.15 <= r.h : widest <= r.w && mid * 1.15 * lines.length <= r.h;
    if (fits) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo);
}

export const css = (c: number[], a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${Math.max(0, Math.min(1, a))})`;

/** Draw the laid-out UI into a 2D canvas (used for screenshots sent to Claude). */
export function drawGui(ctx: CanvasRenderingContext2D, boxes: GuiBox[]) {
  for (const b of boxes) {
    const i = b.inst;
    ctx.save();
    if (b.clip) {
      ctx.beginPath();
      ctx.rect(b.clip.x, b.clip.y, b.clip.w, b.clip.h);
      ctx.clip();
    }
    const path = () => {
      ctx.beginPath();
      if (b.cornerPx > 0 && ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, b.cornerPx);
      else ctx.rect(b.x, b.y, b.w, b.h);
    };
    const bgT = num(i.p.BackgroundTransparency);
    if (bgT < 1) {
      const bg = arr(i.p.BackgroundColor3, [1, 1, 1]);
      if (b.gradient) {
        const rad = (b.gradient.rotation * Math.PI) / 180;
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = (Math.cos(rad) * b.w) / 2, dy = (Math.sin(rad) * b.h) / 2;
        const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
        g.addColorStop(0, css(bg.map((v, k) => v * b.gradient!.c1[k]), 1 - bgT));
        g.addColorStop(1, css(bg.map((v, k) => v * b.gradient!.c2[k]), 1 - bgT));
        ctx.fillStyle = g;
      } else ctx.fillStyle = css(bg, 1 - bgT);
      path();
      ctx.fill();
    }
    if (i.cls === 'ImageLabel' || i.cls === 'ImageButton') {
      ctx.fillStyle = 'rgba(255,255,255,.08)';
      path();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const isText = 'Text' in i.p;
    if (b.stroke && b.stroke.transparency < 1 && !(isText && b.stroke.mode === 'Contextual')) {
      ctx.strokeStyle = css(b.stroke.color, 1 - b.stroke.transparency);
      ctx.lineWidth = b.stroke.thickness;
      ctx.beginPath();
      const t = b.stroke.thickness / 2;
      if (ctx.roundRect) ctx.roundRect(b.x - t, b.y - t, b.w + t * 2, b.h + t * 2, b.cornerPx + t);
      else ctx.rect(b.x - t, b.y - t, b.w + t * 2, b.h + t * 2);
      ctx.stroke();
    }
    if (isText) {
      const text = String(i.p.Text || (i.cls === 'TextBox' ? i.p.PlaceholderText ?? '' : '')).replace(/<[^>]+>/g, '');
      if (text) {
        const r = b.inner;
        const size = textSize(i, r);
        ctx.font = fontCss(i, size);
        ctx.textBaseline = 'middle';
        const xa = String(i.p.TextXAlignment ?? 'Center');
        const ya = String(i.p.TextYAlignment ?? 'Center');
        ctx.textAlign = xa === 'Left' ? 'left' : xa === 'Right' ? 'right' : 'center';
        const x = xa === 'Left' ? r.x : xa === 'Right' ? r.x + r.w : r.x + r.w / 2;
        const lines = text.split('\n');
        const lh = size * 1.15;
        const total = lh * lines.length;
        const y0 = (ya === 'Top' ? r.y : ya === 'Bottom' ? r.y + r.h - total : r.y + (r.h - total) / 2) + lh / 2;
        ctx.beginPath();
        ctx.rect(b.x, b.y, b.w, b.h);
        ctx.clip();
        lines.forEach((l, k) => {
          if (b.stroke && b.stroke.mode === 'Contextual' && b.stroke.transparency < 1) {
            ctx.strokeStyle = css(b.stroke.color, 1 - b.stroke.transparency);
            ctx.lineWidth = b.stroke.thickness * 2;
            ctx.lineJoin = 'round';
            ctx.strokeText(l, x, y0 + k * lh);
          }
          ctx.fillStyle = css(arr(i.p.TextColor3, [0, 0, 0]), 1 - num(i.p.TextTransparency));
          ctx.fillText(l, x, y0 + k * lh);
        });
      }
    }
    ctx.restore();
  }
}

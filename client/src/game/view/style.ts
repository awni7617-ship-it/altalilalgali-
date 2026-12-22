// How a GUI object looks, worked out once for both ways of drawing it: elements on the page
// (screens.ts) and pictures on parts (signs.ts).

import type { Color3, ColorSequence, EnumItem, NumberSequence, UDim, Vector2 } from '../datatypes';
import type { Box } from '../gui';
import type { Instance } from '../instance';

export const css = (c: Color3, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
export const name = (i: Instance, p: string) => (i.get(p) as EnumItem).name;

export interface Stop {
  at: number;
  r: number;
  g: number;
  b: number;
  a: number;
}
export interface Gradient {
  stops: Stop[];
  /** Degrees; 0 goes left to right. */
  turn: number;
  offset: [number, number];
}
export interface Look {
  /** Background, or nothing when it's see-through. */
  fill?: { c: Color3; a: number };
  gradient?: Gradient;
  corner: number;
  border?: { w: number; color: string };
  outline?: { w: number; color: string };
  textStroke?: { w: number; color: string };
}

function gradient(i: Instance): Gradient | undefined {
  const g = i.children.find((c) => c.cls.name === 'UIGradient' && c.get('Enabled') !== false);
  if (!g) return undefined;
  const [c, t, o] = [(g.get('Color') as ColorSequence).keys, (g.get('Transparency') as NumberSequence).keys, g.get('Offset') as Vector2];
  const at = (keys: number[], n: number, k: number, v: number) => {
    for (let q = n; q < keys.length; q += n) if (k <= keys[q]) {
      const span = keys[q] - keys[q - n] || 1;
      const m = (k - keys[q - n]) / span;
      return keys[q - n + v] + (keys[q + v] - keys[q - n + v]) * m;
    }
    return keys[keys.length - n + v];
  };
  const times = [...new Set([...c.filter((_v, q) => q % 4 === 0), ...t.filter((_v, q) => q % 2 === 0)])].sort((a, b) => a - b);
  return { stops: times.map((k) => ({ at: k, r: at(c, 4, k, 1), g: at(c, 4, k, 2), b: at(c, 4, k, 3), a: 1 - at(t, 2, k, 1) })), turn: g.get('Rotation') as number, offset: [o.x, o.y] };
}

export function lookOf(i: Instance, b: Box): Look {
  const out: Look = { corner: 0 };
  const a = 1 - (i.get('BackgroundTransparency') as number);
  if (a > 0.003) out.fill = { c: i.get('BackgroundColor3') as Color3, a };
  const words = i.cls.members.has('TextColor3');
  if (words && (i.get('TextStrokeTransparency') as number) < 1) out.textStroke = { w: 1, color: css(i.get('TextStrokeColor3') as Color3, 1 - (i.get('TextStrokeTransparency') as number)) };
  let round = false;
  for (const c of i.children) {
    if (c.cls.name === 'UICorner') {
      const r = c.get('CornerRadius') as UDim;
      out.corner = Math.max(0, Math.min(Math.min(b.w, b.h) / 2, r.s * Math.min(b.w, b.h) + r.o * b.k));
      round = true;
    } else if (c.cls.name === 'UIStroke' && c.get('Enabled') !== false && (c.get('Transparency') as number) < 1) {
      let w = c.get('Thickness') as number;
      w = name(c, 'StrokeSizingMode') === 'ScaledSize' ? w * Math.min(b.w, b.h) : w * b.k;
      const g = gradient(c);
      const col = c.get('Color') as Color3;
      const mid = g?.stops[Math.floor(g.stops.length / 2)];
      const s = { w, color: mid ? `rgba(${[col.r * mid.r, col.g * mid.g, col.b * mid.b].map((v) => Math.round(v * 255)).join(',')},${1 - (c.get('Transparency') as number)})` : css(col, 1 - (c.get('Transparency') as number)) };
      if (words && name(c, 'ApplyStrokeMode') === 'Contextual') out.textStroke = s;
      else out.outline = s;
    }
  }
  const bw = i.get('BorderSizePixel') as number;
  if (bw > 0 && out.fill && !round && !out.outline) out.border = { w: bw, color: css(i.get('BorderColor3') as Color3, a) };
  out.gradient = gradient(i);
  return out;
}

/** A gradient over a color, as CSS. */
export function gradientCss(g: Gradient, c: Color3, a: number, b: Box): string {
  const rad = (g.turn * Math.PI) / 180;
  const [dx, dy] = [Math.cos(rad), Math.sin(rad)];
  // The line runs corner to corner; the offset slides along it.
  const len = Math.abs(b.w * dx) + Math.abs(b.h * dy) || 1;
  const slide = (g.offset[0] * b.w * dx + g.offset[1] * b.h * dy) / len;
  const stops = g.stops.map((s) => `rgba(${Math.round(c.r * s.r * 255)},${Math.round(c.g * s.g * 255)},${Math.round(c.b * s.b * 255)},${(a * s.a).toFixed(3)}) ${((s.at + slide) * 100).toFixed(2)}%`);
  return `linear-gradient(${(g.turn + 90).toFixed(2)}deg, ${stops.join(', ')})`;
}

/** Drawn over their brothers and sisters: by ZIndex, then in order. */
export const zOf = (i: Instance) => (i.get('ZIndex') as number) || 0;

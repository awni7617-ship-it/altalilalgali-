// Thumbnail and icon designs: a shot of the game (camera pose, time of day, color grade) with
// text, sticker and image layers on top. Positions are fractions of the canvas (0..1, from the
// top-left): a layer's center, or for left/right-aligned text the end it grows from. Sizes are
// fractions of the canvas HEIGHT, so one design scales to any resolution.
// Claude designs thumbnails by returning this JSON; normalizeDesign() makes anything it (or an
// old save) sends safe to draw.

export type ThumbKind = 'thumbnail' | 'icon';
export const THUMB_SIZES: Record<ThumbKind, [number, number]> = { thumbnail: [1920, 1080], icon: [512, 512] };

/** Fonts for thumbnail text (all are on Google Fonts). */
export const THUMB_FONTS: Record<string, { css: string; weight: number; label: string }> = {
  luckiest: { css: "'Luckiest Guy'", weight: 400, label: 'Luckiest Guy' },
  titan: { css: "'Titan One'", weight: 400, label: 'Titan One' },
  lilita: { css: "'Lilita One'", weight: 400, label: 'Lilita One' },
  fredoka: { css: 'Fredoka', weight: 700, label: 'Fredoka Bold' },
  bangers: { css: 'Bangers', weight: 400, label: 'Bangers' },
  bungee: { css: 'Bungee', weight: 400, label: 'Bungee' },
  montserrat: { css: 'Montserrat', weight: 900, label: 'Montserrat Black' },
  oswald: { css: 'Oswald', weight: 700, label: 'Oswald Bold' },
  creepster: { css: 'Creepster', weight: 400, label: 'Creepster' },
  marker: { css: "'Permanent Marker'", weight: 400, label: 'Permanent Marker' },
  pixel: { css: "'Press Start 2P'", weight: 400, label: 'Press Start 2P' },
};

export const SHAPES = ['burst', 'star', 'circle', 'rect', 'ribbon', 'arrow', 'shield'] as const;
export type ShapeKind = (typeof SHAPES)[number];

/** A solid color ("#ff8800") or a two-color gradient. */
export type Paint = string | { from: string; to: string; angle?: number };

export interface Stroke {
  color: string;
  /** Fraction of the text size (text) or of the shorter side (shapes, images). */
  width: number;
}
export interface Shadow {
  color: string;
  /** Fractions of the text size (text) or of the shorter side (shapes, images). */
  blur: number;
  dx: number;
  dy: number;
}

interface LayerBase {
  id: string;
  name?: string;
  /** Center, as fractions of the canvas width and height. */
  x: number;
  y: number;
  /** Degrees, clockwise. */
  rotation: number;
  opacity: number;
  hidden?: boolean;
  locked?: boolean;
}

export interface TextLayer extends LayerBase {
  type: 'text';
  text: string;
  font: string;
  /** Letter height as a fraction of the canvas height (0.15 = big title). */
  size: number;
  fill: Paint;
  stroke?: Stroke;
  shadow?: Shadow;
  /** A 3D block under the letters: depth as a fraction of the size. */
  extrude?: { color: string; depth: number };
  uppercase?: boolean;
  /** Extra space between letters, in fractions of the size. */
  spacing?: number;
  align?: 'left' | 'center' | 'right';
}

export interface ShapeLayer extends LayerBase {
  type: 'shape';
  shape: ShapeKind;
  /** Fractions of the canvas height. */
  w: number;
  h: number;
  fill: Paint;
  stroke?: Stroke;
  shadow?: Shadow;
  /** Text on the sticker ("NEW!", "UPDATE 2"). */
  label?: { text: string; font: string; color: string; size: number; stroke?: Stroke };
}

export interface ImageLayer extends LayerBase {
  type: 'image';
  /** data: URL (PNG/JPEG/WebP). */
  src: string;
  /** Width as a fraction of the canvas height; height = w / aspect. */
  w: number;
  aspect: number;
  radius?: number;
  stroke?: Stroke;
  shadow?: Shadow;
}

export type Layer = TextLayer | ShapeLayer | ImageLayer;

export interface ThumbLook {
  /** -1..1, 0 = unchanged. */
  brightness: number;
  contrast: number;
  saturation: number;
  /** -1 (cold blue) .. 1 (warm orange). */
  warmth: number;
  /** 0..1 dark edges. */
  vignette: number;
  /** 0..1 background blur (depth of field). */
  blur: number;
  /** 0..1 glow on bright areas. */
  glow: number;
}

export interface ThumbBackground {
  /** The 3D shot, or a flat color / gradient (good for icons). */
  mode: 'scene' | 'color' | 'gradient';
  color: string;
  to: string;
  angle: number;
}

export interface ThumbShot {
  pos: number[];
  yaw: number;
  pitch: number;
  fov: number;
}

export interface ThumbDesign {
  v: 1;
  id: string;
  name: string;
  kind: ThumbKind;
  /** Camera pose; null = frame the whole build. */
  shot: ThumbShot | null;
  /** Time of day for the shot; null = the game's own lighting. */
  clock: number | null;
  background: ThumbBackground;
  look: ThumbLook;
  layers: Layer[];
  updatedAt: number;
}

/** All of a game's designs (stored as `t-<gameId>`), plus small previews (stored apart as `tp-<gameId>`). */
export interface ThumbSet {
  designs: ThumbDesign[];
}
export interface ThumbPreviews {
  projectId: string;
  projectName: string;
  updatedAt: number;
  items: { id: string; name: string; kind: ThumbKind; preview: string; updatedAt: number }[];
}

export const DEFAULT_LOOK: ThumbLook = { brightness: 0.05, contrast: 0.12, saturation: 0.25, warmth: 0.1, vignette: 0.35, blur: 0, glow: 0.15 };
export const DEFAULT_BACKGROUND: ThumbBackground = { mode: 'scene', color: '#3b82f6', to: '#8b5cf6', angle: 135 };

export const LOOK_PRESETS: { id: string; name: string; look: ThumbLook; clock?: number | null }[] = [
  { id: 'vivid', name: 'Vivid', look: { brightness: 0.05, contrast: 0.15, saturation: 0.35, warmth: 0.1, vignette: 0.3, blur: 0, glow: 0.2 } },
  { id: 'golden', name: 'Golden hour', look: { brightness: 0.05, contrast: 0.12, saturation: 0.25, warmth: 0.55, vignette: 0.4, blur: 0, glow: 0.35 }, clock: 17.6 },
  { id: 'clean', name: 'Clean', look: { brightness: 0.03, contrast: 0.06, saturation: 0.1, warmth: 0, vignette: 0.12, blur: 0, glow: 0 } },
  { id: 'night', name: 'Night', look: { brightness: -0.05, contrast: 0.2, saturation: 0.15, warmth: -0.45, vignette: 0.55, blur: 0, glow: 0.45 }, clock: 21.5 },
  { id: 'horror', name: 'Horror', look: { brightness: -0.12, contrast: 0.3, saturation: -0.45, warmth: -0.3, vignette: 0.8, blur: 0.1, glow: 0.1 }, clock: 22.5 },
  { id: 'dreamy', name: 'Dreamy', look: { brightness: 0.12, contrast: -0.05, saturation: 0.2, warmth: 0.2, vignette: 0.2, blur: 0.25, glow: 0.55 } },
];

let counter = 0;
export const layerId = () => `l${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function newDesign(kind: ThumbKind, name: string): ThumbDesign {
  return {
    v: 1,
    id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name,
    kind,
    shot: null,
    clock: null,
    background: { ...DEFAULT_BACKGROUND },
    look: { ...DEFAULT_LOOK },
    layers: [],
    updatedAt: Date.now(),
  };
}

// ---- templates ------------------------------------------------------------------------------------

const T = (o: Omit<TextLayer, 'id' | 'type' | 'rotation' | 'opacity'> & Partial<Pick<TextLayer, 'rotation' | 'opacity'>>): TextLayer => ({
  id: layerId(),
  type: 'text',
  rotation: 0,
  opacity: 1,
  ...o,
});
const S = (o: Omit<ShapeLayer, 'id' | 'type' | 'rotation' | 'opacity'> & Partial<Pick<ShapeLayer, 'rotation' | 'opacity'>>): ShapeLayer => ({
  id: layerId(),
  type: 'shape',
  rotation: 0,
  opacity: 1,
  ...o,
});

export interface ThumbTemplate {
  id: string;
  name: string;
  desc: string;
  kinds: ThumbKind[];
  apply(d: ThumbDesign, title: string): ThumbDesign;
}

const titleCase = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Text, size and height for a template title (two lines sit a little higher or lower). */
function fit(title: string, size: number, maxW: number, kind: ThumbKind, y1: number, y2: number) {
  const f = fitTitle(title, size, maxW, kind);
  return { text: f.text, size: f.size, y: f.lines > 1 ? y2 : y1 };
}
/** Short title for a thumbnail: at most 3–4 words. */
export function shortTitle(name: string): string {
  const words = titleCase(name)
    .replace(/[^\w\s'!?&-]/g, '')
    .split(' ')
    .filter(Boolean);
  return (words.slice(0, 4).join(' ') || 'My Game').slice(0, 28);
}

/**
 * A title laid out for a template: a long one goes on two lines, and the size shrinks until the
 * longest line fits `maxW` (a fraction of the canvas width).
 */
export function fitTitle(title: string, size: number, maxW: number, kind: ThumbKind): { text: string; size: number; lines: number } {
  const t = title.replace(/\s+/g, ' ').trim() || 'My Game';
  let lines = [t];
  if (t.length > 12 && t.includes(' ')) {
    let best = -1;
    for (let i = 0; i < t.length; i++) if (t[i] === ' ' && (best < 0 || Math.abs(i - t.length / 2) < Math.abs(best - t.length / 2))) best = i;
    lines = [t.slice(0, best), t.slice(best + 1)];
  }
  const longest = Math.max(...lines.map((l) => l.length));
  const [W, H] = THUMB_SIZES[kind];
  // Chunky display fonts run about 0.62 of the letter height per capital letter.
  const fits = (maxW * W) / (longest * 0.62 * H);
  return { text: lines.join('\n'), size: Math.round(Math.min(size, fits) * 1000) / 1000, lines: lines.length };
}

export const THUMB_TEMPLATES: ThumbTemplate[] = [
  {
    id: 'bigtitle',
    name: 'Big title',
    desc: 'Huge 3D title at the bottom',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      look: { ...LOOK_PRESETS[0].look },
      layers: [
        T({ name: 'Title', ...fit(title, 0.19, 0.88, d.kind, 0.8, 0.73), font: 'luckiest', x: 0.5, rotation: -3, uppercase: true, fill: { from: '#fff27a', to: '#ff9d00' }, stroke: { color: '#2a1600', width: 0.1 }, extrude: { color: '#7a3b00', depth: 0.09 }, shadow: { color: 'rgba(0,0,0,0.55)', blur: 0.25, dx: 0, dy: 0.12 } }),
      ],
    }),
  },
  {
    id: 'newburst',
    name: 'NEW! burst',
    desc: 'Title on the left, NEW! sticker',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      look: { ...LOOK_PRESETS[0].look },
      layers: [
        T({ name: 'Title', ...fit(title, 0.15, 0.66, d.kind, 0.79, 0.73), font: 'titan', x: 0.4, rotation: -4, uppercase: true, fill: { from: '#ffffff', to: '#c9f0ff' }, stroke: { color: '#0b2a55', width: 0.12 }, extrude: { color: '#0b2a55', depth: 0.08 } }),
        S({ name: 'NEW! sticker', shape: 'burst', w: 0.34, h: 0.34, x: 0.86, y: 0.2, rotation: 12, fill: { from: '#ff3b5c', to: '#ffb020' }, stroke: { color: '#ffffff', width: 0.05 }, shadow: { color: 'rgba(0,0,0,0.45)', blur: 0.12, dx: 0, dy: 0.05 }, label: { text: 'NEW!', font: 'luckiest', color: '#ffffff', size: 0.24, stroke: { color: '#7a0019', width: 0.12 } } }),
      ],
    }),
  },
  {
    id: 'update',
    name: 'Update ribbon',
    desc: 'UPDATE ribbon and a clean title',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      look: { ...LOOK_PRESETS[0].look },
      layers: [
        S({ name: 'Ribbon', shape: 'ribbon', w: 0.72, h: 0.16, x: 0.2, y: 0.12, rotation: -6, fill: { from: '#22c55e', to: '#15803d' }, stroke: { color: '#052e16', width: 0.08 }, shadow: { color: 'rgba(0,0,0,0.4)', blur: 0.15, dx: 0, dy: 0.06 }, label: { text: 'UPDATE 1', font: 'lilita', color: '#ffffff', size: 0.62, stroke: { color: '#052e16', width: 0.1 } } }),
        T({ name: 'Title', ...fit(title, 0.16, 0.9, d.kind, 0.82, 0.76), font: 'lilita', x: 0.5, uppercase: true, fill: '#ffffff', stroke: { color: '#111827', width: 0.1 }, shadow: { color: 'rgba(0,0,0,0.6)', blur: 0.2, dx: 0, dy: 0.08 } }),
      ],
    }),
  },
  {
    id: 'simulator',
    name: 'Simulator',
    desc: 'Bubbly title, 2X sticker, extra color',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      look: { brightness: 0.08, contrast: 0.12, saturation: 0.45, warmth: 0.15, vignette: 0.25, blur: 0, glow: 0.3 },
      layers: [
        T({ name: 'Title', ...fit(title, 0.16, 0.8, d.kind, 0.18, 0.25), font: 'fredoka', x: 0.5, rotation: 2, uppercase: true, fill: { from: '#ffef5a', to: '#ff7a1a' }, stroke: { color: '#ffffff', width: 0.16 }, extrude: { color: '#c2410c', depth: 0.07 }, shadow: { color: 'rgba(80,20,0,0.55)', blur: 0.2, dx: 0, dy: 0.1 } }),
        S({ name: '2X sticker', shape: 'star', w: 0.3, h: 0.3, x: 0.87, y: 0.75, rotation: -10, fill: { from: '#a855f7', to: '#6d28d9' }, stroke: { color: '#ffffff', width: 0.06 }, shadow: { color: 'rgba(0,0,0,0.4)', blur: 0.12, dx: 0, dy: 0.05 }, label: { text: '2X', font: 'luckiest', color: '#ffffff', size: 0.3, stroke: { color: '#3b0764', width: 0.12 } } }),
      ],
    }),
  },
  {
    id: 'obby',
    name: 'Obby',
    desc: 'Tilted bold title and an arrow',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      look: { brightness: 0.05, contrast: 0.2, saturation: 0.4, warmth: 0.2, vignette: 0.35, blur: 0, glow: 0.2 },
      layers: [
        T({ name: 'Title', ...fit(title, 0.2, 0.6, d.kind, 0.2, 0.27), font: 'bangers', x: 0.36, rotation: -7, uppercase: true, spacing: 0.04, fill: { from: '#ffe14d', to: '#ff3b3b' }, stroke: { color: '#1f0a00', width: 0.1 }, extrude: { color: '#5c0b0b', depth: 0.08 } }),
        S({ name: 'Arrow', shape: 'arrow', w: 0.36, h: 0.2, x: 0.78, y: 0.62, rotation: -25, fill: { from: '#ffffff', to: '#ffe14d' }, stroke: { color: '#1f0a00', width: 0.07 }, shadow: { color: 'rgba(0,0,0,0.4)', blur: 0.1, dx: 0, dy: 0.05 } }),
      ],
    }),
  },
  {
    id: 'horror',
    name: 'Horror',
    desc: 'Dark grade, dripping red title',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      clock: 22.5,
      look: { ...LOOK_PRESETS[4].look },
      layers: [
        T({ name: 'Title', ...fit(title, 0.2, 0.86, d.kind, 0.2, 0.27), font: 'creepster', x: 0.5, uppercase: true, spacing: 0.03, fill: { from: '#ff3b3b', to: '#7f0000' }, stroke: { color: '#000000', width: 0.06 }, shadow: { color: 'rgba(255,0,0,0.55)', blur: 0.45, dx: 0, dy: 0 } }),
      ],
    }),
  },
  {
    id: 'clean',
    name: 'Clean',
    desc: 'Minimal title, soft shadow',
    kinds: ['thumbnail'],
    apply: (d, title) => ({
      ...d,
      look: { ...LOOK_PRESETS[2].look },
      layers: [
        T({ name: 'Title', ...fit(title, 0.11, 0.62, d.kind, 0.86, 0.8), font: 'montserrat', x: 0.06, align: 'left', uppercase: true, spacing: 0.02, fill: '#ffffff', shadow: { color: 'rgba(0,0,0,0.6)', blur: 0.35, dx: 0, dy: 0.06 } }),
      ],
    }),
  },
  {
    id: 'icon-word',
    name: 'Bold icon',
    desc: 'One big word on a gradient',
    kinds: ['icon'],
    apply: (d, title) => ({
      ...d,
      background: { mode: 'gradient', color: '#ffb020', to: '#ff3b5c', angle: 135 },
      look: { ...DEFAULT_LOOK, vignette: 0.3 },
      layers: [
        S({ name: 'Glow', shape: 'circle', w: 0.8, h: 0.8, x: 0.5, y: 0.5, opacity: 0.35, fill: { from: '#ffffff', to: '#ffe14d' } }),
        T({ name: 'Word', ...fit(title.split(' ')[0] || 'GO', 0.3, 0.84, d.kind, 0.53, 0.53), font: 'luckiest', x: 0.5, rotation: -6, uppercase: true, fill: { from: '#ffffff', to: '#fff1a8' }, stroke: { color: '#4a0d00', width: 0.12 }, extrude: { color: '#4a0d00', depth: 0.1 } }),
      ],
    }),
  },
  {
    id: 'icon-shot',
    name: 'Shot icon',
    desc: 'Your build, framed, with a sticker',
    kinds: ['icon'],
    apply: (d, title) => ({
      ...d,
      background: { ...DEFAULT_BACKGROUND, mode: 'scene' },
      look: { ...LOOK_PRESETS[0].look, vignette: 0.45 },
      layers: [
        T({ name: 'Initial', text: title.slice(0, 1).toUpperCase(), font: 'titan', size: 0.26, x: 0.8, y: 0.18, rotation: 8, fill: { from: '#ffef5a', to: '#ff9d00' }, stroke: { color: '#2a1600', width: 0.12 }, extrude: { color: '#7a3b00', depth: 0.08 } }),
      ],
    }),
  },
];

// ---- validation --------------------------------------------------------------------------------------

const num = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
};
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;
const color = (v: unknown, def: string) => (typeof v === 'string' && COLOR_RE.test(v.trim()) ? v.trim() : def);
const paint = (v: unknown, def: Paint): Paint => {
  if (typeof v === 'string') return color(v, typeof def === 'string' ? def : def.from);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const d = typeof def === 'string' ? { from: def, to: def } : def;
    return { from: color(o.from ?? o.top ?? o.start, d.from), to: color(o.to ?? o.bottom ?? o.end, d.to), angle: num(o.angle, 180, 0, 360) };
  }
  return def;
};
const stroke = (v: unknown, max = 0.5): Stroke | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const width = num(o.width, 0.08, 0, max);
  return width > 0 ? { color: color(o.color, '#000000'), width } : undefined;
};
const shadow = (v: unknown): Shadow | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  return { color: color(o.color, 'rgba(0,0,0,0.5)'), blur: num(o.blur, 0.2, 0, 2), dx: num(o.dx, 0, -1, 1), dy: num(o.dy, 0.08, -1, 1) };
};
const fontKey = (v: unknown) => {
  const s = String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (THUMB_FONTS[s]) return s;
  const hit = Object.entries(THUMB_FONTS).find(([, f]) => f.label.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(s) || s.startsWith(f.label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)));
  return hit?.[0] ?? 'luckiest';
};
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');

export function normalizeLayer(raw: unknown): Layer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const base = {
    id: typeof o.id === 'string' && o.id.length < 40 ? o.id : layerId(),
    name: o.name ? str(o.name, 40) : undefined,
    x: num(o.x, 0.5, -0.5, 1.5),
    y: num(o.y, 0.5, -0.5, 1.5),
    rotation: num(o.rotation, 0, -360, 360),
    opacity: num(o.opacity, 1, 0, 1),
    hidden: o.hidden === true || undefined,
    locked: o.locked === true || undefined,
  };
  const type = o.type ?? (o.text !== undefined && o.shape === undefined ? 'text' : o.shape !== undefined ? 'shape' : o.src ? 'image' : undefined);
  if (type === 'text') {
    const text = str(o.text, 120);
    if (!text.trim()) return undefined;
    const ex = o.extrude as Record<string, unknown> | undefined;
    const align = o.align === 'left' || o.align === 'right' ? o.align : 'center';
    return {
      ...base,
      type: 'text',
      text,
      font: fontKey(o.font),
      size: num(o.size, 0.14, 0.02, 0.6),
      fill: paint(o.fill ?? o.color, '#ffffff'),
      stroke: stroke(o.stroke),
      shadow: shadow(o.shadow),
      extrude: ex && typeof ex === 'object' && num(ex.depth, 0, 0, 0.4) > 0 ? { color: color(ex.color, '#000000'), depth: num(ex.depth, 0.08, 0, 0.4) } : undefined,
      uppercase: o.uppercase === true || undefined,
      spacing: o.spacing !== undefined ? num(o.spacing, 0, -0.1, 0.5) : undefined,
      align,
    };
  }
  if (type === 'shape') {
    const shape = (SHAPES as readonly string[]).includes(String(o.shape)) ? (o.shape as ShapeKind) : 'burst';
    const lb = o.label as Record<string, unknown> | undefined;
    const labelText = lb && typeof lb === 'object' ? str(lb.text, 40) : typeof o.label === 'string' ? str(o.label, 40) : '';
    return {
      ...base,
      type: 'shape',
      shape,
      w: num(o.w ?? o.width, 0.3, 0.01, 3),
      h: num(o.h ?? o.height ?? o.w ?? o.width, 0.3, 0.01, 3),
      fill: paint(o.fill ?? o.color, '#ff3b5c'),
      stroke: stroke(o.stroke, 0.3),
      shadow: shadow(o.shadow),
      label: labelText.trim()
        ? {
            text: labelText,
            font: fontKey(lb && typeof lb === 'object' ? lb.font : undefined),
            color: color(lb && typeof lb === 'object' ? lb.color : undefined, '#ffffff'),
            size: num(lb && typeof lb === 'object' ? lb.size : undefined, 0.3, 0.05, 1),
            stroke: stroke(lb && typeof lb === 'object' ? lb.stroke : undefined),
          }
        : undefined,
    };
  }
  if (type === 'image') {
    const src = typeof o.src === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(o.src) ? o.src : '';
    if (!src) return undefined;
    return {
      ...base,
      type: 'image',
      src,
      w: num(o.w ?? o.width, 0.4, 0.01, 4),
      aspect: num(o.aspect, 1, 0.05, 20),
      radius: o.radius !== undefined ? num(o.radius, 0, 0, 0.5) : undefined,
      stroke: stroke(o.stroke, 0.3),
      shadow: shadow(o.shadow),
    };
  }
  return undefined;
}

export function normalizeLook(raw: unknown, base: ThumbLook = DEFAULT_LOOK): ThumbLook {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    brightness: num(o.brightness, base.brightness, -1, 1),
    contrast: num(o.contrast, base.contrast, -1, 1),
    saturation: num(o.saturation, base.saturation, -1, 1),
    warmth: num(o.warmth, base.warmth, -1, 1),
    vignette: num(o.vignette, base.vignette, 0, 1),
    blur: num(o.blur, base.blur, 0, 1),
    glow: num(o.glow, base.glow, 0, 1),
  };
}

export function normalizeDesign(raw: unknown, fallback?: ThumbDesign): ThumbDesign {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const base = fallback ?? newDesign(o.kind === 'icon' ? 'icon' : 'thumbnail', 'Thumbnail');
  const bg = o.background && typeof o.background === 'object' ? (o.background as Record<string, unknown>) : {};
  const shotRaw = o.shot as Record<string, unknown> | null | undefined;
  const shot =
    shotRaw && typeof shotRaw === 'object' && Array.isArray(shotRaw.pos) && shotRaw.pos.length === 3 && shotRaw.pos.every((v) => Number.isFinite(Number(v)))
      ? { pos: shotRaw.pos.map(Number), yaw: num(shotRaw.yaw, 0, -100, 100), pitch: num(shotRaw.pitch, -0.3, -1.56, 1.56), fov: num(shotRaw.fov, 70, 10, 120) }
      : o.shot === null
        ? null
        : base.shot;
  const layers = Array.isArray(o.layers) ? o.layers.slice(0, 40).map(normalizeLayer).filter((l): l is Layer => !!l) : base.layers;
  const ids = new Set<string>();
  for (const l of layers) {
    if (ids.has(l.id)) l.id = layerId();
    ids.add(l.id);
  }
  return {
    v: 1,
    id: typeof o.id === 'string' && o.id.length < 40 ? o.id : base.id,
    name: str(o.name, 60) || base.name,
    kind: o.kind === 'icon' || o.kind === 'thumbnail' ? o.kind : base.kind,
    shot,
    clock: o.clock === null ? null : o.clock !== undefined ? num(o.clock, 14, 0, 24) : base.clock,
    background: {
      mode: bg.mode === 'color' || bg.mode === 'gradient' || bg.mode === 'scene' ? bg.mode : base.background.mode,
      color: color(bg.color, base.background.color),
      to: color(bg.to, base.background.to),
      angle: num(bg.angle, base.background.angle, 0, 360),
    },
    look: normalizeLook(o.look, base.look),
    layers,
    updatedAt: num(o.updatedAt, Date.now(), 0, 1e15),
  };
}

export function normalizeSet(raw: unknown): ThumbSet {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const designs = Array.isArray(o.designs) ? o.designs.slice(0, 24).map((d) => normalizeDesign(d)) : [];
  return { designs };
}

// ---- Claude ------------------------------------------------------------------------------------

/** What Claude is told about the design format. */
export function thumbDesignGuide(kind: ThumbKind): string {
  const [w, h] = THUMB_SIZES[kind];
  return `Design format (JSON). The canvas is ${w}×${h}. x and y are the CENTER of a layer as fractions of the canvas width and height (0..1, from the top-left); for text with "align": "left" x is its LEFT edge, with "right" its right edge. Sizes are fractions of the canvas HEIGHT. rotation is degrees clockwise.
{
  "clock": number 0-24 or null (time of day for the 3D shot; null = the game's own lighting),
  "background": {"mode": "scene" | "color" | "gradient", "color": "#hex", "to": "#hex", "angle": degrees},   ("scene" = the game shot, best for thumbnails)
  "look": {"brightness": -1..1, "contrast": -1..1, "saturation": -1..1, "warmth": -1..1, "vignette": 0..1, "blur": 0..1, "glow": 0..1},
  "layers": [   (drawn bottom to top)
    {"type": "text", "text": "LAVA TOWER" (use "\\n" for a second line), "font": one of ${Object.keys(THUMB_FONTS).join(' | ')}, "size": 0.05-0.3 (letter height), "x", "y", "rotation",
     "fill": "#hex" or {"from": "#hex", "to": "#hex"} (top to bottom gradient), "stroke": {"color", "width": fraction of size, 0.06-0.16},
     "extrude": {"color", "depth": 0.04-0.12} (3D block letters), "shadow": {"color": "rgba(...)", "blur", "dx", "dy"}, "uppercase": true, "align": "center"|"left"|"right"},
    {"type": "shape", "shape": one of ${SHAPES.join(' | ')}, "w", "h", "x", "y", "rotation", "fill", "stroke": {"color", "width": 0.03-0.08}, "shadow",
     "label": {"text": "NEW!", "font", "color", "size": fraction of the shape height, "stroke"}}
  ]
}
Image layers the user added are kept; you can't create images.`;
}

/** Pull the first JSON object out of Claude's answer (it may add words or code fences). */
export function parseDesignReply(text: string): Record<string, unknown> {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Claude didn’t send a design back. Try again, or describe what you want differently.');
  try {
    const v = JSON.parse(body.slice(start, end + 1));
    if (!v || typeof v !== 'object') throw new Error('not an object');
    return v as Record<string, unknown>;
  } catch {
    throw new Error('Claude’s design couldn’t be read. Try again.');
  }
}

/** Merge Claude's answer into the design: the camera and the user's own images stay. */
export function applyClaudeDesign(cur: ThumbDesign, reply: Record<string, unknown>): ThumbDesign {
  const images = cur.layers.filter((l): l is Layer & { type: 'image' } => l.type === 'image');
  const layers = Array.isArray(reply.layers) ? reply.layers.filter((l) => !(l && typeof l === 'object' && (l as { type?: unknown }).type === 'image')) : undefined;
  const next = normalizeDesign(
    {
      ...reply,
      id: cur.id,
      kind: cur.kind,
      shot: cur.shot,
      name: typeof reply.name === 'string' && reply.name.trim() ? reply.name : cur.name,
      layers: layers ? [...images, ...layers] : cur.layers,
    },
    cur,
  );
  if (!layers) next.layers = cur.layers;
  return { ...next, updatedAt: Date.now() };
}

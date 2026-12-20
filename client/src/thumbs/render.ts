// Draws a thumbnail design on a 2D canvas: the shot (or a flat background) with its color
// grade, then text, sticker and image layers. The same code draws the live preview, the PNG
// export and the gallery previews, so what you see is what you download.

import { THUMB_FONTS, type ImageLayer, type Layer, type Paint, type ShapeKind, type ShapeLayer, type Shadow, type TextLayer, type ThumbDesign, type ThumbLook } from '@shared/thumbs';

type Ctx = CanvasRenderingContext2D;

// ---- fonts & images ---------------------------------------------------------------------------

export function fontCss(key: string, px: number): string {
  const f = THUMB_FONTS[key] ?? THUMB_FONTS.luckiest;
  return `${f.weight} ${Math.max(1, px).toFixed(1)}px ${f.css}, Impact, 'Arial Black', sans-serif`;
}

const fontReady = new Set<string>();
/** Load the web fonts a design uses (canvas text falls back silently otherwise). */
export async function ensureFonts(design: ThumbDesign): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const keys = new Set<string>();
  for (const l of design.layers) {
    if (l.type === 'text') keys.add(l.font);
    if (l.type === 'shape' && l.label) keys.add(l.label.font);
  }
  await Promise.all(
    [...keys]
      .filter((k) => !fontReady.has(k))
      .map((k) =>
        document.fonts
          .load(fontCss(k, 48), 'AaBb09!')
          .then(() => void fontReady.add(k))
          .catch(() => undefined),
      ),
  );
}

export function fontsLoaded(design: ThumbDesign): boolean {
  return design.layers.every((l) => (l.type === 'text' ? fontReady.has(l.font) : l.type === 'shape' && l.label ? fontReady.has(l.label.font) : true));
}

const imageCache = new Map<string, HTMLImageElement>();
/** Decoded images by src. Returns undefined until loaded (onLoad fires once ready). */
export function getImage(src: string, onLoad?: () => void): HTMLImageElement | undefined {
  let img = imageCache.get(src);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = src;
    imageCache.set(src, img);
    if (imageCache.size > 60) imageCache.delete(imageCache.keys().next().value!);
  }
  if (img.complete && img.naturalWidth) return img;
  if (onLoad) img.addEventListener('load', onLoad, { once: true });
  return undefined;
}

export async function loadImages(design: ThumbDesign): Promise<void> {
  await Promise.all(
    design.layers
      .filter((l): l is ImageLayer => l.type === 'image')
      .map(
        (l) =>
          new Promise<void>((res) => {
            if (getImage(l.src, () => res())) res();
            setTimeout(res, 4000);
          }),
      ),
  );
}

// ---- paints ----------------------------------------------------------------------------------------

function makePaint(ctx: Ctx, p: Paint, w: number, h: number): string | CanvasGradient {
  if (typeof p === 'string') return p;
  // Angle in CSS terms: 180 = top to bottom.
  const a = (((p.angle ?? 180) - 90) * Math.PI) / 180;
  const dx = (Math.cos(a) * w) / 2;
  const dy = (Math.sin(a) * h) / 2;
  const g = ctx.createLinearGradient(-dx, -dy, dx, dy);
  g.addColorStop(0, p.from);
  g.addColorStop(1, p.to);
  return g;
}

function applyShadow(ctx: Ctx, s: Shadow | undefined, unit: number) {
  if (!s) return;
  ctx.shadowColor = s.color;
  ctx.shadowBlur = s.blur * unit;
  ctx.shadowOffsetX = s.dx * unit;
  ctx.shadowOffsetY = s.dy * unit;
}
function clearShadow(ctx: Ctx) {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
}

// ---- background & look --------------------------------------------------------------------------

const hasCtxFilter = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d') as Ctx & { filter?: string };
    if (!c || typeof c.filter !== 'string') return false;
    c.filter = 'blur(1px)';
    return c.filter === 'blur(1px)';
  } catch {
    return false;
  }
})();

export function lookFilter(look: ThumbLook, height: number): string {
  const parts = [`brightness(${(1 + look.brightness * 0.6).toFixed(3)})`, `contrast(${(1 + look.contrast * 0.6).toFixed(3)})`, `saturate(${(1 + look.saturation).toFixed(3)})`];
  if (look.blur > 0) parts.push(`blur(${(look.blur * height * 0.012).toFixed(2)}px)`);
  return parts.join(' ');
}

/** Brightness / contrast / saturation by hand, where canvas filters aren't supported. */
function gradePixels(ctx: Ctx, w: number, h: number, look: ThumbLook) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const b = 1 + look.brightness * 0.6;
  const c = 1 + look.contrast * 0.6;
  const s = 1 + look.saturation;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * b, g = d[i + 1] * b, bl = d[i + 2] * b;
    r = (r - 128) * c + 128;
    g = (g - 128) * c + 128;
    bl = (bl - 128) * c + 128;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    d[i] = l + (r - l) * s;
    d[i + 1] = l + (g - l) * s;
    d[i + 2] = l + (bl - l) * s;
  }
  ctx.putImageData(img, 0, 0);
}

function drawBackground(ctx: Ctx, design: ThumbDesign, W: number, H: number, scene: CanvasImageSource | null) {
  const bg = design.background;
  if (bg.mode === 'scene' && scene) {
    const look = design.look;
    if (hasCtxFilter) {
      ctx.save();
      ctx.filter = lookFilter(look, H);
      // Bleed past the edges so a blur doesn't leave soft borders.
      const pad = look.blur > 0 ? look.blur * H * 0.03 : 0;
      ctx.drawImage(scene, -pad, -pad, W + pad * 2, H + pad * 2);
      ctx.restore();
    } else {
      ctx.drawImage(scene, 0, 0, W, H);
      if (look.brightness || look.contrast || look.saturation) gradePixels(ctx, W, H, look);
    }
    // Glow: a soft, brightened copy of the bright parts, added on top.
    if (look.glow > 0.01 && hasCtxFilter) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.min(0.8, look.glow * 0.75);
      ctx.filter = `brightness(1.15) contrast(1.9) saturate(1.2) blur(${(H * 0.018).toFixed(1)}px)`;
      ctx.drawImage(scene, 0, 0, W, H);
      ctx.restore();
    }
  } else if (bg.mode === 'gradient') {
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.fillStyle = makePaint(ctx, { from: bg.color, to: bg.to, angle: bg.angle }, W, H);
    ctx.fillRect(-W / 2, -H / 2, W, H);
    ctx.restore();
  } else {
    ctx.fillStyle = bg.mode === 'color' ? bg.color : '#2a2d35';
    ctx.fillRect(0, 0, W, H);
  }

  const look = design.look;
  if (Math.abs(look.warmth) > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = Math.min(0.85, Math.abs(look.warmth) * 0.75);
    ctx.fillStyle = look.warmth > 0 ? '#ff8a1f' : '#2f7bff';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  if (look.vignette > 0.01) {
    const r = Math.hypot(W, H) / 2;
    const g = ctx.createRadialGradient(W / 2, H / 2, r * 0.35, W / 2, H / 2, r);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${Math.min(0.92, look.vignette * 0.9).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---- text -------------------------------------------------------------------------------------------

function textLines(l: TextLayer): string[] {
  const t = l.uppercase ? l.text.toUpperCase() : l.text;
  return t.split('\n').slice(0, 6);
}

function setSpacing(ctx: Ctx, px: number) {
  const c = ctx as Ctx & { letterSpacing?: string };
  if (typeof c.letterSpacing === 'string') c.letterSpacing = `${px.toFixed(1)}px`;
}

/** Size of a text layer in pixels (unrotated). */
export function measureText(ctx: Ctx, l: TextLayer, H: number): { w: number; h: number } {
  const px = l.size * H;
  ctx.save();
  ctx.font = fontCss(l.font, px);
  setSpacing(ctx, (l.spacing ?? 0) * px);
  const lines = textLines(l);
  const w = Math.max(...lines.map((s) => ctx.measureText(s).width), px * 0.3);
  ctx.restore();
  const lh = px * 1.08;
  return { w: w + (l.stroke?.width ?? 0) * px * 2 + (l.extrude?.depth ?? 0) * px * 0.4, h: lh * lines.length + (l.extrude?.depth ?? 0) * px };
}

function drawText(ctx: Ctx, l: TextLayer, H: number) {
  const px = l.size * H;
  const lines = textLines(l);
  ctx.font = fontCss(l.font, px);
  setSpacing(ctx, (l.spacing ?? 0) * px);
  ctx.textBaseline = 'middle';
  ctx.textAlign = l.align ?? 'center';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  const lh = px * 1.08;
  const box = measureText(ctx, l, H);
  // The layer's point is the center, or the left/right end for aligned text.
  const x0 = 0;
  const top = -(lh * (lines.length - 1)) / 2 - ((l.extrude?.depth ?? 0) * px) / 2;
  const strokeW = (l.stroke?.width ?? 0) * px * 2;
  const depth = (l.extrude?.depth ?? 0) * px;

  lines.forEach((line, i) => {
    const y = top + i * lh;
    // Shadow under everything, drawn once with the block.
    ctx.save();
    applyShadow(ctx, l.shadow, px);
    if (depth > 0) {
      ctx.fillStyle = ctx.strokeStyle = l.extrude!.color;
      ctx.lineWidth = strokeW;
      const steps = Math.max(1, Math.ceil(depth));
      for (let s = steps; s >= 1; s--) {
        const off = (s / steps) * depth;
        if (strokeW > 0) ctx.strokeText(line, x0, y + off);
        ctx.fillText(line, x0, y + off);
        if (s === steps) clearShadow(ctx);
      }
    } else if (l.shadow) {
      // A shadow-only pass so the stroke and fill stay crisp.
      ctx.fillStyle = ctx.strokeStyle = l.stroke?.color ?? '#000';
      ctx.lineWidth = strokeW;
      if (strokeW > 0) ctx.strokeText(line, x0, y);
      ctx.fillText(line, x0, y);
    }
    ctx.restore();
    if (strokeW > 0) {
      ctx.strokeStyle = l.stroke!.color;
      ctx.lineWidth = strokeW;
      ctx.strokeText(line, x0, y);
    }
    if (typeof l.fill === 'string') {
      ctx.fillStyle = l.fill;
      ctx.fillText(line, x0, y);
    } else {
      // Gradients run across each line's letters (cap height), centered on the line.
      ctx.save();
      ctx.translate(0, y);
      ctx.fillStyle = makePaint(ctx, l.fill, box.w, px * 0.78);
      ctx.fillText(line, x0, 0);
      ctx.restore();
    }
  });
}

// ---- shapes -------------------------------------------------------------------------------------------

function shapePath(ctx: Ctx, shape: ShapeKind, w: number, h: number) {
  const rx = w / 2, ry = h / 2;
  ctx.beginPath();
  switch (shape) {
    case 'circle':
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      break;
    case 'rect': {
      const r = Math.min(w, h) * 0.18;
      ctx.roundRect(-rx, -ry, w, h, r);
      break;
    }
    case 'burst':
    case 'star': {
      const n = shape === 'burst' ? 18 : 5;
      const inner = shape === 'burst' ? 0.78 : 0.45;
      for (let i = 0; i < n * 2; i++) {
        const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
        const k = i % 2 ? inner : 1;
        const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case 'ribbon': {
      const notch = Math.min(h * 0.45, w * 0.12);
      ctx.moveTo(-rx, -ry);
      ctx.lineTo(rx, -ry);
      ctx.lineTo(rx - notch, 0);
      ctx.lineTo(rx, ry);
      ctx.lineTo(-rx, ry);
      ctx.lineTo(-rx + notch, 0);
      ctx.closePath();
      break;
    }
    case 'arrow': {
      const head = Math.min(w * 0.45, h * 1.1);
      const shaft = h * 0.26;
      ctx.moveTo(-rx, -shaft);
      ctx.lineTo(rx - head, -shaft);
      ctx.lineTo(rx - head, -ry);
      ctx.lineTo(rx, 0);
      ctx.lineTo(rx - head, ry);
      ctx.lineTo(rx - head, shaft);
      ctx.lineTo(-rx, shaft);
      ctx.closePath();
      break;
    }
    case 'shield': {
      ctx.moveTo(0, -ry);
      ctx.bezierCurveTo(rx * 0.55, -ry * 0.78, rx * 0.85, -ry * 0.82, rx, -ry * 0.72);
      ctx.bezierCurveTo(rx, ry * 0.05, rx * 0.6, ry * 0.65, 0, ry);
      ctx.bezierCurveTo(-rx * 0.6, ry * 0.65, -rx, ry * 0.05, -rx, -ry * 0.72);
      ctx.bezierCurveTo(-rx * 0.85, -ry * 0.82, -rx * 0.55, -ry * 0.78, 0, -ry);
      ctx.closePath();
      break;
    }
  }
}

function drawShape(ctx: Ctx, l: ShapeLayer, H: number) {
  const w = l.w * H, h = l.h * H;
  const unit = Math.min(w, h);
  shapePath(ctx, l.shape, w, h);
  ctx.save();
  applyShadow(ctx, l.shadow, unit);
  ctx.fillStyle = makePaint(ctx, l.fill, w, h);
  ctx.fill();
  ctx.restore();
  if (l.stroke) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = l.stroke.width * unit;
    ctx.strokeStyle = l.stroke.color;
    ctx.stroke();
  }
  if (l.label?.text.trim()) {
    const lb = l.label;
    const px = lb.size * h;
    const lines = lb.text.split('\n').slice(0, 3);
    ctx.font = fontCss(lb.font, px);
    // Shrink to fit the sticker.
    const maxW = (l.shape === 'arrow' ? w * 0.6 : l.shape === 'ribbon' ? w * 0.78 : w * 0.72);
    const widest = Math.max(...lines.map((s) => ctx.measureText(s).width));
    const k = widest > maxW ? maxW / widest : 1;
    ctx.font = fontCss(lb.font, px * k);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const lh = px * k * 1.05;
    const dx = l.shape === 'arrow' ? -w * 0.1 : 0;
    lines.forEach((line, i) => {
      const y = (i - (lines.length - 1) / 2) * lh + px * k * 0.04;
      if (lb.stroke) {
        ctx.strokeStyle = lb.stroke.color;
        ctx.lineWidth = lb.stroke.width * px * k * 2;
        ctx.strokeText(line, dx, y);
      }
      ctx.fillStyle = lb.color;
      ctx.fillText(line, dx, y);
    });
  }
}

// ---- images ------------------------------------------------------------------------------------------

function drawImageLayer(ctx: Ctx, l: ImageLayer, H: number, redraw?: () => void) {
  const w = l.w * H, h = w / l.aspect;
  const unit = Math.min(w, h);
  const img = getImage(l.src, redraw);
  const r = (l.radius ?? 0) * unit;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, r);
  if (!img) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    return;
  }
  if (l.shadow) {
    ctx.save();
    applyShadow(ctx, l.shadow, unit);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  ctx.clip();
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
  if (l.stroke) {
    ctx.lineWidth = l.stroke.width * unit;
    ctx.strokeStyle = l.stroke.color;
    ctx.stroke();
  }
}

// ---- layers --------------------------------------------------------------------------------------------

/** How far the middle of a text layer sits from its point (left/right aligned text grows from one end). */
export function anchorOffset(l: Layer, w: number): number {
  return l.type === 'text' ? (l.align === 'left' ? w / 2 : l.align === 'right' ? -w / 2 : 0) : 0;
}

/** Unrotated size of a layer in pixels. */
export function layerSize(ctx: Ctx, l: Layer, H: number): { w: number; h: number } {
  if (l.type === 'text') return measureText(ctx, l, H);
  if (l.type === 'shape') return { w: l.w * H, h: l.h * H };
  return { w: l.w * H, h: (l.w * H) / l.aspect };
}

export function drawLayer(ctx: Ctx, l: Layer, W: number, H: number, redraw?: () => void) {
  if (l.hidden || l.opacity <= 0) return;
  ctx.save();
  ctx.translate(l.x * W, l.y * H);
  ctx.rotate((l.rotation * Math.PI) / 180);
  ctx.globalAlpha = l.opacity;
  if (l.type === 'text') drawText(ctx, l, H);
  else if (l.type === 'shape') drawShape(ctx, l, H);
  else drawImageLayer(ctx, l, H, redraw);
  ctx.restore();
}

/** Draw a whole design. `scene` is the 3D shot at (any) size, or null. */
export function drawDesign(ctx: Ctx, design: ThumbDesign, W: number, H: number, scene: CanvasImageSource | null, opts: { layers?: boolean; background?: boolean; redraw?: () => void } = {}) {
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  if (opts.background !== false) drawBackground(ctx, design, W, H, scene);
  if (opts.layers !== false) for (const l of design.layers) drawLayer(ctx, l, W, H, opts.redraw);
  ctx.restore();
}

/** Render a design to a new canvas. */
export async function renderDesign(design: ThumbDesign, W: number, H: number, scene: CanvasImageSource | null): Promise<HTMLCanvasElement> {
  await Promise.all([ensureFonts(design), loadImages(design)]);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  drawDesign(c.getContext('2d')!, design, W, H, scene);
  return c;
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not create the image.'))), type, quality));
}

// Text on a game's screens: which font to draw with, how big, and how much room it takes. Scripts,
// the layout and the page all measure here, so "scaled" text fits the way it will be drawn.

import { FONT_CSS } from '@shared/classes';
import { type Font, Vector2 } from '../datatypes';

/**
 * Roblox's TextSize is the height of a line; CSS's is the size of the letters. This is one over the
 * other for each font (their line height), with a little off for fonts drawn with a wider stand-in.
 */
const LINE: Record<string, number> = {
  BuilderSans: 1.3, GothamSSm: 1.2, SourceSansPro: 1.26, FredokaOne: 1.21, LuckiestGuy: 1.04, Bangers: 1.1, PressStart2P: 1.05, Roboto: 1.17, RobotoMono: 1.32, Ubuntu: 1.15, Oswald: 1.4,
  Nunito: 1.36, Merriweather: 1.26, PermanentMarker: 1.4, Creepster: 1.17, DenkOne: 1.3, IndieFlower: 1.4, SpecialElite: 1.05, TitilliumWeb: 1.45, AmaticSC: 1.26, Michroma: 1.42,
};
const SAME: Record<string, string> = { BuilderExtended: 'Michroma', BuilderMono: 'RobotoMono', LegacyArial: 'Roboto', Arial: 'Roboto', Inconsolata: 'RobotoMono', HighwayGothic: 'Oswald', ComicNeueAngular: 'IndieFlower', Balthazar: 'Merriweather', RobotoCondensed: 'Oswald', RomanAntique: 'Merriweather', Fondamento: 'Merriweather', Zekton: 'Michroma', AccanthisADFStd: 'Merriweather', Guru: 'SourceSansPro', JosefinSans: 'Nunito', Jura: 'Michroma', Kalam: 'IndieFlower', PatrickHand: 'IndieFlower', Sarpanch: 'Michroma', GrenzeGotisch: 'Creepster' };

export const lettersFor = (f: Font, size: number) => size / (LINE[SAME[f.short] ?? f.short] ?? 1.2);
export function fontFor(f: Font, size: number): string {
  const family = FONT_CSS[SAME[f.short] ?? f.short] ?? FONT_CSS.BuilderSans;
  return `${f.style.name === 'Italic' ? 'italic ' : ''}${f.weight.value} ${lettersFor(f, size).toFixed(2)}px ${family}`;
}

let ctx: CanvasRenderingContext2D | undefined;
const known = new Map<string, Vector2>();
/** Fonts arrived: what was measured with a stand-in no longer holds. */
export const forgetText = () => known.clear();

/** Break text into lines no wider than `wide`. */
export function wrap(t: string, font: string, wide: number): { lines: string[]; widest: number } {
  ctx ??= document.createElement('canvas').getContext('2d')!;
  if (ctx.font !== font) ctx.font = font;
  const w = (s: string) => ctx!.measureText(s).width;
  const lines: string[] = [];
  let widest = 0;
  for (const para of t.split('\n')) {
    const all = w(para);
    if (all <= wide) {
      lines.push(para);
      widest = Math.max(widest, all);
      continue;
    }
    let line = '';
    for (const word of para.split(/(?<= )/)) {
      if (w((line + word).trimEnd()) <= wide || !line) line += word;
      else {
        lines.push(line.trimEnd());
        widest = Math.max(widest, w(line.trimEnd()));
        line = word;
      }
      // A single word that's too long breaks anywhere.
      while (w(line.trimEnd()) > wide && line.trimEnd().length > 1) {
        let n = line.length - 1;
        while (n > 1 && w(line.slice(0, n)) > wide) n--;
        lines.push(line.slice(0, n));
        widest = Math.max(widest, w(line.slice(0, n)));
        line = line.slice(n);
      }
    }
    lines.push(line.trimEnd());
    widest = Math.max(widest, w(line.trimEnd()));
  }
  return { lines, widest };
}
export function measureText(t: string, size: number, wide: number, f: Font): Vector2 {
  const font = fontFor(f, size);
  const key = `${font}|${wide === Infinity ? '' : Math.round(wide * 2)}|${t}`;
  let v = known.get(key);
  if (!v) {
    const m = wrap(t, font, wide);
    v = new Vector2(Math.ceil(m.widest), Math.ceil(m.lines.length * size));
    if (known.size > 3000) known.clear();
    known.set(key, v);
  }
  return v;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(lt|gt|amp|quot|apos);/g, (_m, e: string) => ENTITIES[e]);
const attr = (s: string, n: string) => new RegExp(`${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(s)?.[1];
const safeColor = (c: string | undefined) => (c && /^(#[0-9a-f]{3,8}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))$/i.test(c.trim()) ? c.trim() : undefined);

/** Roblox's rich text (<b>, <i>, <font color="…">, <stroke> …) as elements. */
export function richText(into: HTMLElement, text: string, f: Font, size: number) {
  into.textContent = '';
  const stack: { tag: string; el: HTMLElement; caps: boolean }[] = [{ tag: '', el: into, caps: false }];
  for (const m of text.matchAll(/<(\/?)([a-z]+)([^>]*?)(\/?)>|([^<]+|<)/gi)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) {
      const t = plain(m[5]);
      top.el.append(top.caps ? t.toUpperCase() : t);
      continue;
    }
    const tag = m[2].toLowerCase();
    if (tag === 'br') {
      top.el.append('\n');
      continue;
    }
    if (m[1]) {
      const at = stack.map((s) => s.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const el = document.createElement('span');
    const s = el.style;
    let caps = top.caps;
    if (tag === 'b') s.fontWeight = '800';
    else if (tag === 'i') s.fontStyle = 'italic';
    else if (tag === 'u') s.textDecoration = 'underline';
    else if (tag === 's') s.textDecoration = 'line-through';
    else if (tag === 'uc' || tag === 'uppercase') caps = true;
    else if (tag === 'sc' || tag === 'smallcaps') s.fontVariant = 'small-caps';
    else if (tag === 'mark') s.backgroundColor = safeColor(attr(m[3], 'color')) ?? '#ffe14d';
    else if (tag === 'font') {
      const [c, z, w, tr] = [safeColor(attr(m[3], 'color')), Number(attr(m[3], 'size')), attr(m[3], 'weight'), Number(attr(m[3], 'transparency'))];
      if (c) s.color = c;
      if (z > 0) s.fontSize = `${lettersFor(f, z)}px`;
      if (w) s.fontWeight = /^\d+$/.test(w) ? w : ({ thin: '100', light: '300', regular: '400', medium: '500', semibold: '600', bold: '700', extrabold: '800', heavy: '900' }[w.toLowerCase()] ?? '');
      if (tr > 0) s.opacity = String(1 - Math.min(1, tr));
    } else if (tag === 'stroke') {
      const [c, t] = [safeColor(attr(m[3], 'color')) ?? '#000', Number(attr(m[3], 'thickness')) || 1];
      s.setProperty('-webkit-text-stroke', `${t * 2}px ${c}`);
      s.setProperty('paint-order', 'stroke fill');
    }
    top.el.append(el);
    if (!m[4]) stack.push({ tag, el, caps });
  }
}

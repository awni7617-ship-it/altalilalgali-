// Draws a running game's screens as elements on the page: every frame, label, button, text box and
// scrolling list where gui.ts put it, looking the way style.ts says. Also the signs that float over
// things (BillboardGui), which follow their part around the picture.

import type { Color3, Font, UDim2, Vector2, Vector3 } from '../datatypes';
import type { Game } from '../game';
import { adornee } from '../gui';
import type { Instance } from '../instance';
import type { Mirror } from './mirror';
import { css, gradientCss, lookOf, name, zOf } from './style';
import { fontFor, richText } from './text';

interface View {
  i: Instance;
  el: HTMLElement;
  /** Where children go (a scrolling frame's canvas). */
  hold: HTMLElement;
  text?: HTMLElement;
  words?: HTMLElement;
  input?: HTMLInputElement | HTMLTextAreaElement;
  img?: HTMLElement;
  /** Styles set so far, to skip what's the same. */
  s: Record<string, string>;
  said?: string;
}
const HEARD = ['MouseEnter', 'MouseLeave', 'MouseMoved', 'InputBegan', 'InputEnded', 'InputChanged', 'TouchTap', 'MouseWheelForward', 'MouseWheelBackward', 'TouchLongPress', 'TouchPan', 'TouchSwipe'];

/** Set by the page: a picture's address for a Roblox asset, when there is one. */
export type Pictures = (asset: string, ready: () => void) => string | undefined;

export class ScreenView {
  readonly el = document.createElement('div');
  private signs = document.createElement('div');
  private over = document.createElement('div');
  private views = new Map<Instance, View>();
  /** Corners, strokes, gradients …: what they're on. */
  private mods = new Map<Instance, Instance>();
  private stale = new Set<Instance>();
  private frame = 0;

  constructor(
    private g: Game,
    private phone: boolean,
    private pictures: Pictures,
  ) {
    this.el.className = 'gs-ui';
    this.signs.className = 'gs-signs';
    this.over.className = 'gs-screens';
    this.el.append(this.signs, this.over);
    g.m.screen.focus = (i, on) => {
      const n = this.views.get(i)?.input;
      if (on) n?.focus();
      else n?.blur();
    };
  }
  find(el: Element | null): Instance | undefined {
    for (let e = el; e && e !== this.el; e = e.parentElement) {
      const i = (e as { zest?: Instance }).zest;
      if (i) return i;
    }
    return undefined;
  }
  /** Fonts arrived: measure again. */
  again() {
    for (const i of this.views.keys()) if (i.isA('LayerCollector')) this.g.m.gui.mark(i);
  }

  private wanted(i: Instance): boolean {
    const r = this.g.m.gui.rootOf(i);
    if (!r) return false;
    if (r.isA('ScreenGui')) return r.zone?.cls.name === 'Players';
    return r.cls.name === 'BillboardGui' && (r.zone === this.g.workspace || r.zone?.cls.name === 'Players');
  }

  flush(mirror: Mirror) {
    const { g } = this;
    const sort = new Set<Instance>();
    for (const i of mirror.shuffled) {
      if (i.cls.gui || i.isA('LayerCollector')) {
        const v = this.views.get(i);
        if (this.wanted(i)) {
          if (i.cls.gui && !this.views.has(i.parent!)) {
            // Its parent comes too, and brings it along.
            if (!i.parent!.cls.gui && !i.parent!.isA('LayerCollector')) {
              if (v) this.drop(i);
              continue;
            }
          }
          this.build(i);
          if (i.parent) sort.add(i.parent);
        } else if (v) this.drop(i);
      } else if (i.isA('UIBase')) {
        const was = this.mods.get(i);
        if (was) this.stale.add(was);
        if (i.parent && (i.parent.cls.gui || i.parent.cls.name === 'UIStroke')) {
          const on = i.parent.cls.gui ? i.parent : i.parent.parent;
          if (on) this.mods.set(i, on);
          if (on) this.stale.add(on);
        } else this.mods.delete(i);
      }
    }
    for (const i of mirror.touched.keys()) {
      if (this.views.has(i)) this.stale.add(i);
      else if (this.mods.has(i)) this.stale.add(this.mods.get(i)!);
    }
    for (const i of g.m.gui.placed) if (this.views.has(i)) this.stale.add(i);
    g.m.gui.placed.clear();
    for (const p of sort) this.sort(p);
    for (const i of this.stale) {
      const v = this.views.get(i);
      if (v) this.paint(v);
    }
    this.stale.clear();
    // Scripts start and stop listening for the pointer without telling anyone.
    if (++this.frame % 12 === 0) for (const v of this.views.values()) if (v.i.cls.gui) this.touchable(v);
  }

  private build(i: Instance): View {
    let v = this.views.get(i);
    const host = i.isA('ScreenGui') ? this.over : i.isA('LayerCollector') ? this.signs : (this.views.get(i.parent!) ?? this.build(i.parent!)).hold;
    if (!v) {
      const el = document.createElement('div');
      (el as { zest?: Instance }).zest = i;
      el.className = i.cls.gui ? 'g' : i.isA('ScreenGui') ? 'gs-screen' : 'gs-sign';
      if (i.isA('GuiButton')) {
        el.classList.add('g-btn');
        el.setAttribute('role', 'button');
      }
      v = { i, el, hold: el, s: {} };
      if (i.isA('ScrollingFrame')) {
        el.classList.add('g-scroll');
        v.hold = document.createElement('div');
        v.hold.className = 'g-canvas';
        el.append(v.hold);
        const me = v;
        el.addEventListener('scroll', () => this.scrolled(me), { passive: true });
      }
      if (i.isA('TextBox')) this.field(v);
      else if (i.cls.members.has('TextColor3')) {
        v.text = document.createElement('div');
        v.text.className = 'g-text';
        v.words = document.createElement('span');
        v.text.append(v.words);
        el.append(v.text);
      } else if (i.cls.members.has('ImageColor3') && !i.isA('ViewportFrame')) {
        v.img = document.createElement('div');
        v.img.className = 'g-img';
        el.append(v.img);
      }
      this.views.set(i, v);
      for (const c of i.children) if (c.cls.gui) this.build(c);
      else if (c.isA('UIBase')) this.mods.set(c, i);
    }
    if (v.el.parentElement !== host) host.append(v.el);
    this.stale.add(i);
    return v;
  }
  private drop(i: Instance) {
    const v = this.views.get(i);
    if (!v) return;
    for (const [k, c] of this.views) if (k !== i && v.el.contains(c.el)) this.views.delete(k);
    if (this.g.m.input.focus && v.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    v.el.remove();
    this.views.delete(i);
  }
  /** Later children are drawn over earlier ones. */
  private sort(p: Instance) {
    const hold = p.cls.name === 'PlayerGui' ? this.over : this.views.get(p)?.hold;
    if (!hold) return;
    const want = p.children.map((c) => this.views.get(c)?.el).filter((e): e is HTMLElement => !!e && e.parentElement === hold);
    let last: Element | null = null;
    for (const e of want) {
      if (last && !(last.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)) last.after(e);
      last = e;
    }
  }

  // ---- looks -------------------------------------------------------------------------------------

  private set(v: View, el: HTMLElement, prop: string, value: string) {
    const key = el === v.el ? prop : `${el.className}:${prop}`;
    if (v.s[key] === value) return;
    v.s[key] = value;
    el.style.setProperty(prop, value);
  }
  private paint(v: View) {
    const { i, el } = v;
    const b = this.g.m.gui.box(i);
    const put = (p: string, s: string) => this.set(v, el, p, s);
    if (i.isA('LayerCollector')) {
      put('display', i.get('Enabled') ? '' : 'none');
      put('width', `${b.w.toFixed(1)}px`);
      put('height', `${b.h.toFixed(1)}px`);
      if (i.isA('ScreenGui')) {
        put('transform', `translate(${b.x}px, ${b.y + this.g.inset}px)`);
        put('z-index', String(i.get('DisplayOrder')));
      }
      if (i.cls.members.has('ClipsDescendants') && i.get('ClipsDescendants')) put('overflow', 'hidden');
      return;
    }
    const on = i.get('Visible') !== false;
    put('display', on ? '' : 'none');
    if (!on) return;
    const turn = i.get('Rotation') as number;
    put('transform', `translate(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px)${turn ? ` rotate(${turn.toFixed(2)}deg)` : ''}`);
    put('width', `${b.w.toFixed(2)}px`);
    put('height', `${b.h.toFixed(2)}px`);
    put('z-index', String(this.depth(i)));
    const look = lookOf(i, b);
    const words = !!v.words || !!v.input;
    const g = look.gradient;
    // On a label without a background the gradient colors the letters.
    const inText = !!g && words && !look.fill;
    put('background', look.fill ? (g ? gradientCss(g, look.fill.c, look.fill.a, b) : css(look.fill.c, look.fill.a)) : 'none');
    put('border-radius', look.corner ? `${look.corner.toFixed(1)}px` : '');
    const shadow = [look.border && `0 0 0 ${look.border.w}px ${look.border.color}`, look.outline && `0 0 0 ${look.outline.w.toFixed(1)}px ${look.outline.color}`].filter(Boolean).join(', ');
    put('box-shadow', shadow || 'none');
    if (i.isA('CanvasGroup')) put('opacity', String(1 - (i.get('GroupTransparency') as number)));
    if (i.isA('ScrollingFrame')) this.scroller(v, b.canvas ?? [b.w, b.h]);
    else put('overflow', i.get('ClipsDescendants') || i.isA('CanvasGroup') ? 'hidden' : '');
    if (v.words) this.words(v, b, look, inText ? gradientCss(g!, i.get('TextColor3') as Color3, 1 - (i.get('TextTransparency') as number), b) : '');
    if (v.input) this.fieldLook(v, b, look);
    if (v.img) this.image(v);
    this.touchable(v);
  }
  private depth(i: Instance): number {
    const r = this.g.m.gui.rootOf(i);
    if (!r || name(r, 'ZIndexBehavior') !== 'Global') return zOf(i);
    // "Global": something deep inside can come out on top, and takes what it's in with it.
    let z = zOf(i);
    for (const c of i.below()) if (c.cls.gui) z = Math.max(z, zOf(c));
    return z;
  }
  private touchable(v: View) {
    const i = v.i;
    const on = i.isA('GuiButton') || i.isA('TextBox') || i.isA('ScrollingFrame') || i.get('Active') === true || (!!i.sigs && HEARD.some((h) => i.hears(h)));
    if (v.i.isA('GuiButton')) v.el.toggleAttribute('data-auto', i.get('AutoButtonColor') === true);
    this.set(v, v.el, 'pointer-events', on && i.get('Interactable') !== false ? 'auto' : 'none');
  }
  /** Does it keep taps to itself (or do they also reach the world)? */
  static solid(i: Instance): boolean {
    for (let a: Instance | null = i; a?.cls.gui; a = a.parent) if (a.isA('GuiButton') || a.isA('TextBox') || a.isA('ScrollingFrame') || a.get('Active') === true) return true;
    return false;
  }

  private font(v: View, el: HTMLElement, b: { text: number; pad: number[] }, look: ReturnType<typeof lookOf>) {
    const i = v.i;
    this.set(v, el, 'font', fontFor(i.get('FontFace') as Font, b.text));
    this.set(v, el, 'line-height', `${(b.text * (i.get('LineHeight') as number)).toFixed(2)}px`);
    const s = look.textStroke;
    this.set(v, el, '-webkit-text-stroke', s ? `${(s.w * 2).toFixed(1)}px ${s.color}` : '');
  }
  private words(v: View, b: { text: number; pad: number[]; w: number }, look: ReturnType<typeof lookOf>, gradient: string) {
    const i = v.i;
    const t = v.text!;
    const s = v.words!;
    const [x, y] = [name(i, 'TextXAlignment'), name(i, 'TextYAlignment')];
    const wraps = i.get('TextWrapped') || i.get('TextScaled');
    this.set(v, t, 'inset', `${b.pad[1]}px ${b.pad[2]}px ${b.pad[3]}px ${b.pad[0]}px`);
    this.set(v, t, 'align-items', y === 'Top' ? 'flex-start' : y === 'Bottom' ? 'flex-end' : 'center');
    this.set(v, t, 'justify-content', x === 'Left' ? 'flex-start' : x === 'Right' ? 'flex-end' : 'center');
    this.set(v, t, 'text-align', x === 'Left' ? 'left' : x === 'Right' ? 'right' : 'center');
    const cut = name(i, 'TextTruncate') !== 'None';
    this.set(v, s, 'white-space', wraps ? 'pre-wrap' : 'pre');
    this.set(v, s, 'max-width', wraps ? 'calc(100% + 1px)' : cut ? '100%' : 'none');
    this.set(v, s, 'overflow', cut ? 'hidden' : '');
    this.set(v, s, 'text-overflow', cut ? 'ellipsis' : '');
    this.font(v, s, b, look);
    const c = i.get('TextColor3') as Color3;
    const a = 1 - (i.get('TextTransparency') as number);
    this.set(v, s, 'color', gradient ? 'transparent' : css(c, a));
    this.set(v, s, 'background', gradient || 'none');
    this.set(v, s, '-webkit-background-clip', gradient ? 'text' : '');
    let text = i.get('Text') as string;
    const shown = i.get('MaxVisibleGraphemes') as number;
    const rich = i.get('RichText') === true && /[<&]/.test(text);
    if (shown >= 0 && !rich) text = [...text].slice(0, shown).join('');
    const said = `${rich ? 'r' : 'p'}${rich ? b.text : ''}${text}`;
    if (v.said === said) return;
    v.said = said;
    if (rich) richText(s, text, i.get('FontFace') as Font, b.text);
    else s.textContent = text;
  }
  private image(v: View) {
    const i = v.i;
    const id = String(i.get('Image') ?? '');
    const m = v.img!;
    const a = 1 - (i.get('ImageTransparency') as number);
    const c = i.get('ImageColor3') as Color3;
    const url = id ? this.pictures(id, () => this.stale.add(i)) : undefined;
    m.classList.toggle('empty', !!id && !url);
    this.set(v, m, 'opacity', String(a));
    if (!id) return this.set(v, m, 'background', 'none');
    if (!url) return this.set(v, m, 'background-color', css(c, 0.28));
    const fit = name(i, 'ScaleType');
    this.set(v, m, 'background-image', `url("${url}")`);
    this.set(v, m, 'background-size', fit === 'Fit' ? 'contain' : fit === 'Crop' ? 'cover' : fit === 'Tile' ? 'auto' : '100% 100%');
    const tinted = c.r + c.g + c.b < 2.97;
    this.set(v, m, 'background-color', tinted ? css(c) : 'transparent');
    this.set(v, m, 'background-blend-mode', tinted ? 'multiply' : 'normal');
    this.set(v, m, '-webkit-mask-image', tinted ? `url("${url}")` : 'none');
    this.set(v, m, '-webkit-mask-size', fit === 'Fit' ? 'contain' : fit === 'Crop' ? 'cover' : '100% 100%');
  }

  // ---- scrolling -----------------------------------------------------------------------------------

  private scroller(v: View, canvas: [number, number]) {
    const { i, el } = v;
    const dir = name(i, 'ScrollingDirection');
    const on = i.get('ScrollingEnabled') !== false;
    const b = this.g.m.gui.box(i);
    this.set(v, el, 'overflow-x', on && dir !== 'Y' && canvas[0] > b.w + 0.5 ? 'auto' : 'hidden');
    this.set(v, el, 'overflow-y', on && dir !== 'X' && canvas[1] > b.h + 0.5 ? 'auto' : 'hidden');
    this.set(v, el, '--bar', `${Math.min(14, i.get('ScrollBarThickness') as number)}px`);
    this.set(v, el, '--bar-color', css(i.get('ScrollBarImageColor3') as Color3, 1 - (i.get('ScrollBarImageTransparency') as number)));
    this.set(v, v.hold, 'width', `${canvas[0].toFixed(1)}px`);
    this.set(v, v.hold, 'height', `${canvas[1].toFixed(1)}px`);
    const at = i.get('CanvasPosition') as Vector2;
    if (Math.abs(el.scrollTop - at.y) > 1) el.scrollTop = at.y;
    if (Math.abs(el.scrollLeft - at.x) > 1) el.scrollLeft = at.x;
  }
  private scrolled(v: View) {
    const at = v.i.get('CanvasPosition') as Vector2;
    const [x, y] = [v.el.scrollLeft, v.el.scrollTop];
    if (Math.abs(at.x - x) < 0.5 && Math.abs(at.y - y) < 0.5) return;
    const V = at.constructor as new (x: number, y: number) => Vector2;
    this.g.guard(() => !v.i.destroyed && v.i.set('CanvasPosition', new V(x, y)));
  }

  // ---- typing ---------------------------------------------------------------------------------------

  private field(v: View) {
    const many = v.i.get('MultiLine') === true;
    const n = document.createElement(many ? 'textarea' : 'input');
    n.className = 'g-field';
    n.setAttribute('autocomplete', 'off');
    n.setAttribute('autocapitalize', 'off');
    n.setAttribute('spellcheck', 'false');
    n.setAttribute('enterkeyhint', many ? 'enter' : 'done');
    const { input } = this.g.m;
    n.addEventListener('focus', () => {
      input.focused(v.i);
      n.value = String(v.i.get('Text'));
    });
    n.addEventListener('input', () => input.typed(v.i, n.value));
    n.addEventListener('blur', () => input.focus === v.i && input.unfocus(false));
    n.addEventListener('keydown', ((e: KeyboardEvent) => {
      e.stopPropagation();
      if ((e.key === 'Enter' && !many) || e.key === 'Escape') {
        if (input.focus === v.i) input.unfocus(e.key === 'Enter');
        n.blur();
      }
    }) as EventListener);
    n.addEventListener('keyup', (e) => e.stopPropagation());
    v.input = n;
    v.el.append(n);
  }
  private fieldLook(v: View, b: { text: number; pad: [number, number, number, number]; k: number }, look: ReturnType<typeof lookOf>) {
    const i = v.i;
    const n = v.input!;
    this.font(v, n, b, look);
    this.set(v, n, 'padding', `${b.pad[1]}px ${b.pad[2]}px ${b.pad[3]}px ${b.pad[0]}px`);
    this.set(v, n, 'color', css(i.get('TextColor3') as Color3, 1 - (i.get('TextTransparency') as number)));
    this.set(v, n, '--hint', css(i.get('PlaceholderColor3') as Color3));
    const x = name(i, 'TextXAlignment');
    this.set(v, n, 'text-align', x === 'Left' ? 'left' : x === 'Right' ? 'right' : 'center');
    const t = String(i.get('Text'));
    if (n.value !== t) n.value = t;
    const hint = String(i.get('PlaceholderText'));
    if (n.placeholder !== hint) n.placeholder = hint;
    n.readOnly = i.get('TextEditable') === false;
  }

  // ---- signs over things -----------------------------------------------------------------------------

  /** Put every BillboardGui where its part is in the picture. */
  float(mirror: Mirror, project: (x: number, y: number, z: number) => { x: number; y: number; depth: number } | null, scale: number, eye: Vector3) {
    for (const r of mirror.kept.get('BillboardGui')!) {
      const v = this.views.get(r);
      if (!v) continue;
      const p = r.get('Enabled') ? adornee(r) : undefined;
      const from = r.get('Adornee') as Instance | undefined ?? r.parent;
      let show = !!p && p.zone === this.g.workspace;
      if (show && p) {
        let at = from?.isA('Attachment') ? (from.get('WorldPosition') as Vector3) : p.cf.pos;
        at = at.add(r.get('StudsOffsetWorldSpace') as Vector3);
        const ext = r.get('ExtentsOffset') as Vector3;
        const extW = r.get('ExtentsOffsetWorldSpace') as Vector3;
        const o = r.get('StudsOffset') as Vector3;
        const cam = this.g.m.camera.get('CFrame') as { right: Vector3; up: Vector3; look: Vector3 };
        const half = p.size.scale(0.5);
        const [ox, oy, oz] = [o.x + ext.x * half.x, o.y + ext.y * half.y, o.z + ext.z * half.z];
        at = at.add(cam.right.scale(ox)).add(cam.up.scale(oy)).add(cam.look.scale(-oz));
        at = new (at.constructor as new (x: number, y: number, z: number) => Vector3)(at.x + extW.x * half.x, at.y + extW.y * half.y, at.z + extW.z * half.z);
        const far = eye.sub(at).mag;
        const s = project(at.x, at.y, at.z);
        const max = r.get('MaxDistance') as number;
        show = !!s && !(max > 0 && far > max);
        if (show && !r.get('AlwaysOnTop') && (this.frame + r.id.charCodeAt(0)) % 6 === 0) {
          const d = at.sub(eye);
          const me = this.g.m.local.p.Character as Instance | undefined;
          const hit = this.g.m.world.space.ray(eye, d.scale(Math.max(0, 1 - 0.6 / far)), (q) => ((q.p.Transparency as number) ?? 0) < 0.5 && q !== p && !(me && q.isUnder(me)) && !(p.parent?.isA('Model') && q.isUnder(p.parent)));
          (r.x ??= {}).behind = !!hit;
        }
        if (show && r.x?.behind && !r.get('AlwaysOnTop')) show = false;
        if (show && s) {
          const size = r.get('Size') as UDim2;
          const px = scale / s.depth;
          let grow = 1;
          if (size.xs || size.ys) {
            // Laid out again only when its size on the screen really changes; stretched in between.
            const step = Math.pow(1.12, Math.round(Math.log(px) / Math.log(1.12)));
            const x = (r.x ??= {}) as { zoom?: number };
            if (x.zoom !== step) {
              x.zoom = step;
              this.g.m.gui.mark(r);
            }
            if (!size.xo && !size.yo) grow = px / step;
          }
          const b = this.g.m.gui.box(r);
          const so = r.get('SizeOffset') as Vector2;
          this.set(v, v.el, 'transform', `translate(${(s.x - b.w / 2 + so.x * b.w * grow).toFixed(1)}px, ${(s.y - b.h / 2 - so.y * b.h * grow).toFixed(1)}px)${grow !== 1 ? ` scale(${grow.toFixed(3)})` : ''}`);
          this.set(v, v.el, 'z-index', String(Math.max(1, 100000 - Math.round(s.depth * 20)) + (r.get('AlwaysOnTop') ? 100000 : 0)));
        }
      }
      this.set(v, v.el, 'visibility', show ? 'visible' : 'hidden');
    }
  }
}

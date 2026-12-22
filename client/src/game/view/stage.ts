// The running game on the screen: starts a copy of the place, runs a frame of it every time the
// picture is drawn, and passes on what fingers, the mouse and the keyboard do.

import * as THREE from 'three';
import type { Doc } from '@shared/types';
import { Effects } from '../../play/effects';
import type { Look } from '../../play/rig';
import type { AvatarParts } from '../../play/avatarModel';
import { StudioScene } from '../../studio/engine/scene';
import { type BrickColor, type CFrame, type EnumItem, type UDim2, Vector3 } from '../datatypes';
import { Game, type Instance, type LogLine, Part, type Store } from '../index';
import type { Offer } from '../input';
import { Extras } from './extras';
import { Folk } from './folk';
import { Mirror } from './mirror';
import { type Pictures, ScreenView } from './screens';
import { Signs } from './signs';
import { Sounds } from './sounds';
import { css } from './style';
import { forgetText, measureText } from './text';

export interface Question {
  title: string;
  text: string;
  yes: string;
  no: string;
  done: (yes: boolean) => void;
}
/** What the buttons and bars around the game show (GameView.tsx). */
export interface Hud {
  health: number;
  max: number;
  dead: boolean;
  tools: { name: string; tip: string; image: string; held: boolean }[];
  board: { name: string; value: string }[];
  team: { name: string; color: string } | null;
  actions: { name: string; title: string; image: string; at: { left: string; top: string } | null }[];
  hide: string[];
  kicked: string;
}
export interface StageOptions {
  doc: Doc;
  player: { name: string; displayName: string; userId: number };
  look: Look;
  phone: boolean;
  store: Store;
  pictures: Pictures;
  onHud(h: Hud): void;
  onLog(l: LogLine): void;
  onToast(title: string, text: string, sec: number): void;
  onAsk(q: Question): void;
  onMenu(): void;
}

interface Finger {
  id: number;
  mouse: boolean;
  button: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  t: number;
  far: number;
  what: 'gui' | 'look' | 'stick';
  gui?: Instance;
  solid: boolean;
}

const words = (v: unknown): string => {
  if (typeof v !== 'number') return String(v ?? '');
  const a = Math.abs(v);
  if (a >= 1e15) return v.toExponential(2);
  for (const [n, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']] as const) if (a >= n) return `${(v / n).toFixed(2).replace(/\.?0+$/, '')}${s}`;
  return (Math.round(v * 100) / 100).toLocaleString('en-US');
};

export class Stage {
  readonly g: Game;
  readonly view: StudioScene;
  readonly sounds = new Sounds();
  private mirror: Mirror;
  private folk: Folk;
  private signs: Signs;
  private extras: Extras;
  private effects: Effects;
  private screens: ScreenView;
  private tags = document.createElement('div');
  private stick = document.createElement('div');
  private tint = document.createElement('div');
  private bursts: [Instance, number][] = [];
  private labels = new Map<Instance, { el: HTMLElement; bar: HTMLElement }>();
  private prompts = new Map<Instance, { el: HTMLElement; ring: HTMLElement }>();
  private fingers = new Map<number, Finger>();
  private hover: Instance[] = [];
  private off: (() => void)[] = [];
  private frame = 0;
  private said = '';
  private size: [number, number] = [0, 0];
  private lag = 1 / 60;
  private cheap = false;
  private safe = 0;
  paused = false;

  constructor(
    private host: HTMLElement,
    private o: StageOptions,
  ) {
    this.safe = this.top();
    this.size = [host.clientWidth, host.clientHeight];
    this.g = new Game({ doc: o.doc, player: o.player, log: o.onLog, store: o.store, phone: o.phone, size: [...this.size] });
    this.g.inset = 58 + this.safe;
    const { g } = this;
    g.m.gui.measure = measureText;
    Object.assign(g.m.screen, {
      toast: (t: string, x: string, s: number) => o.onToast(t, x, s),
      ask: (q: Omit<Question, 'done'>, done: (yes: boolean) => void) => o.onAsk({ ...q, done: (yes) => g.guard(() => done(yes)) }),
      sound: (s: Instance, w: 'play' | 'pause' | 'stop' | 'resume') => this.sounds.on(s, w),
      emit: (e: Instance, n: number) => this.bursts.push([e, n]),
      boom: (at: Vector3, r: number) => {
        this.effects.boom(new THREE.Vector3(at.x, at.y, at.z), Math.min(14, r));
        this.sounds.play('boom', 0.8);
      },
    });
    this.mirror = new Mirror(g);
    this.view = new StudioScene(host, this.mirror);
    this.view.setClean(true);
    this.view.setPlaying(true);
    this.view.cam.enabled = false;
    if (o.phone) this.view.setQuality({ pixelRatio: Math.min(window.devicePixelRatio, 1.6), shadowSize: 1024 });
    this.effects = new Effects(this.view, o.phone, this.mirror);
    this.mirror.onEmitters = () => this.effects.stale();
    this.mirror.onLook = () => this.look();
    this.folk = new Folk(g, this.view, this.mirror, o.look);
    this.signs = new Signs(g, this.view, this.mirror);
    this.extras = new Extras(g, this.view, this.mirror);
    this.screens = new ScreenView(g, o.phone, o.pictures);
    this.tags.className = 'gs-tags';
    this.tint.className = 'gs-tint';
    this.stick.className = 'gs-stick joy-base';
    this.stick.innerHTML = '<div class="joy-knob"></div>';
    this.stick.hidden = !o.phone;
    this.stick.classList.add('rest');
    host.append(this.tint, this.tags, this.screens.el, this.stick);
    this.bind();
    this.look();
    g.start();
    this.view.tick = (dt) => this.tick(dt);
    // For the browser console and for tests: window.zestGame.g
    (window as unknown as { zestGame?: Stage }).zestGame = this;
  }

  /** The strip under an iPhone's clock. */
  private top(): number {
    const p = document.createElement('div');
    p.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top)';
    document.body.append(p);
    const n = parseFloat(getComputedStyle(p).paddingTop) || 0;
    p.remove();
    return n;
  }
  setLook(look: Look, avatar: (() => Promise<AvatarParts>) | null) {
    this.folk.setLook(look, avatar);
  }

  // ---- every frame ---------------------------------------------------------------------------------

  private tick(dt: number): boolean {
    if (this.paused) return false;
    const { g } = this;
    const [w, h] = [this.host.clientWidth, this.host.clientHeight];
    if ((w !== this.size[0] || h !== this.size[1]) && w && h) this.resize(w, h);
    if (!g.kicked) g.step(dt);
    const cam = this.view.camera;
    this.camera();
    this.part(() => this.mirror.flush(this.view));
    this.part(() => this.folk.step(dt));
    this.part(() => {
      this.signs.mark();
      this.screens.flush(this.mirror);
      this.signs.step();
    });
    this.part(() => this.extras.step(cam.position));
    this.part(() => {
      const list = this.bursts;
      this.bursts = [];
      for (const [e, n] of list) this.effects.burst(e.id, n);
      this.effects.update(dt, cam, this.view.renderer.domElement.height);
    });
    this.part(() => {
      const scale = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
      this.screens.float(this.mirror, (x, y, z) => this.project(x, y, z), scale, new Vector3(cam.position.x, cam.position.y, cam.position.z));
      this.float();
    });
    // Too much for this phone or computer? Draw fewer dots rather than fewer frames.
    this.lag += (dt - this.lag) * 0.02;
    if (!this.cheap && this.frame > 200 && this.lag > 0.034) {
      this.cheap = true;
      this.view.setQuality({ pixelRatio: 1, shadowSize: 512 });
    }
    if (this.frame++ % 6 === 0) this.hud();
    return true;
  }
  /** One thing that can't be drawn must not freeze the rest of the picture. */
  private part(f: () => void) {
    try {
      f();
    } catch (e) {
      const m = (e as Error).message;
      if (this.failed.has(m)) return;
      this.failed.add(m);
      console.error('Zest Play (picture):', e);
    }
  }
  private failed = new Set<string>();
  private resize(w: number, h: number) {
    const { g } = this;
    this.size = [w, h];
    this.safe = this.top();
    g.inset = 58 + this.safe;
    g.opts.size = [w, h];
    g.m.gui.resized();
    g.guard(() => {
      g.m.camera.changed('ViewportSize');
      g.m.gui.settle();
    });
  }
  /** Fonts arrived (or changed): everything with text is laid out again. */
  fonts() {
    forgetText();
    this.screens.again();
    this.signs.again();
  }
  private camera() {
    // Scripts saw the camera before this frame's walking; the picture keeps up with the player.
    const c = this.g.m.camera.get('CFrame') as CFrame;
    const d = this.g.m.folks.drift();
    const cam = this.view.camera;
    cam.position.set(c.x + d.x, c.y, c.z + d.z);
    cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(c.a, c.b, c.c, 0, c.d, c.e, c.f, 0, c.g, c.h, c.i, 0, 0, 0, 0, 1));
    const fov = this.g.m.camera.get('FieldOfView') as number;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
  }
  private look() {
    const f = this.mirror.filter();
    const s = this.view.renderer.domElement.style;
    if (s.filter !== f) s.filter = f;
    const t = this.mirror.tint();
    this.tint.style.background = t;
    this.tint.hidden = !t;
  }
  private v = new THREE.Vector3();
  private project(x: number, y: number, z: number): { x: number; y: number; depth: number } | null {
    const cam = this.view.camera;
    const depth = -this.v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse).z;
    if (depth < 0.2) return null;
    this.v.applyMatrix4(cam.projectionMatrix);
    return { x: ((this.v.x + 1) / 2) * this.size[0], y: ((1 - this.v.y) / 2) * this.size[1], depth };
  }

  // ---- names, health bars and prompts -----------------------------------------------------------------

  private float() {
    const { g } = this;
    const me = g.m.local.p.Character as Instance | undefined;
    const eye = this.view.camera.position;
    const seen = new Set<Instance>();
    for (const w of g.m.hum.all) {
      const { hum } = w;
      const m = hum.parent;
      if (!m || m === me || (hum.get('DisplayDistanceType') as EnumItem).name === 'None') continue;
      const head = m.child('Head');
      const r = head instanceof Part ? head : w.root();
      if (!r) continue;
      const far = Math.hypot(r.cf.x - eye.x, r.cf.y - eye.y, r.cf.z - eye.z);
      const names = far < (hum.get('NameDisplayDistance') as number);
      const [hp, max] = [hum.get('Health') as number, hum.get('MaxHealth') as number];
      const type = (hum.get('HealthDisplayType') as EnumItem).name;
      const bar = far < (hum.get('HealthDisplayDistance') as number) && type !== 'AlwaysOff' && (type === 'AlwaysOn' || hp < max) && hp > 0;
      const s = names || bar ? this.project(r.cf.x, r.cf.y + r.size.y / 2 + 0.9, r.cf.z) : null;
      if (!s) continue;
      seen.add(hum);
      let l = this.labels.get(hum);
      if (!l) {
        const el = document.createElement('div');
        el.className = 'gs-name';
        el.innerHTML = '<b></b><i><u></u></i>';
        this.tags.append(el);
        this.labels.set(hum, (l = { el, bar: el.querySelector('u')! }));
      }
      const b = l.el.firstElementChild as HTMLElement;
      const text = names ? (hum.get('DisplayName') as string) || m.name : '';
      if (b.textContent !== text) b.textContent = text;
      (l.bar.parentElement as HTMLElement).hidden = !bar;
      l.bar.style.width = `${Math.max(0, Math.min(100, (hp / max) * 100))}%`;
      l.el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -100%) scale(${Math.max(0.6, Math.min(1.1, 26 / s.depth)).toFixed(2)})`;
    }
    for (const [h, l] of this.labels) if (!seen.has(h)) {
      l.el.remove();
      this.labels.delete(h);
    }
    const now = new Set<Instance>();
    for (const o of g.m.input.offers) {
      if ((o.prompt.get('Style') as EnumItem).name === 'Custom') continue;
      const s = this.project(o.at.x, o.at.y, o.at.z);
      if (!s) continue;
      now.add(o.prompt);
      const p = this.prompts.get(o.prompt) ?? this.prompt(o);
      p.el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -50%)`;
      p.ring.style.setProperty('--held', o.held.toFixed(3));
    }
    for (const [i, p] of this.prompts) if (!now.has(i)) {
      p.el.remove();
      this.prompts.delete(i);
    }
  }
  private prompt(o: Offer) {
    const el = document.createElement('div');
    el.className = 'gs-prompt';
    const key = document.createElement('span');
    key.className = 'gs-key';
    const k = (o.prompt.get('KeyboardKeyCode') as EnumItem).name;
    key.innerHTML = '<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="16"/></svg><b></b>';
    key.querySelector('b')!.textContent = this.o.phone ? '☝' : k.length > 3 ? k.slice(0, 3) : k;
    const t = document.createElement('span');
    t.className = 'gs-words';
    const [what, act] = [document.createElement('small'), document.createElement('b')];
    what.textContent = o.prompt.get('ObjectText') as string;
    act.textContent = o.prompt.get('ActionText') as string;
    if (what.textContent) t.append(what);
    t.append(act);
    el.append(key, t);
    const { input } = this.g.m;
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.g.guard(() => input.hold(o.prompt));
      const up = () => {
        this.g.guard(() => input.letGo());
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    this.tags.append(el);
    const p = { el, ring: key };
    this.prompts.set(o.prompt, p);
    return p;
  }

  private hud() {
    const { g } = this;
    const me = g.m.local;
    const h = (me.p.Character as Instance | undefined)?.childOf('Humanoid');
    const held = g.m.input.held();
    const stats = me.child('leaderstats');
    const team = me.get('Team') as Instance | undefined;
    const off = g.m.input.off;
    const out: Hud = {
      health: Math.round((h?.get('Health') as number) ?? 100),
      max: Math.round((h?.get('MaxHealth') as number) ?? 100),
      dead: !!h && (h.get('Health') as number) <= 0,
      tools: off.has('Backpack') ? [] : g.m.input.tools().map((t) => ({ name: t.name, tip: t.get('ToolTip') as string, image: t.get('TextureId') as string, held: t === held })),
      board: off.has('PlayerList') ? [] : (stats?.children ?? []).filter((c) => c.isA('ValueBase')).map((c) => ({ name: c.name, value: words(c.get('Value')) })),
      team: team && !off.has('PlayerList') ? { name: team.name, color: css((team.get('TeamColor') as BrickColor).color) } : null,
      actions: g.m.input.bound.filter((b) => b.touch).map((b) => {
        const p = b.pos as UDim2 | undefined;
        return { name: b.name, title: b.title ?? '', image: b.image ?? '', at: p ? { left: `calc(${p.xs * 100}% + ${p.xo}px)`, top: `calc(${p.ys * 100}% + ${p.yo}px)` } : null };
      }),
      hide: [...off],
      kicked: g.kicked,
    };
    const key = JSON.stringify(out);
    if (key === this.said) return;
    this.said = key;
    this.o.onHud(out);
  }

  // ---- fingers, mouse, keys -----------------------------------------------------------------------------

  private locked() {
    return document.pointerLockElement === this.view.renderer.domElement;
  }
  private wantsLock() {
    const m = (this.g.service('UserInputService').get('MouseBehavior') as EnumItem).name;
    return !this.o.phone && (m === 'LockCenter' || this.g.m.folks.first);
  }
  private at(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.host.getBoundingClientRect();
    return this.locked() ? [this.size[0] / 2, this.size[1] / 2] : [e.clientX - r.left, e.clientY - r.top];
  }
  private pointing(x: number, y: number): Instance | undefined {
    // A button on a sign in the world.
    const u = this.g.m.input;
    [u.x, u.y] = [x, y];
    const a = u.under();
    return this.signs.under(a.o, a.d, a.hit?.dist ?? 1e6);
  }

  private bind() {
    const { host, g } = this;
    const { input, folks } = g.m;
    const listen = <K extends string>(t: EventTarget, n: K, f: (e: never) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(n, f as EventListener, o);
      this.off.push(() => t.removeEventListener(n, f as EventListener, o));
    };
    const down = (e: PointerEvent) => {
      this.sounds.wake();
      if (this.paused || g.kicked) return;
      const mouse = e.pointerType === 'mouse';
      const [x, y] = this.at(e);
      const target = this.screens.find(e.target as Element);
      const box = target?.isA('TextBox');
      if (!box) {
        e.preventDefault();
        if (input.focus) (document.activeElement as HTMLElement | null)?.blur();
      }
      const gui = target;
      const solid = !!gui && ScreenView.solid(gui);
      const f: Finger = { id: e.pointerId, mouse, button: e.button, x, y, sx: x, sy: y, t: performance.now(), far: 0, what: solid ? 'gui' : 'look', gui, solid };
      // The left thumb walks: wherever it comes down in the lower left.
      if (!mouse && !solid && !input.locked && x < this.size[0] * 0.42 && y > this.size[1] * 0.42 && ![...this.fingers.values()].some((o) => o.what === 'stick')) f.what = 'stick';
      this.fingers.set(e.pointerId, f);
      if (gui && e.button === 0) {
        if (!mouse) this.over(gui, x, y, true);
        input.gui(gui, 'down', x, y, !mouse);
        if (gui.isA('GuiButton')) (e.target as HTMLElement).closest('.g-btn')?.classList.add('down');
      }
      if (f.what === 'stick') {
        this.thumb(f);
        return;
      }
      if (mouse) {
        input.x = x;
        input.y = y;
        const n = e.button === 0 ? 1 : e.button === 2 ? 2 : 3;
        input.button(n, true, solid);
        if (this.wantsLock() && !solid && !this.locked()) void Promise.resolve(this.view.renderer.domElement.requestPointerLock?.()).catch(() => undefined);
      } else input.touch(e.pointerId, 'down', x, y, solid);
    };
    const move = (e: PointerEvent) => {
      if (this.paused) return;
      const [x, y] = this.at(e);
      const f = this.fingers.get(e.pointerId);
      if (e.pointerType === 'mouse') {
        const lock = this.locked();
        const [dx, dy] = lock ? [e.movementX, e.movementY] : [x - input.x, y - input.y];
        const t = lock ? undefined : this.screens.find(document.elementFromPoint(e.clientX, e.clientY));
        this.over(t, x, y, false);
        if (t) input.gui(t, 'move', x, y);
        input.point(x, y, dx, dy, !!t && ScreenView.solid(t));
        if (lock) folks.turn(dx * 0.0042, dy * 0.0042);
        else if (f && !f.solid) {
          f.far += Math.abs(dx) + Math.abs(dy);
          if (f.button === 2 || (f.button === 0 && f.far > 5 && !input.held() && !input.pointing)) folks.turn(dx * 0.0055, dy * 0.0055);
        }
        return;
      }
      if (!f) return;
      const [dx, dy] = [x - f.x, y - f.y];
      const others = [...this.fingers.values()].filter((o) => o !== f && o.what === 'look');
      const before = others.length ? Math.hypot(f.x - others[0].x, f.y - others[0].y) : 0;
      f.x = x;
      f.y = y;
      f.far += Math.hypot(dx, dy);
      if (f.what === 'stick') return this.thumb(f);
      if (f.gui) input.gui(f.gui, 'move', x, y, true);
      input.touch(e.pointerId, 'move', x, y, f.solid);
      if (f.what !== 'look') return;
      if (others.length) {
        const now = Math.hypot(x - others[0].x, y - others[0].y);
        if (before > 10 && now > 10) folks.zoom(before / now);
        others[0].far += 20;
      } else folks.turn(dx * 0.0075, dy * 0.0075);
    };
    const up = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      this.fingers.delete(e.pointerId);
      const [x, y] = this.at(e);
      const gone = e.type === 'pointercancel';
      if (f.gui && f.button === 0) {
        for (const n of this.screens.el.querySelectorAll('.g-btn.down')) n.classList.remove('down');
        const still = this.screens.find(document.elementFromPoint(e.clientX, e.clientY)) === f.gui;
        input.gui(f.gui, 'up', x, y, !f.mouse);
        if (!gone && still && (f.mouse || f.far < 24)) input.gui(f.gui, 'click', x, y, !f.mouse);
        if (!f.mouse) this.over(undefined, x, y, true);
      } else if (f.gui && f.button === 2 && !gone) input.gui(f.gui, 'right', x, y);
      if (f.what === 'stick') {
        input.stick = { x: 0, y: 0 };
        this.stick.classList.add('rest');
        (this.stick.firstElementChild as HTMLElement).style.transform = '';
        // A quick tap there is a tap on the world like any other.
        if (!gone && f.far < 10 && performance.now() - f.t < 300) this.tap(x, y);
        return;
      }
      if (f.mouse) {
        const quick = f.button === 0 && !f.solid && f.far < 6;
        const sign = quick ? this.pointing(x, y) : undefined;
        if (sign) this.press(sign, x, y, false);
        input.button(f.button === 0 ? 1 : f.button === 2 ? 2 : 3, false, f.solid || !!sign);
        return;
      }
      input.touch(e.pointerId, 'up', x, y, f.solid);
      if (!gone && !f.solid && f.far < 12 && performance.now() - f.t < 400) this.tap(x, y);
    };
    listen(host, 'pointerdown', down);
    listen(window, 'pointermove', move);
    listen(window, 'pointerup', up);
    listen(window, 'pointercancel', up);
    listen(host, 'contextmenu', (e: Event) => e.preventDefault());
    listen(
      host,
      'wheel',
      (e: WheelEvent) => {
        if (this.paused) return;
        const [x, y] = this.at(e);
        const t = this.screens.find(e.target as Element);
        if (t) input.gui(t, 'wheel', x, y, false, -Math.sign(e.deltaY));
        for (let a: Instance | null | undefined = t; a?.cls.gui; a = a.parent) if (a.isA('ScrollingFrame')) return;
        e.preventDefault();
        folks.zoom(Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0022));
        input.wheel(-Math.sign(e.deltaY), !!t && ScreenView.solid(t));
      },
      { passive: false },
    );
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    listen(window, 'keydown', (e: KeyboardEvent) => {
      if (this.paused || typing() || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Escape' && !this.locked()) return this.o.onMenu();
      if (/^F\d/.test(e.code)) return;
      e.preventDefault();
      if (!e.repeat) input.key(e.code, true);
    });
    listen(window, 'keyup', (e: KeyboardEvent) => input.key(e.code, false));
    listen(window, 'blur', () => input.blur());
    const hidden = () => {
      this.sounds.pause(document.hidden);
      if (document.hidden) input.blur();
    };
    listen(document, 'visibilitychange', hidden);
    if (document.fonts) {
      listen(document.fonts, 'loadingdone', () => this.fonts());
      void document.fonts.ready.then(() => this.view.tick && this.fonts());
    }
  }
  private tap(x: number, y: number) {
    const sign = this.pointing(x, y);
    if (sign) this.press(sign, x, y, true);
    else this.g.m.input.tap(x, y);
  }
  private press(i: Instance, x: number, y: number, touch: boolean) {
    for (const w of ['down', 'up', 'click'] as const) this.g.m.input.gui(i, w, x, y, touch);
  }
  /** What the pointer is over now: enter and leave, from the outside in. */
  private over(i: Instance | undefined, x: number, y: number, touch: boolean) {
    const now: Instance[] = [];
    for (let a: Instance | null | undefined = i; a?.cls.gui; a = a.parent) now.push(a);
    const { input } = this.g.m;
    for (const o of this.hover) if (!now.includes(o)) input.gui(o, 'leave', x, y, touch);
    for (const n of now) if (!this.hover.includes(n)) input.gui(n, 'enter', x, y, touch);
    this.hover = now;
  }
  private thumb(f: Finger) {
    const R = 52;
    let [dx, dy] = [f.x - f.sx, f.y - f.sy];
    const len = Math.hypot(dx, dy);
    if (len > R) [dx, dy] = [(dx / len) * R, (dy / len) * R];
    this.g.m.input.stick = { x: dx / R, y: -dy / R };
    this.stick.hidden = false;
    this.stick.classList.remove('rest');
    this.stick.style.left = `${f.sx}px`;
    this.stick.style.top = `${f.sy}px`;
    (this.stick.firstElementChild as HTMLElement).style.transform = `translate(${dx}px, ${dy}px)`;
  }

  /** "Reset character" in the menu. */
  reset() {
    const h = (this.g.m.local.p.Character as Instance | undefined)?.childOf('Humanoid');
    if (h) this.g.guard(() => h.set('Health', 0));
  }
  /** Hold everything (the menu is open). */
  pause(on: boolean) {
    this.paused = on;
    this.sounds.pause(on);
    if (on) {
      this.g.m.input.blur();
      if (this.locked()) document.exitPointerLock();
    }
  }
  dispose() {
    const w = window as unknown as { zestGame?: Stage };
    if (w.zestGame === this) delete w.zestGame;
    this.view.tick = undefined;
    for (const f of this.off) f();
    if (this.locked()) document.exitPointerLock();
    this.sounds.dispose();
    this.g.stop();
    this.folk.dispose();
    this.signs.dispose();
    this.extras.dispose();
    this.effects.dispose();
    this.view.dispose();
    for (const e of [this.tint, this.tags, this.screens.el, this.stick]) e.remove();
  }
}

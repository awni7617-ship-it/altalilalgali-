// What the player does: keys, the mouse, fingers, the on-screen stick, buttons on screens,
// prompts ("hold E to open") and clicks on things in the world.

import { func, num, str } from '@shared/luau/lualib';
import { LuaError, LuaTable } from '@shared/luau/value';
import { truthy } from '@shared/luau/vm';
import { CFrame, EnumItem, enumItem, type Rec, toEnum, Vector2, Vector3 } from './datatypes';
import { addModule, type Game, type System } from './game';
import { inst, Instance, Part } from './instance';
import { dropTool, use } from './players';
import { hooks, methods, prop } from './reflect';
import type { Owner } from './signal';
import { rayAt, worldOf } from './world';

declare module './game' {
  interface Modules {
    input: Input;
  }
}

/** The browser's name for a key → Roblox's. */
const KEYS: Record<string, string> = {
  Space: 'Space', Enter: 'Return', NumpadEnter: 'KeypadEnter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ShiftLeft: 'LeftShift', ShiftRight: 'RightShift', ControlLeft: 'LeftControl', ControlRight: 'RightControl', AltLeft: 'LeftAlt', AltRight: 'RightAlt',
  MetaLeft: 'LeftSuper', MetaRight: 'RightSuper', CapsLock: 'CapsLock', Minus: 'Minus', Equal: 'Equals', BracketLeft: 'LeftBracket', BracketRight: 'RightBracket', Backslash: 'BackSlash', Semicolon: 'Semicolon', Quote: 'Quote',
  Backquote: 'Backquote', Comma: 'Comma', Period: 'Period', Slash: 'Slash',
};
['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'].forEach((n, i) => {
  KEYS[`Digit${i}`] = n;
  KEYS[`Numpad${i}`] = `Keypad${n}`;
});
const keyName = (code: string) => (code.startsWith('Key') ? code.slice(3) : (KEYS[code] ?? (/^F\d+$/.test(code) ? code : undefined)));

interface Bound {
  name: string;
  fn: unknown;
  owner: Owner | null;
  keys: EnumItem[];
  at: number;
  touch: boolean;
  title?: string;
  image?: string;
  pos?: unknown;
  seq: number;
}
/** A prompt the player can use now, for the screen. */
export interface Offer {
  prompt: Instance;
  at: Vector3;
  /** 0..1 while it's held. */
  held: number;
}

export class Input implements System {
  /** Scripts turned walking off (PlayerModule controls, cutscenes). */
  locked = false;
  private down = new Set<string>();
  private buttons = new Set<string>();
  /** Where the pointer is, from the very top of the screen. */
  x = 0;
  y = 0;
  private moved = { x: 0, y: 0 };
  private delta = Vector2.zero;
  /** The thumbstick: x right, y forward, up to 1. */
  stick = { x: 0, y: 0 };
  private wantJump = false;
  private jumpHeld = false;
  bound: Bound[] = [];
  private seq = 0;
  /** What a script turned off with SetCoreGuiEnabled. */
  readonly off = new Set<string>();
  last = enumItem('UserInputType', 'MouseMovement');
  private clicks = new Set<Instance>();
  private hover: Instance | undefined;
  readonly prompts = new Set<Instance>();
  offers: Offer[] = [];
  private holding: { prompt: Instance; from: number; done: boolean } | null = null;
  focus: Instance | undefined;
  private mouse_: Instance | undefined;
  private touches = new Map<number, Instance>();
  constructor(private g: Game) {
    this.x = (g.opts.size?.[0] ?? 1280) / 2;
    this.y = (g.opts.size?.[1] ?? 720) / 2;
    if (g.opts.phone) this.last = enumItem('UserInputType', 'Touch');
    g.m.hum.stick = () => this.walk();
    g.m.hum.jump = () => {
      const j = this.wantJump || this.jumpHeld || (!this.locked && this.down.has('Space'));
      this.wantJump = false;
      return j && !this.locked;
    };
  }
  private get uis() {
    return this.g.service('UserInputService');
  }

  /** Which way the player wants to walk, in the world. */
  private walk(): Vector3 {
    if (this.locked || this.focus) return Vector3.zero;
    const d = (a: string, b: string) => (this.down.has(a) || this.down.has(b) ? 1 : 0);
    let x = this.stick.x + d('D', 'Right') - d('A', 'Left');
    let y = this.stick.y + d('W', 'Up') - d('S', 'Down');
    const m = Math.hypot(x, y);
    if (m < 0.05) return Vector3.zero;
    if (m > 1) [x, y] = [x / m, y / m];
    const c = this.g.m.camera.get('CFrame') as CFrame;
    const l = c.look;
    let [fx, fz] = [l.x, l.z];
    if (Math.hypot(fx, fz) < 0.02) [fx, fz] = [c.up.x, c.up.z];
    const n = Math.hypot(fx, fz) || 1;
    [fx, fz] = [fx / n, fz / n];
    return new Vector3(fx * y - fz * x, 0, fz * y + fx * x);
  }

  // ---- from the page ----------------------------------------------------------------------------

  private object(type: string, key = 'Unknown', state = 'Begin', x = this.x, y = this.y, d = Vector3.zero): Instance {
    const o = this.g.make('InputObject');
    o.p.UserInputType = enumItem('UserInputType', type);
    o.p.KeyCode = enumItem('KeyCode', key);
    o.p.UserInputState = enumItem('UserInputState', state);
    o.p.Position = new Vector3(x, y - this.g.inset, d.z);
    o.p.Delta = d;
    return o;
  }
  private seen(type: string) {
    const t = enumItem('UserInputType', type);
    if (t === this.last) return;
    this.last = t;
    this.uis.fire('LastInputTypeChanged', t);
  }
  /** ContextActionService first; whoever takes it hides it from the rest. */
  private act(o: Instance, state: string): boolean {
    const [k, t] = [o.get('KeyCode'), o.get('UserInputType')];
    const list = this.bound.filter((b) => b.keys.includes(k as EnumItem) || b.keys.includes(t as EnumItem)).sort((a, b) => b.at - a.at || b.seq - a.seq);
    for (const b of list) if (this.call(b, state, o)) return true;
    return false;
  }
  private call(b: Bound, state: string, o: Instance): boolean {
    if (b.owner?.dead) return false;
    const vm = this.g.vm;
    const th = vm.thread(b.fn, [b.name, enumItem('UserInputState', state), o], b.owner);
    let sink = true;
    th.onDone = (ok, v) => {
      if (ok && v[0] instanceof EnumItem && v[0].name === 'Pass') sink = false;
    };
    vm.run(th);
    return sink;
  }

  key(code: string, on: boolean) {
    const n = keyName(code);
    if (!n || on === this.down.has(n)) return;
    if (on) this.down.add(n);
    else this.down.delete(n);
    this.g.guard(() => {
      this.seen('Keyboard');
      const o = this.object('Keyboard', n, on ? 'Begin' : 'End', 0, this.g.inset);
      const took = !!this.focus || this.act(o, on ? 'Begin' : 'End');
      this.uis.fire(on ? 'InputBegan' : 'InputEnded', o, took);
      if (on && n === 'Space' && !took) this.uis.fire('JumpRequest');
      if (this.mouse_ && !took) this.mouse_.fire(on ? 'KeyDown' : 'KeyUp', n.length === 1 ? n.toLowerCase() : n);
      if (took || this.focus) return;
      if (on) {
        const i = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Zero'].indexOf(n);
        if (i >= 0) this.pick(i);
        if (n === 'Backspace') dropTool(this.g);
      }
      const p = this.offers.find((q) => (q.prompt.get('KeyboardKeyCode') as EnumItem).name === n);
      if (on && p) this.hold(p.prompt);
      else if (!on && this.holding && (this.holding.prompt.get('KeyboardKeyCode') as EnumItem).name === n) this.letGo();
    });
  }
  /** Everything up: the page lost focus. */
  blur() {
    for (const k of [...this.down]) {
      const code = k.length === 1 ? `Key${k}` : Object.keys(KEYS).find((c) => KEYS[c] === k);
      if (code) this.key(code, false);
    }
    this.down.clear();
    this.stick = { x: 0, y: 0 };
    this.jumpHeld = false;
    this.g.guard(() => this.letGo());
  }
  jump(on: boolean) {
    this.jumpHeld = on;
    if (!on) return;
    this.wantJump = true;
    this.g.guard(() => {
      this.act(this.object('Keyboard', 'Space'), 'Begin');
      this.uis.fire('JumpRequest');
    });
  }
  /** The mouse moved to x, y (or by dx, dy while it's locked). */
  point(x: number, y: number, dx = x - this.x, dy = y - this.y, overGui = false) {
    this.x = x;
    this.y = y;
    this.moved.x += dx;
    this.moved.y += dy;
    this.g.guard(() => {
      this.seen('MouseMovement');
      if (this.uis.hears('InputChanged') || this.bound.length) {
        const o = this.object('MouseMovement', 'Unknown', 'Change', x, y, new Vector3(dx, dy, 0));
        this.uis.fire('InputChanged', o, this.act(o, 'Change') || overGui);
      }
      this.mouse_?.fire('Move');
    });
  }
  /** A mouse button on the world (or on a screen, when overGui). */
  button(n: 1 | 2 | 3, on: boolean, overGui = false) {
    const t = `MouseButton${n}`;
    if (on) this.buttons.add(t);
    else if (!this.buttons.delete(t)) return;
    this.g.guard(() => {
      this.seen(t);
      const o = this.object(t, 'Unknown', on ? 'Begin' : 'End');
      const took = overGui || this.act(o, on ? 'Begin' : 'End');
      this.uis.fire(on ? 'InputBegan' : 'InputEnded', o, took);
      if (took && on) return;
      if (n < 3) this.mouse_?.fire(`Button${n}${on ? 'Down' : 'Up'}`);
      if (n === 1) this.fire(on);
      if (n === 1 && !on) this.click('MouseClick');
      if (n === 2 && !on) this.click('RightMouseClick');
    });
  }
  wheel(d: number, overGui = false) {
    this.g.guard(() => {
      const o = this.object('MouseWheel', 'Unknown', 'Change', this.x, this.y, new Vector3(0, 0, d));
      this.uis.fire('InputChanged', o, this.act(o, 'Change') || overGui);
      this.mouse_?.fire(d > 0 ? 'WheelForward' : 'WheelBackward');
    });
  }
  /** A finger on the world. */
  touch(id: number, what: 'down' | 'move' | 'up', x: number, y: number, overGui = false) {
    this.g.guard(() => {
      this.seen('Touch');
      let o = this.touches.get(id);
      if (what === 'down') {
        this.x = x;
        this.y = y;
        o = this.object('Touch', 'Unknown', 'Begin', x, y);
        this.touches.set(id, o);
        this.uis.fire('InputBegan', o, this.act(o, 'Begin') || overGui);
        this.uis.fire('TouchStarted', o, overGui);
      } else if (o) {
        const was = o.p.Position as Vector3;
        const at = new Vector3(x, y - this.g.inset, 0);
        o.p.Delta = at.sub(was);
        o.p.Position = at;
        o.p.UserInputState = enumItem('UserInputState', what === 'up' ? 'End' : 'Change');
        if (what === 'move') {
          this.uis.fire('InputChanged', o, this.act(o, 'Change') || overGui);
          this.uis.fire('TouchMoved', o, overGui);
        } else {
          this.touches.delete(id);
          this.uis.fire('InputEnded', o, this.act(o, 'End') || overGui);
          this.uis.fire('TouchEnded', o, overGui);
        }
        o.changed('Position');
      }
    });
  }
  /** A quick tap on the world: a click, for whoever wants one. */
  tap(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.g.guard(() => {
      this.mouse_?.fire('Move');
      this.uis.fire('TouchTap', LuaTable.from([new Vector2(x, y - this.g.inset)]), false);
      this.uis.fire('TouchTapInWorld', new Vector2(x, y - this.g.inset), false);
      this.mouse_?.fire('Button1Down');
      this.fire(true);
      this.click('MouseClick');
      this.mouse_?.fire('Button1Up');
      this.fire(false);
    });
  }

  // ---- buttons on screens ------------------------------------------------------------------------

  /** Something happened to a GUI object: enter, leave, down, up, click, move … */
  gui(i: Instance, what: 'enter' | 'leave' | 'down' | 'up' | 'click' | 'move' | 'right' | 'wheel', x: number, y: number, touch = false, d = 0) {
    this.x = x;
    this.y = y;
    this.g.guard(() => {
      if (i.destroyed) return;
      const [gx, gy] = [x, y - this.g.inset];
      const type = touch ? 'Touch' : what === 'right' ? 'MouseButton2' : what === 'down' || what === 'up' ? 'MouseButton1' : what === 'wheel' ? 'MouseWheel' : 'MouseMovement';
      const o = this.object(type, 'Unknown', what === 'down' || what === 'enter' ? 'Begin' : what === 'up' || what === 'leave' ? 'End' : 'Change', x, y, new Vector3(0, 0, d));
      const btn = i.isA('GuiButton');
      switch (what) {
        case 'enter':
          i.fire('MouseEnter', gx, gy);
          i.fire('InputBegan', o);
          break;
        case 'leave':
          i.fire('MouseLeave', gx, gy);
          i.fire('InputEnded', o);
          break;
        case 'move':
          i.fire('MouseMoved', gx, gy);
          i.fire('InputChanged', o);
          break;
        case 'wheel':
          i.fire(d > 0 ? 'MouseWheelForward' : 'MouseWheelBackward', gx, gy);
          i.fire('InputChanged', o);
          break;
        case 'down':
          i.fire('InputBegan', o);
          if (btn) i.fire('MouseButton1Down', gx, gy);
          break;
        case 'up':
          i.fire('InputEnded', o);
          if (btn) i.fire('MouseButton1Up', gx, gy);
          break;
        case 'right':
          if (btn) {
            i.fire('MouseButton2Down', gx, gy);
            i.fire('MouseButton2Up', gx, gy);
            i.fire('MouseButton2Click');
            i.fire('SecondaryActivated', o);
          }
          break;
        case 'click':
          if (touch) i.fire('TouchTap', LuaTable.from([new Vector2(gx, gy)]));
          if (btn && i.get('Interactable')) {
            i.fire('MouseButton1Click');
            i.fire('Activated', o, 1);
          }
      }
    });
  }
  /** Typing in a TextBox. */
  typed(i: Instance, text: string) {
    this.g.guard(() => !i.destroyed && i.set('Text', text));
  }
  focused(i: Instance) {
    if (this.focus === i) return;
    if (this.focus) this.unfocus(false);
    this.focus = i;
    this.g.guard(() => {
      if (i.get('ClearTextOnFocus') && i.get('TextEditable')) i.set('Text', '');
      i.fire('Focused');
      this.uis.fire('TextBoxFocused', i);
    });
  }
  unfocus(enter: boolean) {
    const i = this.focus;
    if (!i) return;
    this.focus = undefined;
    this.g.guard(() => {
      i.fire('FocusLost', enter, this.object('Keyboard', enter ? 'Return' : 'Unknown', 'End'));
      this.uis.fire('TextBoxFocusReleased', i);
    });
  }

  // ---- tools -------------------------------------------------------------------------------------

  tools(): Instance[] {
    // The one in hand keeps its place in the bar.
    const p = this.g.m.local;
    const all = [...(p.child('Backpack')?.children ?? []), ...((p.p.Character as Instance | undefined)?.children ?? [])].filter((t) => t.isA('Tool'));
    for (const t of all) (t.x ??= {}).slot ??= ++this.seq;
    return all.sort((a, b) => a.x.slot - b.x.slot);
  }
  held(): Instance | undefined {
    return (this.g.m.local.p.Character as Instance | undefined)?.children.find((t) => t.isA('Tool'));
  }
  pick(n: number) {
    if (this.off.has('Backpack')) return;
    const t = this.tools()[n];
    const h = (this.g.m.local.p.Character as Instance | undefined)?.childOf('Humanoid');
    if (!t || !h) return;
    if (this.held() === t) this.g.m.tools!.unequip(h);
    else this.g.m.tools!.equip(h, t);
  }
  release(t: Instance) {
    if (this.using === t) this.using = undefined;
  }
  private using: Instance | undefined;
  private fire(on: boolean) {
    const t = on ? this.held() : this.using;
    this.using = on ? t : undefined;
    if (t && !(on && t.get('ManualActivationOnly'))) use(t, on);
  }

  // ---- clicking on things -------------------------------------------------------------------------

  /** What's under the pointer. */
  under(ignore?: Instance, len = 10000) {
    const r = rayAt(this.g.m.camera, this.x, this.y) as Rec;
    const [o, d] = [r.f.Origin as Vector3, r.f.Direction as Vector3];
    const me = this.g.m.local.p.Character as Instance | undefined;
    const hit = this.g.m.world.space.ray(o, d.scale(len), (p) => !(ignore && (p === ignore || p.isUnder(ignore))) && !(me && p.isUnder(me)));
    return { hit, o, d, end: hit ? new Vector3(hit.x, hit.y, hit.z) : o.add(d.scale(len)) };
  }
  private detector(): Instance | undefined {
    if (!this.clicks.size) return undefined;
    const { hit } = this.under();
    for (let i: Instance | null | undefined = hit?.part; i && i !== this.g.workspace; i = i.parent) {
      const c = i.childOf('ClickDetector');
      if (!c) continue;
      const r = (this.g.m.local.p.Character as Instance | undefined)?.child('HumanoidRootPart');
      return r instanceof Part && r.cf.pos.sub(new Vector3(hit!.x, hit!.y, hit!.z)).mag <= (c.get('MaxActivationDistance') as number) ? c : undefined;
    }
    return undefined;
  }
  private click(what: string) {
    this.detector()?.fire(what, this.g.m.local);
  }
  watch(c: Instance, on: boolean) {
    if (on) this.clicks.add(c);
    else this.clicks.delete(c);
  }
  /** The pointer is over something that can be clicked. */
  get pointing() {
    return !!this.hover;
  }

  // ---- prompts ---------------------------------------------------------------------------------------

  hold(p: Instance) {
    if (this.holding || !this.offers.some((o) => o.prompt === p)) return;
    const s = this.g.service('ProximityPromptService');
    const me = this.g.m.local;
    this.holding = { prompt: p, from: this.g.sched.now, done: false };
    if ((p.get('HoldDuration') as number) > 0) {
      p.fire('PromptButtonHoldBegan', me);
      s.fire('PromptButtonHoldBegan', p, me);
    } else this.trigger();
  }
  letGo() {
    const h = this.holding;
    if (!h) return;
    this.holding = null;
    const s = this.g.service('ProximityPromptService');
    const me = this.g.m.local;
    if ((h.prompt.get('HoldDuration') as number) > 0) {
      h.prompt.fire('PromptButtonHoldEnded', me);
      s.fire('PromptButtonHoldEnded', h.prompt, me);
    }
    if (h.done) {
      h.prompt.fire('TriggerEnded', me);
      s.fire('PromptTriggerEnded', h.prompt, me);
    }
  }
  private trigger() {
    const h = this.holding!;
    h.done = true;
    h.prompt.fire('Triggered', this.g.m.local);
    this.g.service('ProximityPromptService').fire('PromptTriggered', h.prompt, this.g.m.local);
  }
  private look() {
    const g = this.g;
    const s = g.service('ProximityPromptService');
    const c = g.m.local.p.Character as Instance | undefined;
    const r = c?.child('HumanoidRootPart');
    const alive = r instanceof Part && ((c!.childOf('Humanoid')?.get('Health') as number) ?? 0) > 0;
    const near: { prompt: Instance; at: Vector3; d: number }[] = [];
    if (alive && s.get('Enabled')) {
      const eye = (g.m.camera.get('CFrame') as CFrame).pos;
      for (const p of this.prompts) {
        if (!p.get('Enabled')) continue;
        const at = spot(p);
        if (!at) continue;
        const d = r.cf.pos.sub(at).mag;
        if (d > (p.get('MaxActivationDistance') as number)) continue;
        if (p.get('RequiresLineOfSight')) {
          const own = p.parent;
          const hit = g.m.world.space.ray(eye, at.sub(eye), (q) => (q.p.Transparency as number ?? 0) < 0.9 && !q.isUnder(c!) && !(own && (q === own || q.isUnder(own) || own.isUnder(q) || q.isUnder(own.parent!))) && q.p.CanCollide !== false);
          if (hit) continue;
        }
        near.push({ prompt: p, at, d });
      }
    }
    near.sort((a, b) => a.d - b.d);
    // One for each key, the nearest first (unless they say to always show).
    const used = new Set<string>();
    const show = near.filter(({ prompt: p }) => {
      const ex = (p.get('Exclusivity') as EnumItem).name;
      const k = ex === 'OneGlobally' ? '*' : (p.get('KeyboardKeyCode') as EnumItem).name;
      if (ex !== 'AlwaysShow' && (used.has(k) || (ex === 'OneGlobally' && used.size))) return false;
      used.add(k);
      return true;
    });
    const was = this.offers;
    this.offers = show.map(({ prompt, at }) => ({ prompt, at, held: 0 }));
    for (const o of was) {
      if (this.offers.some((n) => n.prompt === o.prompt)) continue;
      if (this.holding?.prompt === o.prompt) this.letGo();
      o.prompt.fire('PromptHidden');
      s.fire('PromptHidden', o.prompt);
    }
    for (const o of this.offers) {
      if (was.some((n) => n.prompt === o.prompt)) continue;
      o.prompt.fire('PromptShown', enumItem('ProximityPromptInputType', g.opts.phone ? 'Touch' : 'Keyboard'));
      s.fire('PromptShown', o.prompt, enumItem('ProximityPromptInputType', g.opts.phone ? 'Touch' : 'Keyboard'));
    }
    const h = this.holding;
    if (h && !h.done) {
      const t = h.prompt.get('HoldDuration') as number;
      const o = this.offers.find((x) => x.prompt === h.prompt);
      const k = t > 0 ? (g.sched.now - h.from) / t : 1;
      if (o) o.held = Math.min(1, k);
      if (k >= 1) this.trigger();
    }
  }

  step() {
    this.delta = new Vector2(this.moved.x, this.moved.y);
    this.moved = { x: 0, y: 0 };
    if (this.prompts.size || this.offers.length) this.look();
    if (this.clicks.size && !this.g.opts.phone && this.g.frames % 3 === 0) {
      const c = this.detector();
      if (c !== this.hover) {
        this.hover?.fire('MouseHoverLeave', this.g.m.local);
        this.hover = c;
        c?.fire('MouseHoverEnter', this.g.m.local);
      }
    }
  }

  // ---- what scripts ask ------------------------------------------------------------------------------

  mouse(): Instance {
    if (!this.mouse_) this.mouse_ = this.g.make('PlayerMouse');
    return this.mouse_;
  }
  isDown(k: EnumItem) {
    return this.down.has(k.name);
  }
  pressed(k: EnumItem) {
    return this.buttons.has(k.name);
  }
  keysDown() {
    return [...this.down].map((k) => this.object('Keyboard', k));
  }
  getDelta() {
    return this.delta;
  }
  bind(name: string, fn: unknown, touch: boolean, keys: EnumItem[], at: number) {
    this.unbind(name);
    this.bound.push({ name, fn, owner: (this.g.vm.current?.owner as Owner | null) ?? null, keys, at, touch, seq: ++this.seq });
  }
  unbind(name: string) {
    this.bound = this.bound.filter((b) => b.name !== name);
  }
  /** A button ContextActionService put on a phone's screen. */
  press(name: string, on: boolean) {
    const b = this.bound.find((x) => x.name === name);
    if (b) this.g.guard(() => this.call(b, on ? 'Begin' : 'End', this.object('Touch', 'Unknown', on ? 'Begin' : 'End')));
  }
}
addModule((g) => {
  g.m.input = new Input(g);
  g.systems.push(g.m.input);
});

/** Where a prompt floats. */
function spot(p: Instance): Vector3 | undefined {
  const a = p.parent;
  if (a instanceof Part) return a.cf.pos;
  if (a?.isA('Attachment')) return worldOf(a).pos;
  if (a?.isA('Model')) return a.g.m.world.pivot(a).pos;
  return undefined;
}
const inWorld = (i: Instance, z: Instance) => z === i.g.workspace;
hooks('ProximityPrompt', { enter: (i, z) => inWorld(i, z) && i.g.m.input.prompts.add(i), leave: (i, z) => inWorld(i, z) && i.g.m.input.prompts.delete(i) });
hooks('ClickDetector', { enter: (i, z) => inWorld(i, z) && i.g.m.input.watch(i, true), leave: (i, z) => inWorld(i, z) && i.g.m.input.watch(i, false) });
methods('ProximityPrompt', { InputHoldBegin: (p) => (p.g.m.input.hold(p), []), InputHoldEnd: (p) => (p.g.m.input.letGo(), []) });

// ---- the mouse ----------------------------------------------------------------------------------------

const at = (m: Instance) => m.g.m.input.under(m.p.TargetFilter as Instance | undefined);
const faceOf = (n: Vector3) => (Math.abs(n.y) > 0.7 ? (n.y > 0 ? 'Top' : 'Bottom') : Math.abs(n.x) > Math.abs(n.z) ? (n.x > 0 ? 'Right' : 'Left') : n.z > 0 ? 'Back' : 'Front');
prop('Mouse', 'Hit', { get: (m) => { const a = at(m); return CFrame.lookAt(a.end, a.end.add(a.d)); } });
prop('Mouse', 'Origin', { get: (m) => { const a = at(m); return CFrame.lookAt(a.o, a.o.add(a.d)); } });
for (const n of ['Target', 'target']) prop('Mouse', n, { get: (m) => at(m).hit?.part });
prop('Mouse', 'TargetSurface', { get: (m) => { const h = at(m).hit; return enumItem('NormalId', h ? faceOf(h.part.cf.dirToObject(new Vector3(h.nx, h.ny, h.nz))) : 'Right'); } });
prop('Mouse', 'UnitRay', { get: (m) => rayAt(m.g.m.camera, m.g.m.input.x, m.g.m.input.y) });
prop('Mouse', 'X', { get: (m) => m.g.m.input.x });
prop('Mouse', 'Y', { get: (m) => m.g.m.input.y - m.g.inset });
prop('Mouse', 'ViewSizeX', { get: (m) => m.g.opts.size?.[0] ?? 1280 });
prop('Mouse', 'ViewSizeY', { get: (m) => (m.g.opts.size?.[1] ?? 720) - m.g.inset });

// ---- UserInputService ------------------------------------------------------------------------------------

const input = (i: Instance) => i.g.m.input;
const phone = (i: Instance) => !!i.g.opts.phone;
prop('UserInputService', 'TouchEnabled', { get: phone });
prop('UserInputService', 'KeyboardEnabled', { get: (i) => !phone(i) });
prop('UserInputService', 'MouseEnabled', { get: (i) => !phone(i) });
prop('UserInputService', 'GamepadEnabled', { get: () => false });
prop('UserInputService', 'VREnabled', { get: () => false });
prop('UserInputService', 'PreferredInput', { get: (i) => enumItem('PreferredInput', phone(i) ? 'Touch' : 'KeyboardAndMouse') });
prop('UserInputService', 'MouseIconEnabled', { def: true });
const key = (k: unknown, fn: string) => toEnum('KeyCode', k, fn);
methods('UserInputService', {
  IsKeyDown: (i, k) => input(i).isDown(key(k, 'IsKeyDown')),
  GetKeysPressed: (i) => LuaTable.from(input(i).keysDown()),
  IsMouseButtonPressed: (i, b) => input(i).pressed(toEnum('UserInputType', b, 'IsMouseButtonPressed')),
  GetMouseButtonsPressed: () => new LuaTable(),
  GetMouseLocation: (i) => new Vector2(input(i).x, input(i).y),
  GetMouseDelta: (i) => input(i).getDelta(),
  GetLastInputType: (i) => input(i).last,
  GetFocusedTextBox: (i) => input(i).focus,
  GetStringForKeyCode: (_i, k) => { const n = key(k, 'GetStringForKeyCode').name; return n.length === 1 ? n : ''; },
  GetGamepadConnected: () => false,
  GetConnectedGamepads: () => new LuaTable(),
  GetNavigationGamepads: () => new LuaTable(),
  GetGamepadState: () => new LuaTable(),
  IsGamepadButtonDown: () => false,
  GetPlatform: (i) => enumItem('Platform', phone(i) ? 'IOS' : 'Windows'),
});
methods('InputObject', { IsModifierKeyDown: () => false });

// ---- ContextActionService ----------------------------------------------------------------------------------

const keysOf = (a: unknown[]) => a.filter((k): k is EnumItem => k instanceof EnumItem);
const shown = (i: Instance, n: unknown) => input(i).bound.find((b) => b.name === n);
methods('ContextActionService', {
  BindAction: (i, n, f, touch, ...keys) => (input(i).bind(str(n, 1, 'BindAction'), func(f, 2, 'BindAction'), truthy(touch), keysOf(keys), 2000), []),
  BindActionAtPriority: (i, n, f, touch, at2, ...keys) => (input(i).bind(str(n, 1, 'BindActionAtPriority'), func(f, 2, 'BindActionAtPriority'), truthy(touch), keysOf(keys), at2 instanceof EnumItem ? at2.value : num(at2, 4, 'BindActionAtPriority')), []),
  UnbindAction: (i, n) => (input(i).unbind(str(n, 1, 'UnbindAction')), []),
  UnbindAllActions: (i) => ((input(i).bound = []), []),
  SetTitle: (i, n, t) => { const b = shown(i, n); if (b) b.title = str(t, 2, 'SetTitle'); return []; },
  SetImage: (i, n, t) => { const b = shown(i, n); if (b) b.image = str(t, 2, 'SetImage'); return []; },
  SetPosition: (i, n, p) => { const b = shown(i, n); if (b) b.pos = p; return []; },
  SetDescription: () => [],
  GetButton: () => undefined,
  GetBoundActionInfo: () => new LuaTable(),
  GetAllBoundActionInfo: () => new LuaTable(),
});

// ---- text boxes, menus and the bits of screen Roblox draws ----------------------------------------------------

methods('TextBox', {
  CaptureFocus: (i) => (i.g.m.screen.focus?.(i, true), i.g.m.input.focused(i), []),
  ReleaseFocus: (i, sent) => {
    if (i.g.m.input.focus !== i) return [];
    i.g.m.screen.focus?.(i, false);
    i.g.m.input.unfocus(truthy(sent));
    return [];
  },
  IsFocused: (i) => i.g.m.input.focus === i,
});
declare module './services' {
  interface Screen {
    focus?(i: Instance, on: boolean): void;
  }
}
methods('GuiService', {
  GetGuiInset: (i) => [new Vector2(0, i.g.inset), Vector2.zero],
  IsTenFootInterface: () => false,
  SendNotification: () => [],
});
prop('GuiService', 'ReducedMotionEnabled', { get: () => false });
const CORE = ['PlayerList', 'Health', 'Backpack', 'Chat', 'EmotesMenu', 'SelfView', 'Captures', 'AvatarSwitcher'];
methods('StarterGui', {
  SetCoreGuiEnabled: (i, t, on) => {
    const n = toEnum('CoreGuiType', t, 'SetCoreGuiEnabled').name;
    for (const c of n === 'All' ? CORE : [n]) on === true ? input(i).off.delete(c) : input(i).off.add(c);
    return [];
  },
  GetCoreGuiEnabled: (i, t) => !input(i).off.has(toEnum('CoreGuiType', t, 'GetCoreGuiEnabled').name),
  SetCore: (i, n, v) => {
    const k = str(n, 1, 'SetCore');
    if (k === 'SendNotification' && v instanceof LuaTable) {
      i.g.m.screen.toast?.(String(v.getStr('Title') ?? ''), String(v.getStr('Text') ?? ''), Number(v.getStr('Duration') ?? 5));
    } else if (k === 'ResetButtonCallback') i.x = { ...(i.x ?? {}), reset: { v, owner: i.g.vm.current?.owner ?? null } };
    else if (k === 'ChatMakeSystemMessage' && v instanceof LuaTable) i.g.m.screen.toast?.('Chat', String(v.getStr('Text') ?? ''), 5);
    return [];
  },
  GetCore: () => undefined,
});
void inst;
void LuaError;

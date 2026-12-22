// Roblox's services: RunService, TweenService, DataStoreService, Debris, CollectionService,
// HttpService, remotes, the shop, badges, and the small ones games ask for along the way.

import { func, num, optNum, str } from '@shared/luau/lualib';
import { Host, LuaError, LuaTable, type NativeFn, typeName } from '@shared/luau/value';
import { type Thread, truthy, Yield } from '@shared/luau/vm';
import { CFrame, Color3, EnumItem, enumItem, NumberRange, Rec, toEnum, UDim, UDim2, Vector2, Vector3 } from './datatypes';
import { addModule, type Game, type System } from './game';
import { inst, Instance, Part } from './instance';
import { events, hooks, methods, prop, type Prop } from './reflect';
import type { Owner, Signal } from './signal';

/** What Play's screen does for the runtime: messages, questions, sounds and bursts of particles. */
export interface Screen {
  toast?(title: string, text: string, seconds: number): void;
  /** A question with buttons; calls back with the button's number. */
  ask?(q: { title: string; text: string; yes: string; no: string }, done: (yes: boolean) => void): void;
  sound?(s: Instance, what: 'play' | 'pause' | 'stop' | 'resume'): void;
  emit?(e: Instance, n: number): void;
  clear?(e: Instance): void;
  boom?(at: Vector3, radius: number): void;
  /** Where a GUI object is on the screen: [x, y, w, h]. */
  layout?(i: Instance): [number, number, number, number] | undefined;
}

declare module './game' {
  interface Modules {
    screen: Screen;
    pages: (items: unknown[], size?: number) => Instance;
    tweens: Tweens;
  }
}

/** Come back to the script after a little while, like a call to Roblox's servers. */
export const later = (g: Game, sec: number, value: () => unknown[]) =>
  new Yield((th: Thread) => {
    const t = g.sched.after(sec, () => {
      let v: unknown[];
      try {
        v = value();
      } catch (e) {
        g.warn((e as Error).message);
        v = [];
      }
      g.sched.resume(th, v);
    });
    th.cancelWait = t.cancel;
  });

// ---- RunService ---------------------------------------------------------------------------------------

addModule((g) => {
  g.m.screen = {};
  const run = g.service('RunService');
  const steps: { name: string; at: number; fn: unknown; owner: Owner | null }[] = [];
  run.x = { steps };
  g.m.run = {
    before(dt) {
      let cam = false;
      const camera = () => {
        if (!cam) g.m.folks.camera(dt);
        cam = true;
      };
      for (const s of [...steps].sort((a, b) => a.at - b.at)) {
        if (s.at > 200) camera();
        if (s.owner?.dead) steps.splice(steps.indexOf(s), 1);
        else g.vm.run(g.vm.thread(s.fn, [dt], s.owner));
      }
      camera();
      run.fire('PreRender', dt);
      run.fire('RenderStepped', dt);
      run.fire('PreAnimation', dt);
      run.fire('Stepped', g.sched.now, dt);
      run.fire('PreSimulation', dt);
    },
    heartbeat(dt) {
      run.fire('PostSimulation', dt);
      run.fire('Heartbeat', dt);
    },
  };
});
methods('RunService', {
  IsServer: (i) => i.g.side === 'server',
  IsClient: (i) => i.g.side === 'client',
  IsStudio: () => false,
  IsRunning: () => true,
  IsRunMode: () => false,
  IsEdit: () => false,
  BindToRenderStep: (i, n, at, fn) => {
    if (i.g.side === 'server') throw new LuaError('RunService:BindToRenderStep() can only be called from a client');
    i.x.steps.push({ name: str(n, 1, 'BindToRenderStep'), at: at instanceof EnumItem ? at.value : num(at, 2, 'BindToRenderStep'), fn: func(fn, 3, 'BindToRenderStep'), owner: i.g.vm.current?.owner });
    return [];
  },
  UnbindFromRenderStep: (i, n) => {
    const l = i.x.steps as { name: string }[];
    for (let k = l.length - 1; k >= 0; k--) if (l[k].name === n) l.splice(k, 1);
    return [];
  },
});

// ---- TweenService ---------------------------------------------------------------------------------------

const B1 = 1.70158;
const bounce = (t: number): number => {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
};
/** Each style's "In" curve. */
const EASE: Record<string, (t: number) => number> = {
  Linear: (t) => t,
  Sine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  Quad: (t) => t * t,
  Cubic: (t) => t ** 3,
  Quart: (t) => t ** 4,
  Quint: (t) => t ** 5,
  Exponential: (t) => (t <= 0 ? 0 : 2 ** (10 * (t - 1))),
  Circular: (t) => 1 - Math.sqrt(Math.max(0, 1 - t * t)),
  Back: (t) => t * t * ((B1 + 1) * t - B1),
  Bounce: (t) => 1 - bounce(1 - t),
  Elastic: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : -(2 ** (10 * (t - 1))) * Math.sin(((t - 1 - 0.3 / 4) * 2 * Math.PI) / 0.3)),
};
export function ease(t: number, style: string, dir: string): number {
  const f = EASE[style] ?? EASE.Linear;
  if (dir === 'In') return f(t);
  if (dir === 'Out') return 1 - f(1 - t);
  return t < 0.5 ? f(t * 2) / 2 : 1 - f(2 - t * 2) / 2;
}

function mix(a: any, b: any, t: number): unknown {
  if (typeof a === 'number') return a + (b - a) * t;
  if (typeof a === 'boolean') return t >= 1 ? b : a;
  if (a instanceof Vector3) return new Vector3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  if (a instanceof CFrame) return a.lerp(b, t);
  if (a instanceof Color3) return a.lerp(b, t);
  if (a instanceof UDim2) return a.lerp(b, t);
  if (a instanceof UDim) return new UDim(a.s + (b.s - a.s) * t, a.o + (b.o - a.o) * t);
  if (a instanceof Vector2) return new Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  if (a instanceof NumberRange) return new NumberRange(a.min + (b.min - a.min) * t, a.max + (b.max - a.max) * t);
  return t >= 1 ? b : a;
}
const TWEENS = new Set(['n', 'b', 'v3', 'v2', 'cf', 'c3', 'u2', 'u1', 'nr']);

interface Track {
  tween: Instance | null;
  target: Instance;
  list: { p: Prop; from: unknown; to: unknown }[];
  time: number;
  style: string;
  dir: string;
  repeat: number;
  reverse: boolean;
  wait: number;
  at: number;
  back: boolean;
  done?: (state: string) => void;
}

export class Tweens implements System {
  private live = new Set<Track>();
  constructor(private g: Game) {}
  start_(t: Track) {
    // A new tween takes over the properties an older one was moving.
    for (const o of this.live) {
      if (o === t || o.target !== t.target) continue;
      o.list = o.list.filter((x) => !t.list.some((y) => y.p === x.p));
      if (!o.list.length) this.finish(o, 'Cancelled');
    }
    this.live.add(t);
  }
  drop(t: Track) {
    this.live.delete(t);
  }
  finish(t: Track, state: string) {
    this.live.delete(t);
    t.done?.(state);
  }
  step(dt: number) {
    for (const t of [...this.live]) {
      if (!this.live.has(t)) continue;
      if (t.target.destroyed) {
        this.finish(t, 'Cancelled');
        continue;
      }
      let left = dt;
      if (t.wait > 0) {
        t.wait -= left;
        if (t.wait > 0) continue;
        left = -t.wait;
        t.wait = 0;
      }
      t.at += left;
      let over = false;
      while (t.at >= t.time) {
        if (t.reverse && !t.back) {
          t.back = true;
          t.at -= t.time;
        } else if (t.repeat !== 0) {
          t.repeat--;
          t.back = false;
          t.at -= t.time;
        } else {
          over = true;
          break;
        }
        if (t.time <= 0) {
          over = true;
          break;
        }
      }
      const k = over ? (t.back ? 0 : 1) : ease(Math.min(1, t.back ? 1 - t.at / t.time : t.at / t.time), t.style, t.dir);
      for (const { p, from, to } of [...t.list]) t.target.write(p, k === 1 ? to : k === 0 ? from : mix(from, to, k));
      if (over) this.finish(t, 'Completed');
    }
  }
}
addModule((g) => {
  g.m.tweens = new Tweens(g);
  g.systems.push(g.m.tweens);
});
prop('TweenBase', 'PlaybackState', { get: (i) => enumItem('PlaybackState', i.x?.state ?? 'Begin') });
prop('Tween', 'TweenInfo', { get: (i) => i.x?.info });
prop('Tween', 'Instance', { get: (i) => i.x?.target });
const field = (r: Rec, k: string) => r.f[k] as any;
methods('TweenService', {
  Create: (s, target, info, goals) => {
    const t = inst(target, 1, 'Create');
    if (!(info instanceof Rec) || info.luaType !== 'TweenInfo') throw new LuaError(`Argument 2 missing or nil (TweenInfo expected, got ${typeName(info)})`);
    if (!(goals instanceof LuaTable)) throw new LuaError('Unable to cast value to Dictionary (argument #3 of Create)');
    const list: [Prop, unknown][] = [];
    for (let e = goals.next(undefined); e; e = goals.next(e[0])) {
      const [k, v] = e;
      const p = t.cls.prop(String(k));
      if (!p || p.readOnly) throw new LuaError(`TweenService:Create no property named '${String(k)}' for object '${t.name}'`);
      const now = t.read(p);
      if (!TWEENS.has(p.type)) throw new LuaError(`TweenService:Create property named '${p.name}' on object '${t.name}' is not a data type that can be tweened`);
      if (typeName(now) !== typeName(v)) throw new LuaError(`TweenService:Create property named '${p.name}' cannot be tweened due to type mismatch (property is a '${typeName(now)}', but given type is '${typeName(v)}')`);
      list.push([p, v]);
    }
    const tw = s.g.make('Tween');
    tw.x = { target: t, info, goals: list, state: 'Begin' };
    return tw;
  },
  GetValue: (_s, a, style, dir) => ease(Math.max(0, Math.min(1, num(a, 1, 'GetValue'))), toEnum('EasingStyle', style, 'GetValue').name, toEnum('EasingDirection', dir, 'GetValue').name),
  SmoothDamp: (_s, now, to, v, time, _max, dt) => {
    const w = 2 / Math.max(1e-4, num(time, 4, 'SmoothDamp'));
    const h = optNum(dt, 1 / 60, 6, 'SmoothDamp');
    const e = Math.exp(-w * h);
    const one = (a: number, b: number, vel: number): [number, number] => {
      const d = a - b;
      const k = (vel + w * d) * h;
      return [b + (d + k) * e, (vel - w * k) * e];
    };
    if (typeof now === 'number') return one(now, to as number, v as number);
    if (now instanceof Vector3) {
      const [b, vel] = [to as Vector3, v as Vector3];
      const [x, y, z] = [one(now.x, b.x, vel.x), one(now.y, b.y, vel.y), one(now.z, b.z, vel.z)];
      return [new Vector3(x[0], y[0], z[0]), new Vector3(x[1], y[1], z[1])];
    }
    return [to, v];
  },
});
events('TweenBase', 'Completed');
methods('TweenBase', {
  Play: (tw) => {
    const x = tw.x;
    if (x.state === 'Playing' || x.state === 'Delayed') return [];
    const ts = tw.g.m.tweens;
    if (x.state === 'Paused' && x.track) {
      x.state = 'Playing';
      ts.start_(x.track);
      return [];
    }
    const i = x.info as Rec;
    const track: Track = {
      tween: tw, target: x.target,
      list: (x.goals as [Prop, unknown][]).map(([p, to]) => ({ p, from: x.target.read(p), to })),
      time: field(i, 'Time'), style: field(i, 'EasingStyle').name, dir: field(i, 'EasingDirection').name,
      repeat: field(i, 'RepeatCount') < 0 ? Infinity : field(i, 'RepeatCount'), reverse: field(i, 'Reverses'), wait: field(i, 'DelayTime'), at: 0, back: false,
      done: (state) => {
        x.state = state;
        x.track = undefined;
        tw.fire('Completed', enumItem('PlaybackState', state));
      },
    };
    x.track = track;
    x.state = 'Playing';
    ts.start_(track);
    return [];
  },
  Pause: (tw) => {
    if (tw.x.track) tw.g.m.tweens.drop(tw.x.track);
    if (tw.x.state === 'Playing') tw.x.state = 'Paused';
    return [];
  },
  Cancel: (tw) => {
    if (tw.x.track) tw.g.m.tweens.finish(tw.x.track, 'Cancelled');
    return [];
  },
});
/** GuiObject:TweenPosition and friends. */
export function tweenGui(i: Instance, goals: Record<string, unknown>, dir: unknown, style: unknown, time: unknown, override: unknown, done: unknown): boolean {
  if (i.x?.sliding && !truthy(override)) return false;
  (i.x ??= {}).sliding = true;
  const g = i.g;
  const owner = g.vm.current?.owner ?? null;
  g.m.tweens.start_({
    tween: null, target: i, list: Object.entries(goals).map(([k, to]) => ({ p: i.cls.prop(k)!, from: i.get(k), to })), time: optNum(time, 1, 4, 'Tween'),
    style: style === undefined ? 'Quad' : toEnum('EasingStyle', style, 'Tween').name, dir: dir === undefined ? 'Out' : toEnum('EasingDirection', dir, 'Tween').name,
    repeat: 0, reverse: false, wait: 0, at: 0, back: false,
    done: (state) => {
      i.x.sliding = false;
      if (done !== undefined) g.vm.run(g.vm.thread(done, [enumItem('TweenStatus', state === 'Completed' ? 'Completed' : 'Canceled')], owner));
    },
  });
  return true;
}

// ---- Debris, CollectionService -------------------------------------------------------------------------------

methods('Debris', {
  AddItem: (s, i, t) => {
    if (i === undefined) return [];
    const x = inst(i, 1, 'AddItem');
    s.g.sched.after(optNum(t, 10, 2, 'AddItem'), () => !x.destroyed && x.destroy());
    return [];
  },
});
methods('CollectionService', {
  GetTagged: (s, t) => LuaTable.from([...(s.g.tagged.get(str(t, 1, 'GetTagged')) ?? [])]),
  GetInstanceAddedSignal: (s, t) => s.g.tagSignal(`+${str(t, 1, 'GetInstanceAddedSignal')}`),
  GetInstanceRemovedSignal: (s, t) => s.g.tagSignal(`-${str(t, 1, 'GetInstanceRemovedSignal')}`),
  AddTag: (s, i, t) => (s.g.tag(inst(i, 1, 'AddTag'), str(t, 2, 'AddTag'), true), []),
  RemoveTag: (s, i, t) => (s.g.tag(inst(i, 1, 'RemoveTag'), str(t, 2, 'RemoveTag'), false), []),
  HasTag: (_s, i, t) => !!inst(i, 1, 'HasTag').tags?.has(str(t, 2, 'HasTag')),
  GetTags: (_s, i) => LuaTable.from([...(inst(i, 1, 'GetTags').tags ?? [])]),
  GetAllTags: (s) => LuaTable.from([...s.g.tagged].filter(([, v]) => v.size).map(([k]) => k)),
});

// ---- remotes ---------------------------------------------------------------------------------------------------

/** What arrives on the other side: tables are copies, functions don't make it. */
function ship(v: unknown, seen = new Map<LuaTable, LuaTable>()): unknown {
  if (v instanceof LuaTable) {
    const hit = seen.get(v);
    if (hit) return hit;
    const out = new LuaTable();
    seen.set(v, out);
    const list = v.arr.length > 0;
    for (let e = v.next(undefined); e; e = v.next(e[0])) {
      const [k, x] = e;
      if (list && typeof k === 'string') continue; // mixed tables lose their named part, like in Roblox
      const y = ship(x, seen);
      if (y !== undefined) out.set(typeof k === 'object' && !(k instanceof Instance) ? String(k) : k, y);
    }
    return out;
  }
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v instanceof Instance) return v.zone ? v : undefined;
  return v instanceof Host && !('luaCall' in v) && v.luaType !== 'thread' ? v : undefined;
}
const shipAll = (a: unknown[]) => a.map((v) => ship(v));

addModule((g) => {
  const queue = new Map<Signal, unknown[][]>();
  g.m.remotes = {
    heard: (_i, s, name) => {
      if (name === 'OnServerEvent' && g.vm.current && g.side === 'client') throw new LuaError('OnServerEvent can only be used on the server');
      if (name === 'OnClientEvent' && g.vm.current && g.side === 'server') throw new LuaError('OnClientEvent can only be used on the client');
      const q = queue.get(s);
      if (!q) return;
      queue.delete(s);
      g.sched.defer(() => {
        for (const a of q) s.fire(...a);
      });
    },
    send: (i: Instance, name: string, args: unknown[]) => {
      const s = i.signal(name);
      // Messages wait until someone listens (Roblox keeps up to 256).
      if (!s.heard) {
        const q = queue.get(s) ?? [];
        if (q.length < 256) q.push(args);
        queue.set(s, q);
      } else g.sched.defer(() => s.fire(...args));
    },
  } as Game['m']['remotes'];
});
const send = (i: Instance, name: string, args: unknown[]) => (i.g.m.remotes as unknown as { send(i: Instance, n: string, a: unknown[]): void }).send(i, name, args);
const only = (i: Instance, side: 'server' | 'client', fn: string) => {
  if (i.g.side !== side) throw new LuaError(`${fn} can only be called from the ${side}`);
};
const isPlayer = (p: unknown, fn: string) => {
  if (!(p instanceof Instance) || !p.isA('Player')) throw new LuaError(p === undefined ? `Argument 1 missing or nil` : `${fn}: player argument must be a Player object`);
  return p;
};
for (const c of ['RemoteEvent', 'UnreliableRemoteEvent']) {
  events(c, 'OnServerEvent OnClientEvent');
  methods(c, {
    FireServer: (r, ...a) => (only(r, 'client', 'FireServer'), send(r, 'OnServerEvent', [r.g.m.local, ...shipAll(a)]), []),
    FireClient: (r, p, ...a) => (only(r, 'server', 'FireClient'), isPlayer(p, 'FireClient'), send(r, 'OnClientEvent', shipAll(a)), []),
    FireAllClients: (r, ...a) => (only(r, 'server', 'FireAllClients'), send(r, 'OnClientEvent', shipAll(a)), []),
  });
}
/** Call the function set on a RemoteFunction or BindableFunction and wait for what it returns. */
function invoke(i: Instance, name: string, args: unknown[], back: (v: unknown[]) => unknown[]): Yield {
  const g = i.g;
  return new Yield((th) => {
    const go = () => {
      const c = i.x?.calls?.[name] as { fn: unknown; owner: Owner | null } | undefined;
      if (!c) {
        // Not set yet: wait for it.
        ((i.x ??= {}).waiting ??= []).push(go);
        i.x.onCall = () => {
          const w = i.x.waiting as (() => void)[];
          i.x.waiting = [];
          for (const f of w) g.sched.defer(f);
        };
        return;
      }
      const t = g.vm.thread(c.fn, args, c.owner);
      t.onDone = (ok, v) => g.sched.defer(() => g.sched.resume(th, ok ? back(v) : []));
      g.vm.run(t);
    };
    g.sched.defer(go);
  });
}
methods('RemoteFunction', {
  InvokeServer: (r, ...a) => (only(r, 'client', 'InvokeServer'), invoke(r, 'OnServerInvoke', [r.g.m.local, ...shipAll(a)], shipAll)),
  InvokeClient: (r, p, ...a) => (only(r, 'server', 'InvokeClient'), isPlayer(p, 'InvokeClient'), invoke(r, 'OnClientInvoke', shipAll(a), shipAll)),
});
events('BindableEvent', 'Event');
methods('BindableEvent', { Fire: (b, ...a) => (b.fire('Event', ...shipAll(a)), []) });
methods('BindableFunction', { Invoke: (b, ...a) => invoke(b, 'OnInvoke', a, (v) => v) });

// ---- JSON and HttpService ---------------------------------------------------------------------------------------

export function toJson(v: unknown, what = 'JSONEncode', depth = 0): unknown {
  if (depth > 60) throw new LuaError(`${what}: tables cannot be cyclic`);
  if (v instanceof LuaTable) {
    if (v.arr.length) return v.arr.map((x) => toJson(x, what, depth + 1) ?? null);
    const out: Record<string, unknown> = {};
    let any = false;
    for (let e = v.next(undefined); e; e = v.next(e[0])) {
      any = true;
      out[String(e[0])] = toJson(e[1], what, depth + 1) ?? null;
    }
    return any ? out : [];
  }
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v === undefined || typeof v === 'string' || typeof v === 'boolean') return v;
  if (what === 'JSONEncode') return null;
  throw new LuaError(`Cannot store ${typeName(v)} in data store. Data stores can only accept valid UTF-8 characters.`);
}
export function fromJson(v: unknown): unknown {
  if (Array.isArray(v)) return LuaTable.from(v.map(fromJson).map((x) => x));
  if (v && typeof v === 'object') return LuaTable.record(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromJson(x)]).filter(([, x]) => x !== undefined)));
  return v ?? undefined;
}
const offline: NativeFn = () => {
  throw new LuaError('Http requests are not enabled. Enable via game settings');
};
methods('HttpService', {
  JSONEncode: (_s, v) => JSON.stringify(toJson(v)),
  JSONDecode: (_s, t) => {
    try {
      return fromJson(JSON.parse(str(t, 1, 'JSONDecode')));
    } catch (e) {
      if (e instanceof LuaError) throw e;
      throw new LuaError("Can't parse JSON");
    }
  },
  GenerateGUID: (_s, wrap) => {
    const id = 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)).toUpperCase();
    return wrap === false ? id : `{${id}}`;
  },
  UrlEncode: (_s, t) => encodeURIComponent(str(t, 1, 'UrlEncode')),
  GetAsync: offline,
  PostAsync: offline,
  RequestAsync: offline,
});

// ---- DataStoreService --------------------------------------------------------------------------------------------

addModule((g) => {
  let all: Record<string, unknown> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (all) g.opts.store?.save(all);
  };
  const db = () => (all ??= { ...(g.opts.store?.load() ?? {}) });
  g.service('DataStoreService').x = {
    get: (k: string) => db()[k],
    set: (k: string, v: unknown) => {
      if (v === undefined) delete db()[k];
      else db()[k] = v;
      timer ??= setTimeout(flush, 800);
    },
    keys: (p: string) => Object.keys(db()).filter((k) => k.startsWith(p)),
  };
  g.last.push(flush);

  g.m.pages = (items, size = 50) => {
    const p = g.make('DataStorePages');
    p.x = { items, size: Math.max(1, size), at: 0 };
    return p;
  };
});
prop('Pages', 'IsFinished', { get: (p) => (p.x.at + 1) * p.x.size >= p.x.items.length });
methods('Pages', {
  GetCurrentPage: (p) => LuaTable.from(p.x.items.slice(p.x.at * p.x.size, (p.x.at + 1) * p.x.size)),
  AdvanceToNextPageAsync: (p) => {
    if (p.get('IsFinished')) throw new LuaError('No pages to advance to');
    p.x.at++;
    return [];
  },
});
const NET = 0.04;
interface Db {
  get(k: string): unknown;
  set(k: string, v: unknown): void;
  keys(p: string): string[];
}
const db = (i: Instance) => i.g.service('DataStoreService').x as Db;
const keyOf = (s: Instance, k: unknown, fn: string) => {
  const n = str(k, 1, fn);
  if (!n) throw new LuaError("Key name can't be empty.");
  if (n.length > 50) throw new LuaError('Key name exceeds the 50 character limit.');
  return `${s.x.id}/${n}`;
};
const open = (cls: string) => (s: Instance, n: unknown, scope?: unknown) => {
  const d = s.g.make(cls);
  d.name = str(n, 1, 'GetDataStore');
  if (!d.name) throw new LuaError("DataStore name can't be empty.");
  d.x = { id: `${cls === 'OrderedDataStore' ? 'o' : 'd'}/${d.name}/${scope === undefined ? 'global' : String(scope)}` };
  return d;
};
methods('DataStoreService', {
  GetDataStore: open('DataStore'),
  GetOrderedDataStore: open('OrderedDataStore'),
  GetGlobalDataStore: (s) => open('DataStore')(s, 'GLOBAL'),
  GetRequestBudgetForRequestType: () => 100,
  SetRateLimitForRequestType: () => [],
});
const info = (g: Game) => {
  const i = g.make('DataStoreKeyInfo');
  i.x = { meta: new LuaTable() };
  return i;
};
prop('DataStoreKeyInfo', 'Version', { get: () => '1' });
methods('DataStoreKeyInfo', { GetUserIds: () => new LuaTable(), GetMetadata: () => new LuaTable() });
const whole = (s: Instance, v: unknown) => {
  if (s.cls.name === 'OrderedDataStore' && !(typeof v === 'number' && Number.isInteger(v))) throw new LuaError(`value is not allowed in ordered data stores (it must be a whole number, got ${typeof v === 'number' ? String(v) : typeName(v)})`);
};
const reply = (s: Instance, f: () => unknown[]) => later(s.g, NET, f);
methods('GlobalDataStore', {
  GetAsync: (s, k) => {
    const id = keyOf(s, k, 'GetAsync');
    return reply(s, () => {
      const v = fromJson(db(s).get(id));
      return [v, v === undefined ? undefined : info(s.g)];
    });
  },
  SetAsync: (s, k, v) => {
    const id = keyOf(s, k, 'SetAsync');
    whole(s, v);
    if (v === undefined) throw new LuaError('Argument 2 missing or nil');
    const j = toJson(v, 'SetAsync');
    db(s).set(id, j);
    return reply(s, () => ['1']);
  },
  UpdateAsync: (s, k, f) => {
    const id = keyOf(s, k, 'UpdateAsync');
    const r = s.g.vm.call(func(f, 2, 'UpdateAsync'), fromJson(db(s).get(id)), info(s.g));
    if (r[0] === undefined) return reply(s, () => [undefined]);
    whole(s, r[0]);
    const j = toJson(r[0], 'UpdateAsync');
    db(s).set(id, j);
    return reply(s, () => [fromJson(j), info(s.g)]);
  },
  IncrementAsync: (s, k, d) => {
    const id = keyOf(s, k, 'IncrementAsync');
    const by = Math.trunc(optNum(d, 1, 2, 'IncrementAsync'));
    const old = db(s).get(id) ?? 0;
    if (typeof old !== 'number') throw new LuaError('IncrementAsync: the saved value is not a number');
    db(s).set(id, old + by);
    return reply(s, () => [old + by, info(s.g)]);
  },
  RemoveAsync: (s, k) => {
    const id = keyOf(s, k, 'RemoveAsync');
    const old = fromJson(db(s).get(id));
    db(s).set(id, undefined);
    return reply(s, () => [old]);
  },
});
methods('DataStore', {
  ListKeysAsync: (s, prefix) => {
    const from = `${s.x.id}/`;
    const list = db(s).keys(from + (prefix === undefined ? '' : String(prefix))).map((k) => {
      const i = s.g.make('Folder');
      i.x = { key: k.slice(from.length) };
      i.name = k.slice(from.length);
      return LuaTable.record({ KeyName: k.slice(from.length) });
    });
    return reply(s, () => [s.g.m.pages(list)]);
  },
});
methods('OrderedDataStore', {
  GetSortedAsync: (s, up, size, lo, hi) => {
    const from = `${s.x.id}/`;
    let list = db(s).keys(from).map((k) => [k.slice(from.length), db(s).get(k) as number] as const);
    if (lo !== undefined) list = list.filter(([, v]) => v >= num(lo, 3, 'GetSortedAsync'));
    if (hi !== undefined) list = list.filter(([, v]) => v <= num(hi, 4, 'GetSortedAsync'));
    list.sort((a, b) => (truthy(up) ? a[1] - b[1] : b[1] - a[1]));
    return reply(s, () => [s.g.m.pages(list.map(([key, value]) => LuaTable.record({ key, value })), num(size, 2, 'GetSortedAsync'))]);
  },
});
{
  // MemoryStoreService: gone when the game stops, like a real one that expired.
  const map = (kind: string) => (s: Instance, n: unknown) => {
    const all = (s.x ??= { maps: new Map() }).maps as Map<string, LuaTable>;
    const id = `${kind}/${String(n)}`;
    if (!all.has(id)) all.set(id, LuaTable.record({}));
    const t = all.get(id)!;
    if (t.getStr('GetAsync')) return t;
    const data = new Map<unknown, unknown>();
    const api: Record<string, NativeFn> = {
      GetAsync: (_m, k) => data.get(k),
      SetAsync: (_m, k, v) => (data.set(k, ship(v)), true),
      UpdateAsync: (_m, k, f) => {
        const v = s.g.vm.call1(f, data.get(k));
        if (v !== undefined) data.set(k, ship(v));
        return v;
      },
      RemoveAsync: (_m, k) => (data.delete(k), []),
      GetRangeAsync: (_m, dir, n2) => {
        const l = [...data].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)).map(([key, value]) => LuaTable.record({ key, value }));
        if (dir instanceof EnumItem && dir.name === 'Descending') l.reverse();
        return LuaTable.from(l.slice(0, optNum(n2, 100, 2, 'GetRangeAsync')));
      },
      AddAsync: (_m, v) => (data.set(data.size + 1, ship(v)), []),
    };
    for (const [k, f] of Object.entries(api)) t.set(k, f);
    return t;
  };
  methods('MemoryStoreService', { GetSortedMap: map('sorted'), GetHashMap: map('hash'), GetQueue: map('queue') });
}

// ---- shop, badges, groups ---------------------------------------------------------------------------------------------

prop('DataModel', 'PlaceId', { get: () => 0 });
prop('DataModel', 'GameId', { get: () => 0 });
prop('DataModel', 'JobId', { get: () => '' });
prop('DataModel', 'PlaceVersion', { get: () => 1 });
prop('DataModel', 'CreatorId', { get: (i) => i.g.opts.player.userId });
prop('DataModel', 'Workspace', { get: (i) => i.g.workspace });
prop('DataModel', 'workspace', { get: (i) => i.g.workspace });
prop('DataModel', 'lighting', { get: (i) => i.g.service('Lighting') });
const getService = (i: Instance, n: unknown) => i.g.service(str(n, 1, 'GetService'));
methods('ServiceProvider', {
  GetService: getService,
  getService,
  service: getService,
  FindService: (i, n) => {
    try {
      return i.g.service(str(n, 1, 'FindService'));
    } catch {
      return undefined;
    }
  },
});
events('ServiceProvider', 'Close ServiceAdded ServiceRemoving');
methods('DataModel', {
  BindToClose: (i, f) => (i.g.closers.push(func(f, 1, 'BindToClose')), []),
  IsLoaded: () => true,
  GetMessage: () => '',
});

function buy(i: Instance, kind: 'product' | 'pass' | 'asset', id: unknown, done: (yes: boolean) => void) {
  const g = i.g;
  const n = num(id, 2, 'Prompt');
  const ask = g.m.screen.ask;
  if (!ask) return done(true);
  ask({ title: kind === 'pass' ? 'Buy game pass?' : 'Buy item?', text: `This is a test: nothing is charged. In Roblox this opens the real Robux purchase (${kind === 'pass' ? 'pass' : 'product'} ${n}).`, yes: 'Buy (test)', no: 'Cancel' }, (yes) => g.guard(() => done(yes)));
}
const owned = (i: Instance) => ((i.x ??= {}).passes ??= new Set<number>()) as Set<number>;
const product = (_i: Instance, id: unknown) =>
  LuaTable.record({ Name: `Product ${String(id)}`, Description: '', PriceInRobux: 100, AssetId: id, ProductId: id, IsForSale: true, IconImageAssetId: 0, Creator: LuaTable.record({ Name: 'You', Id: 0, CreatorType: 'User' }) });
methods('MarketplaceService', {
  UserOwnsGamePassAsync: (i, _u, id) => owned(i).has(num(id, 2, 'UserOwnsGamePassAsync')),
  PlayerOwnsAsset: () => false,
  PlayerOwnsAssetAsync: () => false,
  PlayerOwnsBundle: () => false,
  GetProductInfo: product,
  GetProductInfoAsync: product,
  GetDeveloperProductsAsync: (i) => i.g.m.pages([]),
  PromptGamePassPurchase: (i, p, id) => {
    buy(i, 'pass', id, (yes) => {
      if (yes) owned(i).add(Number(id));
      i.fire('PromptGamePassPurchaseFinished', p, id, yes);
    });
    return [];
  },
  PromptProductPurchase: (i, p, id) => {
    const g = i.g;
    buy(i, 'product', id, (yes) => {
      const finish = () => {
        i.fire('PromptProductPurchaseFinished', (p as Instance).get('UserId'), id, yes);
        i.fire('PromptPurchaseFinished', p, id, yes);
      };
      const cb = i.x?.calls?.ProcessReceipt as { fn: unknown; owner: Owner | null } | undefined;
      if (!yes || !cb) {
        if (yes) g.hint('receipt', 'A product was bought, but no script sets MarketplaceService.ProcessReceipt, so nothing was handed out.');
        return finish();
      }
      const r = LuaTable.record({ PlayerId: (p as Instance).get('UserId'), ProductId: id, PurchaseId: `test-${Date.now()}`, CurrencySpent: 100, CurrencyType: enumItem('CurrencyType', 'Robux'), PlaceIdWherePurchased: 0 });
      const t = g.vm.thread(cb.fn, [r], cb.owner);
      t.onDone = (ok, v) => {
        if (ok && !(v[0] instanceof EnumItem)) g.warn('ProcessReceipt should return Enum.ProductPurchaseDecision.PurchaseGranted');
      };
      g.vm.run(t);
      finish();
    });
    return [];
  },
  PromptPurchase: (i, p, id) => {
    buy(i, 'asset', id, (yes) => i.fire('PromptPurchaseFinished', p, id, yes));
    return [];
  },
  PromptPremiumPurchase: (i, p) => (i.fire('PromptPremiumPurchaseFinished', p), []),
});
methods('BadgeService', {
  AwardBadge: (i, _u, id) => {
    const s = ((i.x ??= {}).got ??= new Set()) as Set<unknown>;
    if (!s.has(id)) i.g.m.screen.toast?.('Badge awarded!', `Badge ${String(id)} (a test: real badges need a published game)`, 5);
    s.add(id);
    return true;
  },
  AwardBadgeAsync: (i, _u, id) => {
    i.g.m.screen.toast?.('Badge awarded!', `Badge ${String(id)} (a test: real badges need a published game)`, 5);
    return true;
  },
  UserHasBadgeAsync: (i, _u, id) => !!(i.x?.got as Set<unknown> | undefined)?.has(id),
  GetBadgeInfoAsync: (_i, id) => LuaTable.record({ Name: `Badge ${String(id)}`, Description: '', IconImageId: 0, IsEnabled: true }),
});
methods('GroupService', { GetGroupsAsync: () => new LuaTable(), GetGroupInfoAsync: (_i, id) => LuaTable.record({ Id: id, Name: `Group ${String(id)}`, Description: '', MemberCount: 0 }) });
const teleport = (i: Instance) => {
  i.g.hint('teleport', 'Teleporting to another place only works in Roblox.');
  i.g.m.screen.toast?.('Teleport', 'Teleporting to another place only works in Roblox.', 4);
  return [];
};
methods('TeleportService', { Teleport: teleport, TeleportAsync: teleport, TeleportToPlaceInstance: teleport, TeleportToPrivateServer: teleport, TeleportPartyAsync: teleport, ReserveServer: () => ['test', 'test'], GetLocalPlayerTeleportData: () => undefined, SetTeleportGui: () => [] });
methods('PolicyService', { GetPolicyInfoForPlayerAsync: () => LuaTable.record({ ArePaidRandomItemsRestricted: false, IsPaidItemTradingAllowed: true, AllowedExternalLinkReferences: new LuaTable(), IsSubjectToChinaPolicies: false, AreAdsAllowed: true }) });
methods('SocialService', { CanSendGameInviteAsync: () => false, PromptGameInvite: () => [] });
methods('LocalizationService', { GetCountryRegionForPlayerAsync: () => 'US' });
prop('LocalizationService', 'RobloxLocaleId', { get: () => 'en-us' });
methods('VoiceChatService', { IsVoiceEnabledForUserIdAsync: () => false });

// ---- text and chat --------------------------------------------------------------------------------------------------------

methods('TextService', {
  FilterStringAsync: (i, t) => {
    const r = i.g.make('TextFilterResult');
    r.x = { text: str(t, 1, 'FilterStringAsync') };
    return r;
  },
  FilterAndTranslateStringAsync: (i, t) => {
    const r = i.g.make('TextFilterResult');
    r.x = { text: String(t) };
    return r;
  },
  GetTextSize: (_i, t, size, _f, box) => measure(str(t, 1, 'GetTextSize'), num(size, 2, 'GetTextSize'), box instanceof Vector2 ? box.x : Infinity),
  GetTextBoundsAsync: () => new Vector2(100, 20),
});
const filtered = (r: Instance) => r.x.text as string;
methods('TextFilterResult', { GetNonChatStringForBroadcastAsync: filtered, GetNonChatStringForUserAsync: filtered, GetChatForUserAsync: filtered });
/** A good guess at how big text is, without a screen. */
export function measure(t: string, size: number, wide: number): Vector2 {
  const lines = t.split('\n').map((l) => l.length * size * 0.5);
  const rows = lines.reduce((s, w) => s + Math.max(1, Math.ceil(w / wide)), 0);
  return new Vector2(Math.ceil(Math.min(wide, Math.max(...lines))), Math.ceil(rows * size * 1.15));
}
addModule((g) => {
  const chat = g.service('TextChatService');
  const f = g.create('Folder', {}, chat, 'TextChannels');
  for (const n of ['RBXGeneral', 'RBXSystem']) g.create('TextChannel', {}, f, n);
});
const system = (i: Instance, t: unknown) => {
  i.g.m.screen.toast?.('Chat', String(t).replace(/<[^>]*>/g, ''), 5);
  return i.g.make('TextChatMessage');
};
methods('TextChannel', { SendAsync: system, DisplaySystemMessage: system, SetDirectChatRequester: () => [], AddUserAsync: () => [undefined, false] });
methods('Chat', { Chat: (i, _p, t) => (system(i, t), []), FilterStringAsync: (_i, t) => t, FilterStringForBroadcast: (_i, t) => t, CanUserChatAsync: () => true });
methods('LogService', { GetLogHistory: () => new LuaTable() });
methods('ContentProvider', {
  PreloadAsync: (i, l, f) => {
    if (f !== undefined) for (const x of (l as LuaTable).arr) i.g.vm.run(i.g.vm.thread(f, [x instanceof Instance ? x.name : x, enumItem('AssetFetchStatus', 'Success')]));
    return later(i.g, 0.05, () => []);
  },
});
methods('ReplicatedFirst', { RemoveDefaultLoadingScreen: () => [], IsDefaultLoadingGuiRemoved: () => true });
methods('MessagingService', {
  PublishAsync: (i, t, m) => {
    for (const s of ((i.x ??= {}).subs ??= []) as { t: string; f: unknown; o: Owner | null }[]) if (s.t === t) i.g.vm.run(i.g.vm.thread(s.f, [LuaTable.record({ Data: ship(m), Sent: Date.now() / 1000 })], s.o));
    return [];
  },
  SubscribeAsync: (i, t, f) => {
    const subs = ((i.x ??= {}).subs ??= []) as unknown[];
    const s = { t, f, o: i.g.vm.current?.owner ?? null };
    subs.push(s);
    return LuaTable.record({ Disconnect: () => (subs.splice(subs.indexOf(s), 1), []) });
  },
});
methods('InsertService', { LoadAsset: () => { throw new LuaError("InsertService:LoadAsset() can't load Roblox assets in Zest's Play (it can in Roblox)"); } });
methods('MaterialService', { GetMaterialVariant: () => undefined });

// ---- Lighting and sound -------------------------------------------------------------------------------------------------------

prop('Lighting', 'ClockTime', { def: 14, after: (i) => (i.g.dirty(i, 'TimeOfDay'), i.fire('LightingChanged', false)) });
prop('Lighting', 'TimeOfDay', {
  get: (i) => {
    const s = Math.round((i.get('ClockTime') as number) * 3600);
    return [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
  },
  set: (i, v: string) => {
    const [h, m, s] = v.split(':').map(Number);
    i.set('ClockTime', ((h || 0) + (m || 0) / 60 + (s || 0) / 3600) % 24);
  },
});
prop('Lighting', 'Technology', { type: 'eTechnology' });
methods('Lighting', {
  GetMinutesAfterMidnight: (i) => (i.get('ClockTime') as number) * 60,
  SetMinutesAfterMidnight: (i, m) => (i.set('ClockTime', (((num(m, 1, 'SetMinutesAfterMidnight') / 60) % 24) + 24) % 24), []),
  GetSunDirection: (i) => {
    const a = (((i.get('ClockTime') as number) - 6) / 12) * Math.PI;
    return new Vector3(Math.cos(a), Math.sin(a), 0.3).unit();
  },
});
const sound = (what: 'play' | 'pause' | 'stop' | 'resume', event: string, on: boolean) => (s: Instance) => {
  s.p.Playing = on;
  (s.x ??= {}).from = s.g.sched.now;
  s.x.run = ((s.x.run as number) ?? 0) + 1;
  s.g.m.screen.sound?.(s, what);
  s.fire(event, s.get('SoundId'));
  s.changed('Playing');
  if (on && !s.get('Looped')) {
    // Nothing tells us how long Roblox's sound is: a second is a fair guess.
    const mine = s.x.run;
    s.g.sched.after(1 / Math.max(0.05, s.get('PlaybackSpeed') as number), () => {
      if (s.x.run !== mine || s.destroyed || s.get('Looped')) return;
      s.p.Playing = false;
      s.fire('Ended', s.get('SoundId'));
      s.changed('Playing');
    });
  }
  return [];
};
const play = sound('play', 'Played', true);
methods('Sound', { Play: play, Stop: sound('stop', 'Stopped', false), Pause: sound('pause', 'Paused', false), Resume: sound('resume', 'Resumed', true), play, stop: sound('stop', 'Stopped', false) });
prop('Sound', 'Playing', { set: (s, v: boolean) => void (v ? play(s) : sound('stop', 'Stopped', false)(s)) });
for (const n of ['IsPlaying', 'isPlaying']) prop('Sound', n, { get: (s) => !!s.p.Playing });
prop('Sound', 'IsPaused', { get: (s) => !s.p.Playing });
prop('Sound', 'IsLoaded', { get: () => true });
prop('Sound', 'TimeLength', { get: () => 1 });
prop('Sound', 'TimePosition', { get: (s) => (s.p.Playing ? s.g.sched.now - ((s.x?.from as number) ?? 0) : 0) });
hooks('Sound', {
  enter: (s) => {
    if (s.p.Playing && !s.x?.run && (s.zone === s.g.workspace || s.zone?.isA('SoundService') || s.zone === s.g.players)) s.g.sched.defer(() => s.p.Playing && play(s));
  },
  leave: (s) => s.p.Playing && s.g.m.screen.sound?.(s, 'stop'),
});
methods('SoundService', { PlayLocalSound: (_i, s) => play(inst(s, 1, 'PlayLocalSound')), SetListener: () => [] });

// ---- effects --------------------------------------------------------------------------------------------------------------------

for (const c of ['ParticleEmitter']) methods(c, { Emit: (e, n) => (e.g.m.screen.emit?.(e, optNum(n, 16, 1, 'Emit')), []), Clear: (e) => (e.g.m.screen.clear?.(e), []) });
methods('Trail', { Clear: () => [] });
methods('Beam', { SetTextureOffset: () => [] });
methods('Light', {});
hooks('Explosion', {
  enter: (e, z) => {
    if (z !== e.g.workspace || e.x?.done) return;
    e.x = { done: true };
    e.g.sched.defer(() => {
      const g = e.g;
      const at = e.get('Position') as Vector3;
      const r = e.get('BlastRadius') as number;
      if (e.get('Visible')) g.m.screen.boom?.(at, r);
      const seen = new Set<Instance>();
      const kill = r * (e.get('DestroyJointRadiusPercent') as number);
      for (const p of g.m.world.inBall(at, r)) {
        const l = p.cf.pointToObject(at);
        const d = new Vector3(Math.max(0, Math.abs(l.x) - p.size.x / 2), Math.max(0, Math.abs(l.y) - p.size.y / 2), Math.max(0, Math.abs(l.z) - p.size.z / 2)).mag;
        e.fire('Hit', p, d);
        if (p.destroyed) continue;
        const h = p.limb ?? undefined;
        const body = h ?? p;
        if (seen.has(body)) continue;
        seen.add(body);
        if (h && d <= kill && !h.parent?.childOf('ForceField')) h.set('Health', 0);
        const a = g.m.world.asm(p);
        if (a && !a.anchored) {
          const push = Math.min(140, ((e.get('BlastPressure') as number) / 500000) * 90) * (1 - (d / r) * 0.6);
          const dir = d > 0.05 ? p.cf.pos.sub(at).unit() : new Vector3(0, 1, 0);
          g.m.world.setVel(p, g.m.world.vel(p).add(dir.add(new Vector3(0, 0.5, 0)).unit().scale(push)));
        }
      }
      g.sched.after(1, () => !e.destroyed && e.destroy());
    });
  },
});
prop('IntValue', 'Value', { set: (i, v: number) => { const n = Math.trunc(v); if (n === (i.p.Value ?? 0)) return false; i.p.Value = n; } });
for (const c of ['IntConstrainedValue']) void c;
void Part;

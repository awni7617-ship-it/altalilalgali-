// What Roblox's classes are made of (from api.json): properties with their types and defaults,
// events and methods. The runtime fills in how each one works with prop() and method().

import { colorKeys, numberKeys, packColorKeys, packNumberKeys } from '@shared/sequences';
import { LuaError, type NativeFn, tostr, tonum, typeName } from '@shared/luau/value';
import type { PropValue } from '@shared/types';
import API from './api.json';
import { BrickColor, CFrame, Color3, ColorSequence, EnumItem, enumItem, Font, fromDegrees, NumberRange, NumberSequence, Rec, toEnum, UDim, UDim2, Vector2, Vector3 } from './datatypes';
import type { Instance } from './instance';

type RawClass = [string, string, Record<string, [string, unknown?]>, string, string, Record<string, unknown>?];
const RAW = API.classes as unknown as Record<string, RawClass>;

export interface Prop {
  name: string;
  /** Type code (see scripts/roblox-api.py): b s n v3 v2 c3 u2 u1 cf r …, or e + an enum's name. */
  type: string;
  readOnly: boolean;
  def: unknown;
  get?: (i: Instance) => unknown;
  /** Takes over storing the value (already checked). Return false when nothing changed. */
  set?: (i: Instance, v: any) => boolean | void;
  /** Called after a stored value changed. */
  after?: (i: Instance, v: any, old: any) => unknown;
}
export type Member = { k: 'p'; p: Prop } | { k: 'e' } | { k: 'm'; name: string; fn?: NativeFn };

export interface Hooks {
  enter?: (i: Instance, zone: Instance) => unknown;
  /** Somewhere else in the same service. */
  move?: (i: Instance) => void;
  leave?: (i: Instance, zone: Instance) => unknown;
  end?: (i: Instance) => void;
}

export class ClassInfo {
  readonly members = new Map<string, Member>();
  readonly is = new Set<string>();
  readonly service: boolean;
  readonly creatable: boolean;
  /** Part of the 3D world: has a CFrame and a size. */
  readonly part: boolean;
  readonly gui: boolean;
  /** On a screen: a GuiObject, what holds them, or what changes how they look. */
  readonly screen: boolean;
  /** Run when one gets into the game, moves inside it, leaves it, or is destroyed. */
  readonly hooks: Hooks[] = [];
  constructor(
    readonly name: string,
    readonly base: ClassInfo | null,
    raw: RawClass | null,
  ) {
    if (base) {
      for (const n of base.is) this.is.add(n);
      this.hooks.push(...base.hooks);
      for (const [k, m] of base.members) this.members.set(k, m.k === 'p' ? { k: 'p', p: { ...m.p } } : m.k === 'm' ? { ...m } : m);
    }
    this.is.add(name);
    this.service = !!raw?.[1].includes('s');
    this.creatable = !!raw && !raw[1].includes('n') && !this.service;
    this.part = this.is.has('BasePart');
    this.gui = this.is.has('GuiObject');
    this.screen = this.is.has('GuiBase2d') || this.is.has('UIBase');
    if (!raw) return;
    for (const [n, [t, def]] of Object.entries(raw[2])) {
      const readOnly = t[0] === '-';
      const type = readOnly ? t.slice(1) : t;
      this.members.set(n, { k: 'p', p: { name: n, type, readOnly, def: fromApi(type, def) } });
    }
    for (const n of words(raw[3])) this.members.set(n, { k: 'e' });
    // (Listed again on a class that inherits it: keep the one that works.)
    for (const n of words(raw[4])) if (this.members.get(n)?.k !== 'm') this.members.set(n, { k: 'm', name: n });
    for (const [n, def] of Object.entries(raw[5] ?? {})) {
      const m = this.members.get(n);
      if (m?.k === 'p') m.p.def = fromApi(m.p.type, def);
    }
  }
  prop(name: string): Prop | undefined {
    const m = this.members.get(name);
    return m?.k === 'p' ? m.p : undefined;
  }
}
const words = (s: string) => (s ? s.split(' ') : []);

const classes = new Map<string, ClassInfo>();
/** Things to add to a class (and everything based on it) when it's first used. */
const patches = new Map<string, ((c: ClassInfo) => void)[]>();

export function classInfo(name: string): ClassInfo | undefined {
  const hit = classes.get(name);
  if (hit) return hit;
  const raw = Object.hasOwn(RAW, name) ? RAW[name] : undefined;
  if (!raw) return undefined;
  const base = raw[0] ? (classInfo(raw[0]) ?? null) : null;
  const c = new ClassInfo(name, base, raw);
  classes.set(name, c);
  for (const f of patches.get(name) ?? []) f(c);
  return c;
}
function patch(cls: string, f: (c: ClassInfo) => void) {
  if (classes.has(cls)) throw new Error(`${cls} was used before it was described`);
  if (!Object.hasOwn(RAW, cls)) throw new Error(`no class ${cls}`);
  (patches.get(cls) ?? patches.set(cls, []).get(cls)!).push(f);
}
/** Say how a property works. New names may be given a type and default. */
export function prop(cls: string, name: string, how: Partial<Prop>) {
  patch(cls, (c) => {
    const m = c.members.get(name);
    const p: Prop = m?.k === 'p' ? m.p : { name, type: how.type ?? 's', readOnly: false, def: undefined };
    if (how.type && !('def' in how)) p.def = fromApi(how.type, undefined);
    Object.assign(p, how);
    c.members.set(name, { k: 'p', p });
  });
}
export function methods<T extends Instance = Instance>(cls: string, list: Record<string, (me: T, ...a: any[]) => unknown>) {
  patch(cls, (c) => {
    for (const [n, fn] of Object.entries(list)) {
      // A method called with a dot gets the wrong first argument: say so, like Roblox does.
      const wrap: NativeFn = (me: unknown, ...a: unknown[]) => {
        if (!isInstance(me) || !(me as Instance).cls.is.has(cls)) throw new LuaError(`Expected ':' not '.' calling member function ${n}`);
        return fn(me as T, ...a);
      };
      c.members.set(n, { k: 'm', name: n, fn: wrap });
    }
  });
}
export function events(cls: string, list: string) {
  patch(cls, (c) => {
    for (const n of words(list)) c.members.set(n, { k: 'e' });
  });
}
export function hooks(cls: string, h: Hooks) {
  patch(cls, (c) => c.hooks.push(h));
}
let isInstance = (_v: unknown): boolean => false;
export const setInstanceTest = (f: (v: unknown) => boolean) => void (isInstance = f);

// ---- values --------------------------------------------------------------------------------------

const ZERO: Record<string, unknown> = { b: false, s: '', n: 0, v3: Vector3.zero, v2: Vector2.zero, c3: new Color3(0, 0, 0), u2: new UDim2(0, 0, 0, 0), u1: new UDim(0, 0), cf: CFrame.identity };

/** A default as api.json writes it. */
function fromApi(type: string, v: any): unknown {
  if (type[0] === 'e') return enumItem(type.slice(1), v === undefined ? '' : String(v));
  if (v === undefined) {
    if (type in ZERO) return ZERO[type];
    if (type === 'nr') return new NumberRange(0, 0);
    if (type === 'ns') return new NumberSequence([0, 0, 1, 0]);
    if (type === 'cs') return new ColorSequence([0, 1, 1, 1, 1, 1, 1, 1]);
    if (type === 'f') return Font.named('LegacyArial');
    if (type === 'bc') return BrickColor.byNumber(194);
    if (type === 'rc') return new Rec('Rect', { Min: Vector2.zero, Max: Vector2.zero, Width: 0, Height: 0 }, () => '0, 0, 0, 0');
    return undefined;
  }
  switch (type) {
    case 'v3': return new Vector3(v[0], v[1], v[2]);
    case 'v2': return new Vector2(v[0], v[1]);
    case 'c3': return new Color3(v[0], v[1], v[2]);
    case 'u2': return new UDim2(v[0], v[1], v[2], v[3]);
    case 'u1': return new UDim(v[0], v[1]);
    case 'cf': return new CFrame(...(v as [number, number, number, number, number, number, number, number, number, number, number, number]));
    case 'nr': return new NumberRange(v[0], v[1]);
    case 'cs': return new ColorSequence(v);
    case 'ns': {
      const out: number[] = [];
      for (let i = 0; i < v.length; i += 3) out.push(v[i], v[i + 1]);
      return new NumberSequence(out);
    }
    case 'b': case 's': case 'n': return v;
    default: return fromApi(type, undefined);
  }
}

const TYPE_NAMES: Record<string, [string, new (...a: any[]) => unknown]> = {
  v3: ['Vector3', Vector3], v2: ['Vector2', Vector2], c3: ['Color3', Color3], u2: ['UDim2', UDim2], u1: ['UDim', UDim], cf: ['CFrame', CFrame],
  nr: ['NumberRange', NumberRange], ns: ['NumberSequence', NumberSequence], cs: ['ColorSequence', ColorSequence], f: ['Font', Font], bc: ['BrickColor', BrickColor],
};

/** Check a value a script gives a property, and turn what Roblox converts (5 → "5", "Neon" → the enum item). */
export function check(p: Prop, v: unknown): unknown {
  const no = (want: string) => new LuaError(`Unable to assign property ${p.name}. ${want} expected, got ${typeName(v)}`);
  switch (p.type) {
    case 'b':
      if (typeof v !== 'boolean') throw no('boolean');
      return v;
    case 'n': {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? tonum(v) : undefined;
      if (n === undefined) throw no('number');
      return n;
    }
    case 's':
      if (typeof v === 'string') return v;
      if (typeof v === 'number') return tostr(v);
      if (v === undefined && p.name !== 'Name') return '';
      throw no('string');
    case 'r':
      if (v === undefined || isInstance(v)) return v;
      throw no('Instance');
    case 'rc': case 'pp': case 'r3': case 'fc': case 'ax':
      if (v !== undefined && !(v instanceof Rec)) throw no(p.type === 'rc' ? 'Rect' : p.type === 'pp' ? 'PhysicalProperties' : p.type === 'fc' ? 'Faces' : 'Axes');
      return v;
  }
  if (p.type[0] === 'e') return toEnum(p.type.slice(1), v, p.name);
  const t = TYPE_NAMES[p.type];
  if (!t) return v;
  if (v instanceof t[1]) return v;
  throw no(t[0]);
}

/** A value as the place stores it (shared/classes.ts) → what scripts see. */
export function fromDoc(type: string, v: PropValue | undefined, find: (id: string) => unknown): unknown {
  const a = v as number[];
  if (type[0] === 'e') return v === null || v === undefined ? undefined : enumItem(type.slice(1), String(v));
  switch (type) {
    case 'r': return typeof v === 'string' ? find(v) : undefined;
    case 'ns': return new NumberSequence(numberKeys(v).flat());
    case 'cs': return new ColorSequence(colorKeys(v).flat());
    case 'cf': return Array.isArray(v) ? fromDegrees(a) : undefined;
    default: return v === null || v === undefined ? undefined : Array.isArray(v) ? fromApi(type, v) : v;
  }
}

/** The other way round, for drawing. */
export function toDoc(v: unknown): PropValue {
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v === undefined || v === null) return null;
  if (v instanceof EnumItem) return v.name;
  if (v instanceof Vector3) return [v.x, v.y, v.z];
  if (v instanceof Color3) return [v.r, v.g, v.b];
  if (v instanceof UDim2) return [v.xs, v.xo, v.ys, v.yo];
  if (v instanceof UDim) return [v.s, v.o];
  if (v instanceof Vector2) return [v.x, v.y];
  if (v instanceof NumberSequence) return packNumberKeys(pairs(v.keys, 2) as [number, number][]);
  if (v instanceof ColorSequence) return packColorKeys(pairs(v.keys, 4) as [number, number, number, number][]);
  if (v instanceof NumberRange) return [v.min, v.max];
  if (isInstance(v)) return (v as Instance).id;
  return null;
}
function pairs(k: number[], n: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < k.length; i += n) out.push(k.slice(i, i + n));
  return out;
}

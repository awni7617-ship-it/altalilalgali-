// Luau's own library: print, pairs, string, table, math, bit32, utf8, os, buffer, coroutine.
// Roblox's parts (task, Instance, Vector3 …) are added by the game runtime.

import { basicType, Host, LuaError, LuaFunction, LuaTable, tonum, tostr, typeName, VmFunction, type NativeFn } from './value';
import { INEXT, NEXT, Thread, truthy, VM, Yield, asLuaError } from './vm';
import { find, format, gmatch, gsub, match, toBytes, fromBytes, byteLength } from './lstring';

/** Argument checks with Luau's wording. */
export function argError(i: number, fn: string, want: string, got: unknown): LuaError {
  return new LuaError(got === undefined ? `missing argument #${i} to '${fn}' (${want} expected)` : `invalid argument #${i} to '${fn}' (${want} expected, got ${typeName(got)})`);
}
export function num(v: unknown, i: number, fn: string): number {
  if (typeof v === 'number') return v;
  const n = typeof v === 'string' ? tonum(v) : undefined;
  if (n === undefined) throw argError(i, fn, 'number', v);
  return n;
}
export function optNum(v: unknown, d: number, i: number, fn: string): number {
  return v === undefined ? d : num(v, i, fn);
}
export function str(v: unknown, i: number, fn: string): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return tostr(v);
  throw argError(i, fn, 'string', v);
}
export function tab(v: unknown, i: number, fn: string): LuaTable {
  if (v instanceof LuaTable) return v;
  throw argError(i, fn, 'table', v);
}
export const isFn = (v: unknown) => typeof v === 'function' || v instanceof LuaFunction || v instanceof VmFunction;
export function func(v: unknown, i: number, fn: string): unknown {
  if (isFn(v) || (v instanceof LuaTable && v.meta?.getStr('__call') !== undefined)) return v;
  throw argError(i, fn, 'function', v);
}

const lib = (o: Record<string, unknown>) => LuaTable.record(o);

/** A block of bytes (Luau's buffer type). */
export class Buffer8 extends Host {
  view: DataView;
  constructor(readonly bytes: Uint8Array<ArrayBuffer>) {
    super();
    this.view = new DataView(bytes.buffer);
  }
  get luaType() {
    return 'buffer';
  }
  toString() {
    return 'buffer: 0x0000000000000000';
  }
}

export interface LibOptions {
  print?: (kind: 'print' | 'warn', text: string, th: Thread | null) => void;
  random?: () => number;
  /** Seconds that have passed, for os.clock (a game's own time, so a slow phone doesn't skip cooldowns). */
  clock?: () => number;
  /** Seconds since 1970, for os.time. */
  time?: () => number;
}

export function installLib(vm: VM, opts: LibOptions = {}) {
  const g = vm.base;
  const say = opts.print ?? ((_k, t) => console.log(t));
  const rand = opts.random ?? Math.random;

  // ---- basics ------------------------------------------------------------------------------
  g.set('print', (...a: unknown[]) => say('print', a.map((x) => vm.tostring(x)).join(' '), vm.current));
  g.set('warn', (...a: unknown[]) => say('warn', a.map((x) => vm.tostring(x)).join(' '), vm.current));
  g.set('type', (v: unknown) => basicType(v));
  g.set('typeof', (v: unknown) => typeName(v));
  g.set('tostring', (v: unknown) => vm.tostring(v));
  g.set('tonumber', (...a: unknown[]) => {
    if (!a.length) throw new LuaError('missing argument #1');
    const [v, base] = a;
    if (base === undefined || base === 10) return tonum(v);
    const b = num(base, 2, 'tonumber');
    const s = String(v).trim().toLowerCase().replace(b === 16 ? /^(-?)0x/ : /^$/, '$1');
    if (!s || ![...s.replace(/^-/, '')].every((c) => parseInt(c, 36) < b)) return undefined;
    return parseInt(s, b);
  });
  g.set('pcall', new VmFunction('pcall'));
  g.set('xpcall', new VmFunction('xpcall'));
  g.set('error', (v: unknown, level?: unknown) => {
    const e = new LuaError(v, typeof v === 'string' ? optNum(level, 1, 2, 'error') : 0);
    throw e;
  });
  g.set('assert', (...a: unknown[]) => {
    if (!a.length) throw argError(1, 'assert', 'value', undefined);
    if (!truthy(a[0])) throw new LuaError(a.length > 1 ? a[1] : 'assertion failed!', 0);
    return a;
  });
  g.set('select', (n: unknown, ...a: unknown[]) => {
    if (n === '#') return a.length;
    const i = num(n, 1, 'select');
    if (i === 0 || -i > a.length) throw new LuaError("invalid argument #1 to 'select' (index out of range)");
    return i < 0 ? a.slice(i) : a.slice(i - 1);
  });
  g.set('next', NEXT);
  g.set('pairs', (t: unknown) => {
    if (t instanceof LuaTable) {
      const h = t.meta?.getStr('__iter') ?? t.meta?.getStr('__pairs');
      if (h !== undefined) return vm.call(h, t);
      return [NEXT, t, undefined];
    }
    throw argError(1, 'pairs', 'table', t);
  });
  g.set('ipairs', (t: unknown) => [INEXT, tab(t, 1, 'ipairs'), 0]);
  g.set('rawget', (t: unknown, k: unknown) => tab(t, 1, 'rawget').get(k));
  g.set('rawset', (t: unknown, k: unknown, v: unknown) => {
    const x = tab(t, 1, 'rawset');
    if (x.frozen) throw new LuaError('attempt to modify a readonly table');
    x.set(k, v);
    return x;
  });
  g.set('rawequal', (a: unknown, b: unknown) => a === b || (a instanceof Host && b instanceof Host && vm.eq(a, b)));
  g.set('rawlen', (t: unknown) => (typeof t === 'string' ? byteLength(t) : tab(t, 1, 'rawlen').len()));
  g.set('setmetatable', (t: unknown, m: unknown) => {
    const x = tab(t, 1, 'setmetatable');
    if (m !== undefined && !(m instanceof LuaTable)) throw argError(2, 'setmetatable', 'nil or table', m);
    if (x.meta?.getStr('__metatable') !== undefined) throw new LuaError('cannot change a protected metatable');
    if (x.frozen) throw new LuaError('attempt to modify a readonly table');
    x.meta = m ?? null;
    return x;
  });
  g.set('getmetatable', (t: unknown) => {
    if (t instanceof LuaTable) return t.meta?.getStr('__metatable') ?? t.meta ?? undefined;
    if (typeof t === 'string' || t instanceof Host) return 'The metatable is locked';
    return undefined;
  });
  g.set('newproxy', (m: unknown) => {
    const t = new LuaTable();
    if (m === true) t.meta = new LuaTable();
    return t;
  });
  g.set('collectgarbage', () => 0);
  g.set('gcinfo', () => 1024);
  g.set('unpack', (t: unknown, i?: unknown, j?: unknown) => unpack(t, i, j));
  g.set('getfenv', () => lib(Object.fromEntries(g)));
  g.set('setfenv', () => undefined);
  g.set('_VERSION', 'Luau');
  g.set('loadstring', () => {
    throw new LuaError('loadstring() is not available');
  });

  const unpack = (t: unknown, i?: unknown, j?: unknown) => {
    const x = tab(t, 1, 'unpack');
    const from = optNum(i, 1, 2, 'unpack');
    const to = optNum(j, x.len(), 3, 'unpack');
    if (from === 1 && to === x.arr.length) return x.arr.slice();
    if (to - from > 1e6) throw new LuaError('too many results to unpack');
    const out: unknown[] = [];
    for (let k = from; k <= to; k++) out.push(x.get(k));
    return out;
  };

  // ---- string ------------------------------------------------------------------------------
  /** Lua positions (1-based, negative from the end) → [start, end) on a byte string. */
  const span = (len: number, i: number, j: number): [number, number] => {
    let a = i < 0 ? Math.max(len + i + 1, 1) : i === 0 ? 1 : i;
    let b = j < 0 ? len + j + 1 : j > len ? len : j;
    a = Math.trunc(a);
    b = Math.trunc(b);
    return a > b ? [0, 0] : [a - 1, b];
  };
  const S: Record<string, NativeFn> = {
    len: (s) => byteLength(str(s, 1, 'len')),
    sub: (s, i, j) => {
      const x = toBytes(str(s, 1, 'sub'));
      const [a, b] = span(x.length, num(i, 2, 'sub'), optNum(j, -1, 3, 'sub'));
      return fromBytes(x.slice(a, b));
    },
    upper: (s) => str(s, 1, 'upper').replace(/[a-z]+/g, (m) => m.toUpperCase()),
    lower: (s) => str(s, 1, 'lower').replace(/[A-Z]+/g, (m) => m.toLowerCase()),
    rep: (s, n) => {
      const x = str(s, 1, 'rep');
      const k = Math.max(0, Math.trunc(num(n, 2, 'rep')));
      if (x.length * k > 5e7) throw new LuaError('resulting string too large');
      return x.repeat(k);
    },
    reverse: (s) => fromBytes([...toBytes(str(s, 1, 'reverse'))].reverse().join('')),
    byte: (s, i, j) => {
      const x = toBytes(str(s, 1, 'byte'));
      const from = optNum(i, 1, 2, 'byte');
      const [a, b] = span(x.length, from, optNum(j, from, 3, 'byte'));
      const out: number[] = [];
      for (let k = a; k < b; k++) out.push(x.charCodeAt(k));
      return out;
    },
    char: (...a) => fromBytes(a.map((c, i) => String.fromCharCode(num(c, i + 1, 'char') & 255)).join('')),
    format: (f, ...a) => format(str(f, 1, 'format'), a, (v) => vm.tostring(v)),
    find: (s, p, init, plain) => find(str(s, 1, 'find'), str(p, 2, 'find'), optNum(init, 1, 3, 'find'), truthy(plain)),
    match: (s, p, init) => match(str(s, 1, 'match'), str(p, 2, 'match'), optNum(init, 1, 3, 'match')),
    gmatch: (s, p) => gmatch(str(s, 1, 'gmatch'), str(p, 2, 'gmatch')),
    gsub: (s, p, r, n) => {
      if (typeof r === 'number') r = tostr(r);
      let rep: string | ((whole: string, caps: unknown[]) => unknown);
      if (typeof r === 'string') rep = r;
      else if (r instanceof LuaTable) rep = (_w, caps) => vm.index(r, caps[0]);
      else if (isFn(r)) rep = (_w, caps) => vm.call1(r, ...caps);
      else throw argError(3, 'gsub', 'string/function/table', r);
      return gsub(str(s, 1, 'gsub'), str(p, 2, 'gsub'), rep, n === undefined ? Infinity : num(n, 4, 'gsub'));
    },
    split: (s, sep) => {
      const x = str(s, 1, 'split');
      const d = sep === undefined ? ',' : str(sep, 2, 'split');
      return LuaTable.from(d === '' ? [...x] : x.split(d));
    },
    pack: () => {
      throw new LuaError('string.pack is not available here');
    },
    unpack: () => {
      throw new LuaError('string.unpack is not available here');
    },
  };
  vm.strings = lib(S);
  g.set('string', vm.strings);

  // ---- table -------------------------------------------------------------------------------
  const writable = (t: LuaTable) => {
    if (t.frozen) throw new LuaError('attempt to modify a readonly table');
    return t;
  };
  const T: Record<string, NativeFn> = {
    insert: (...a) => {
      const t = writable(tab(a[0], 1, 'insert'));
      if (a.length === 2) {
        if (a[1] !== undefined) t.set(t.len() + 1, a[1]);
        return [];
      }
      if (a.length !== 3) throw new LuaError("wrong number of arguments to 'insert'");
      const at = Math.trunc(num(a[1], 2, 'insert'));
      const n = t.len();
      if (at >= 1 && at <= n) {
        if (a[2] === undefined) {
          t.arr.splice(at - 1, 0, undefined);
        } else t.arr.splice(at - 1, 0, a[2]);
      } else t.set(at, a[2]);
      return [];
    },
    remove: (t, i) => {
      const x = writable(tab(t, 1, 'remove'));
      const n = x.len();
      const at = optNum(i, n, 2, 'remove');
      if (at < 1 || at > n || !Number.isInteger(at)) {
        if (at === n + 1 || n === 0) {
          const v = x.get(at);
          x.set(at, undefined);
          return v === undefined ? [] : v;
        }
        return [];
      }
      const v = x.arr[at - 1];
      if (at === n) x.set(n, undefined);
      else x.arr.splice(at - 1, 1);
      return v;
    },
    concat: (t, sep, i, j) => {
      const x = tab(t, 1, 'concat');
      const from = optNum(i, 1, 3, 'concat');
      const to = optNum(j, x.len(), 4, 'concat');
      const out: string[] = [];
      for (let k = from; k <= to; k++) {
        const v = x.get(k);
        if (typeof v !== 'string' && typeof v !== 'number') throw new LuaError(`invalid value (${typeName(v)}) at index ${k} in table for 'concat'`);
        out.push(tostr(v));
      }
      return out.join(sep === undefined ? '' : str(sep, 2, 'concat'));
    },
    sort: (t, cmp) => {
      const x = writable(tab(t, 1, 'sort'));
      const less = cmp === undefined ? (a: unknown, b: unknown) => vm.less(a, b, false) : (func(cmp, 2, 'sort'), (a: unknown, b: unknown) => truthy(vm.call1(cmp, a, b)));
      for (const v of x.arr) if (v === undefined) throw new LuaError('attempt to compare nil with a value in table.sort');
      const copy = x.arr.slice();
      copy.sort((a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0));
      x.arr = copy;
      return [];
    },
    unpack: (t, i, j) => unpack(t, i, j),
    pack: (...a) => {
      const t = new LuaTable();
      a.forEach((v, i) => t.set(i + 1, v));
      t.set('n', a.length);
      return t;
    },
    create: (n, v) => {
      const k = num(n, 1, 'create');
      if (k > 1e7) throw new LuaError("invalid argument #1 to 'create' (size out of range)");
      return LuaTable.from(v === undefined ? [] : new Array(Math.max(0, Math.trunc(k))).fill(v));
    },
    find: (t, v, init) => {
      const x = tab(t, 1, 'find');
      for (let i = Math.max(0, optNum(init, 1, 3, 'find') - 1); i < x.arr.length; i++) if (x.arr[i] === v || vm.eq(x.arr[i], v)) return i + 1;
      return undefined;
    },
    clear: (t) => {
      const x = writable(tab(t, 1, 'clear'));
      x.arr = [];
      x.hash = null;
      return [];
    },
    clone: (t) => {
      const x = tab(t, 1, 'clone');
      const c = new LuaTable();
      c.arr = x.arr.slice();
      c.hash = x.hash ? new Map(x.hash) : null;
      c.meta = x.meta;
      return c;
    },
    freeze: (t) => {
      const x = tab(t, 1, 'freeze');
      x.frozen = true;
      return x;
    },
    isfrozen: (t) => tab(t, 1, 'isfrozen').frozen,
    move: (a, f, e, t, b) => {
      const src = tab(a, 1, 'move');
      const dst = writable(b === undefined ? src : tab(b, 5, 'move'));
      const from = num(f, 2, 'move');
      const end = num(e, 3, 'move');
      const to = num(t, 4, 'move');
      if (end >= from) {
        if (to > end || to <= from || dst !== src) for (let i = 0; i <= end - from; i++) dst.set(to + i, src.get(from + i));
        else for (let i = end - from; i >= 0; i--) dst.set(to + i, src.get(from + i));
      }
      return dst;
    },
    maxn: (t) => {
      let m = 0;
      const x = tab(t, 1, 'maxn');
      m = x.len();
      for (const k of x.hash?.keys() ?? []) if (typeof k === 'number' && k > m) m = k;
      return m;
    },
    foreach: (t, f) => {
      const x = tab(t, 1, 'foreach');
      for (let p = x.next(undefined); p; p = x.next(p[0])) {
        const r = vm.call1(f, p[0], p[1]);
        if (r !== undefined) return r;
      }
      return [];
    },
    foreachi: (t, f) => {
      const x = tab(t, 1, 'foreachi');
      for (let i = 0; i < x.arr.length; i++) {
        const r = vm.call1(f, i + 1, x.arr[i]);
        if (r !== undefined) return r;
      }
      return [];
    },
    getn: (t) => tab(t, 1, 'getn').len(),
  };
  g.set('table', lib(T));

  // ---- math --------------------------------------------------------------------------------
  const M: Record<string, unknown> = { pi: Math.PI, huge: Infinity, nan: NaN, e: Math.E, phi: 1.618033988749895, sqrt2: Math.SQRT2, tau: Math.PI * 2 };
  for (const f of ['abs', 'ceil', 'floor', 'sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'sinh', 'cosh', 'tanh'] as const) {
    const j = Math[f];
    M[f] = (x: unknown) => j(typeof x === 'number' ? x : num(x, 1, f));
  }
  let seed = 0;
  const random = () => {
    if (!seed) return rand();
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const round = (x: number) => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5));
  Object.assign(M, {
    atan2: (y: unknown, x: unknown) => Math.atan2(num(y, 1, 'atan2'), num(x, 2, 'atan2')),
    pow: (x: unknown, y: unknown) => num(x, 1, 'pow') ** num(y, 2, 'pow'),
    fmod: (x: unknown, y: unknown) => num(x, 1, 'fmod') % num(y, 2, 'fmod'),
    modf: (x: unknown) => {
      const v = num(x, 1, 'modf');
      const i = Math.trunc(v);
      return [i, Number.isFinite(v) ? v - i : 0];
    },
    frexp: (x: unknown) => {
      const v = num(x, 1, 'frexp');
      if (v === 0 || !Number.isFinite(v)) return [v, 0];
      const e = Math.max(-1023, Math.floor(Math.log2(Math.abs(v))) + 1);
      return [v * 2 ** -e, e];
    },
    ldexp: (x: unknown, e: unknown) => num(x, 1, 'ldexp') * 2 ** num(e, 2, 'ldexp'),
    log: (x: unknown, b?: unknown) => {
      const v = num(x, 1, 'log');
      if (b === undefined) return Math.log(v);
      const base = num(b, 2, 'log');
      return base === 2 ? Math.log2(v) : base === 10 ? Math.log10(v) : Math.log(v) / Math.log(base);
    },
    log10: (x: unknown) => Math.log10(num(x, 1, 'log10')),
    rad: (x: unknown) => (num(x, 1, 'rad') * Math.PI) / 180,
    deg: (x: unknown) => (num(x, 1, 'deg') * 180) / Math.PI,
    round: (x: unknown) => round(num(x, 1, 'round')),
    sign: (x: unknown) => {
      const v = num(x, 1, 'sign');
      return v > 0 ? 1 : v < 0 ? -1 : 0;
    },
    min: (...a: unknown[]) => a.reduce<number>((m, v, i) => Math.min(m, num(v, i + 1, 'min')), num(a[0], 1, 'min')),
    max: (...a: unknown[]) => a.reduce<number>((m, v, i) => Math.max(m, num(v, i + 1, 'max')), num(a[0], 1, 'max')),
    clamp: (x: unknown, lo: unknown, hi: unknown) => {
      const [v, a, b] = [num(x, 1, 'clamp'), num(lo, 2, 'clamp'), num(hi, 3, 'clamp')];
      if (a > b) throw new LuaError("invalid argument #3 to 'clamp' (max must be greater than or equal to min)");
      return v < a ? a : v > b ? b : v;
    },
    lerp: (a: unknown, b: unknown, t: unknown) => {
      const [x, y, k] = [num(a, 1, 'lerp'), num(b, 2, 'lerp'), num(t, 3, 'lerp')];
      return k === 1 ? y : x + (y - x) * k;
    },
    map: (x: unknown, a: unknown, b: unknown, c: unknown, d: unknown) => {
      const [v, i0, i1, o0, o1] = [num(x, 1, 'map'), num(a, 2, 'map'), num(b, 3, 'map'), num(c, 4, 'map'), num(d, 5, 'map')];
      return o0 + ((v - i0) * (o1 - o0)) / (i1 - i0);
    },
    isnan: (x: unknown) => Number.isNaN(num(x, 1, 'isnan')),
    isinf: (x: unknown) => Math.abs(num(x, 1, 'isinf')) === Infinity,
    isfinite: (x: unknown) => Number.isFinite(num(x, 1, 'isfinite')),
    random: (...a: unknown[]) => {
      if (!a.length || a[0] === undefined) return random();
      const lo = a.length > 1 ? num(a[0], 1, 'random') : 1;
      const hi = a.length > 1 ? num(a[1], 2, 'random') : num(a[0], 1, 'random');
      const x = Math.trunc(lo);
      const y = Math.trunc(hi);
      if (x > y) throw new LuaError(`invalid argument #${a.length > 1 ? 2 : 1} to 'random' (interval is empty)`);
      return x + Math.floor(random() * (y - x + 1));
    },
    randomseed: (n?: unknown) => {
      seed = Math.trunc(optNum(n, 0, 1, 'randomseed')) | 0 || 1;
      return [];
    },
    noise: (x: unknown, y?: unknown, z?: unknown) => perlin(num(x, 1, 'noise'), optNum(y, 0, 2, 'noise'), optNum(z, 0, 3, 'noise')),
  });
  g.set('math', lib(M));

  // ---- bit32 -------------------------------------------------------------------------------
  const u = (v: unknown, i: number, f: string) => {
    const n = num(v, i, f);
    return Number((BigInt.asUintN(32, BigInt(Math.trunc(Number.isFinite(n) ? n : 0)))));
  };
  const field = (f: number, w: number, fn: string) => {
    if (f < 0 || w <= 0 || f + w > 32) throw new LuaError(`invalid argument to '${fn}' (trying to access non-existent bits)`);
    return w === 32 ? 0xffffffff : 2 ** w - 1;
  };
  const shift = (x: number, n: number) => (n <= -32 || n >= 32 ? 0 : n >= 0 ? (x << n) >>> 0 : x >>> -n);
  g.set(
    'bit32',
    lib({
      band: (...a: unknown[]) => a.reduce<number>((m, v, i) => (m & u(v, i + 1, 'band')) >>> 0, 0xffffffff),
      bor: (...a: unknown[]) => a.reduce<number>((m, v, i) => (m | u(v, i + 1, 'bor')) >>> 0, 0),
      bxor: (...a: unknown[]) => a.reduce<number>((m, v, i) => (m ^ u(v, i + 1, 'bxor')) >>> 0, 0),
      bnot: (a: unknown) => ~u(a, 1, 'bnot') >>> 0,
      btest: (...a: unknown[]) => a.reduce<number>((m, v, i) => (m & u(v, i + 1, 'btest')) >>> 0, 0xffffffff) !== 0,
      lshift: (a: unknown, n: unknown) => shift(u(a, 1, 'lshift'), num(n, 2, 'lshift')),
      rshift: (a: unknown, n: unknown) => shift(u(a, 1, 'rshift'), -num(n, 2, 'rshift')),
      arshift: (a: unknown, n: unknown) => (u(a, 1, 'arshift') >> Math.min(31, num(n, 2, 'arshift'))) >>> 0,
      lrotate: (a: unknown, n: unknown) => {
        const x = u(a, 1, 'lrotate');
        const k = ((num(n, 2, 'lrotate') % 32) + 32) % 32;
        return k ? ((x << k) | (x >>> (32 - k))) >>> 0 : x;
      },
      rrotate: (a: unknown, n: unknown) => {
        const x = u(a, 1, 'rrotate');
        const k = ((num(n, 2, 'rrotate') % 32) + 32) % 32;
        return k ? ((x >>> k) | (x << (32 - k))) >>> 0 : x;
      },
      extract: (a: unknown, f: unknown, w?: unknown) => {
        const at = num(f, 2, 'extract');
        return ((u(a, 1, 'extract') >>> at) & field(at, optNum(w, 1, 3, 'extract'), 'extract')) >>> 0;
      },
      replace: (a: unknown, v: unknown, f: unknown, w?: unknown) => {
        const at = num(f, 3, 'replace');
        const m = field(at, optNum(w, 1, 4, 'replace'), 'replace');
        return ((u(a, 1, 'replace') & ~(m << at)) | ((u(v, 2, 'replace') & m) << at)) >>> 0;
      },
      countlz: (a: unknown) => Math.clz32(u(a, 1, 'countlz')),
      countrz: (a: unknown) => {
        const x = u(a, 1, 'countrz');
        return x ? 31 - Math.clz32(x & -x) : 32;
      },
      byteswap: (a: unknown) => {
        const x = u(a, 1, 'byteswap');
        return (((x & 255) << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24)) >>> 0;
      },
    }),
  );

  // ---- utf8 --------------------------------------------------------------------------------
  const cps = (s: string) => {
    const out: { at: number; cp: number }[] = [];
    let at = 1;
    for (const c of s) {
      const cp = c.codePointAt(0)!;
      out.push({ at, cp });
      at += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
    return out;
  };
  const back = (len: number, i: number) => (i < 0 ? len + i + 1 : i);
  g.set(
    'utf8',
    lib({
      charpattern: '[\0-\x7F\xC2-\xFD][\x80-\xBF]*',
      char: (...a: unknown[]) => a.map((c, i) => String.fromCodePoint(num(c, i + 1, 'char'))).join(''),
      len: (s: unknown, i?: unknown, j?: unknown) => {
        const x = str(s, 1, 'len');
        const n = byteLength(x);
        const from = back(n, optNum(i, 1, 2, 'len'));
        const to = back(n, optNum(j, -1, 3, 'len'));
        return cps(x).filter((c) => c.at >= from && c.at <= to).length;
      },
      codepoint: (s: unknown, i?: unknown, j?: unknown) => {
        const x = str(s, 1, 'codepoint');
        const n = byteLength(x);
        const from = back(n, optNum(i, 1, 2, 'codepoint'));
        const to = back(n, optNum(j, from, 3, 'codepoint'));
        return cps(x).filter((c) => c.at >= from && c.at <= to).map((c) => c.cp);
      },
      codes: (s: unknown) => {
        const list = cps(str(s, 1, 'codes'));
        let k = 0;
        return () => (k < list.length ? [list[k].at, list[k++].cp] : undefined);
      },
      offset: (s: unknown, n: unknown, i?: unknown) => {
        const x = str(s, 1, 'offset');
        const len = byteLength(x);
        const k = num(n, 2, 'offset');
        const list = [...cps(x).map((c) => c.at), len + 1];
        const from = back(len, optNum(i, k > 0 ? 1 : len + 1, 3, 'offset'));
        const at = list.findIndex((p) => p >= from);
        return list[k > 0 ? at + k - 1 : at + k];
      },
      graphemes: (s: unknown) => {
        const list = cps(str(s, 1, 'graphemes'));
        const n = byteLength(s as string);
        let k = 0;
        return () => (k < list.length ? [list[k].at, (list[++k]?.at ?? n + 1) - 1] : undefined);
      },
      nfcnormalize: (s: unknown) => str(s, 1, 'nfcnormalize').normalize('NFC'),
      nfdnormalize: (s: unknown) => str(s, 1, 'nfdnormalize').normalize('NFD'),
    }),
  );

  // ---- os ----------------------------------------------------------------------------------
  const t0 = performance.now();
  const now = opts.time ?? (() => Date.now() / 1000);
  g.set(
    'os',
    lib({
      clock: opts.clock ?? (() => (performance.now() - t0) / 1000 + 100),
      time: (t?: unknown) => {
        if (!(t instanceof LuaTable)) return Math.floor(now());
        const f = (k: string, d: number) => (typeof t.get(k) === 'number' ? (t.get(k) as number) : d);
        return Date.UTC(f('year', 1970), f('month', 1) - 1, f('day', 1), f('hour', 12), f('min', 0), f('sec', 0)) / 1000;
      },
      date: (f?: unknown, t?: unknown) => osDate(f === undefined ? '%c' : str(f, 1, 'date'), t === undefined ? now() : num(t, 2, 'date')),
      difftime: (a: unknown, b?: unknown) => num(a, 1, 'difftime') - optNum(b, 0, 2, 'difftime'),
    }),
  );

  // ---- coroutine ---------------------------------------------------------------------------
  const thread = (v: unknown, f: string) => {
    if (v instanceof Thread) return v;
    throw argError(1, f, 'thread', v);
  };
  const resume = (th: Thread, args: unknown[]) => {
    const vals = vm.resume(th, args);
    return vals ?? vm.yielded;
  };
  g.set(
    'coroutine',
    lib({
      create: (f: unknown) => vm.thread(func(f, 1, 'create')),
      resume: (th: unknown, ...a: unknown[]) => {
        const t = thread(th, 'resume');
        try {
          return [true, ...resume(t, a)];
        } catch (e) {
          const err = asLuaError(e);
          if (err.fatal) throw err;
          return [false, err.value];
        }
      },
      wrap: (f: unknown) => {
        const th = vm.thread(func(f, 1, 'wrap'));
        return (...a: unknown[]) => resume(th, a);
      },
      yield: (...a: unknown[]) =>
        new Yield(() => {
          vm.yielded = a;
        }),
      status: (th: unknown) => thread(th, 'status').status,
      running: () => [vm.current ?? undefined, false],
      isyieldable: () => true,
      close: (th: unknown) => {
        vm.cancel(thread(th, 'close'));
        return true;
      },
    }),
  );

  // ---- debug -------------------------------------------------------------------------------
  g.set(
    'debug',
    lib({
      traceback: (a?: unknown, b?: unknown) => {
        const msg = a instanceof Thread ? b : a;
        const tr = vm.traceback(a instanceof Thread ? a : vm.current);
        return msg === undefined ? tr : `${vm.tostring(msg)}\n${tr}`;
      },
      info: (...a: unknown[]) => {
        const what = String(a[a.length - 1]);
        const lvl = a[a.length - 2];
        const w = lvl instanceof LuaFunction ? { chunk: lvl.proto.chunk, line: lvl.proto.line, name: lvl.proto.name } : vm.where(vm.current!, typeof lvl === 'number' ? Math.max(1, lvl) : 1);
        return [...what].map((c) => (c === 's' ? w?.chunk : c === 'l' ? w?.line : c === 'n' ? w?.name : c === 'a' ? 0 : lvl));
      },
      profilebegin: () => [],
      profileend: () => [],
      setmemorycategory: () => [],
      resetmemorycategory: () => [],
      getmemorycategory: () => 'Script',
    }),
  );

  // ---- buffer ------------------------------------------------------------------------------
  const buf = (v: unknown, f: string) => {
    if (v instanceof Buffer8) return v;
    throw argError(1, f, 'buffer', v);
  };
  const B: Record<string, NativeFn> = {
    create: (n) => new Buffer8(new Uint8Array(num(n, 1, 'create'))),
    len: (b) => buf(b, 'len').bytes.length,
    fromstring: (s) => new Buffer8(Uint8Array.from(toBytes(str(s, 1, 'fromstring')), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>),
    tostring: (b) => fromBytes([...buf(b, 'tostring').bytes].map((c) => String.fromCharCode(c)).join('')),
    copy: (t, to, s, from, n) => {
      const src = buf(s, 'copy').bytes;
      const a = optNum(from, 0, 4, 'copy');
      buf(t, 'copy').bytes.set(src.subarray(a, n === undefined ? src.length : a + num(n, 5, 'copy')), num(to, 2, 'copy'));
      return [];
    },
    fill: (b, at, v, n) => {
      const a = num(at, 2, 'fill');
      buf(b, 'fill').bytes.fill(num(v, 3, 'fill'), a, n === undefined ? undefined : a + num(n, 4, 'fill'));
      return [];
    },
    readstring: (b, at, n) => fromBytes([...buf(b, 'readstring').bytes.subarray(num(at, 2, 'readstring'), num(at, 2, 'readstring') + num(n, 3, 'readstring'))].map((c) => String.fromCharCode(c)).join('')),
    writestring: (b, at, s, n) => {
      const x = toBytes(str(s, 3, 'writestring')).slice(0, n === undefined ? undefined : num(n, 4, 'writestring'));
      buf(b, 'writestring').bytes.set(Uint8Array.from(x, (c) => c.charCodeAt(0)), num(at, 2, 'writestring'));
      return [];
    },
  };
  for (const [n, m] of [['i8', 'Int8'], ['u8', 'Uint8'], ['i16', 'Int16'], ['u16', 'Uint16'], ['i32', 'Int32'], ['u32', 'Uint32'], ['f32', 'Float32'], ['f64', 'Float64']] as const) {
    B[`read${n}`] = (b, at) => {
      try {
        return buf(b, `read${n}`).view[`get${m}`](num(at, 2, `read${n}`), true);
      } catch (e) {
        if (e instanceof RangeError) throw new LuaError('buffer access out of bounds');
        throw e;
      }
    };
    B[`write${n}`] = (b, at, v) => {
      try {
        buf(b, `write${n}`).view[`set${m}`](num(at, 2, `write${n}`), num(v, 3, `write${n}`), true);
      } catch (e) {
        if (e instanceof RangeError) throw new LuaError('buffer access out of bounds');
        throw e;
      }
      return [];
    };
  }
  g.set('buffer', lib(B));

  g.set('_G', new LuaTable());
  g.set('shared', new LuaTable());
}

// ---- os.date ---------------------------------------------------------------------------------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function osDate(fmt: string, t: number): unknown {
  const utc = fmt[0] === '!';
  const f = utc ? fmt.slice(1) : fmt;
  const d = new Date(t * 1000);
  const v = utc
    ? { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), w: d.getUTCDay() }
    : { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate(), h: d.getHours(), m: d.getMinutes(), s: d.getSeconds(), w: d.getDay() };
  const yday = Math.floor((Date.UTC(v.y, v.mo, v.d) - Date.UTC(v.y, 0, 1)) / 864e5) + 1;
  if (f.startsWith('*t')) return LuaTable.record({ year: v.y, month: v.mo + 1, day: v.d, hour: v.h, min: v.m, sec: v.s, wday: v.w + 1, yday, isdst: false });
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const one = (c: string): string => {
    switch (c) {
      case 'a': return DAYS[v.w].slice(0, 3);
      case 'A': return DAYS[v.w];
      case 'b': return MONTHS[v.mo].slice(0, 3);
      case 'B': return MONTHS[v.mo];
      case 'c': return `${one('a')} ${one('b')} ${String(v.d).padStart(2)} ${one('X')} ${v.y}`;
      case 'd': return p(v.d);
      case 'H': return p(v.h);
      case 'I': return p(v.h % 12 || 12);
      case 'j': return p(yday, 3);
      case 'm': return p(v.mo + 1);
      case 'M': return p(v.m);
      case 'p': return v.h < 12 ? 'AM' : 'PM';
      case 'S': return p(v.s);
      case 'w': return String(v.w);
      case 'x': return `${p(v.mo + 1)}/${p(v.d)}/${p(v.y % 100)}`;
      case 'X': return `${p(v.h)}:${p(v.m)}:${p(v.s)}`;
      case 'y': return p(v.y % 100);
      case 'Y': return String(v.y);
      case 'Z': return utc ? 'UTC' : '';
      case '%': return '%';
      default: return `%${c}`;
    }
  };
  return f.replace(/%(.)/g, (_m, c: string) => one(c));
}

// ---- math.noise (Perlin, 0 at whole numbers like Roblox's) -------------------------------------

const PERM = (() => {
  const p = Array.from({ length: 256 }, (_, i) => i);
  let s = 20011;
  for (let i = 255; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return [...p, ...p];
})();

function perlin(x: number, y: number, z: number): number {
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const mix = (t: number, a: number, b: number) => a + t * (b - a);
  const grad = (h: number, a: number, b: number, c: number) => {
    const k = h & 15;
    const u = k < 8 ? a : b;
    const v = k < 4 ? b : k === 12 || k === 14 ? a : c;
    return ((k & 1) === 0 ? u : -u) + ((k & 2) === 0 ? v : -v);
  };
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const Z = Math.floor(z);
  x -= X;
  y -= Y;
  z -= Z;
  const [i, j, k] = [X & 255, Y & 255, Z & 255];
  const [u, v, w] = [fade(x), fade(y), fade(z)];
  const A = PERM[i] + j;
  const B = PERM[i + 1] + j;
  const [AA, AB, BA, BB] = [PERM[A] + k, PERM[A + 1] + k, PERM[B] + k, PERM[B + 1] + k];
  return mix(
    w,
    mix(v, mix(u, grad(PERM[AA], x, y, z), grad(PERM[BA], x - 1, y, z)), mix(u, grad(PERM[AB], x, y - 1, z), grad(PERM[BB], x - 1, y - 1, z))),
    mix(v, mix(u, grad(PERM[AA + 1], x, y, z - 1), grad(PERM[BA + 1], x - 1, y, z - 1)), mix(u, grad(PERM[AB + 1], x, y - 1, z - 1), grad(PERM[BB + 1], x - 1, y - 1, z - 1))),
  );
}

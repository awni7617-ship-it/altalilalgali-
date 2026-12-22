// Luau values as JavaScript ones: nil is undefined; booleans, numbers and strings are
// themselves; tables are LuaTable; functions are LuaFunction (written in Luau) or plain
// JavaScript functions; everything else is a Host object (Instance, Vector3, …).

import type { Proto } from './compiler';

export class LuaTable {
  /** Values 1..n; never ends with nil. */
  arr: unknown[] = [];
  hash: Map<unknown, unknown> | null = null;
  meta: LuaTable | null = null;
  frozen = false;
  private id = 0;
  private walk: { key: unknown; it: Iterator<[unknown, unknown]> } | null = null;

  get(k: unknown): unknown {
    if (typeof k === 'number') {
      const a = this.arr;
      if (k > 0 && k <= a.length && Number.isInteger(k)) return a[k - 1];
    } else if (typeof k === 'object' && k !== null) k = canon(k);
    return this.hash === null ? undefined : this.hash.get(k);
  }
  getStr(k: string): unknown {
    return this.hash === null ? undefined : this.hash.get(k);
  }
  set(k: unknown, v: unknown): void {
    if (typeof k === 'number') {
      const a = this.arr;
      const n = a.length;
      if (k > 0 && k <= n && Number.isInteger(k)) {
        if (v === undefined && k === n) {
          a.pop();
          while (a.length && a[a.length - 1] === undefined) a.pop();
        } else a[k - 1] = v;
        return;
      }
      if (k === n + 1) {
        if (v === undefined) {
          this.hash?.delete(k);
          return;
        }
        a.push(v);
        const h = this.hash;
        if (h !== null && h.size) {
          h.delete(k);
          // Later items that were waiting for this one join the list.
          let m = k + 1;
          let x = h.get(m);
          while (x !== undefined) {
            a.push(x);
            h.delete(m);
            x = h.get(++m);
          }
        }
        return;
      }
      if (k !== k) throw new LuaError('table index is NaN');
    } else if (typeof k === 'object' && k !== null) k = canon(k);
    if (v === undefined) {
      this.hash?.delete(k);
      return;
    }
    if (this.hash === null) this.hash = new Map();
    this.hash.set(k, v);
  }
  len(): number {
    return this.arr.length;
  }
  /** The pair after `k` (nil to start); undefined at the end. */
  next(k: unknown): [unknown, unknown] | undefined {
    const a = this.arr;
    let i = 0;
    if (typeof k === 'number' && k > 0 && k <= a.length && Number.isInteger(k)) i = k;
    else if (k !== undefined) i = a.length;
    for (; i < a.length; i++) if (a[i] !== undefined) return [i + 1, a[i]];
    const h = this.hash;
    if (h === null || h.size === 0) return undefined;
    let it: Iterator<[unknown, unknown]>;
    const inHash = k !== undefined && !(typeof k === 'number' && k > 0 && k <= a.length && Number.isInteger(k));
    if (!inHash) it = h.entries();
    else {
      const key = typeof k === 'object' && k !== null ? canon(k) : k;
      if (this.walk && this.walk.key === key) it = this.walk.it;
      else {
        it = h.entries();
        for (;;) {
          const s = it.next();
          if (s.done) throw new LuaError("invalid key to 'next'");
          if (s.value[0] === key) break;
        }
      }
    }
    const s = it.next();
    if (s.done) {
      this.walk = null;
      return undefined;
    }
    this.walk = { key: s.value[0], it };
    return [s.value[0], s.value[1]];
  }
  toString() {
    return `table: ${addr((this.id ||= nextId()))}`;
  }

  static from(list: unknown[]): LuaTable {
    const t = new LuaTable();
    t.arr = list;
    while (list.length && list[list.length - 1] === undefined) list.pop();
    return t;
  }
  static record(o: Record<string, unknown>): LuaTable {
    const t = new LuaTable();
    t.hash = new Map();
    for (const k in o) if (o[k] !== undefined) t.hash.set(k, o[k]);
    return t;
  }
}

/** pairs()/`for k, v in t`: walks a table without searching for the previous key each step. */
export class TableIter {
  private i = 0;
  private it: Iterator<[unknown, unknown]> | null = null;
  constructor(private t: LuaTable) {}
  /** Writes the next pair to R[a], R[a+1]; nil key at the end. */
  step(R: unknown[], a: number) {
    const arr = this.t.arr;
    if (this.it === null) {
      while (this.i < arr.length) {
        const v = arr[this.i++];
        if (v !== undefined) {
          R[a] = this.i;
          R[a + 1] = v;
          return;
        }
      }
      if (this.t.hash === null) {
        R[a] = undefined;
        return;
      }
      this.it = this.t.hash.entries();
    }
    const s = this.it.next();
    if (s.done) R[a] = undefined;
    else {
      R[a] = s.value[0];
      R[a + 1] = s.value[1];
    }
  }
}

export class IndexIter {
  private i = 0;
  constructor(private t: LuaTable) {}
  step(R: unknown[], a: number) {
    const v = this.t.arr[this.i];
    if (v === undefined) R[a] = undefined;
    else {
      R[a] = ++this.i;
      R[a + 1] = v;
    }
  }
}

export interface Cell {
  v: unknown;
}

export class LuaFunction {
  private id = 0;
  constructor(
    readonly proto: Proto,
    /** Values, or cells for variables that change. */
    readonly ups: unknown[],
    /** What `script` and other per-script globals are for this function. */
    readonly env: Env,
  ) {}
  toString() {
    return `function: ${addr((this.id ||= nextId()))}`;
  }
}

/** The global variables a script sees. */
export interface Env {
  globals: Map<string, unknown>;
  /** Shared by every script (print, game, …). */
  base: Map<string, unknown>;
}

export type NativeFn = (...args: any[]) => unknown;

/** pcall and friends: the VM runs these itself so what they call can wait. */
export class VmFunction {
  constructor(
    readonly kind: 'pcall' | 'xpcall',
  ) {}
  toString() {
    return `function: builtin: ${this.kind}`;
  }
}

/** Anything a script can hold that isn't a plain Luau value. */
export abstract class Host {
  abstract get luaType(): string;
  luaIndex(key: unknown): unknown {
    throw new LuaError(`${String(key)} is not a valid member of ${this.luaType}`);
  }
  luaNewIndex(key: unknown, _v: unknown): void {
    throw new LuaError(`${String(key)} is not a valid member of ${this.luaType}`);
  }
  luaArith?(op: string, a: unknown, b: unknown): unknown;
  luaEq?(o: Host): boolean;
  luaLess?(o: Host, orEqual: boolean): boolean;
  luaCall?(...args: unknown[]): unknown;
  luaLen?(): number;
  /** Values that count as the same table key (Vector3, EnumItem copies) share this text. */
  luaKey?(): string;
}

const interned = new Map<string, unknown>();
function canon(k: object): unknown {
  const key = (k as Host).luaKey?.();
  if (key === undefined) return k;
  const seen = interned.get(key);
  if (seen !== undefined) return seen;
  if (interned.size > 200000) interned.clear();
  interned.set(key, k);
  return k;
}

/** An error raised with error() or by the engine. `value` is what pcall returns. */
export class LuaError extends Error {
  /** Where it happened, once known: "Workspace.Script:12: " is already part of a string value. */
  placed = false;
  trace = '';
  /** pcall can't catch this one (the game stopped, or the script ran too long). */
  fatal = false;
  constructor(
    public value: unknown,
    public level = 1,
  ) {
    super(typeof value === 'string' ? value : 'Luau error');
  }
}

let ids = 0;
function nextId() {
  return ++ids;
}
const addr = (id: number) => `0x${(0x55d0c0000000 + id * 0x40).toString(16).padStart(16, '0')}`;
const natIds = new WeakMap<object, number>();

export function typeName(v: unknown): string {
  switch (typeof v) {
    case 'undefined': return 'nil';
    case 'boolean': return 'boolean';
    case 'number': return 'number';
    case 'string': return 'string';
    case 'function': return 'function';
  }
  if (v === null) return 'nil';
  if (v instanceof LuaTable) return 'table';
  if (v instanceof LuaFunction || v instanceof VmFunction) return 'function';
  if (v instanceof Host) return v.luaType;
  return 'userdata';
}

/** `type(v)`: Roblox objects are userdata (Vector3 is a "vector"). */
export function basicType(v: unknown): string {
  const t = typeName(v);
  if (v instanceof Host) return t === 'thread' || t === 'buffer' ? t : t === 'Vector3' ? 'vector' : 'userdata';
  return t;
}

export function numToString(n: number): string {
  if (Number.isInteger(n)) {
    if (n === 0) return Object.is(n, -0) ? '-0' : '0';
    if (Math.abs(n) < 1e21) return String(n);
  }
  if (n !== n) return 'nan';
  if (n === Infinity) return 'inf';
  if (n === -Infinity) return '-inf';
  return String(n).replace(/e([+-])(\d)$/, 'e$10$2');
}

export function tostr(v: unknown): string {
  switch (typeof v) {
    case 'string': return v;
    case 'number': return numToString(v);
    case 'undefined': return 'nil';
    case 'boolean': return v ? 'true' : 'false';
    case 'function': {
      let id = natIds.get(v);
      if (!id) natIds.set(v, (id = nextId()));
      return `function: ${addr(id)}`;
    }
  }
  if (v instanceof LuaTable && v.meta) {
    const name = v.meta.getStr('__type');
    if (typeof name === 'string') return v.toString().replace('table', name);
  }
  return String(v);
}

/** A string or number as a number, or undefined. */
export function tonum(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (/^[+-]?0x[0-9a-f]+$/i.test(s)) return s[0] === '-' ? -Number(s.slice(1)) : Number(s.replace('+', ''));
  if (/^[+-]?0b[01]+$/i.test(s)) return (s[0] === '-' ? -1 : 1) * parseInt(s.replace(/^[+-]?0b/i, ''), 2);
  if (/^[+-]?(\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(e[+-]?\d+)?$/i.test(s)) return Number(s.replace(/_/g, ''));
  if (/^[+-]?(inf|infinity)$/i.test(s)) return s[0] === '-' ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(s)) return NaN;
  return undefined;
}

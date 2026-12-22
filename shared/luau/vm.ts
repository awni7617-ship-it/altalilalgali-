// The Luau virtual machine: runs compiled scripts, with every running function kept in a frame
// of our own rather than on JavaScript's stack. That's what lets a script stop in the middle
// (task.wait, an event's Wait, WaitForChild) and carry on later.

import { generate, Op, type Proto } from './compiler';
import { parse } from './parser';
import { byteLength } from './lstring';
import { Host, IndexIter, LuaError, LuaFunction, LuaTable, TableIter, tonum, tostr, typeName, VmFunction, type Cell, type Env } from './value';

const enum Kind {
  Lua,
  Pcall,
  Xpcall,
}

export class Frame {
  /** The instruction it's at (for a call in progress: the call). */
  pc = 0;
  /** Where the results of the call in progress go: first register, and how many + 1 (0 = all). */
  wantA = 0;
  wantC = 0;
  /** End of an open list of values (all results of a call, or ...). */
  top = 0;
  handler: unknown;
  constructor(
    public kind: Kind,
    public fn: LuaFunction | null,
    public R: unknown[],
    public varargs: unknown[] | null,
  ) {}
}

export type Status = 'suspended' | 'running' | 'normal' | 'dead';

/** A coroutine. Every script and every event handler runs in one. */
export class Thread extends Host {
  frames: Frame[] = [];
  status: Status = 'suspended';
  /** Set until it first runs. */
  start: { fn: unknown; args: unknown[] } | null = null;
  /** Told when it finishes or fails. */
  onDone?: (ok: boolean, values: unknown[]) => void;
  /** Who started it: the script it belongs to (copied to the threads it starts). */
  owner: unknown = null;
  /** Waiting for something: cancel() calls this. */
  cancelWait?: () => void;
  private id = 0;
  get luaType() {
    return 'thread';
  }
  toString() {
    return `thread: 0x${(0x7f0000000000 + (this.id ||= ++threads) * 0x80).toString(16).padStart(16, '0')}`;
  }
}
let threads = 0;

/** Returned by a native function to pause the thread. `begin` gets a one-time resume function. */
export class Yield {
  constructor(readonly begin: (th: Thread) => void) {}
}

const YIELDED: unknown[] = [];

const EMPTY: unknown[] = [];

export interface VMOptions {
  /** An error nobody caught. */
  onError?: (th: Thread, err: LuaError) => void;
  /** How long one script may run without a pause (ms). */
  timeLimit?: number;
}

export class VM {
  base = new Map<string, unknown>();
  current: Thread | null = null;
  strings = new LuaTable();
  timeLimit: number;
  stopped = false;
  private onError: (th: Thread, err: LuaError) => void;
  private ticks = 0;
  private started = 0;
  private depth = 0;

  constructor(opts: VMOptions = {}) {
    this.timeLimit = opts.timeLimit ?? 5000;
    this.onError = opts.onError ?? (() => undefined);
  }

  compile(src: string, chunk: string): Proto {
    return generate(parse(src, chunk), chunk);
  }

  /** A script's main function, with its own globals (script, _G …). */
  load(src: string, chunk: string, globals: Record<string, unknown> = {}): LuaFunction {
    const env: Env = { globals: new Map(Object.entries(globals)), base: this.base };
    return new LuaFunction(this.compile(src, chunk), [], env);
  }

  // ---- threads -----------------------------------------------------------------------------

  thread(fn: unknown, args: unknown[] = [], owner: unknown = this.current?.owner ?? null): Thread {
    const th = new Thread();
    th.start = { fn, args };
    th.owner = owner;
    return th;
  }

  /** Start (or continue) a thread from the outside; errors go to onError. */
  run(th: Thread, args: unknown[] = EMPTY): void {
    if (th.status !== 'suspended' || this.stopped) return;
    try {
      this.resume(th, args);
    } catch (e) {
      const err = asLuaError(e);
      if (th.onDone) th.onDone(false, [err.value]);
      if (!this.stopped) this.onError(th, err);
    }
  }

  /** Run until the thread waits or ends. Returns undefined when it's waiting (values given to
   * coroutine.yield are in `yielded`), else its results. Throws the error it died with. */
  yielded: unknown[] = EMPTY;
  resume(th: Thread, args: unknown[]): unknown[] | undefined {
    if (th.status !== 'suspended') throw new LuaError(th.status === 'dead' ? 'cannot resume dead coroutine' : `cannot resume ${th.status} coroutine`, 0);
    if (this.depth > 180) throw new LuaError('stack overflow (too many coroutines inside each other)', 0);
    const prev = this.current;
    if (prev) prev.status = 'normal';
    if (this.depth === 0) this.started = now();
    this.depth++;
    this.current = th;
    th.status = 'running';
    th.cancelWait = undefined;
    this.yielded = EMPTY;
    let ended = true;
    try {
      let vals: unknown[];
      if (th.start) {
        const s = th.start;
        th.start = null;
        vals = this.enter(th, s.fn, s.args.length ? s.args : args, 0);
      } else vals = this.loop(th, 0, args);
      if (vals === YIELDED) {
        ended = false;
        return undefined;
      }
      th.onDone?.(true, vals);
      return vals;
    } finally {
      this.depth--;
      if (ended) {
        th.status = 'dead';
        th.frames.length = 0;
      } else if (th.status === 'running') th.status = 'suspended';
      this.current = prev;
      if (prev) prev.status = 'running';
    }
  }

  /** Stop a thread for good. */
  cancel(th: Thread) {
    if (th.status === 'dead') return;
    if (th.status === 'running' || th.status === 'normal') throw new LuaError('cannot cancel thread');
    th.cancelWait?.();
    th.cancelWait = undefined;
    th.status = 'dead';
    th.frames.length = 0;
    th.start = null;
  }

  /** Call a function right now from JavaScript (a sort's comparator, a metamethod). It can't wait. */
  call(fn: unknown, ...args: unknown[]): unknown[] {
    const th = this.current;
    if (!th) throw new LuaError('no running thread');
    if (++this.depth > 180) {
      this.depth--;
      throw new LuaError('stack overflow');
    }
    const base = th.frames.length;
    try {
      const vals = this.enter(th, fn, args, base);
      if (vals === YIELDED) {
        th.cancelWait?.();
        th.cancelWait = undefined;
        th.frames.length = base;
        throw new LuaError('attempt to yield across metamethod/C-call boundary');
      }
      return vals;
    } finally {
      this.depth--;
    }
  }
  call1(fn: unknown, ...args: unknown[]): unknown {
    return this.call(fn, ...args)[0];
  }

  /** Call `fn` on top of the thread's frames and run until it returns to depth `base`. */
  private enter(th: Thread, fn: unknown, args: unknown[], base: number): unknown[] {
    if (fn instanceof LuaFunction) {
      th.frames.push(this.frame(fn, args));
      return this.loop(th, base, null);
    }
    if (fn instanceof VmFunction) {
      const target = this.guard(th, fn, args);
      if (!target) return this.loop(th, base, null, new LuaError('missing argument #1'));
      return this.enterGuarded(th, target.fn, target.args, base);
    }
    const r = this.native(fn, args);
    if (r instanceof Yield) {
      r.begin(th);
      // When it continues, the values it gets are the results.
      th.frames.push(new Frame(Kind.Pcall, null, EMPTY, null));
      th.frames[th.frames.length - 1].handler = PASS;
      return YIELDED;
    }
    return r === undefined ? [undefined] : Array.isArray(r) ? r : [r];
  }

  private enterGuarded(th: Thread, fn: unknown, args: unknown[], base: number): unknown[] {
    if (fn instanceof LuaFunction) {
      th.frames.push(this.frame(fn, args));
      return this.loop(th, base, null);
    }
    let r: unknown;
    try {
      r = this.native(fn, args);
    } catch (e) {
      return this.loop(th, base, null, e);
    }
    if (r instanceof Yield) {
      r.begin(th);
      return YIELDED;
    }
    return this.loop(th, base, r === undefined ? [undefined] : Array.isArray(r) ? r : [r]);
  }

  /** pcall/xpcall: push the marker frame; returns what to call. */
  private guard(th: Thread, fn: VmFunction, args: unknown[]): { fn: unknown; args: unknown[] } | null {
    const m = new Frame(fn.kind === 'pcall' ? Kind.Pcall : Kind.Xpcall, null, EMPTY, null);
    if (fn.kind === 'xpcall') m.handler = args[1];
    th.frames.push(m);
    if (!args.length) return null;
    return { fn: args[0], args: args.slice(fn.kind === 'pcall' ? 1 : 2) };
  }

  private frame(fn: LuaFunction, args: unknown[]): Frame {
    const p = fn.proto;
    const R = new Array(p.regs);
    const n = p.params;
    for (let i = 0; i < n; i++) R[i] = args[i];
    return new Frame(Kind.Lua, fn, R, p.vararg ? args.slice(n) : null);
  }

  /** Call something that isn't a Luau function. */
  private native(fn: unknown, args: unknown[]): unknown {
    if (typeof fn === 'function') return fn(...args);
    if (fn instanceof LuaTable) {
      const h = fn.meta?.getStr('__call');
      if (h !== undefined) return this.call(h, fn, ...args);
    }
    if (fn instanceof Host && fn.luaCall) return fn.luaCall(...args);
    throw new LuaError(`attempt to call a ${typeName(fn)} value`);
  }

  // ---- values ------------------------------------------------------------------------------

  index(o: unknown, k: unknown): unknown {
    for (let hops = 0; hops < 100; hops++) {
      if (o instanceof LuaTable) {
        const v = o.get(k);
        if (v !== undefined || o.meta === null) return v;
        const h = o.meta.getStr('__index');
        if (h === undefined) return undefined;
        if (typeof h === 'function') return first(h(o, k));
        if (h instanceof LuaFunction) return this.call1(h, o, k);
        o = h;
        continue;
      }
      if (o instanceof Host) return o.luaIndex(k);
      if (typeof o === 'string') return this.strings.get(k);
      throw new LuaError(`attempt to index ${typeName(o)} with ${typeof k === 'string' ? `'${k}'` : typeName(k)}`);
    }
    throw new LuaError("'__index' chain too long; possible loop");
  }

  setIndex(o: unknown, k: unknown, v: unknown): void {
    for (let hops = 0; hops < 100; hops++) {
      if (o instanceof LuaTable) {
        if (o.meta !== null && o.get(k) === undefined) {
          const h = o.meta.getStr('__newindex');
          if (h !== undefined) {
            if (typeof h === 'function') h(o, k, v);
            else if (h instanceof LuaFunction) this.call(h, o, k, v);
            else {
              o = h;
              continue;
            }
            return;
          }
        }
        if (o.frozen) throw new LuaError('attempt to modify a readonly table');
        if (k === undefined) throw new LuaError('table index is nil');
        o.set(k, v);
        return;
      }
      if (o instanceof Host) return o.luaNewIndex(k, v);
      throw new LuaError(`attempt to index ${typeName(o)} with ${typeof k === 'string' ? `'${k}'` : typeName(k)}`);
    }
    throw new LuaError("'__newindex' chain too long; possible loop");
  }

  arith(op: 'add' | 'sub' | 'mul' | 'div' | 'mod' | 'pow' | 'idiv' | 'unm', a: unknown, b: unknown): unknown {
    const x = typeof a === 'string' ? tonum(a) : a;
    const y = typeof b === 'string' ? tonum(b) : b;
    if (typeof x === 'number' && typeof y === 'number') {
      switch (op) {
        case 'add': return x + y;
        case 'sub': return x - y;
        case 'mul': return x * y;
        case 'div': return x / y;
        case 'mod': return x - Math.floor(x / y) * y;
        case 'pow': return x ** y;
        case 'idiv': return Math.floor(x / y);
        case 'unm': return -x;
      }
    }
    const h = meta(a, `__${op}`) ?? meta(b, `__${op}`);
    if (h !== undefined) return this.call1(h, a, b);
    for (const h2 of [a, b])
      if (h2 instanceof Host && h2.luaArith) {
        const r = h2.luaArith(op, a, b);
        if (r !== undefined) return r;
      }
    if (op === 'unm') throw new LuaError(`attempt to perform arithmetic (unm) on ${typeName(a)}`);
    throw new LuaError(`attempt to perform arithmetic (${op}) on ${typeName(a) === typeName(b) ? typeName(a) : `${typeName(a)} and ${typeName(b)}`}`);
  }

  eq(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (a instanceof Host) return a.luaEq !== undefined && b instanceof Host && a.luaEq(b);
    if (a instanceof LuaTable && b instanceof LuaTable && a.meta && b.meta) {
      const h = a.meta.getStr('__eq');
      if (h !== undefined && h === b.meta.getStr('__eq')) return truthy(this.call1(h, a, b));
    }
    return false;
  }

  less(a: unknown, b: unknown, orEqual: boolean): boolean {
    if (typeof a === 'number' && typeof b === 'number') return orEqual ? a <= b : a < b;
    if (typeof a === 'string' && typeof b === 'string') return orEqual ? a <= b : a < b;
    const name = orEqual ? '__le' : '__lt';
    const h = meta(a, name) ?? meta(b, name);
    if (h !== undefined) return truthy(this.call1(h, a, b));
    if (a instanceof Host && b instanceof Host && a.luaLess) return a.luaLess(b, orEqual);
    throw new LuaError(`attempt to compare ${typeName(a)} ${orEqual ? '<=' : '<'} ${typeName(b)}`);
  }

  concat(a: unknown, b: unknown): unknown {
    const ta = typeof a;
    const tb = typeof b;
    if ((ta === 'string' || ta === 'number') && (tb === 'string' || tb === 'number')) return tostr(a) + tostr(b);
    const h = meta(a, '__concat') ?? meta(b, '__concat');
    if (h !== undefined) return this.call1(h, a, b);
    throw new LuaError(`attempt to concatenate ${typeName(a)} with ${typeName(b)}`);
  }

  len(v: unknown): unknown {
    if (typeof v === 'string') return byteLength(v);
    if (v instanceof LuaTable) {
      const h = v.meta?.getStr('__len');
      if (h !== undefined) return this.call1(h, v);
      return v.arr.length;
    }
    if (v instanceof Host && v.luaLen) return v.luaLen();
    throw new LuaError(`attempt to get length of a ${typeName(v)} value`);
  }

  tostring(v: unknown): string {
    if (typeof v === 'string') return v;
    if (v instanceof LuaTable && v.meta) {
      const h = v.meta.getStr('__tostring');
      if (h !== undefined) {
        const s = this.call1(h, v);
        if (typeof s !== 'string') throw new LuaError("'__tostring' must return a string");
        return s;
      }
    }
    return tostr(v);
  }

  /** "Workspace.Script:12" for the function `level` calls up (1 = the one running). */
  where(th: Thread, level: number): { chunk: string; line: number; name: string } | undefined {
    for (let i = th.frames.length - 1; i >= 0; i--) {
      const f = th.frames[i];
      if (--level > 0) continue;
      // Called straight from pcall: there's no line of Luau to point at.
      return f.fn ? { chunk: f.fn.proto.chunk, line: f.fn.proto.lines[f.pc >> 2] ?? 0, name: f.fn.proto.name } : undefined;
    }
    return undefined;
  }

  traceback(th: Thread | null): string {
    if (!th) return '';
    const out: string[] = [];
    for (let i = th.frames.length - 1; i >= 0 && out.length < 40; i--) {
      const f = th.frames[i];
      if (f.fn) out.push(`${f.fn.proto.chunk}:${f.fn.proto.lines[f.pc >> 2] ?? 0}${f.fn.proto.name ? ` function ${f.fn.proto.name}` : ''}`);
    }
    return out.join('\n');
  }

  /** Give an error its "Script:12: " prefix and a traceback, once. */
  private place(th: Thread, e: unknown): LuaError {
    const err = asLuaError(e);
    if (!err.placed) {
      err.placed = true;
      if (typeof err.value === 'string' && err.level > 0) {
        const w = this.where(th, err.level);
        if (w) err.value = `${w.chunk}:${w.line}: ${err.value}`;
      }
      err.trace = this.traceback(th);
    }
    return err;
  }

  private tooLong() {
    this.ticks = 0;
    if (this.stopped) {
      const e = new LuaError('the game stopped', 0);
      e.fatal = true;
      throw e;
    }
    if (now() - this.started > this.timeLimit) {
      const e = new LuaError('Script timeout: exhausted allowed execution time');
      e.fatal = true;
      throw e;
    }
  }

  // ---- the machine -------------------------------------------------------------------------

  /**
   * Run the thread's top frame until the frames are back down to `base`. `vals` (if given) are
   * the results of the call the top frame was waiting for; `raise` is an error it failed with.
   */
  private loop(th: Thread, base: number, vals: unknown[] | null, raise?: unknown): unknown[] {
    const frames = th.frames;
    let f!: Frame;
    let R!: unknown[];
    let K!: unknown[];
    let code!: Int32Array;
    let ups!: unknown[];
    let fn!: LuaFunction;
    let pc = 0;
    for (;;) {
      try {
        if (raise !== undefined) {
          const e = raise;
          raise = undefined;
          throw e;
        }
        // Hand results to the frame waiting for them, or start/continue the top frame.
        const resumed = vals !== null;
        for (;;) {
          if (vals !== null) {
            if (frames.length === base) return vals;
            f = frames[frames.length - 1];
            if (f.kind !== Kind.Lua) {
              frames.pop();
              if (f.handler !== PASS) vals = [true, ...vals];
              continue;
            }
            const a = f.wantA;
            const c = f.wantC;
            R = f.R;
            if (c === 0) {
              for (let i = 0; i < vals.length; i++) R[a + i] = vals[i];
              f.top = a + vals.length;
            } else for (let i = 0; i < c - 1; i++) R[a + i] = vals[i];
            vals = null;
          } else {
            f = frames[frames.length - 1];
            R = f.R;
          }
          break;
        }
        fn = f.fn!;
        K = fn.proto.k;
        code = fn.proto.code;
        ups = fn.ups;
        // f.pc is the instruction it's at: a call that just finished carries on after it.
        pc = resumed ? f.pc + 4 : f.pc;

        // eslint-disable-next-line no-constant-condition
        run: for (;;) {
          const a = code[pc + 1];
          const b = code[pc + 2];
          const c = code[pc + 3];
          switch (code[pc]) {
            case Op.MOVE:
              R[a] = b >= 0 ? R[b] : K[~b];
              break;
            case Op.NIL:
              for (let i = 0; i < b; i++) R[a + i] = undefined;
              break;
            case Op.GETUP:
              R[a] = ups[b];
              break;
            case Op.GETUPC:
              R[a] = (ups[b] as Cell).v;
              break;
            case Op.SETUPC:
              (ups[a] as Cell).v = b >= 0 ? R[b] : K[~b];
              break;
            case Op.NEWCELL:
              R[a] = { v: R[a] };
              break;
            case Op.GETCELL:
              R[a] = (R[b] as Cell).v;
              break;
            case Op.SETCELL:
              (R[a] as Cell).v = b >= 0 ? R[b] : K[~b];
              break;
            case Op.GETGLOBAL: {
              const name = K[b] as string;
              const v = fn.env.globals.get(name);
              R[a] = v === undefined ? fn.env.base.get(name) : v;
              break;
            }
            case Op.SETGLOBAL:
              fn.env.globals.set(K[a] as string, b >= 0 ? R[b] : K[~b]);
              break;
            case Op.GETFIELD: {
              const o = R[b];
              const k = K[c] as string;
              if (o instanceof LuaTable) {
                const v = o.hash === null ? undefined : o.hash.get(k);
                if (v !== undefined || o.meta === null) {
                  R[a] = v;
                  break;
                }
              } else if (o instanceof Host) {
                f.pc = pc;
                R[a] = o.luaIndex(k);
                break;
              }
              f.pc = pc;
              R[a] = this.index(o, k);
              break;
            }
            case Op.GETINDEX: {
              const o = R[b];
              const k = c >= 0 ? R[c] : K[~c];
              if (o instanceof LuaTable) {
                const v = o.get(k);
                if (v !== undefined || o.meta === null) {
                  R[a] = v;
                  break;
                }
              }
              f.pc = pc;
              R[a] = this.index(o, k);
              break;
            }
            case Op.SETFIELD: {
              const o = R[a];
              const v = c >= 0 ? R[c] : K[~c];
              if (o instanceof LuaTable && o.meta === null && !o.frozen) {
                if (v === undefined) o.hash?.delete(K[b]);
                else {
                  if (o.hash === null) o.hash = new Map();
                  o.hash.set(K[b], v);
                }
                break;
              }
              f.pc = pc;
              this.setIndex(o, K[b], v);
              break;
            }
            case Op.SETINDEX: {
              const o = R[a];
              const k = b >= 0 ? R[b] : K[~b];
              const v = c >= 0 ? R[c] : K[~c];
              if (o instanceof LuaTable && o.meta === null && !o.frozen && k !== undefined) {
                f.pc = pc;
                o.set(k, v);
                break;
              }
              f.pc = pc;
              this.setIndex(o, k, v);
              break;
            }
            case Op.SELF: {
              const o = R[b];
              const k = K[c] as string;
              f.pc = pc;
              R[a + 1] = o;
              const m = o instanceof Host ? o.luaIndex(k) : this.index(o, k);
              if (m === undefined) throw new LuaError(`attempt to call missing method '${k}' of ${typeName(o)}`);
              R[a] = m;
              break;
            }
            case Op.ADD: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = x + y;
              else {
                f.pc = pc;
                R[a] = this.arith('add', x, y);
              }
              break;
            }
            case Op.SUB: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = x - y;
              else {
                f.pc = pc;
                R[a] = this.arith('sub', x, y);
              }
              break;
            }
            case Op.MUL: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = x * y;
              else {
                f.pc = pc;
                R[a] = this.arith('mul', x, y);
              }
              break;
            }
            case Op.DIV: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = x / y;
              else {
                f.pc = pc;
                R[a] = this.arith('div', x, y);
              }
              break;
            }
            case Op.MOD: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = x - Math.floor(x / y) * y;
              else {
                f.pc = pc;
                R[a] = this.arith('mod', x, y);
              }
              break;
            }
            case Op.POW: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = x ** y;
              else {
                f.pc = pc;
                R[a] = this.arith('pow', x, y);
              }
              break;
            }
            case Op.IDIV: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              if (typeof x === 'number' && typeof y === 'number') R[a] = Math.floor(x / y);
              else {
                f.pc = pc;
                R[a] = this.arith('idiv', x, y);
              }
              break;
            }
            case Op.CONCAT: {
              f.pc = pc;
              let s = R[b + c - 1];
              for (let i = c - 2; i >= 0; i--) {
                const x = R[b + i];
                s = typeof x === 'string' && typeof s === 'string' ? x + s : this.concat(x, s);
              }
              R[a] = s;
              break;
            }
            case Op.UNM: {
              const x = b >= 0 ? R[b] : K[~b];
              if (typeof x === 'number') R[a] = -x;
              else {
                f.pc = pc;
                R[a] = this.arith('unm', x, x);
              }
              break;
            }
            case Op.NOT: {
              const x = b >= 0 ? R[b] : K[~b];
              R[a] = x === undefined || x === false;
              break;
            }
            case Op.LEN: {
              const x = b >= 0 ? R[b] : K[~b];
              if (x instanceof LuaTable && x.meta === null) R[a] = x.arr.length;
              else {
                f.pc = pc;
                R[a] = this.len(x);
              }
              break;
            }
            case Op.EQ: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              f.pc = pc;
              R[a] = x === y || (typeof x === 'object' && this.eq(x, y));
              break;
            }
            case Op.NE: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              f.pc = pc;
              R[a] = !(x === y || (typeof x === 'object' && this.eq(x, y)));
              break;
            }
            case Op.LT: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              f.pc = pc;
              R[a] = typeof x === 'number' && typeof y === 'number' ? x < y : this.less(x, y, false);
              break;
            }
            case Op.LE: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              f.pc = pc;
              R[a] = typeof x === 'number' && typeof y === 'number' ? x <= y : this.less(x, y, true);
              break;
            }
            case Op.JMP:
              pc = a;
              continue run;
            case Op.LOOP:
              if (++this.ticks > 20000) {
                f.pc = pc;
                this.tooLong();
              }
              pc = a;
              continue run;
            case Op.JF: {
              const x = b >= 0 ? R[b] : K[~b];
              if (x === undefined || x === false) {
                pc = a;
                continue run;
              }
              break;
            }
            case Op.JT: {
              const x = b >= 0 ? R[b] : K[~b];
              if (x !== undefined && x !== false) {
                pc = a;
                continue run;
              }
              break;
            }
            case Op.JNEQ: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              f.pc = pc;
              if (!(x === y || (typeof x === 'object' && this.eq(x, y)))) {
                pc = a;
                continue run;
              }
              break;
            }
            case Op.JEQ: {
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              f.pc = pc;
              if (x === y || (typeof x === 'object' && this.eq(x, y))) {
                pc = a;
                continue run;
              }
              break;
            }
            case Op.JNLT:
            case Op.JLT:
            case Op.JNLE:
            case Op.JLE: {
              const op = code[pc];
              const x = b >= 0 ? R[b] : K[~b];
              const y = c >= 0 ? R[c] : K[~c];
              const strict = op === Op.JNLT || op === Op.JLT;
              f.pc = pc;
              const r = typeof x === 'number' && typeof y === 'number' ? (strict ? x < y : x <= y) : this.less(x, y, !strict);
              if (r === (op === Op.JLT || op === Op.JLE)) {
                pc = a;
                continue run;
              }
              break;
            }
            case Op.CALL: {
              f.pc = pc;
              const callee = R[a];
              const n = b === 0 ? f.top - a - 1 : b - 1;
              if (callee instanceof LuaFunction) {
                if (++this.ticks > 20000) this.tooLong();
                if (frames.length > 6000) throw new LuaError('stack overflow');
                f.wantA = a;
                f.wantC = c;
                f.pc = pc;
                const p = callee.proto;
                const r2 = new Array(p.regs);
                const np = p.params;
                for (let i = 0; i < np; i++) r2[i] = i < n ? R[a + 1 + i] : undefined;
                let va: unknown[] | null = null;
                if (p.vararg) {
                  va = [];
                  for (let i = np; i < n; i++) va.push(R[a + 1 + i]);
                }
                f = new Frame(Kind.Lua, callee, r2, va);
                frames.push(f);
                fn = callee;
                R = r2;
                K = p.k;
                code = p.code;
                ups = callee.ups;
                pc = 0;
                continue run;
              }
              let r: unknown;
              if (typeof callee === 'function') {
                switch (n) {
                  case 0: r = callee(); break;
                  case 1: r = callee(R[a + 1]); break;
                  case 2: r = callee(R[a + 1], R[a + 2]); break;
                  case 3: r = callee(R[a + 1], R[a + 2], R[a + 3]); break;
                  default: r = callee(...R.slice(a + 1, a + 1 + n));
                }
              } else {
                const args = R.slice(a + 1, a + 1 + n);
                if (callee instanceof VmFunction) {
                  f.wantA = a;
                  f.wantC = c;
                  f.pc = pc;
                  const target = this.guard(th, callee, args);
                  if (!target) throw new LuaError('missing argument #1 (function expected)');
                  if (target.fn instanceof LuaFunction) {
                    frames.push(this.frame(target.fn, target.args));
                    break run;
                  }
                  if (target.fn instanceof VmFunction) {
                    // pcall(pcall, …)
                    const inner = this.guard(th, target.fn, target.args);
                    if (!inner) throw new LuaError('missing argument #1 (function expected)');
                    if (inner.fn instanceof LuaFunction) {
                      frames.push(this.frame(inner.fn, inner.args));
                      break run;
                    }
                    r = this.native(inner.fn, inner.args);
                  } else r = this.native(target.fn, target.args);
                  if (r instanceof Yield) {
                    r.begin(th);
                    return YIELDED;
                  }
                  vals = r === undefined ? [undefined] : Array.isArray(r) ? r : [r];
                  break run;
                }
                if (callee instanceof LuaTable) {
                  const h = callee.meta?.getStr('__call');
                  if (h instanceof LuaFunction) {
                    f.wantA = a;
                    f.wantC = c;
                    f.pc = pc;
                    args.unshift(callee);
                    frames.push(this.frame(h, args));
                    break run;
                  }
                }
                r = this.native(callee, args);
              }
              if (typeof r !== 'object' || r === null) {
                if (c === 2) R[a] = r;
                else if (c === 0) {
                  R[a] = r;
                  f.top = a + 1;
                } else if (c > 2) {
                  R[a] = r;
                  for (let i = 1; i < c - 1; i++) R[a + i] = undefined;
                }
                break;
              }
              if (Array.isArray(r)) {
                if (c === 0) {
                  for (let i = 0; i < r.length; i++) R[a + i] = r[i];
                  f.top = a + r.length;
                } else for (let i = 0; i < c - 1; i++) R[a + i] = r[i];
                break;
              }
              if (r instanceof Yield) {
                f.wantA = a;
                f.wantC = c;
                f.pc = pc;
                r.begin(th);
                return YIELDED;
              }
              if (c === 0) {
                R[a] = r;
                f.top = a + 1;
              } else if (c > 1) {
                R[a] = r;
                for (let i = 1; i < c - 1; i++) R[a + i] = undefined;
              }
              break;
            }
            case Op.RETURN1: {
              const v = a >= 0 ? R[a] : K[~a];
              frames.pop();
              if (frames.length === base) return [v];
              const g = frames[frames.length - 1];
              if (g.kind !== Kind.Lua) {
                vals = [v];
                break run;
              }
              f = g;
              R = f.R;
              const w = f.wantC;
              if (w === 2) R[f.wantA] = v;
              else if (w === 0) {
                R[f.wantA] = v;
                f.top = f.wantA + 1;
              } else if (w > 2) {
                R[f.wantA] = v;
                for (let i = 1; i < w - 1; i++) R[f.wantA + i] = undefined;
              }
              fn = f.fn!;
              K = fn.proto.k;
              code = fn.proto.code;
              ups = fn.ups;
              pc = f.pc + 4;
              continue run;
            }
            case Op.RETURN: {
              const n = b === 0 ? f.top - a : b - 1;
              vals = n === 0 ? EMPTY : R.slice(a, a + n);
              frames.pop();
              break run;
            }
            case Op.VARARG: {
              const va = f.varargs!;
              if (b === 0) {
                for (let i = 0; i < va.length; i++) R[a + i] = va[i];
                f.top = a + va.length;
              } else for (let i = 0; i < b - 1; i++) R[a + i] = va[i];
              break;
            }
            case Op.TABLE:
              R[a] = new LuaTable();
              break;
            case Op.SETLIST: {
              const t = R[a] as LuaTable;
              const n = b === 0 ? f.top - a - 1 : b;
              if (c === t.arr.length + 1 && t.hash === null) {
                const arr = t.arr;
                for (let i = 0; i < n; i++) arr.push(R[a + 1 + i]);
                while (arr.length && arr[arr.length - 1] === undefined) arr.pop();
              } else for (let i = 0; i < n; i++) t.set(c + i, R[a + 1 + i]);
              break;
            }
            case Op.CLOSURE: {
              const p = fn.proto.protos[b];
              const u = p.ups;
              const list = new Array(u.length >> 1);
              const cl = new LuaFunction(p, list, fn.env);
              R[a] = cl;
              for (let i = 0; i < u.length; i += 2) list[i >> 1] = u[i] === 1 ? R[u[i + 1]] : ups[u[i + 1]];
              break;
            }
            case Op.FORPREP: {
              f.pc = pc;
              for (let i = 0; i < 3; i++)
                if (typeof R[a + i] !== 'number') {
                  const n = typeof R[a + i] === 'string' ? tonum(R[a + i]) : undefined;
                  if (n === undefined) throw new LuaError(`invalid 'for' ${['initial value', 'limit', 'step'][i]} (number expected, got ${typeName(R[a + i])})`);
                  R[a + i] = n;
                }
              const from = R[a] as number;
              const to = R[a + 1] as number;
              const step = R[a + 2] as number;
              if (!(step > 0 ? from <= to : from >= to)) {
                pc = b;
                continue run;
              }
              break;
            }
            case Op.FORLOOP: {
              if (++this.ticks > 20000) {
                f.pc = pc;
                this.tooLong();
              }
              const step = R[a + 2] as number;
              const v = (R[a] as number) + step;
              if (step > 0 ? v <= (R[a + 1] as number) : v >= (R[a + 1] as number)) {
                R[a] = v;
                pc = b;
                continue run;
              }
              break;
            }
            case Op.ITERPREP: {
              f.pc = pc;
              const g = R[a];
              if (typeof g === 'function') {
                const t = R[a + 1];
                if (t instanceof LuaTable) {
                  if (g === NEXT && R[a + 2] === undefined) R[a] = new TableIter(t);
                  else if (g === INEXT && t.meta === null && R[a + 2] === 0) R[a] = new IndexIter(t);
                }
              } else if (g instanceof LuaTable) {
                const h = g.meta?.getStr('__iter');
                if (h !== undefined) {
                  const r = this.call(h, g);
                  R[a] = r[0];
                  R[a + 1] = r[1];
                  R[a + 2] = r[2];
                  if (r[0] === NEXT && r[1] instanceof LuaTable && r[2] === undefined) R[a] = new TableIter(r[1]);
                } else if (!g.meta?.getStr('__call')) R[a] = new TableIter(g);
              } else if (!(g instanceof LuaFunction) && !(g instanceof Host && g.luaCall)) {
                throw new LuaError(`attempt to iterate over a ${typeName(g)} value`);
              }
              break;
            }
            case Op.ITERCALL: {
              const g = R[a];
              if (g instanceof TableIter || g instanceof IndexIter) {
                g.step(R, a + 3);
                for (let i = 2; i < b; i++) R[a + 3 + i] = undefined;
                break;
              }
              if (g instanceof LuaFunction) {
                f.wantA = a + 3;
                f.wantC = b + 1;
                f.pc = pc;
                frames.push(this.frame(g, [R[a + 1], R[a + 2]]));
                break run;
              }
              f.pc = pc;
              const r = this.native(g, [R[a + 1], R[a + 2]]);
              if (r instanceof Yield) {
                f.wantA = a + 3;
                f.wantC = b + 1;
                f.pc = pc;
                r.begin(th);
                return YIELDED;
              }
              if (Array.isArray(r)) for (let i = 0; i < b; i++) R[a + 3 + i] = r[i];
              else {
                R[a + 3] = r;
                for (let i = 1; i < b; i++) R[a + 3 + i] = undefined;
              }
              break;
            }
            case Op.ITERLOOP:
              if (R[a + 3] !== undefined) {
                if (++this.ticks > 20000) {
                  f.pc = pc;
                  this.tooLong();
                }
                R[a + 2] = R[a + 3];
                pc = b;
                continue run;
              }
              break;
            case Op.INTERP: {
              f.pc = pc;
              let s = '';
              for (let i = 0; i < c; i++) s += this.tostring(R[b + i]);
              R[a] = s;
              break;
            }
          }
          pc += 4;
        }
      } catch (e) {
        const err = this.place(th, e);
        if (err.fatal) {
          frames.length = base;
          throw err;
        }
        let i = frames.length - 1;
        while (i >= base && (frames[i].kind === Kind.Lua || frames[i].handler === PASS)) i--;
        if (i < base) {
          frames.length = base;
          throw err;
        }
        const m = frames[i];
        let value: unknown = err.value;
        if (m.kind === Kind.Xpcall) {
          try {
            value = this.call1(m.handler, value);
          } catch (e2) {
            value = asLuaError(e2).value;
          }
        }
        frames.length = i;
        // Results skip the marker (it's gone): false and the error.
        vals = [false, value];
        if (frames.length === base) return vals;
      }
    }
  }
}

/** A marker frame that hands results on as they are (a native call that paused). */
const PASS = { pass: true };

/** next and ipairs' stepper, recognised by the for loop so it can go faster. */
export const NEXT = (t: unknown, k: unknown): unknown => {
  if (!(t instanceof LuaTable)) throw new LuaError(`invalid argument #1 to 'next' (table expected, got ${typeName(t)})`);
  return t.next(k) ?? [undefined];
};
export const INEXT = (t: unknown, i: unknown): unknown => {
  const n = (i as number) + 1;
  const v = (t as LuaTable).get(n);
  return v === undefined ? [undefined] : [n, v];
};

const first = (r: unknown) => (Array.isArray(r) ? r[0] : r);
export const truthy = (v: unknown) => v !== undefined && v !== false;
const now = () => performance.now();

function meta(v: unknown, name: string): unknown {
  return v instanceof LuaTable && v.meta ? v.meta.getStr(name) : undefined;
}

export function asLuaError(e: unknown): LuaError {
  if (e instanceof LuaError) return e;
  if (e instanceof RangeError && /call stack/i.test(e.message)) return new LuaError('stack overflow');
  const err = new LuaError(e instanceof Error ? e.message : String(e));
  if (!(e instanceof SyntaxError)) (err as { cause?: unknown }).cause = e;
  return err;
}

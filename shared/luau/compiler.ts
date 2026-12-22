// Syntax tree → compact bytecode for the VM (vm.ts). Every instruction is four numbers:
// op, a, b, c. Operands marked "rk" are a register when >= 0, or constant ~x when negative.

import type { BinOp, Expr, FuncNode, Local, Stat } from './parser';
import { LuauSyntaxError } from './lexer';

export const enum Op {
  MOVE, // R[a] = rk(b)
  NIL, // R[a..a+b-1] = nil
  GETUP, // R[a] = up[b]
  GETUPC, // R[a] = up[b].v
  SETUPC, // up[a].v = rk(b)
  NEWCELL, // R[a] = cell(R[a])
  GETCELL, // R[a] = R[b].v
  SETCELL, // R[a].v = rk(b)
  GETGLOBAL, // R[a] = globals[K[b]]
  SETGLOBAL, // globals[K[a]] = rk(b)
  GETFIELD, // R[a] = R[b][K[c]]
  GETINDEX, // R[a] = R[b][rk(c)]
  SETFIELD, // R[a][K[b]] = rk(c)
  SETINDEX, // R[a][rk(b)] = rk(c)
  SELF, // R[a+1] = R[b]; R[a] = R[b][K[c]]
  ADD, SUB, MUL, DIV, MOD, POW, IDIV, // R[a] = rk(b) op rk(c)
  CONCAT, // R[a] = R[b] .. … .. R[b+c-1]
  UNM, NOT, LEN, // R[a] = op rk(b)
  EQ, NE, LT, LE, // R[a] = rk(b) op rk(c)
  JMP, // pc = a
  LOOP, // pc = a (backwards: counts towards the time limit)
  JF, // if not rk(b) then pc = a
  JT, // if rk(b) then pc = a
  JNEQ, JEQ, JNLT, JNLE, JLT, JLE, // compare rk(b), rk(c); jump to a when it does (not) hold
  CALL, // R[a..] = R[a](R[a+1..a+b-1]); b = 0: up to top. c-1 results, c = 0: all
  RETURN, // return R[a..a+b-2]; b = 0: up to top
  RETURN1, // return rk(a)
  VARARG, // R[a..a+b-2] = ...; b = 0: all
  TABLE, // R[a] = {}
  SETLIST, // R[a][c..] = R[a+1..a+b]; b = 0: up to top
  CLOSURE, // R[a] = closure(P[b])
  FORPREP, // numeric for: R[a] from, R[a+1] to, R[a+2] step; jump to b when it never runs
  FORLOOP, // next step, jump to b while it lasts
  ITERPREP, // generic for: R[a..a+2]
  ITERCALL, // R[a+3..] = the next values (b of them)
  ITERLOOP, // if R[a+3] ~= nil then R[a+2] = R[a+3]; pc = b
  INTERP, // R[a] = joined tostring(R[b..b+c-1])
}

export interface Proto {
  name: string;
  chunk: string;
  code: Int32Array;
  k: unknown[];
  protos: Proto[];
  /** Pairs: 1 = a register of the enclosing function, 0 = one of its upvalues; then the index. */
  ups: number[];
  params: number;
  vararg: boolean;
  regs: number;
  lines: Int32Array;
  line: number;
}

interface Loop {
  breaks: number[];
  continues: number[];
}

const ARITH: Partial<Record<BinOp, Op>> = { '+': Op.ADD, '-': Op.SUB, '*': Op.MUL, '/': Op.DIV, '%': Op.MOD, '^': Op.POW, '//': Op.IDIV };

class Gen {
  code: number[] = [];
  lines: number[] = [];
  k: unknown[] = [];
  kmap = new Map<unknown, number>();
  protos: Proto[] = [];
  ups: number[] = [];
  upIndex = new Map<Local, number>();
  free = 0;
  max = 2;
  loops: Loop[] = [];
  line = 0;

  constructor(
    private node: FuncNode,
    private chunk: string,
    private parent?: Gen,
  ) {}

  proto(): Proto {
    const f = this.node;
    this.line = f.line;
    for (const p of f.params) p.reg = this.alloc(1);
    for (const p of f.params) if (cell(p)) this.emit(Op.NEWCELL, p.reg);
    this.block(f.body);
    this.emit(Op.RETURN, 0, 1);
    return {
      name: f.name,
      chunk: this.chunk,
      code: Int32Array.from(this.code),
      k: this.k,
      protos: this.protos,
      ups: this.ups,
      params: f.params.length,
      vararg: f.vararg,
      regs: this.max + 2,
      lines: Int32Array.from(this.lines),
      line: f.line,
    };
  }

  // ---- helpers -----------------------------------------------------------------------------

  emit(op: Op, a = 0, b = 0, c = 0): number {
    const at = this.code.length;
    this.code.push(op, a, b, c);
    this.lines.push(this.line);
    return at;
  }
  here() {
    return this.code.length;
  }
  /** Point jumps at `target`. */
  patch(list: number[], target = this.code.length) {
    for (const at of list) this.code[at + 1] = target;
  }
  alloc(n: number): number {
    const r = this.free;
    this.free += n;
    if (this.free > this.max) this.max = this.free;
    return r;
  }
  konst(v: unknown): number {
    // -0 and 0 are the same Map key, but not the same number.
    const key = Object.is(v, -0) ? '\0-0' : v;
    let i = this.kmap.get(key);
    if (i === undefined) {
      i = this.k.length;
      this.k.push(v);
      this.kmap.set(key, i);
    }
    return i;
  }
  up(l: Local): number {
    let i = this.upIndex.get(l);
    if (i !== undefined) return i;
    const p = this.parent!;
    if (l.fn === p.node) this.ups.push(1, l.reg);
    else this.ups.push(0, p.up(l));
    i = this.ups.length / 2 - 1;
    this.upIndex.set(l, i);
    return i;
  }

  // ---- expressions -------------------------------------------------------------------------

  /** The value as an operand: a constant, a plain local's own register, or a new temporary. */
  rk(e: Expr): number {
    switch (e.k) {
      case 'nil':
        return ~this.konst(undefined);
      case 'bool':
      case 'num':
      case 'str':
        return ~this.konst(e.v);
      case 'paren':
        if (e.e.k !== 'call' && e.e.k !== 'method' && e.e.k !== 'vararg') return this.rk(e.e);
        break;
      case 'local':
        if (e.ref.fn === this.node && !cell(e.ref)) return e.ref.reg;
        break;
    }
    const r = this.alloc(1);
    this.expr(e, r);
    return r;
  }
  /** Like rk, but always a register. */
  reg(e: Expr): number {
    const r = this.rk(e);
    if (r >= 0) return r;
    const t = this.alloc(1);
    this.emit(Op.MOVE, t, r);
    return t;
  }

  /** Evaluate into register `dst` (which nothing in `e` may still need). */
  expr(e: Expr, dst: number) {
    const mark = this.free;
    const line = this.line;
    if (e.line) this.line = e.line;
    switch (e.k) {
      case 'nil':
      case 'bool':
      case 'num':
      case 'str':
        this.emit(Op.MOVE, dst, this.rk(e));
        break;
      case 'vararg':
        this.emit(Op.VARARG, dst, 2);
        break;
      case 'func':
        this.closure(e, dst);
        break;
      case 'local': {
        const l = e.ref;
        if (l.fn === this.node) this.emit(cell(l) ? Op.GETCELL : Op.MOVE, dst, l.reg);
        else this.emit(cell(l) ? Op.GETUPC : Op.GETUP, dst, this.up(l));
        break;
      }
      case 'global':
        this.emit(Op.GETGLOBAL, dst, this.konst(e.name));
        break;
      case 'index': {
        const o = this.reg(e.obj);
        if (e.key.k === 'str') {
          this.line = e.line;
          this.emit(Op.GETFIELD, dst, o, this.konst(e.key.v));
        } else {
          const k = this.rk(e.key);
          this.line = e.line;
          this.emit(Op.GETINDEX, dst, o, k);
        }
        break;
      }
      case 'call':
      case 'method': {
        const at = this.call(e, 2);
        if (at !== dst) this.emit(Op.MOVE, dst, at);
        break;
      }
      case 'bin': {
        const op = e.op;
        if (op === '..') {
          // a .. b .. c joins in one go.
          const list: Expr[] = [];
          let x: Expr = e;
          while (x.k === 'bin' && x.op === '..') {
            list.push(x.a);
            x = x.b;
          }
          list.push(x);
          const base = this.alloc(list.length);
          list.forEach((p, i) => this.expr(p, base + i));
          this.line = e.line;
          this.emit(Op.CONCAT, dst, base, list.length);
          break;
        }
        const b = this.rk(e.a);
        const c = this.rk(e.b);
        this.line = e.line;
        const ar = ARITH[op];
        if (ar !== undefined) this.emit(ar, dst, b, c);
        else if (op === '==') this.emit(Op.EQ, dst, b, c);
        else if (op === '~=') this.emit(Op.NE, dst, b, c);
        else if (op === '<') this.emit(Op.LT, dst, b, c);
        else if (op === '<=') this.emit(Op.LE, dst, b, c);
        else if (op === '>') this.emit(Op.LT, dst, c, b);
        else this.emit(Op.LE, dst, c, b);
        break;
      }
      case 'and':
      case 'or': {
        this.expr(e.a, dst);
        const j = this.emit(e.k === 'and' ? Op.JF : Op.JT, 0, dst);
        this.expr(e.b, dst);
        this.patch([j]);
        break;
      }
      case 'un': {
        const b = this.rk(e.a);
        this.line = e.line;
        this.emit(e.op === '-' ? Op.UNM : e.op === '#' ? Op.LEN : Op.NOT, dst, b);
        break;
      }
      case 'if': {
        const no = this.jump(e.cond, false);
        this.expr(e.a, dst);
        const out = this.emit(Op.JMP);
        this.patch(no);
        this.expr(e.b, dst);
        this.patch([out]);
        break;
      }
      case 'interp': {
        const n = e.parts.length;
        const base = this.alloc(Math.max(1, n));
        e.parts.forEach((p, i) => (typeof p === 'string' ? this.emit(Op.MOVE, base + i, ~this.konst(p)) : this.expr(p, base + i)));
        this.emit(Op.INTERP, dst, base, n);
        break;
      }
      case 'paren':
        this.expr(e.e, dst);
        break;
      case 'table':
        this.table(e, dst);
        break;
    }
    this.free = mark;
    this.line = line;
  }

  table(e: Extract<Expr, { k: 'table' }>, dst: number) {
    // Build it in a register of its own, with room after it for the list items.
    const t = this.alloc(1);
    this.emit(Op.TABLE, t);
    let pending = 0;
    let next = 1;
    const mark = this.free;
    const flush = () => {
      if (pending) this.emit(Op.SETLIST, t, pending, next);
      next += pending;
      pending = 0;
      this.free = mark;
    };
    e.items.forEach((it, i) => {
      if (it.key) {
        const m = this.free;
        const key = this.rk(it.key);
        const v = this.rk(it.value);
        if (it.key.k === 'str') this.emit(Op.SETFIELD, t, ~key, v);
        else this.emit(Op.SETINDEX, t, key, v);
        this.free = m;
        return;
      }
      const last = i === e.items.length - 1;
      if (last && multi(it.value)) {
        const r = this.alloc(1);
        this.many(it.value, r, 0);
        this.emit(Op.SETLIST, t, 0, next);
        this.free = mark;
        pending = 0;
        return;
      }
      const r = this.alloc(1);
      this.expr(it.value, r);
      if (++pending >= 50) flush();
    });
    if (pending) flush();
    this.emit(Op.MOVE, dst, t);
  }

  closure(f: FuncNode, dst: number) {
    const p = new Gen(f, this.chunk, this).proto();
    this.protos.push(p);
    this.line = f.line;
    this.emit(Op.CLOSURE, dst, this.protos.length - 1);
  }

  /** A call; its results start at the returned register. `c` = results + 1, or 0 for all. */
  call(e: Extract<Expr, { k: 'call' | 'method' }>, c: number): number {
    const at = this.alloc(1);
    let n = 0;
    if (e.k === 'method') {
      this.alloc(1);
      const mark = this.free;
      const o = this.reg(e.obj);
      this.line = e.line;
      this.emit(Op.SELF, at, o, this.konst(e.name));
      this.free = mark;
      n = 1;
    } else this.expr(e.fn, at);
    let open = false;
    e.args.forEach((x, i) => {
      const r = this.alloc(1);
      if (i === e.args.length - 1 && multi(x)) {
        this.many(x, r, 0);
        open = true;
      } else {
        this.expr(x, r);
        n++;
      }
    });
    this.line = e.line;
    this.emit(Op.CALL, at, open ? 0 : n + 1, c);
    this.free = at + 1;
    return at;
  }

  /** A call or `...` giving `want` values from register r on (want 0 = c field 0: all of them). */
  many(e: Expr, r: number, want: number) {
    if (e.k === 'vararg') {
      this.line = e.line;
      this.emit(Op.VARARG, r, want ? want + 1 : 0);
      return;
    }
    const mark = this.free;
    this.free = r;
    const at = this.call(e as Extract<Expr, { k: 'call' | 'method' }>, want ? want + 1 : 0);
    if (at !== r) throw new Error('luau compiler: call landed in the wrong place');
    this.free = Math.max(mark, r + 1);
  }

  /** Evaluate a list into `n` registers starting at `base` (already allocated). */
  list(exprs: Expr[], base: number, n: number) {
    exprs.forEach((e, i) => {
      const last = i === exprs.length - 1;
      if (i >= n) {
        const t = this.alloc(1);
        this.expr(e, t);
        this.free = t;
      } else if (last && n > exprs.length && multi(e)) {
        const want = n - i;
        const mark = this.free;
        // A call needs its registers to itself: run it on top, then move the results down.
        if (e.k === 'vararg') this.many(e, base + i, want);
        else {
          const at = this.call(e as Extract<Expr, { k: 'call' | 'method' }>, want + 1);
          if (at + want > this.max) this.max = at + want;
          for (let j = 0; j < want; j++) this.emit(Op.MOVE, base + i + j, at + j);
        }
        this.free = mark;
      } else this.expr(e, base + i);
    });
    if (n > exprs.length && !(exprs.length && multi(exprs[exprs.length - 1]))) this.emit(Op.NIL, base + exprs.length, n - exprs.length);
  }

  /** Jump when the condition is `when`; returns the jumps to patch. */
  jump(e: Expr, when: boolean): number[] {
    const mark = this.free;
    try {
      if (e.k === 'paren') return this.jump(e.e, when);
      if (e.k === 'bool' || e.k === 'nil') {
        const v = e.k === 'bool' && e.v;
        return v === when ? [this.emit(Op.JMP)] : [];
      }
      if (e.k === 'un' && e.op === 'not') return this.jump(e.a, !when);
      if (e.k === 'and' || e.k === 'or') {
        // `and` is false as soon as one side is; `or` true as soon as one side is.
        if ((e.k === 'and') !== when) return [...this.jump(e.a, when), ...this.jump(e.b, when)];
        const skip = this.jump(e.a, !when);
        const out = this.jump(e.b, when);
        this.patch(skip);
        return out;
      }
      if (e.k === 'bin' && ['==', '~=', '<', '<=', '>', '>='].includes(e.op)) {
        let b = this.rk(e.a);
        let c = this.rk(e.b);
        this.line = e.line;
        if (e.op === '==') return [this.emit(when ? Op.JEQ : Op.JNEQ, 0, b, c)];
        if (e.op === '~=') return [this.emit(when ? Op.JNEQ : Op.JEQ, 0, b, c)];
        if (e.op === '>' || e.op === '>=') [b, c] = [c, b];
        const lt = e.op === '<' || e.op === '>';
        return [this.emit(lt ? (when ? Op.JLT : Op.JNLT) : when ? Op.JLE : Op.JNLE, 0, b, c)];
      }
      const r = this.rk(e);
      return [this.emit(when ? Op.JT : Op.JF, 0, r)];
    } finally {
      this.free = mark;
    }
  }

  // ---- statements --------------------------------------------------------------------------

  block(body: Stat[]) {
    const mark = this.free;
    for (const s of body) this.stat(s);
    this.free = mark;
  }

  /** Store register or constant `v` in a variable. */
  store(target: Expr, v: number) {
    if (target.k === 'local') {
      const l = target.ref;
      if (l.fn === this.node) this.emit(cell(l) ? Op.SETCELL : Op.MOVE, l.reg, v);
      else this.emit(Op.SETUPC, this.up(l), v);
    } else if (target.k === 'global') this.emit(Op.SETGLOBAL, this.konst(target.name), v);
  }

  stat(s: Stat) {
    const mark = this.free;
    this.line = s.line;
    switch (s.k) {
      case 'localdef': {
        const base = this.alloc(s.locals.length);
        this.list(s.exprs, base, s.locals.length);
        s.locals.forEach((l, i) => {
          l.reg = base + i;
          if (cell(l)) this.emit(Op.NEWCELL, l.reg);
        });
        this.free = base + s.locals.length;
        return;
      }
      case 'localfunc': {
        const r = this.alloc(1);
        s.local.reg = r;
        if (cell(s.local)) {
          this.emit(Op.NIL, r, 1);
          this.emit(Op.NEWCELL, r);
          const t = this.alloc(1);
          this.closure(s.fn, t);
          this.emit(Op.SETCELL, r, t);
        } else this.closure(s.fn, r);
        this.free = r + 1;
        return;
      }
      case 'assign': {
        if (s.targets.length === 1) {
          const t = s.targets[0];
          const e = s.exprs[0];
          if (t.k === 'local' && t.ref.fn === this.node && !cell(t.ref) && ['nil', 'bool', 'num', 'str', 'local', 'global', 'index', 'bin', 'un'].includes(e.k)) this.expr(e, t.ref.reg);
          else if (t.k === 'index') {
            const o = this.reg(t.obj);
            const key = this.rk(t.key);
            const v = this.rk(e);
            this.line = t.line;
            this.put(t, o, key, v);
          } else this.store(t, this.rk(e));
          for (const x of s.exprs.slice(1)) this.rk(x);
          break;
        }
        // Everything is worked out first, then stored.
        const places = s.targets.map((t) => {
          if (t.k !== 'index') return undefined;
          const o = this.alloc(1);
          this.expr(t.obj, o);
          let key = 0;
          if (t.key.k === 'str' || t.key.k === 'num') key = this.rk(t.key);
          else {
            key = this.alloc(1);
            this.expr(t.key, key);
          }
          return { o, key };
        });
        const base = this.alloc(s.targets.length);
        this.list(s.exprs, base, s.targets.length);
        for (let i = s.targets.length - 1; i >= 0; i--) {
          const t = s.targets[i];
          this.line = t.line;
          if (t.k === 'index') this.put(t, places[i]!.o, places[i]!.key, base + i);
          else this.store(t, base + i);
        }
        break;
      }
      case 'compound': {
        const t = s.target;
        const make = (cur: number, dst: number) => {
          if (s.op === '..') {
            const b = this.alloc(2);
            this.emit(Op.MOVE, b, cur);
            this.expr(s.value, b + 1);
            this.line = s.line;
            this.emit(Op.CONCAT, dst, b, 2);
          } else {
            const v = this.rk(s.value);
            this.line = s.line;
            this.emit(ARITH[s.op]!, dst, cur, v);
          }
        };
        if (t.k === 'index') {
          const o = this.reg(t.obj);
          const key = this.rk(t.key);
          const tmp = this.alloc(1);
          this.line = t.line;
          if (t.key.k === 'str') this.emit(Op.GETFIELD, tmp, o, ~key);
          else this.emit(Op.GETINDEX, tmp, o, key);
          make(tmp, tmp);
          this.put(t, o, key, tmp);
        } else if (t.k === 'local' && t.ref.fn === this.node && !cell(t.ref)) make(t.ref.reg, t.ref.reg);
        else {
          const tmp = this.alloc(1);
          this.expr(t, tmp);
          make(tmp, tmp);
          this.store(t, tmp);
        }
        break;
      }
      case 'expr':
        this.call(s.e as Extract<Expr, { k: 'call' | 'method' }>, 1);
        break;
      case 'do':
        this.block(s.body);
        break;
      case 'while': {
        const top = this.here();
        const out = this.jump(s.cond, false);
        const loop = this.enter();
        this.block(s.body);
        this.patch(loop.continues);
        this.emit(Op.LOOP, top);
        this.patch(out);
        this.leave(loop);
        break;
      }
      case 'repeat': {
        const top = this.here();
        const loop = this.enter();
        // The condition can see the body's locals.
        for (const x of s.body) this.stat(x);
        this.patch(loop.continues);
        this.line = s.cond.line;
        const out = this.jump(s.cond, true);
        this.emit(Op.LOOP, top);
        this.patch(out);
        this.leave(loop);
        break;
      }
      case 'ifs': {
        const ends: number[] = [];
        s.arms.forEach((arm, i) => {
          this.line = arm.cond.line;
          const no = this.jump(arm.cond, false);
          this.block(arm.body);
          if (i < s.arms.length - 1 || s.other) ends.push(this.emit(Op.JMP));
          this.patch(no);
        });
        if (s.other) this.block(s.other);
        this.patch(ends);
        break;
      }
      case 'fornum': {
        const base = this.alloc(3);
        this.expr(s.from, base);
        this.expr(s.to, base + 1);
        if (s.step) this.expr(s.step, base + 2);
        else this.emit(Op.MOVE, base + 2, ~this.konst(1));
        const v = this.alloc(1);
        s.v.reg = v;
        const prep = this.emit(Op.FORPREP, base);
        const loop = this.enter();
        const top = this.here();
        this.emit(Op.MOVE, v, base);
        if (cell(s.v)) this.emit(Op.NEWCELL, v);
        this.block(s.body);
        this.patch(loop.continues);
        this.line = s.line;
        this.emit(Op.FORLOOP, base, top);
        this.code[prep + 2] = this.here();
        this.leave(loop);
        break;
      }
      case 'forin': {
        const base = this.alloc(3);
        this.list(s.exprs, base, 3);
        const n = Math.max(2, s.vars.length);
        const v = this.alloc(n);
        s.vars.forEach((l, i) => (l.reg = v + i));
        this.line = s.line;
        this.emit(Op.ITERPREP, base);
        const first = this.emit(Op.JMP);
        const loop = this.enter();
        const top = this.here();
        for (const l of s.vars) if (cell(l)) this.emit(Op.NEWCELL, l.reg);
        this.block(s.body);
        this.patch(loop.continues);
        this.patch([first]);
        this.line = s.line;
        this.emit(Op.ITERCALL, base, n);
        this.emit(Op.ITERLOOP, base, top);
        this.leave(loop);
        break;
      }
      case 'return': {
        const n = s.exprs.length;
        if (n === 1 && !multi(s.exprs[0])) {
          const r = this.rk(s.exprs[0]);
          this.line = s.line;
          this.emit(Op.RETURN1, r);
        } else if (n === 1 && s.exprs[0].k !== 'vararg') {
          const at = this.call(s.exprs[0] as Extract<Expr, { k: 'call' | 'method' }>, 0);
          this.emit(Op.RETURN, at, 0);
        } else {
          const base = this.alloc(Math.max(1, n));
          s.exprs.forEach((e, i) => {
            if (i === n - 1 && multi(e)) this.manyAt(e, base + i);
            else this.expr(e, base + i);
          });
          this.emit(Op.RETURN, base, n && multi(s.exprs[n - 1]) ? 0 : n + 1);
        }
        break;
      }
      case 'break':
        this.loops[this.loops.length - 1].breaks.push(this.emit(Op.JMP));
        break;
      case 'continue':
        this.loops[this.loops.length - 1].continues.push(this.emit(Op.JMP));
        break;
    }
    this.free = mark;
  }

  /** All values of a call or `...`, from register r (the highest one in use) on. */
  manyAt(e: Expr, r: number) {
    this.free = r + 1;
    this.many(e, r, 0);
  }

  put(t: Extract<Expr, { k: 'index' }>, o: number, key: number, v: number) {
    if (t.key.k === 'str') this.emit(Op.SETFIELD, o, ~key, v);
    else this.emit(Op.SETINDEX, o, key, v);
  }

  enter(): Loop {
    const l: Loop = { breaks: [], continues: [] };
    this.loops.push(l);
    return l;
  }
  leave(l: Loop) {
    this.patch(l.breaks);
    this.loops.pop();
  }
}

const cell = (l: Local) => l.captured && l.mutated;
const multi = (e: Expr) => e.k === 'call' || e.k === 'method' || e.k === 'vararg';

export function generate(fn: FuncNode, chunk: string): Proto {
  try {
    return new Gen(fn, chunk).proto();
  } catch (e) {
    if (e instanceof RangeError) throw new LuauSyntaxError(chunk, fn.line, 'Exceeded allowed recursion depth; simplify your expression to make the code compile');
    throw e;
  }
}

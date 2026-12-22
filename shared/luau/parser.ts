// Luau tokens → syntax tree, with every name already resolved to a local, an upvalue or a
// global. Type annotations are read and thrown away (Roblox ignores them when running too).

import { lex, LuauSyntaxError, type Token } from './lexer';

/** A local variable. A captured one that never changes is copied into closures; one that changes
 * lives in a shared cell. */
export interface Local {
  name: string;
  fn: FuncNode;
  captured: boolean;
  mutated: boolean;
  reg: number;
}

export interface FuncNode {
  k: 'func';
  name: string;
  params: Local[];
  vararg: boolean;
  body: Stat[];
  line: number;
  parent?: FuncNode;
}

export type BinOp = '+' | '-' | '*' | '/' | '%' | '^' | '//' | '..' | '==' | '~=' | '<' | '<=' | '>' | '>=';

export type Expr =
  | { k: 'nil'; line: number }
  | { k: 'bool'; v: boolean; line: number }
  | { k: 'num'; v: number; line: number }
  | { k: 'str'; v: string; line: number }
  | { k: 'vararg'; line: number }
  | FuncNode
  | { k: 'local'; ref: Local; line: number }
  | { k: 'global'; name: string; line: number }
  | { k: 'index'; obj: Expr; key: Expr; line: number }
  | { k: 'call'; fn: Expr; args: Expr[]; line: number }
  | { k: 'method'; obj: Expr; name: string; args: Expr[]; line: number }
  | { k: 'bin'; op: BinOp; a: Expr; b: Expr; line: number }
  | { k: 'and'; a: Expr; b: Expr; line: number }
  | { k: 'or'; a: Expr; b: Expr; line: number }
  | { k: 'un'; op: '-' | 'not' | '#'; a: Expr; line: number }
  | { k: 'table'; items: { key?: Expr; value: Expr }[]; line: number }
  | { k: 'if'; cond: Expr; a: Expr; b: Expr; line: number }
  | { k: 'interp'; parts: (string | Expr)[]; line: number }
  | { k: 'paren'; e: Expr; line: number };

export type Stat =
  | { k: 'localdef'; locals: Local[]; exprs: Expr[]; line: number }
  | { k: 'localfunc'; local: Local; fn: FuncNode; line: number }
  | { k: 'assign'; targets: Expr[]; exprs: Expr[]; line: number }
  | { k: 'compound'; op: BinOp; target: Expr; value: Expr; line: number }
  | { k: 'expr'; e: Expr; line: number }
  | { k: 'do'; body: Stat[]; line: number }
  | { k: 'while'; cond: Expr; body: Stat[]; line: number }
  | { k: 'repeat'; cond: Expr; body: Stat[]; line: number }
  | { k: 'ifs'; arms: { cond: Expr; body: Stat[] }[]; other?: Stat[]; line: number }
  | { k: 'fornum'; v: Local; from: Expr; to: Expr; step?: Expr; body: Stat[]; line: number }
  | { k: 'forin'; vars: Local[]; exprs: Expr[]; body: Stat[]; line: number }
  | { k: 'return'; exprs: Expr[]; line: number }
  | { k: 'break'; line: number }
  | { k: 'continue'; line: number };

const BIN: Record<string, [number, number]> = {
  or: [1, 1], and: [2, 2],
  '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3],
  '..': [9, 8],
  '+': [10, 10], '-': [10, 10],
  '*': [11, 11], '/': [11, 11], '//': [11, 11], '%': [11, 11],
  '^': [14, 13],
};
const UNARY = 12;
const COMPOUND = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '^=', '..=']);

class Parser {
  i = 0;
  fn!: FuncNode;
  scopes: Map<string, Local>[] = [];
  loops = 0;
  constructor(
    private toks: Token[],
    private chunk: string,
  ) {}

  get cur() {
    return this.toks[this.i];
  }
  get line() {
    return this.toks[this.i].line;
  }
  peek(n = 1) {
    return this.toks[Math.min(this.i + n, this.toks.length - 1)];
  }
  fail(msg: string, line = this.line): never {
    throw new LuauSyntaxError(this.chunk, line, msg);
  }
  describe(t: Token) {
    return t.t === 'eof' ? '<eof>' : t.t === 'str' ? `"${t.v}"` : `'${t.v}'`;
  }
  is(v: string) {
    const t = this.cur;
    return t.v === v && (t.t === 'op' || t.t === 'keyword');
  }
  accept(v: string) {
    if (!this.is(v)) return false;
    this.i++;
    return true;
  }
  expect(v: string, what: string) {
    if (!this.accept(v)) this.fail(`Expected '${v}' when parsing ${what}, got ${this.describe(this.cur)}`);
  }
  close(v: string, open: string, line: number) {
    if (this.accept(v)) return;
    this.fail(`Expected '${v}' (to close '${open}' at line ${line}), got ${this.describe(this.cur)}`);
  }
  name(what: string): string {
    const t = this.cur;
    if (t.t !== 'name') this.fail(`Expected identifier when parsing ${what}, got ${this.describe(t)}`);
    this.i++;
    return t.v;
  }

  // ---- names -------------------------------------------------------------------------------

  declare(name: string): Local {
    const l = this.make(name);
    this.scopes[this.scopes.length - 1].set(name, l);
    return l;
  }
  make(name: string): Local {
    return { name, fn: this.fn, captured: false, mutated: false, reg: -1 };
  }
  resolve(name: string, line: number): Expr {
    for (let s = this.scopes.length - 1; s >= 0; s--) {
      const l = this.scopes[s].get(name);
      if (l) {
        if (l.fn !== this.fn) l.captured = true;
        return { k: 'local', ref: l, line };
      }
    }
    return { k: 'global', name, line };
  }
  scoped<T>(f: () => T): T {
    this.scopes.push(new Map());
    try {
      return f();
    } finally {
      this.scopes.pop();
    }
  }

  // ---- statements --------------------------------------------------------------------------

  chunkBody(): FuncNode {
    this.fn = { k: 'func', name: '', params: [], vararg: true, body: [], line: 1 };
    this.fn.body = this.block();
    if (this.cur.t !== 'eof') this.fail(`Expected <eof>, got ${this.describe(this.cur)}`);
    return this.fn;
  }

  block(): Stat[] {
    return this.scoped(() => this.stats());
  }

  stats(): Stat[] {
    const out: Stat[] = [];
    for (;;) {
      while (this.accept(';'));
      const t = this.cur;
      if (t.t === 'eof' || (t.t === 'keyword' && (t.v === 'end' || t.v === 'else' || t.v === 'elseif' || t.v === 'until'))) return out;
      const s = this.stat();
      if (s) out.push(s);
      this.accept(';');
      if (s && (s.k === 'return' || s.k === 'break' || s.k === 'continue')) {
        const n = this.cur;
        if (!(n.t === 'eof' || (n.t === 'keyword' && ['end', 'else', 'elseif', 'until'].includes(n.v)))) this.fail(`Expected 'end', got ${this.describe(n)}`);
        return out;
      }
    }
  }

  stat(): Stat | undefined {
    const t = this.cur;
    const line = t.line;
    if (t.t === 'keyword') {
      switch (t.v) {
        case 'if': {
          this.i++;
          const arms: { cond: Expr; body: Stat[] }[] = [];
          let other: Stat[] | undefined;
          let open = line;
          const first = this.expr();
          this.expect('then', 'if statement');
          arms.push({ cond: first, body: this.block() });
          for (;;) {
            if (this.is('elseif')) {
              open = this.line;
              this.i++;
              const c = this.expr();
              this.expect('then', 'if statement');
              arms.push({ cond: c, body: this.block() });
            } else if (this.accept('else')) {
              other = this.block();
              break;
            } else break;
          }
          this.close('end', other ? 'else' : 'then', open);
          return { k: 'ifs', arms, other, line };
        }
        case 'while': {
          this.i++;
          const cond = this.expr();
          this.expect('do', 'while loop');
          const body = this.loop();
          this.close('end', 'do', line);
          return { k: 'while', cond, body, line };
        }
        case 'repeat': {
          this.i++;
          return this.scoped(() => {
            this.loops++;
            const body = this.stats();
            this.loops--;
            this.close('until', 'repeat', line);
            return { k: 'repeat', cond: this.expr(), body, line } as Stat;
          });
        }
        case 'do': {
          this.i++;
          const body = this.block();
          this.close('end', 'do', line);
          return { k: 'do', body, line };
        }
        case 'for':
          return this.forStat();
        case 'function': {
          this.i++;
          const l = this.line;
          const base = this.name('function name');
          let target = this.resolve(base, l);
          let full = base;
          let method = false;
          while (this.is('.') || this.is(':')) {
            const colon = this.is(':');
            this.i++;
            const n = this.name('function name');
            full += (colon ? ':' : '.') + n;
            target = { k: 'index', obj: target, key: { k: 'str', v: n, line: l }, line: l };
            if (colon) {
              method = true;
              break;
            }
          }
          if (target.k === 'local') target.ref.mutated = true;
          const fn = this.funcBody(full, method, line);
          return { k: 'assign', targets: [target], exprs: [fn], line };
        }
        case 'local': {
          this.i++;
          if (this.accept('function')) {
            const n = this.name('variable name');
            const local = this.declare(n);
            return { k: 'localfunc', local, fn: this.funcBody(n, false, line), line };
          }
          const names: string[] = [];
          do {
            names.push(this.name('variable name'));
            if (this.accept(':')) this.type();
            // Lua-style attributes: local x <const> = 1
            if (this.is('<') && this.peek().t === 'name' && this.peek(2).v === '>') this.i += 3;
          } while (this.accept(','));
          const exprs = this.accept('=') ? this.exprList() : [];
          if (exprs.length && exprs[0].k === 'func' && !exprs[0].name) exprs[0].name = names[0];
          return { k: 'localdef', locals: names.map((n) => this.declare(n)), exprs, line };
        }
        case 'return': {
          this.i++;
          const n = this.cur;
          const none = n.t === 'eof' || (n.t === 'keyword' && ['end', 'else', 'elseif', 'until'].includes(n.v)) || (n.t === 'op' && n.v === ';');
          return { k: 'return', exprs: none ? [] : this.exprList(), line };
        }
        case 'break':
          this.i++;
          if (!this.loops) this.fail('break statement must be inside a loop', line);
          return { k: 'break', line };
      }
    }
    if (t.t === 'op' && t.v === '@') {
      // Function attributes (@native, @checked): nothing to do here.
      this.i++;
      this.name('attribute');
      return this.stat();
    }
    if (t.t === 'name') {
      const n = this.peek();
      if (t.v === 'continue' && !(n.t === 'op' && ['=', '.', '(', ':', '[', ',', '{', ...COMPOUND].includes(n.v)) && n.t !== 'str') {
        this.i++;
        if (!this.loops) this.fail('continue statement must be inside a loop', line);
        return { k: 'continue', line };
      }
      if ((t.v === 'type' && n.t === 'name') || (t.v === 'export' && n.t === 'name' && n.v === 'type')) {
        this.typeStat();
        return undefined;
      }
    }
    // Calls and assignments.
    const e = this.primary();
    if (this.is('=') || this.is(',')) {
      const targets = [e];
      while (this.accept(',')) targets.push(this.primary());
      this.expect('=', 'assignment');
      for (const x of targets) this.assignable(x);
      const exprs = this.exprList();
      if (exprs[0].k === 'func' && !exprs[0].name && e.k !== 'call') exprs[0].name = e.k === 'local' ? e.ref.name : e.k === 'global' ? e.name : e.k === 'index' && e.key.k === 'str' ? e.key.v : '';
      return { k: 'assign', targets, exprs, line };
    }
    if (this.cur.t === 'op' && COMPOUND.has(this.cur.v)) {
      const op = this.cur.v.slice(0, -1) as BinOp;
      this.i++;
      this.assignable(e);
      return { k: 'compound', op, target: e, value: this.expr(), line };
    }
    if (e.k !== 'call' && e.k !== 'method') this.fail(`Incomplete statement: expected assignment or a function call`, line);
    return { k: 'expr', e, line };
  }

  assignable(e: Expr) {
    if (e.k === 'local') e.ref.mutated = true;
    else if (e.k !== 'global' && e.k !== 'index') this.fail('Assigned expression must be a variable or a field', e.line);
  }

  loop(): Stat[] {
    this.loops++;
    const b = this.block();
    this.loops--;
    return b;
  }

  forStat(): Stat {
    const line = this.line;
    this.i++;
    const names = [this.name('for loop')];
    if (this.accept(':')) this.type();
    if (this.accept('=')) {
      const from = this.expr();
      this.expect(',', 'index range');
      const to = this.expr();
      const step = this.accept(',') ? this.expr() : undefined;
      this.expect('do', 'for loop');
      return this.scoped(() => {
        const v = this.declare(names[0]);
        const body = this.loop();
        this.close('end', 'do', line);
        return { k: 'fornum', v, from, to, step, body, line } as Stat;
      });
    }
    while (this.accept(',')) {
      names.push(this.name('for loop'));
      if (this.accept(':')) this.type();
    }
    this.expect('in', 'for loop');
    const exprs = this.exprList();
    this.expect('do', 'for loop');
    return this.scoped(() => {
      const vars = names.map((n) => this.declare(n));
      const body = this.loop();
      this.close('end', 'do', line);
      return { k: 'forin', vars, exprs, body, line } as Stat;
    });
  }

  funcBody(name: string, self: boolean, line: number): FuncNode {
    const outer = this.fn;
    const fn: FuncNode = { k: 'func', name, params: [], vararg: false, body: [], line, parent: outer };
    const loops = this.loops;
    this.loops = 0;
    this.fn = fn;
    if (this.accept('<')) this.generics();
    this.expect('(', 'function');
    this.scoped(() => {
      if (self) fn.params.push(this.declare('self'));
      if (!this.is(')')) {
        do {
          if (this.accept('...')) {
            fn.vararg = true;
            if (this.accept(':')) this.typePack();
            break;
          }
          const n = this.name('function parameter');
          if (this.accept(':')) this.type();
          fn.params.push(this.declare(n));
        } while (this.accept(','));
      }
      this.close(')', '(', line);
      if (this.accept(':')) this.returnType();
      fn.body = this.block();
    });
    this.close('end', 'function', line);
    this.fn = outer;
    this.loops = loops;
    return fn;
  }

  // ---- expressions -------------------------------------------------------------------------

  exprList(): Expr[] {
    const out = [this.expr()];
    while (this.accept(',')) out.push(this.expr());
    return out;
  }

  expr(limit = 0): Expr {
    const t = this.cur;
    let left: Expr;
    if (this.accept('not')) left = { k: 'un', op: 'not', a: this.expr(UNARY), line: t.line };
    else if (this.accept('-')) {
      const a = this.expr(UNARY);
      left = a.k === 'num' ? { k: 'num', v: -a.v, line: t.line } : { k: 'un', op: '-', a, line: t.line };
    } else if (this.accept('#')) left = { k: 'un', op: '#', a: this.expr(UNARY), line: t.line };
    else left = this.simple();
    for (;;) {
      const o = this.cur;
      if (o.t !== 'op' && o.t !== 'keyword') break;
      const p = BIN[o.v];
      if (!p || p[0] <= limit) break;
      this.i++;
      const right = this.expr(p[1]);
      if (o.v === 'and' || o.v === 'or') left = { k: o.v, a: left, b: right, line: o.line };
      else left = { k: 'bin', op: o.v as BinOp, a: left, b: right, line: o.line };
    }
    return left;
  }

  /** A value, with an optional `:: Type` after it. */
  simple(): Expr {
    let e = this.atom();
    while (this.accept('::')) {
      this.type();
      if (e.k === 'call' || e.k === 'method' || e.k === 'vararg') e = { k: 'paren', e, line: e.line };
    }
    return e;
  }

  atom(): Expr {
    const t = this.cur;
    const line = t.line;
    switch (t.t) {
      case 'num':
        this.i++;
        return { k: 'num', v: t.n!, line };
      case 'str':
        this.i++;
        return { k: 'str', v: t.v, line };
      case 'interp':
        this.i++;
        return this.interp(t);
      case 'keyword':
        switch (t.v) {
          case 'nil':
            this.i++;
            return { k: 'nil', line };
          case 'true':
          case 'false':
            this.i++;
            return { k: 'bool', v: t.v === 'true', line };
          case 'function':
            this.i++;
            return this.funcBody('', false, line);
          case 'if': {
            this.i++;
            const cond = this.expr();
            this.expect('then', 'if then else expression');
            const a = this.expr();
            let b: Expr;
            if (this.is('elseif')) {
              // Read the rest as a nested if-expression.
              b = this.atomIf();
            } else {
              this.expect('else', 'if then else expression');
              b = this.expr();
            }
            return { k: 'if', cond, a, b, line };
          }
        }
        break;
      case 'op':
        if (t.v === '...') {
          this.i++;
          if (!this.fn.vararg) this.fail("Cannot use '...' outside of a vararg function", line);
          return { k: 'vararg', line };
        }
        if (t.v === '{') return this.table();
        if (t.v === '@') {
          this.i++;
          this.name('attribute');
          return this.atom();
        }
        break;
    }
    return this.primary();
  }

  atomIf(): Expr {
    const line = this.line;
    this.i++; // elseif
    const cond = this.expr();
    this.expect('then', 'if then else expression');
    const a = this.expr();
    if (this.is('elseif')) return { k: 'if', cond, a, b: this.atomIf(), line };
    this.expect('else', 'if then else expression');
    return { k: 'if', cond, a, b: this.expr(), line };
  }

  interp(t: Token): Expr {
    const parts: (string | Expr)[] = [];
    for (const p of t.parts!) {
      if (typeof p === 'string') {
        parts.push(p);
        continue;
      }
      // Parse the {expression} with the same scopes.
      const toks = this.toks;
      const i = this.i;
      this.toks = p;
      this.i = 0;
      const done = () => this.toks[this.i].t === 'eof';
      if (done()) this.fail("Malformed interpolated string, expected expression inside '{}'", t.line);
      parts.push(this.expr());
      if (!done()) this.fail(`Malformed interpolated string, got ${this.describe(this.cur)}`, t.line);
      this.toks = toks;
      this.i = i;
    }
    return { k: 'interp', parts, line: t.line };
  }

  primary(): Expr {
    const t = this.cur;
    let e: Expr;
    if (t.t === 'name') {
      this.i++;
      e = this.resolve(t.v, t.line);
    } else if (this.accept('(')) {
      const inner = this.expr();
      this.close(')', '(', t.line);
      e = { k: 'paren', e: inner, line: t.line };
    } else this.fail(`Expected identifier when parsing expression, got ${this.describe(t)}`);
    for (;;) {
      const c = this.cur;
      if (c.t === 'str' || c.t === 'interp') {
        e = { k: 'call', fn: e, args: this.args(), line: c.line };
        continue;
      }
      if (c.t !== 'op') return e;
      if (c.v === '.') {
        this.i++;
        const l = this.line;
        const n = this.cur;
        // Keywords can't be fields, but the message should still make sense.
        if (n.t !== 'name') this.fail(`Expected identifier when parsing field name, got ${this.describe(n)}`);
        this.i++;
        e = { k: 'index', obj: e, key: { k: 'str', v: n.v, line: l }, line: l };
      } else if (c.v === '[') {
        this.i++;
        const key = this.expr();
        this.close(']', '[', c.line);
        e = { k: 'index', obj: e, key, line: c.line };
      } else if (c.v === ':') {
        this.i++;
        const l = this.line;
        const n = this.name('method name');
        if (this.is('<') && this.peek().v === '<') this.explicitTypes();
        const a = this.cur;
        if (!(this.is('(') || this.is('{') || a.t === 'str' || a.t === 'interp')) this.fail(`Expected '(', '{' or <string> when parsing function call, got ${this.describe(a)}`);
        e = { k: 'method', obj: e, name: n, args: this.args(), line: l };
      } else if (c.v === '(' || c.v === '{') {
        e = { k: 'call', fn: e, args: this.args(), line: c.line };
      } else return e;
    }
  }

  /** f<<number>>(…): explicit type arguments. */
  explicitTypes() {
    this.i += 2;
    while (!(this.is('>') && this.peek().v === '>')) {
      this.type();
      if (!this.accept(',')) break;
    }
    this.expect('>', 'type arguments');
    this.expect('>', 'type arguments');
  }

  args(): Expr[] {
    const t = this.cur;
    if (t.t === 'str') {
      this.i++;
      return [{ k: 'str', v: t.v, line: t.line }];
    }
    if (t.t === 'interp') {
      this.i++;
      return [this.interp(t)];
    }
    if (this.is('{')) return [this.table()];
    this.expect('(', 'function call');
    const args = this.is(')') ? [] : this.exprList();
    this.close(')', '(', t.line);
    return args;
  }

  table(): Expr {
    const line = this.line;
    this.expect('{', 'table literal');
    const items: { key?: Expr; value: Expr }[] = [];
    while (!this.is('}')) {
      const t = this.cur;
      if (this.accept('[')) {
        const key = this.expr();
        this.close(']', '[', t.line);
        this.expect('=', 'table field');
        items.push({ key, value: this.expr() });
      } else if (t.t === 'name' && this.peek().t === 'op' && this.peek().v === '=') {
        this.i += 2;
        const value = this.expr();
        if (value.k === 'func' && !value.name) value.name = t.v;
        items.push({ key: { k: 'str', v: t.v, line: t.line }, value });
      } else items.push({ value: this.expr() });
      if (!this.accept(',') && !this.accept(';')) break;
    }
    this.close('}', '{', line);
    return { k: 'table', items, line };
  }

  // ---- types: read past them ---------------------------------------------------------------

  typeStat() {
    if (this.cur.v === 'export') this.i++;
    this.i++; // type
    if (this.is('function')) {
      // `type function` runs at check time only.
      this.i++;
      const n = this.name('type function name');
      this.funcBody(n, false, this.line);
      return;
    }
    this.name('type name');
    if (this.accept('<')) this.generics();
    this.expect('=', 'type alias');
    this.type();
  }

  generics() {
    while (!this.is('>')) {
      this.name('generic type');
      this.accept('...');
      if (this.accept('=')) this.type();
      if (!this.accept(',')) break;
    }
    this.expect('>', 'generic type list');
  }

  typePack(): void {
    if (this.accept('...')) return this.type();
    this.type();
    this.accept('...');
  }

  returnType() {
    this.typePack();
  }

  type(): void {
    this.accept('|');
    this.accept('&');
    this.typeAtom();
    for (;;) {
      if (this.accept('?')) continue;
      if (this.accept('|') || this.accept('&')) {
        this.typeAtom();
        continue;
      }
      return;
    }
  }

  typeAtom(): void {
    const t = this.cur;
    if (t.t === 'str' || (t.t === 'keyword' && ['nil', 'true', 'false'].includes(t.v))) {
      this.i++;
      return;
    }
    if (t.t === 'name') {
      this.i++;
      if (t.v === 'typeof' && this.is('(')) {
        this.i++;
        this.expr();
        this.expect(')', 'typeof type');
        return;
      }
      while (this.accept('.')) this.name('type');
      if (this.accept('<')) {
        while (!this.is('>')) {
          this.typePack();
          if (!this.accept(',')) break;
        }
        this.expect('>', 'type parameters');
      }
      return;
    }
    if (this.accept('{')) {
      while (!this.is('}')) {
        const c = this.cur;
        if (c.t === 'name' && ['read', 'write'].includes(c.v) && (this.peek().t === 'name' || this.peek().v === '[')) this.i++;
        if (this.accept('[')) {
          this.type();
          this.expect(']', 'table type');
          this.expect(':', 'table type');
          this.type();
        } else if (this.cur.t === 'name' && this.peek().v === ':' && this.peek().t === 'op') {
          this.i += 2;
          this.type();
        } else this.type();
        if (!this.accept(',') && !this.accept(';')) break;
      }
      this.expect('}', 'table type');
      return;
    }
    if (this.accept('<')) {
      this.generics();
      return this.typeAtom();
    }
    if (this.accept('(')) {
      while (!this.is(')')) {
        if (this.cur.t === 'name' && this.peek().v === ':' && this.peek().t === 'op') this.i += 2;
        this.typePack();
        if (!this.accept(',')) break;
      }
      this.expect(')', 'type');
      if (this.accept('->')) this.typePack();
      return;
    }
    this.fail(`Expected type, got ${this.describe(t)}`);
  }
}

export function parse(src: string, chunk: string): FuncNode {
  return new Parser(lex(src, chunk), chunk).chunkBody();
}

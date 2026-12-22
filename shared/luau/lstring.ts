// Lua patterns (find, match, gmatch, gsub) and string.format. Luau strings are bytes; here they
// are ordinary JavaScript strings, turned into bytes only when they hold more than plain ASCII.

import { LuaError, tonum, tostr, typeName } from './value';

export function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return false;
  return true;
}
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** One character per UTF-8 byte. */
export function toBytes(s: string): string {
  if (isAscii(s)) return s;
  let out = '';
  for (const c of s) {
    const u = c.charCodeAt(0);
    if (u < 128) out += c;
    else if (c.length === 1 && u >= 0xdc80 && u <= 0xdcff) out += String.fromCharCode(u - 0xdc00);
    else for (const b of enc.encode(c)) out += String.fromCharCode(b);
  }
  return out;
}
/** Back to normal text. Bytes that don't make whole characters are kept as lone surrogates. */
export function fromBytes(s: string): string {
  if (isAscii(s)) return s;
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 255) return s;
    u[i] = c;
  }
  try {
    return dec.decode(u);
  } catch {
    return s.replace(/[\x80-\xff]/g, (c) => String.fromCharCode(0xdc00 + c.charCodeAt(0)));
  }
}
export const byteLength = (s: string) => (isAscii(s) ? s.length : toBytes(s).length);

const SPECIAL = /[\^$*+?.([%\-]/;
const CAP_POS = -2;
const CAP_OPEN = -1;

class Matcher {
  level = 0;
  caps: { at: number; len: number }[] = [];
  private depth = 0;
  constructor(
    readonly s: string,
    readonly p: string,
  ) {}

  private cls(c: number, k: string): boolean {
    let r: boolean;
    switch (k.toLowerCase()) {
      case 'a': r = (c >= 65 && c <= 90) || (c >= 97 && c <= 122); break;
      case 'd': r = c >= 48 && c <= 57; break;
      case 'l': r = c >= 97 && c <= 122; break;
      case 'u': r = c >= 65 && c <= 90; break;
      case 's': r = c === 32 || (c >= 9 && c <= 13); break;
      case 'w': r = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122); break;
      case 'x': r = (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102); break;
      case 'p': r = (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126); break;
      case 'c': r = c < 32 || c === 127; break;
      case 'g': r = c > 32 && c < 127; break;
      default: return k.charCodeAt(0) === c;
    }
    return k >= 'A' && k <= 'Z' ? !r : r;
  }

  private classEnd(p: number): number {
    const P = this.p;
    if (p >= P.length) throw new LuaError('malformed pattern (missing pattern)');
    const c = P[p++];
    if (c === '%') {
      if (p >= P.length) throw new LuaError("malformed pattern (ends with '%')");
      return p + 1;
    }
    if (c === '[') {
      if (P[p] === '^') p++;
      do {
        if (p >= P.length) throw new LuaError("malformed pattern (missing ']')");
        if (P[p++] === '%') p++;
      } while (P[p] !== ']' || p >= P.length);
      return p + 1;
    }
    return p;
  }

  private set(c: number, p: number, end: number): boolean {
    // p at '[', end at ']'
    const P = this.p;
    let neg = false;
    if (P[p + 1] === '^') {
      neg = true;
      p++;
    }
    while (++p < end) {
      if (P[p] === '%') {
        p++;
        if (this.cls(c, P[p])) return !neg;
      } else if (P[p + 1] === '-' && p + 2 < end) {
        if (P.charCodeAt(p) <= c && c <= P.charCodeAt(p + 2)) return !neg;
        p += 2;
      } else if (P.charCodeAt(p) === c) return !neg;
    }
    return neg;
  }

  private single(s: number, p: number, ep: number): boolean {
    if (s >= this.s.length) return false;
    const c = this.s.charCodeAt(s);
    switch (this.p[p]) {
      case '.': return true;
      case '%': return this.cls(c, this.p[p + 1]);
      case '[': return this.set(c, p, ep - 1);
      default: return this.p.charCodeAt(p) === c;
    }
  }

  match(s: number, p: number): number {
    if (++this.depth > 200) throw new LuaError('pattern too complex');
    try {
      const P = this.p;
      for (;;) {
        if (p >= P.length) return s;
        switch (P[p]) {
          case '(': {
            const pos = P[p + 1] === ')';
            this.caps[this.level] = { at: s, len: pos ? CAP_POS : CAP_OPEN };
            this.level++;
            const r = this.match(s, p + (pos ? 2 : 1));
            if (r < 0) this.level--;
            return r;
          }
          case ')': {
            let l = this.level - 1;
            while (l >= 0 && this.caps[l].len !== CAP_OPEN) l--;
            if (l < 0) throw new LuaError('invalid pattern capture');
            this.caps[l].len = s - this.caps[l].at;
            const r = this.match(s, p + 1);
            if (r < 0) this.caps[l].len = CAP_OPEN;
            return r;
          }
          case '$':
            if (p + 1 === P.length) return s === this.s.length ? s : -1;
            break;
          case '%': {
            const n = P[p + 1];
            if (n === 'b') {
              const x = P[p + 2];
              const y = P[p + 3];
              if (y === undefined) throw new LuaError('missing arguments to %b');
              if (this.s[s] !== x) return -1;
              let k = 1;
              let i = s + 1;
              for (; i < this.s.length; i++) {
                if (this.s[i] === y) {
                  if (--k === 0) break;
                } else if (this.s[i] === x) k++;
              }
              if (i >= this.s.length) return -1;
              s = i + 1;
              p += 4;
              continue;
            }
            if (n === 'f') {
              p += 2;
              if (P[p] !== '[') throw new LuaError("missing '[' after '%f' in pattern");
              const ep = this.classEnd(p);
              const prev = s === 0 ? 0 : this.s.charCodeAt(s - 1);
              const cur = s < this.s.length ? this.s.charCodeAt(s) : 0;
              if (this.set(prev, p, ep - 1) || !this.set(cur, p, ep - 1)) return -1;
              p = ep;
              continue;
            }
            if (n >= '0' && n <= '9') {
              const l = Number(n) - 1;
              if (l < 0 || l >= this.level || this.caps[l].len === CAP_OPEN) throw new LuaError(`invalid capture index %${l + 1}`);
              const t = this.s.substr(this.caps[l].at, this.caps[l].len);
              if (!this.s.startsWith(t, s)) return -1;
              s += t.length;
              p += 2;
              continue;
            }
            break;
          }
        }
        const ep = this.classEnd(p);
        const e = P[ep];
        if (e === '?') {
          if (this.single(s, p, ep)) {
            const r = this.match(s + 1, ep + 1);
            if (r >= 0) return r;
          }
          p = ep + 1;
          continue;
        }
        if (e === '+' || e === '*') {
          let i = 0;
          while (this.single(s + i, p, ep)) i++;
          const min = e === '+' ? 1 : 0;
          for (; i >= min; i--) {
            const r = this.match(s + i, ep + 1);
            if (r >= 0) return r;
          }
          return -1;
        }
        if (e === '-') {
          for (;;) {
            const r = this.match(s, ep + 1);
            if (r >= 0) return r;
            if (this.single(s, p, ep)) s++;
            else return -1;
          }
        }
        if (!this.single(s, p, ep)) return -1;
        s++;
        p = ep;
      }
    } finally {
      this.depth--;
    }
  }

  capture(i: number, s: number, e: number): unknown {
    if (i >= this.level) {
      if (i === 0) return fromBytes(this.s.slice(s, e));
      throw new LuaError(`invalid capture index %${i + 1}`);
    }
    const c = this.caps[i];
    if (c.len === CAP_OPEN) throw new LuaError('unfinished capture');
    if (c.len === CAP_POS) return c.at + 1;
    return fromBytes(this.s.slice(c.at, c.at + c.len));
  }
  captures(s: number, e: number, whole: boolean): unknown[] {
    const n = this.level === 0 && whole ? 1 : this.level;
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) out.push(this.capture(i, s, e));
    return out;
  }
}

function start(len: number, init: number): number {
  let i = init < 0 ? len + init + 1 : init;
  if (i < 1) i = 1;
  return i - 1;
}

function search(s: string, p: string, init: number, want: 'find' | 'match', plain = false): unknown {
  const S = toBytes(s);
  const P = toBytes(p);
  let at = start(S.length, init);
  if (at > S.length) return undefined;
  if (want === 'find' && (plain || !SPECIAL.test(P))) {
    const i = S.indexOf(P, at);
    return i < 0 ? undefined : [i + 1, i + P.length];
  }
  const anchor = P[0] === '^';
  const m = new Matcher(S, P);
  do {
    m.level = 0;
    const e = m.match(at, anchor ? 1 : 0);
    if (e >= 0) return want === 'find' ? [at + 1, e, ...m.captures(at, e, false)] : m.captures(at, e, true);
    at++;
  } while (at <= S.length && !anchor);
  return undefined;
}

export const find = (s: string, p: string, init: number, plain: boolean) => search(s, p, init, 'find', plain);
export const match = (s: string, p: string, init: number) => search(s, p, init, 'match');

export function gmatch(s: string, p: string): () => unknown {
  const S = toBytes(s);
  const m = new Matcher(S, toBytes(p));
  let at = 0;
  let last = -1;
  return () => {
    for (; at <= S.length; at++) {
      m.level = 0;
      const e = m.match(at, 0);
      if (e >= 0 && e !== last) {
        const from = at;
        at = last = e;
        return m.captures(from, e, true);
      }
    }
    return undefined;
  };
}

export function gsub(s: string, p: string, rep: string | ((whole: string, caps: unknown[]) => unknown), max: number): unknown[] {
  const S = toBytes(s);
  const P = toBytes(p);
  const R = typeof rep === 'string' ? toBytes(rep) : rep;
  const anchor = P[0] === '^';
  const m = new Matcher(S, P);
  let at = 0;
  let n = 0;
  let out = '';
  while (n < max) {
    m.level = 0;
    const e = m.match(at, anchor ? 1 : 0);
    if (e >= 0) {
      n++;
      const whole = S.slice(at, e);
      let v: unknown;
      if (typeof R === 'string') {
        let r = '';
        for (let i = 0; i < R.length; i++) {
          if (R[i] !== '%') {
            r += R[i];
            continue;
          }
          const c = R[++i];
          if (c >= '0' && c <= '9') r += c === '0' ? whole : toBytes(tostr(m.capture(Number(c) - 1, at, e)));
          else if (c === '%') r += '%';
          else throw new LuaError("invalid use of '%' in replacement string");
        }
        v = r;
      } else {
        v = R(whole, m.captures(at, e, true));
        if (v === undefined || v === false) v = whole;
        else if (typeof v !== 'string' && typeof v !== 'number') throw new LuaError(`invalid replacement value (a ${typeName(v)})`);
        else v = toBytes(tostr(v));
      }
      out += v as string;
    }
    if (e >= 0 && e > at) at = e;
    else if (at < S.length) out += S[at++];
    else break;
    if (anchor) break;
  }
  return [fromBytes(out + S.slice(at)), n];
}

// ---- string.format -----------------------------------------------------------------------------

export function format(f: string, args: unknown[], text: (v: unknown) => string): string {
  let k = 0;
  const F = f;
  return F.replace(/%(%|([-+ #0]*)(\d*)(?:\.(\d*))?([a-zA-Z*]))/g, (whole, all: string, flags: string, width: string, prec: string | undefined, conv: string) => {
    if (all === '%') return '%';
    const i = k++;
    const v = args[i];
    if (i >= args.length) throw new LuaError(`missing argument #${i + 2}`);
    const number = () => {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? tonum(v) : undefined;
      if (n === undefined) throw new LuaError(`invalid argument #${i + 2} to 'format' (number expected, got ${typeName(v)})`);
      return n;
    };
    let s: string;
    let numeric = true;
    switch (conv) {
      case 'd':
      case 'i': {
        const n = Math.trunc(number());
        s = BigInt(Number.isFinite(n) ? n : 0).toString().replace('-', '');
        if (prec) s = s.padStart(Number(prec), '0');
        s = sign(n, flags) + s;
        break;
      }
      case 'u': s = BigInt.asUintN(64, BigInt(Math.trunc(number()))).toString(); break;
      case 'c': return String.fromCharCode(number());
      case 'x':
      case 'X': {
        s = BigInt.asUintN(64, BigInt(Math.trunc(number()))).toString(16);
        if (prec) s = s.padStart(Number(prec), '0');
        if (flags.includes('#')) s = `0x${s}`;
        if (conv === 'X') s = s.toUpperCase();
        break;
      }
      case 'o': s = BigInt.asUintN(64, BigInt(Math.trunc(number()))).toString(8); break;
      case 'e':
      case 'E':
      case 'f':
      case 'F':
      case 'g':
      case 'G': {
        const n = number();
        if (!Number.isFinite(n)) {
          s = Number.isNaN(n) ? 'nan' : n < 0 ? '-inf' : `${sign(n, flags)}inf`;
          flags = flags.replace('0', '');
          break;
        }
        const p = prec === undefined ? 6 : Number(prec || 0);
        const a = Math.abs(n);
        let t: string;
        if (conv === 'f' || conv === 'F') t = fixed(a, p);
        else if (conv === 'e' || conv === 'E') t = exp(a, p);
        else {
          const P = p || 1;
          const x = a === 0 ? 0 : Number(a.toExponential(P - 1).split('e')[1]);
          t = x < -4 || x >= P ? exp(a, P - 1) : fixed(a, P - 1 - x);
          if (!flags.includes('#') && t.includes('.')) t = t.replace(/\.?0+(?=e|$)/, '');
        }
        s = sign(n, flags) + t;
        if (conv === 'E' || conv === 'G') s = s.toUpperCase();
        break;
      }
      case 'q': return `"${text(v).replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\\n').replace(/\0/g, '\\0')}"`;
      case 's':
        if (typeof v !== 'string' && typeof v !== 'number') throw new LuaError(`invalid argument #${i + 2} to 'format' (string expected, got ${typeName(v)})`);
      // falls through
      case '*':
        numeric = false;
        s = text(v);
        if (prec !== undefined) s = fromBytes(toBytes(s).slice(0, Number(prec || 0)));
        break;
      default: throw new LuaError(`invalid option '%${conv}' to 'format'`);
    }
    const w = Number(width || 0);
    if (s.length >= w) return s;
    if (flags.includes('-')) return s.padEnd(w);
    if (flags.includes('0') && numeric) {
      const m = /^[+\- ]?/.exec(s)![0];
      return m + s.slice(m.length).padStart(w - m.length, '0');
    }
    void whole;
    return s.padStart(w);
  });
}

const sign = (n: number, flags: string) => (n < 0 || Object.is(n, -0) ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '');
/** Like C's %.Nf: exact halves round to the even digit (2.25 → 2.2). */
const fixed = (a: number, p: number) => {
  if (a >= 1e21) return BigInt(a).toString() + (p ? `.${'0'.repeat(p)}` : '');
  const m = a * 10 ** p;
  if (p < 16 && m % 1 === 0.5 && Number.isInteger(a * 2 ** (p + 1)) && Math.floor(m) % 2 === 0) return (Math.floor(m) / 10 ** p).toFixed(p);
  return a.toFixed(Math.min(100, p));
};
const exp = (a: number, p: number) => a.toExponential(Math.min(100, p)).replace(/e([+-])(\d)$/, 'e$10$2');

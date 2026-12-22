// Luau source → tokens. Part of Zest's own Luau engine: it runs a game's scripts in the browser
// (and in tests) without eval or WebAssembly, so it works under a strict content policy.

export type TokKind = 'name' | 'keyword' | 'num' | 'str' | 'interp' | 'op' | 'eof';

export interface Token {
  t: TokKind;
  /** The word, operator or decoded string. */
  v: string;
  n?: number;
  /** Pieces of an interpolated string: text, or the tokens of an {expression}. */
  parts?: (string | Token[])[];
  line: number;
}

export class LuauSyntaxError extends Error {
  constructor(
    public chunk: string,
    public line: number,
    public detail: string,
  ) {
    super(`${chunk}:${line}: ${detail}`);
  }
}

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
]);

const OPS3 = ['...', '..=', '//='];
const OPS2 = ['==', '~=', '<=', '>=', '..', '//', '::', '->', '+=', '-=', '*=', '/=', '%=', '^='];
const OPS1 = '+-*/%^#<>=(){}[];:,.|&?@';

const isIdStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
const isDigit = (c: number) => c >= 48 && c <= 57;

export function lex(src: string, chunk: string, line = 1): Token[] {
  const out: Token[] = [];
  let i = 0;
  if (src.charCodeAt(0) === 0xfeff) i = 1;
  if (src.startsWith('#!', i)) while (i < src.length && src[i] !== '\n') i++;
  const fail = (msg: string, at = line): never => {
    throw new LuauSyntaxError(chunk, at, msg);
  };
  /** At "[": the number of "=" of a long bracket, or -1. */
  const longLevel = (p: number) => {
    let q = p + 1;
    while (src[q] === '=') q++;
    return src[q] === '[' ? q - p - 1 : -1;
  };
  const readLong = (level: number) => {
    const start = line;
    i += level + 2;
    if (src[i] === '\r') i++;
    if (src[i] === '\n') {
      i++;
      line++;
    }
    const close = `]${'='.repeat(level)}]`;
    const end = src.indexOf(close, i);
    if (end < 0) fail('Malformed string', start);
    const body = src.slice(i, end);
    for (const ch of body) if (ch === '\n') line++;
    i = end + close.length;
    return body.replace(/\r\n?/g, '\n');
  };
  const readEscape = (): string => {
    // src[i] is the character after the backslash.
    const c = src[i++];
    switch (c) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case 'a': return '\x07';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      case 'x': {
        const h = src.slice(i, i + 2);
        if (!/^[0-9a-f]{2}$/i.test(h)) fail('Malformed string');
        i += 2;
        return String.fromCharCode(parseInt(h, 16));
      }
      case 'u': {
        const m = /^\{([0-9a-f]+)\}/i.exec(src.slice(i, i + 12));
        if (!m) return fail('Malformed string');
        i += m[0].length;
        return String.fromCodePoint(Math.min(parseInt(m[1], 16), 0x10ffff));
      }
      case 'z':
        while (i < src.length && /\s/.test(src[i])) {
          if (src[i] === '\n') line++;
          i++;
        }
        return '';
      case '\r':
        if (src[i] === '\n') i++;
        line++;
        return '\n';
      case '\n':
        line++;
        return '\n';
      default:
        if (c !== undefined && isDigit(c.charCodeAt(0))) {
          let d = c;
          while (d.length < 3 && isDigit(src.charCodeAt(i))) d += src[i++];
          return String.fromCharCode(Number(d) & 255);
        }
        return c ?? '';
    }
  };

  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 10) {
      line++;
      i++;
      continue;
    }
    if (c === 32 || c === 9 || c === 13 || c === 11 || c === 12 || c === 0xa0) {
      i++;
      continue;
    }
    if (c === 45 && src.charCodeAt(i + 1) === 45) {
      i += 2;
      const lvl = src[i] === '[' ? longLevel(i) : -1;
      if (lvl >= 0) readLong(lvl);
      else while (i < src.length && src.charCodeAt(i) !== 10) i++;
      continue;
    }
    if (isIdStart(c)) {
      const s = i;
      while (i < src.length && (isIdStart(src.charCodeAt(i)) || isDigit(src.charCodeAt(i)))) i++;
      const w = src.slice(s, i);
      out.push({ t: KEYWORDS.has(w) ? 'keyword' : 'name', v: w, line });
      continue;
    }
    if (isDigit(c) || (c === 46 && isDigit(src.charCodeAt(i + 1)))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?)/.exec(src.slice(i, i + 400))!;
      const raw = m[0].replace(/_/g, '');
      // "1..2" is 1 .. 2, not a number with two dots.
      let text = raw;
      let len = m[0].length;
      if (/\.$/.test(text) && src[i + len] === '.') {
        text = text.slice(0, -1);
        len--;
      }
      i += len;
      const n = /^0b/i.test(text) ? parseInt(text.slice(2), 2) : Number(text);
      if (Number.isNaN(n) || isIdStart(src.charCodeAt(i))) fail('Malformed number');
      out.push({ t: 'num', v: text, n, line });
      continue;
    }
    if (c === 34 || c === 39) {
      const start = line;
      const q = src[i++];
      let s = '';
      for (;;) {
        const ch = src[i];
        if (ch === undefined || ch === '\n') fail('Malformed string; did you forget to finish it?', start);
        if (ch === q) {
          i++;
          break;
        }
        if (ch === '\\') {
          i++;
          s += readEscape();
        } else {
          s += ch;
          i++;
        }
      }
      out.push({ t: 'str', v: s, line: start });
      continue;
    }
    if (c === 96) {
      const start = line;
      i++;
      const parts: (string | Token[])[] = [];
      let s = '';
      for (;;) {
        const ch = src[i];
        if (ch === undefined || ch === '\n') fail('Malformed interpolated string; did you forget to add a \'`\'?', start);
        if (ch === '`') {
          i++;
          break;
        }
        if (ch === '\\') {
          i++;
          s += readEscape();
        } else if (ch === '{') {
          if (s) parts.push(s);
          s = '';
          // Find the matching "}", stepping over strings inside.
          let depth = 1;
          let p = ++i;
          while (p < src.length && depth > 0) {
            const d = src[p];
            if (d === '"' || d === "'" || d === '`') {
              p++;
              while (p < src.length && src[p] !== d) p += src[p] === '\\' ? 2 : 1;
            } else if (d === '{') depth++;
            else if (d === '}') depth--;
            p++;
          }
          if (depth > 0) fail('Malformed interpolated string; did you forget to add a \'}\'?', start);
          parts.push(lex(src.slice(i, p - 1), chunk, line));
          i = p;
        } else {
          s += ch;
          i++;
        }
      }
      if (s) parts.push(s);
      out.push({ t: 'interp', v: '`', parts, line: start });
      continue;
    }
    if (c === 91) {
      const lvl = longLevel(i);
      if (lvl >= 0) {
        const start = line;
        out.push({ t: 'str', v: readLong(lvl), line: start });
        continue;
      }
    }
    const t3 = src.slice(i, i + 3);
    if (OPS3.includes(t3)) {
      out.push({ t: 'op', v: t3, line });
      i += 3;
      continue;
    }
    const t2 = src.slice(i, i + 2);
    if (OPS2.includes(t2)) {
      out.push({ t: 'op', v: t2, line });
      i += 2;
      continue;
    }
    if (OPS1.includes(src[i])) {
      out.push({ t: 'op', v: src[i], line });
      i++;
      continue;
    }
    fail(`Expected identifier when parsing expression, got '${src[i]}'`);
  }
  out.push({ t: 'eof', v: '<eof>', line });
  return out;
}

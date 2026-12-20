// NumberSequence / ColorSequence values (particle size, transparency and color over a
// particle's life, beam/gradient fades).
//
// Stored forms (kept small, and compatible with games saved before keypoints existed):
//   NumberSequence: a number (constant), or [t0, v0, t1, v1, …] keypoints with t from 0 to 1.
//   ColorSequence:  [r,g,b] (one color), [r,g,b, r,g,b] (start → end), or
//                   [t0,r,g,b, t1,r,g,b, …] keypoints (three or more).

export type NumKey = [number, number];
export type ColorKey = [number, number, number, number];

const MAX_KEYS = 20; // Roblox's limit
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** Keypoints of a stored NumberSequence. */
export function numberKeys(v: unknown): NumKey[] {
  if (finite(v)) return [[0, v], [1, v]];
  if (Array.isArray(v) && v.length >= 4 && v.length % 2 === 0 && v.every(finite)) {
    const out: NumKey[] = [];
    for (let i = 0; i < v.length; i += 2) out.push([v[i], v[i + 1]]);
    return out;
  }
  return [[0, 0], [1, 0]];
}

/** Stored form for keypoints: a number when constant. */
export function packNumberKeys(keys: NumKey[]): number | number[] {
  const k = normalize(keys);
  if (k.every(([, v]) => v === k[0][1])) return k[0][1];
  return k.flat().map(round);
}

/** Sample a NumberSequence at t (0..1). */
export function numberAt(v: unknown, t: number): number {
  const k = numberKeys(v);
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) {
      const [t0, a] = k[i - 1];
      const [t1, b] = k[i];
      return t1 > t0 ? a + ((b - a) * (t - t0)) / (t1 - t0) : b;
    }
  }
  return k[k.length - 1][1];
}

function normalize<T extends number[]>(keys: T[]): T[] {
  const k = keys
    .filter((x) => x.every(finite))
    .map((x) => [Math.min(1, Math.max(0, x[0])), ...x.slice(1)] as T)
    .sort((a, b) => a[0] - b[0])
    .slice(0, MAX_KEYS);
  if (!k.length) throw new Error('needs at least one value');
  if (k[0][0] !== 0) k.unshift([0, ...k[0].slice(1)] as T);
  if (k[k.length - 1][0] !== 1) k.push([1, ...k[k.length - 1].slice(1)] as T);
  return k;
}

/** Evenly spaced values → keypoints. */
const spread = <T>(vals: T[]): [number, T][] => vals.map((v, i) => [vals.length === 1 ? 0 : i / (vals.length - 1), v]);

/**
 * Read a NumberSequence from what a person or Claude wrote: 0.5, "1 → 0", [1, 0] (evenly
 * spaced), [[0, 1], [0.5, 2], [1, 0]], [{time, value}], or flat [t, v, t, v].
 */
export function coerceNumberSeq(value: unknown): number | number[] {
  if (finite(value)) return value;
  if (typeof value === 'string') {
    const s = value.trim();
    if (/^-?[\d.]+(e-?\d+)?$/i.test(s)) return Number(s);
    // "0:1, 0.5:2, 1:0" (time:value) or "1 → 0" (evenly spaced)
    if (/\d\s*:\s*-?[\d.]/.test(s)) {
      const pairs = [...s.matchAll(/(-?[\d.]+)\s*:\s*(-?[\d.]+(?:e-?\d+)?)/gi)].map((m) => [Number(m[1]), Number(m[2])] as NumKey);
      if (pairs.length) return packNumberKeys(pairs);
    }
    const nums = s.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number);
    if (nums?.length) return packNumberKeys(spread(nums));
    throw new Error('a number or keypoints');
  }
  if (Array.isArray(value)) {
    if (!value.length) throw new Error('a number or keypoints');
    if (value.every((x) => Array.isArray(x))) return packNumberKeys(value.map((x) => [Number(x[0]), Number(x[1])] as NumKey));
    if (value.every((x) => x && typeof x === 'object')) {
      return packNumberKeys(
        value.map((x) => {
          const o = x as Record<string, unknown>;
          return [Number(o.time ?? o.t ?? o.Time), Number(o.value ?? o.v ?? o.Value)] as NumKey;
        }),
      );
    }
    const nums = value.map(Number);
    if (!nums.every(Number.isFinite)) throw new Error('numbers');
    if (nums.length === 1) return nums[0];
    // Flat [t, v, t, v] when the times read as 0 … 1 in order; otherwise evenly spaced values.
    if (nums.length >= 4 && nums.length % 2 === 0) {
      const ts = nums.filter((_, i) => i % 2 === 0);
      if (ts[0] === 0 && ts[ts.length - 1] === 1 && ts.every((t, i) => i === 0 || t >= ts[i - 1])) {
        const keys: NumKey[] = [];
        for (let i = 0; i < nums.length; i += 2) keys.push([nums[i], nums[i + 1]]);
        return packNumberKeys(keys);
      }
    }
    return packNumberKeys(spread(nums));
  }
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.keypoints)) return coerceNumberSeq(o.keypoints);
    if (finite(o.value)) return o.value;
  }
  throw new Error('a number or keypoints');
}

/** Keypoints of a stored ColorSequence. */
export function colorKeys(v: unknown): ColorKey[] {
  if (!Array.isArray(v) || !v.every(finite)) return [[0, 1, 1, 1], [1, 1, 1, 1]];
  if (v.length === 3) return [[0, v[0], v[1], v[2]], [1, v[0], v[1], v[2]]];
  if (v.length === 6) return [[0, v[0], v[1], v[2]], [1, v[3], v[4], v[5]]];
  if (v.length >= 8 && v.length % 4 === 0) {
    const out: ColorKey[] = [];
    for (let i = 0; i < v.length; i += 4) out.push([v[i], v[i + 1], v[i + 2], v[i + 3]]);
    return out;
  }
  return [[0, v[0] ?? 1, v[1] ?? 1, v[2] ?? 1], [1, v[0] ?? 1, v[1] ?? 1, v[2] ?? 1]];
}

/** Stored form for color keypoints. */
export function packColorKeys(keys: ColorKey[]): number[] {
  const k = normalize(keys).map((c) => [c[0], ...c.slice(1).map((x) => Math.min(1, Math.max(0, x)))] as ColorKey);
  const same = (a: ColorKey, b: ColorKey) => a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  if (k.every((c) => same(c, k[0]))) return k[0].slice(1).map(round);
  if (k.length === 2) return [...k[0].slice(1), ...k[1].slice(1)].map(round);
  return k.flat().map(round);
}

export function colorAt(v: unknown, t: number): [number, number, number] {
  const k = colorKeys(v);
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) {
      const a = k[i - 1];
      const b = k[i];
      const f = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 1;
      return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
    }
  }
  const last = k[k.length - 1];
  return [last[1], last[2], last[3]];
}

/**
 * Read a ColorSequence: one color, [start, end], several colors (evenly spaced),
 * [[t, color], …], [{time, color}], or "#fff → #f80 → #f00".
 */
export function coerceColorSeq(value: unknown, parseColor: (v: unknown) => number[] | undefined): number[] {
  const one = parseColor(value);
  if (one && !(Array.isArray(value) && value.length > 3 && value.every(finite))) return one;
  if (typeof value === 'string' && /→|->|;/.test(value)) {
    const parts = value.split(/→|->|;/).map((x) => x.trim()).filter(Boolean);
    const keys = parts.map((part, i) => {
      const m = /^(-?[\d.]+)\s*:\s*(.+)$/.exec(part);
      const c = parseColor(m ? m[2] : part);
      if (!c) throw new Error('colors');
      return [m ? Number(m[1]) : parts.length === 1 ? 0 : i / (parts.length - 1), ...c] as ColorKey;
    });
    return packColorKeys(keys);
  }
  if (Array.isArray(value)) {
    if (value.every(finite)) {
      if (value.length === 6) {
        const k = value.some((x) => x > 1) ? 255 : 1;
        return packColorKeys([[0, value[0] / k, value[1] / k, value[2] / k], [1, value[3] / k, value[4] / k, value[5] / k]]);
      }
      if (value.length >= 8 && value.length % 4 === 0) {
        const keys = colorKeys(value);
        const k = keys.some((c) => c[1] > 1 || c[2] > 1 || c[3] > 1) ? 255 : 1;
        return packColorKeys(keys.map((c) => [c[0], c[1] / k, c[2] / k, c[3] / k] as ColorKey));
      }
    }
    // [[t, color], …]
    if (value.every((x) => Array.isArray(x) && x.length === 2 && finite(x[0]) && parseColor(x[1]))) {
      return packColorKeys(value.map((x) => [x[0], ...parseColor(x[1])!] as ColorKey));
    }
    // [{time, color}]
    if (value.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
      return packColorKeys(
        value.map((x) => {
          const o = x as Record<string, unknown>;
          const c = parseColor(o.color ?? o.value ?? o.Color ?? o.Value);
          if (!c) throw new Error('colors');
          return [Number(o.time ?? o.t ?? o.Time), ...c] as ColorKey;
        }),
      );
    }
    // A list of colors, evenly spaced.
    const cols = value.map((x) => parseColor(x));
    if (cols.length && cols.every(Boolean)) return packColorKeys(spread(cols as number[][]).map(([t, c]) => [t, c[0], c[1], c[2]] as ColorKey));
  }
  if (value && typeof value === 'object' && Array.isArray((value as { keypoints?: unknown }).keypoints)) {
    return coerceColorSeq((value as { keypoints: unknown }).keypoints, parseColor);
  }
  throw new Error('a color, [start, end] or keypoints');
}

/** Text for the Properties panel and the AI tools. */
export function numberSeqText(v: unknown): string {
  const k = numberKeys(v);
  const f = (n: number) => String(Math.round(n * 1000) / 1000);
  if (finite(v)) return f(v);
  if (k.length === 2) return `${f(k[0][1])} → ${f(k[1][1])}`;
  return k.map(([t, x]) => `${f(t)}:${f(x)}`).join(', ');
}

export function colorSeqText(v: unknown, hex: (c: number[]) => string): string {
  const k = colorKeys(v);
  if (Array.isArray(v) && v.length === 3) return hex(v as number[]);
  if (k.length === 2) return `${hex(k[0].slice(1))} → ${hex(k[1].slice(1))}`;
  return k.map((c) => `${Math.round(c[0] * 100) / 100}:${hex(c.slice(1))}`).join(' → ');
}

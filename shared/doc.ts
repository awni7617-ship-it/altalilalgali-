// Document model: creating/editing instances with undoable transactions, path lookup,
// value coercion and consistency repair. Runs identically in the browser and on the server.

import { CLASSES, classProps, defaultProps, ENUMS, isService, propDef, SERVICE_ORDER } from './classes';
import type { Change, Doc, Inst, Patch, PropValue } from './types';

let idCounter = 0;
export function newId(): string {
  idCounter = (idCounter + 1) % 1679616;
  return (
    Date.now().toString(36).slice(-6) +
    idCounter.toString(36).padStart(4, '0') +
    Math.floor(Math.random() * 1679616).toString(36).padStart(4, '0')
  );
}

export function cloneInst(i: Inst): Inst {
  return { id: i.id, cls: i.cls, name: i.name, parent: i.parent, children: i.children.slice(), p: cloneProps(i.p) };
}

function cloneProps(p: Record<string, PropValue>): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const k in p) {
    const v = p[k];
    out[k] = Array.isArray(v) ? (JSON.parse(JSON.stringify(v)) as number[]) : v;
  }
  return out;
}

export function instEqual(a: Inst | null, b: Inst | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function emptyDoc(): Doc {
  const root: Inst = { id: 'game', cls: 'DataModel', name: 'Game', parent: null, children: [], p: {} };
  return { root: root.id, inst: { [root.id]: root } };
}

export function getService(doc: Doc, cls: string): Inst | undefined {
  const root = doc.inst[doc.root];
  for (const c of root.children) {
    const i = doc.inst[c];
    if (i && i.cls === cls) return i;
  }
  return undefined;
}

export function descendants(doc: Doc, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    out.push(cur);
    const inst = doc.inst[cur];
    if (inst) for (let k = inst.children.length - 1; k >= 0; k--) stack.push(inst.children[k]);
  }
  return out;
}

export function isAncestor(doc: Doc, ancestor: string, id: string): boolean {
  let cur = doc.inst[id]?.parent;
  while (cur) {
    if (cur === ancestor) return true;
    cur = doc.inst[cur]?.parent ?? null;
  }
  return false;
}

/** "Workspace.Map.Floor" style path (services are top-level names). */
export function pathOf(doc: Doc, id: string): string {
  const parts: string[] = [];
  let cur: Inst | undefined = doc.inst[id];
  while (cur && cur.id !== doc.root) {
    parts.unshift(cur.name);
    cur = cur.parent ? doc.inst[cur.parent] : undefined;
  }
  return parts.join('.') || 'game';
}

/**
 * Resolve an instance reference. Accepts an id, or a path like "Workspace.Map.Floor",
 * "game.Workspace.Floor", "game/Workspace/Floor". Service names may be written as
 * class names (e.g. "ServerScriptService").
 */
export function resolveRef(doc: Doc, ref: string | null | undefined): Inst | undefined {
  if (!ref) return undefined;
  const direct = doc.inst[ref];
  if (direct) return direct;
  let path = ref.trim();
  if (path === 'game' || path === 'Game') return doc.inst[doc.root];
  path = path.replace(/^game[./:]/i, '').replace(/^workspace\b/, 'Workspace');
  const parts = splitPath(path);
  let cur: Inst | undefined = doc.inst[doc.root];
  for (let k = 0; k < parts.length && cur; k++) {
    const name: string = parts[k];
    const parent: Inst = cur;
    let next: Inst | undefined = parent.children.map((c) => doc.inst[c]).find((c) => c && c.name === name);
    if (!next) next = parent.children.map((c) => doc.inst[c]).find((c) => c && c.cls === name && isService(c.cls));
    if (!next) next = parent.children.map((c) => doc.inst[c]).find((c) => c && c.name.toLowerCase() === name.toLowerCase());
    cur = next;
  }
  return cur;
}

function splitPath(path: string): string[] {
  // Supports dots, slashes and ["Name With.Dots"] segments.
  const out: string[] = [];
  const re = /\["([^"]*)"\]|\['([^']*)'\]|([^./[\]]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// ---------------------------------------------------------------------------------------
// Value coercion: accept friendly inputs (hex colors, 0-255 colors, objects, strings) and
// turn them into the canonical stored form for a property.

const COLOR_NAMES: Record<string, string> = {
  white: '#ffffff', black: '#111111', red: '#e53935', green: '#43a047', blue: '#1e88e5',
  yellow: '#fdd835', orange: '#fb8c00', purple: '#8e24aa', pink: '#ec407a', gray: '#9e9e9e',
  grey: '#9e9e9e', brown: '#6d4c41', cyan: '#00bcd4', lime: '#c6ff00', gold: '#ffc107',
  'dark gray': '#424242', 'light gray': '#d0d0d0', 'medium stone grey': '#a3a2a5', teal: '#009688',
  navy: '#1a237e', 'really red': '#ff0000', 'really blue': '#0000ff', 'bright green': '#4b974b',
  'lime green': '#00ff00', 'new yeller': '#ffff00', 'institutional white': '#f8f8f8',
};

export function parseColor(v: unknown): number[] | undefined {
  if (Array.isArray(v) && v.length >= 3 && v.every((n) => typeof n === 'number')) {
    const big = v.some((n) => n > 1);
    return [0, 1, 2].map((k) => clamp01(big ? v[k] / 255 : v[k]));
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, number>;
    if ('r' in o || 'R' in o) return parseColor([o.r ?? o.R, o.g ?? o.G, o.b ?? o.B]);
  }
  if (typeof v === 'string') {
    let s = v.trim().toLowerCase();
    if (COLOR_NAMES[s]) s = COLOR_NAMES[s];
    const rgb = s.match(/^(?:rgb|color3\.fromrgb)?\s*\(?\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)?$/);
    if (rgb) return parseColor([+rgb[1], +rgb[2], +rgb[3]].map((n) => (n <= 1 && !s.includes('fromrgb') && !s.startsWith('rgb') ? n * 255 : n)));
    const hex = s.replace(/^#/, '');
    if (/^[0-9a-f]{6}$/.test(hex)) return [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);
    if (/^[0-9a-f]{3}$/.test(hex)) return [0, 1, 2].map((k) => parseInt(hex[k] + hex[k], 16) / 255);
  }
  return undefined;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

function parseNumbers(v: unknown, n: number, keys: string[][]): number[] | undefined {
  if (typeof v === 'number' && n === 1) return [v];
  if (Array.isArray(v) && v.length >= n && v.slice(0, n).every((x) => typeof x === 'number' && Number.isFinite(x))) return v.slice(0, n) as number[];
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, number>;
    const out = keys.map((alts) => alts.map((k) => o[k]).find((x) => typeof x === 'number'));
    if (out.every((x) => typeof x === 'number')) return out as number[];
  }
  if (typeof v === 'string') {
    const nums = v.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number);
    if (nums && nums.length >= n) return nums.slice(0, n);
  }
  return undefined;
}

/** Convert an incoming value to the stored form for `cls.prop`. Throws with a helpful message. */
export function coerceValue(cls: string, prop: string, value: unknown): PropValue {
  const d = propDef(cls, prop);
  if (!d) throw new Error(`${cls} has no supported property "${prop}". Supported: ${classProps(cls).map((x) => x.name).join(', ')}`);
  const bad = (hint: string) => new Error(`Invalid value for ${cls}.${prop}: ${JSON.stringify(value)} (expected ${hint})`);
  switch (d.type) {
    case 'string':
    case 'content':
    case 'source':
      if (d.type === 'content' && typeof value === 'number') return `rbxassetid://${value}`;
      if (d.type === 'content' && typeof value === 'string' && /^\d+$/.test(value)) return `rbxassetid://${value}`;
      return value == null ? '' : String(value);
    case 'bool':
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 1) return true;
      if (value === 'false' || value === 0) return false;
      throw bad('true/false');
    case 'float':
    case 'double':
    case 'int':
    case 'int64': {
      const n = typeof value === 'string' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw bad('a number');
      let out = d.type === 'int' || d.type === 'int64' ? Math.round(n) : n;
      if (d.min !== undefined) out = Math.max(d.min, out);
      if (d.max !== undefined) out = Math.min(d.max, out);
      return out;
    }
    case 'Vector3':
    case 'position':
    case 'orientation': {
      const v = parseNumbers(value, 3, [['x', 'X'], ['y', 'Y'], ['z', 'Z']]);
      if (!v) throw bad('[x, y, z]');
      if (prop === 'Size' && d.type === 'Vector3') return v.map((n) => Math.max(0.001, n));
      return v;
    }
    case 'Vector2': {
      const v = parseNumbers(value, 2, [['x', 'X'], ['y', 'Y']]);
      if (!v) throw bad('[x, y]');
      return v;
    }
    case 'UDim2': {
      const v = parseNumbers(value, 4, [['xs', 'XScale', 'xScale'], ['xo', 'XOffset', 'xOffset'], ['ys', 'YScale', 'yScale'], ['yo', 'YOffset', 'yOffset']]);
      if (!v) throw bad('[xScale, xOffset, yScale, yOffset]');
      return v;
    }
    case 'UDim': {
      const v = parseNumbers(value, 2, [['s', 'Scale', 'scale'], ['o', 'Offset', 'offset']]);
      if (!v) throw bad('[scale, offset]');
      return v;
    }
    case 'NumberRange': {
      if (typeof value === 'number') return [value, value];
      const v = parseNumbers(value, 2, [['min', 'Min'], ['max', 'Max']]);
      if (!v) throw bad('[min, max] or a number');
      return v;
    }
    case 'NumberSequence': {
      const n = typeof value === 'string' ? Number(value) : value;
      if (typeof n === 'number' && Number.isFinite(n)) return n;
      if (Array.isArray(value) && typeof value[0] === 'number') return value[0];
      throw bad('a number');
    }
    case 'ColorSequence': {
      if (Array.isArray(value) && value.length === 2 && (Array.isArray(value[0]) || typeof value[0] === 'string')) {
        const a = parseColor(value[0]);
        const b = parseColor(value[1]);
        if (a && b) return [...a, ...b];
      }
      const c = parseColor(value);
      if (!c) throw bad('a color or [startColor, endColor]');
      return c;
    }
    case 'Color3': {
      const c = parseColor(value);
      if (!c) throw bad('a color like "#ff8800", [255,136,0] or "red"');
      return c;
    }
    case 'enum':
    case 'font': {
      const items = ENUMS[d.enum!];
      let s = typeof value === 'string' ? value.replace(/^Enum\.\w+\./, '') : value;
      if (typeof s === 'number') s = Object.keys(items).find((k) => items[k] === s);
      if (typeof s === 'string') {
        const hit = Object.keys(items).find((k) => k.toLowerCase() === s.toLowerCase());
        if (hit) return hit;
        if (d.enum === 'FontFamily') {
          const alias: Record<string, string> = { gotham: 'GothamSSm', sourcesans: 'SourceSansPro', arcade: 'PressStart2P', fredoka: 'FredokaOne', builder: 'BuilderSans', cartoon: 'FredokaOne' };
          const key = s.toLowerCase().replace(/(bold|semibold|black|light|medium)$/, '');
          if (alias[key]) return alias[key];
        }
      }
      throw bad(Object.keys(items).join(' | '));
    }
    case 'ref':
      if (value == null || value === '') return null;
      return String(value);
  }
}

// ---------------------------------------------------------------------------------------
// Transactions

export class Tx {
  private touched = new Map<string, Inst | null>();
  constructor(public doc: Doc, public label = 'Edit') {}

  private touch(id: string) {
    if (!this.touched.has(id)) {
      const cur = this.doc.inst[id];
      this.touched.set(id, cur ? cloneInst(cur) : null);
    }
  }

  get(id: string): Inst {
    const i = this.doc.inst[id];
    if (!i) throw new Error(`Instance ${id} not found`);
    return i;
  }

  create(cls: string, parentId: string | null, opts: { name?: string; props?: Record<string, PropValue>; id?: string; index?: number } = {}): Inst {
    if (!CLASSES[cls] || CLASSES[cls].abstract) throw new Error(`Unsupported class "${cls}"`);
    const id = opts.id ?? newId();
    this.touch(id);
    const inst: Inst = { id, cls, name: opts.name ?? cls, parent: null, children: [], p: { ...defaultProps(cls), ...(opts.props ?? {}) } };
    this.doc.inst[id] = inst;
    if (parentId) this.reparent(id, parentId, opts.index);
    return inst;
  }

  set(id: string, prop: string, value: PropValue) {
    const inst = this.get(id);
    if (JSON.stringify(inst.p[prop]) === JSON.stringify(value)) return;
    this.touch(id);
    inst.p[prop] = Array.isArray(value) ? value.slice() : value;
  }

  setMany(id: string, props: Record<string, PropValue>) {
    for (const k in props) this.set(id, k, props[k]);
  }

  rename(id: string, name: string) {
    const inst = this.get(id);
    if (inst.name === name) return;
    this.touch(id);
    inst.name = name;
  }

  reparent(id: string, parentId: string, index?: number) {
    const inst = this.get(id);
    const parent = this.get(parentId);
    if (id === parentId || isAncestor(this.doc, id, parentId)) throw new Error('Cannot parent an instance to itself or its descendant');
    if (inst.parent === parentId && index === undefined) return;
    if (inst.parent) {
      const old = this.doc.inst[inst.parent];
      if (old) {
        this.touch(old.id);
        old.children = old.children.filter((c) => c !== id);
      }
    }
    this.touch(id);
    this.touch(parentId);
    inst.parent = parentId;
    const at = index === undefined ? parent.children.length : Math.max(0, Math.min(index, parent.children.length));
    parent.children.splice(at, 0, id);
  }

  remove(id: string) {
    const inst = this.doc.inst[id];
    if (!inst) return;
    if (inst.parent) {
      const parent = this.doc.inst[inst.parent];
      if (parent) {
        this.touch(parent.id);
        parent.children = parent.children.filter((c) => c !== id);
      }
    }
    for (const d of descendants(this.doc, id)) {
      this.touch(d);
      delete this.doc.inst[d];
    }
  }

  /** Deep copy a subtree under a new parent. Returns the new root. */
  cloneTree(srcDoc: Doc, srcId: string, parentId: string, index?: number): Inst {
    const src = srcDoc.inst[srcId];
    const created = this.create(src.cls, parentId, { name: src.name, props: cloneProps(src.p), index });
    for (const c of src.children) if (srcDoc.inst[c]) this.cloneTree(srcDoc, c, created.id);
    return created;
  }

  hasChanges() {
    return this.changes().length > 0;
  }

  changes(): Change[] {
    const out: Change[] = [];
    for (const [id, before] of this.touched) {
      const now = this.doc.inst[id];
      const after = now ? cloneInst(now) : null;
      if (!instEqual(before, after)) out.push({ id, before, after });
    }
    return out;
  }

  commit(origin: string, tx = newId()): Patch | null {
    const changes = this.changes();
    this.touched.clear();
    return changes.length ? { tx, label: this.label, origin, changes } : null;
  }
}

/** Apply a patch (in either direction). Returns ids touched (including repaired parents). */
export function applyPatch(doc: Doc, patch: Patch, dir: 'after' | 'before' = 'after'): Set<string> {
  const touched = new Set<string>();
  const parents = new Set<string>();
  for (const ch of patch.changes) {
    const prev = doc.inst[ch.id];
    if (prev?.parent) parents.add(prev.parent);
    const next = dir === 'after' ? ch.after : ch.before;
    if (next) {
      doc.inst[ch.id] = cloneInst(next);
      if (next.parent) parents.add(next.parent);
    } else delete doc.inst[ch.id];
    touched.add(ch.id);
  }
  for (const id of repair(doc, parents)) touched.add(id);
  return touched;
}

/**
 * Make parent/children links consistent for the given parents (concurrent edits can leave
 * them out of sync). Returns ids that were changed.
 */
export function repair(doc: Doc, parentIds: Iterable<string>): string[] {
  const changed: string[] = [];
  const want = new Set(parentIds);
  if (!want.size) return changed;
  const kids = new Map<string, string[]>();
  for (const id in doc.inst) {
    const inst = doc.inst[id];
    if (inst.parent && want.has(inst.parent)) {
      if (!doc.inst[inst.parent]) {
        // Parent vanished: drop the orphan subtree.
        for (const d of descendants(doc, id)) delete doc.inst[d];
        changed.push(id);
        continue;
      }
      if (!kids.has(inst.parent)) kids.set(inst.parent, []);
      kids.get(inst.parent)!.push(id);
    }
  }
  for (const pid of want) {
    const parent = doc.inst[pid];
    if (!parent) continue;
    const actual = new Set(kids.get(pid) ?? []);
    const next = parent.children.filter((c, i, arr) => actual.has(c) && arr.indexOf(c) === i);
    for (const c of actual) if (!next.includes(c)) next.push(c);
    if (next.length !== parent.children.length || next.some((c, i) => c !== parent.children[i])) {
      parent.children = next;
      changed.push(pid);
    }
  }
  return changed;
}

/** Full consistency check, used after loading files. */
export function repairAll(doc: Doc): void {
  repair(doc, Object.keys(doc.inst));
  for (const id in doc.inst) {
    const inst = doc.inst[id];
    if (id !== doc.root && (!inst.parent || !doc.inst[inst.parent])) delete doc.inst[id];
  }
  // Fill in props added in newer versions of the class list.
  for (const id in doc.inst) {
    const inst = doc.inst[id];
    for (const d of classProps(inst.cls)) if (!(d.name in inst.p)) inst.p[d.name] = Array.isArray(d.def) ? d.def.slice() : d.def;
  }
}

/** Sort services into the familiar Explorer order. */
export function sortServices(doc: Doc) {
  const root = doc.inst[doc.root];
  root.children.sort((a, b) => {
    const ia = SERVICE_ORDER.indexOf(doc.inst[a]?.cls ?? '');
    const ib = SERVICE_ORDER.indexOf(doc.inst[b]?.cls ?? '');
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}

export function countScripts(doc: Doc): number {
  let n = 0;
  for (const id in doc.inst) {
    const c = doc.inst[id].cls;
    if (c === 'Script' || c === 'LocalScript' || c === 'ModuleScript') n++;
  }
  return n;
}

/** Make a unique-ish child name ("Part", "Part2", ...) — only when asked. */
export function uniqueName(doc: Doc, parentId: string, base: string): string {
  const parent = doc.inst[parentId];
  if (!parent) return base;
  const names = new Set(parent.children.map((c) => doc.inst[c]?.name));
  if (!names.has(base)) return base;
  let k = 2;
  while (names.has(`${base}${k}`)) k++;
  return `${base}${k}`;
}

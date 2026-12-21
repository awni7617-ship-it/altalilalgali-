// The game-building tools Claude uses, as plain functions over a document. The server wraps
// them as MCP tools (for Claude Code); the browser build hands them to Claude as page tools.
// Each tool returns text for Claude, or throws an Error whose message Claude sees.

import { colorKeys, numberKeys } from './sequences';
import { CLASSES, classProps, ENUMS, isPart, isScript, propDef } from './classes';
import { coerceValue, descendants, pathOf, resolveRef, Tx } from './doc';
import { boundsOf, partsUnder, transformPart } from './geometry';
import { effectiveProps } from './rbxlx';
import type { Doc, Inst, Patch, PropValue } from './types';

/** What a tool needs from whoever runs it. */
export interface ToolHost {
  doc: Doc;
  /** The game's name. */
  name: string;
  /** Record a finished edit (undo, sync, save). */
  commit(tx: Tx, label: string): Patch | null;
  /** Ids the user has selected in the editor. */
  selection(): string[];
  /** Most things one game may hold (a shared server sets this). */
  maxInstances?: number;
  /** Which of these lines match. A shared server gives slow patterns a time limit. */
  grep?(re: RegExp, lines: string[]): boolean[];
}

// Claude's arguments are not validated before they reach us: coerce what we use.
type Args = Record<string, unknown>;
const str = (v: unknown, what: string): string => {
  if (typeof v === 'string' && v.length) return v;
  if (typeof v === 'number') return String(v);
  throw new Error(`${what} is required (a string).`);
};
const optStr = (v: unknown): string | undefined => (typeof v === 'string' && v.length ? v : typeof v === 'number' ? String(v) : undefined);
const optInt = (v: unknown, min: number, max: number): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : undefined;
};
const strList = (v: unknown, what: string): string[] => {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
  const out = list.map((x) => (typeof x === 'number' ? String(x) : x)).filter((x): x is string => typeof x === 'string' && !!x);
  if (!out.length) throw new Error(`${what} must be a list of paths or ids.`);
  return out;
};
const vec3 = (v: unknown): number[] | undefined => {
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  const n = v.map(Number);
  return n.every(Number.isFinite) ? n : undefined;
};
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

export function fmtValue(inst: Inst, name: string, v: PropValue): unknown {
  const d = propDef(inst.cls, name) ?? classProps('BasePart').find((x) => x.name === name);
  if (!d) return v;
  if (d.type === 'Color3' && Array.isArray(v)) return hex(v);
  if (d.type === 'ColorSequence' && Array.isArray(v)) {
    if (v.length === 3) return hex(v);
    const k = colorKeys(v);
    return k.length === 2 ? [hex(k[0].slice(1)), hex(k[1].slice(1))] : k.map((c) => [c[0], hex(c.slice(1))]);
  }
  if (d.type === 'NumberSequence' && Array.isArray(v)) return numberKeys(v).map(([t, x]) => [t, Math.round(x * 1000) / 1000]);
  if (Array.isArray(v)) return v.map((n) => Math.round(n * 1000) / 1000);
  return v;
}

/** One-line summary of an instance's key properties. */
export function brief(inst: Inst): string {
  const bits: string[] = [];
  if (Array.isArray(inst.p.Position) && Array.isArray(inst.p.Size) && (isPart(inst.cls) || inst.p.__extra !== undefined)) {
    const r = (a: number[]) => a.map((n) => Math.round(n * 10) / 10).join(',');
    bits.push(`pos(${r(inst.p.Position as number[])}) size(${r(inst.p.Size as number[])})`);
    const o = inst.p.Orientation as number[] | undefined;
    if (o && o.some((n) => Math.abs(n) > 0.01)) bits.push(`rot(${r(o)})`);
    if (Array.isArray(inst.p.Color)) bits.push(hex(inst.p.Color as number[]));
    if (inst.p.Material && inst.p.Material !== 'Plastic') bits.push(String(inst.p.Material));
    if (inst.p.Transparency) bits.push(`T=${inst.p.Transparency}`);
    if (inst.p.Anchored === false) bits.push('unanchored');
  }
  if (isScript(inst.cls)) bits.push(`${String(inst.p.Source ?? '').split('\n').length} lines`);
  if (inst.cls === 'TextLabel' || inst.cls === 'TextButton') bits.push(JSON.stringify(String(inst.p.Text ?? '').slice(0, 40)));
  if (inst.p.Value !== undefined && inst.cls.endsWith('Value')) bits.push(`= ${JSON.stringify(fmtValue(inst, 'Value', inst.p.Value))}`);
  if (!CLASSES[inst.cls]) bits.push('(imported, read-only class)');
  return bits.join(' ');
}

/** The Explorer tree as indented text. */
export function treeText(doc: Doc, rootId: string, maxDepth: number, maxLines = 1200): string {
  const lines: string[] = [];
  let truncated = 0;
  const walk = (id: string, depth: number) => {
    const inst = doc.inst[id];
    if (!inst) return;
    if (lines.length >= maxLines) {
      truncated++;
      return;
    }
    const b = brief(inst);
    lines.push(`${'  '.repeat(depth)}${inst.name} [${inst.cls}] #${inst.id}${b ? ' ' + b : ''}`);
    if (depth >= maxDepth) {
      if (inst.children.length) lines.push(`${'  '.repeat(depth + 1)}… ${descendants(doc, id).length - 1} descendants (use get_game_tree with root=${inst.id})`);
      return;
    }
    // Collapse long runs of children.
    const kids = inst.children;
    if (kids.length > 60) {
      kids.slice(0, 40).forEach((c) => walk(c, depth + 1));
      lines.push(`${'  '.repeat(depth + 1)}… ${kids.length - 40} more children (use find_instances with under=${inst.id})`);
    } else kids.forEach((c) => walk(c, depth + 1));
  };
  walk(rootId, 0);
  if (truncated) lines.push(`… output truncated (${truncated} more). Narrow it with get_game_tree root= or depth=.`);
  return lines.join('\n');
}

/** Warn about scripts placed where Roblox will never run them. */
function placementWarning(doc: Doc, inst: Inst): string | undefined {
  if (!isScript(inst.cls) || inst.cls === 'ModuleScript') return undefined;
  const chain: string[] = [];
  let cur = inst.parent ? doc.inst[inst.parent] : undefined;
  while (cur) {
    chain.push(cur.cls);
    cur = cur.parent ? doc.inst[cur.parent] : undefined;
  }
  const svc = chain[chain.length - 2]; // child of DataModel
  if (inst.cls === 'LocalScript') {
    const ok = ['StarterPlayerScripts', 'StarterCharacterScripts', 'StarterGui', 'StarterPack', 'ReplicatedFirst'].some((c) => chain.includes(c)) || chain.includes('Tool');
    if (!ok) return `⚠ LocalScript ${pathOf(doc, inst.id)} will NOT run there. Put LocalScripts in StarterPlayer.StarterPlayerScripts, StarterPlayer.StarterCharacterScripts, StarterGui, ReplicatedFirst or a Tool.`;
  } else if (inst.cls === 'Script' && (inst.p.RunContext ?? 'Legacy') === 'Legacy') {
    if (svc && !['Workspace', 'ServerScriptService'].includes(svc) && !chain.includes('Tool') && !chain.includes('StarterCharacterScripts'))
      return `⚠ Script ${pathOf(doc, inst.id)} will NOT run in ${svc}. Put server Scripts in ServerScriptService (or inside Workspace).`;
  }
  return undefined;
}

function applyProps(tx: Tx, inst: Inst, props: Record<string, unknown> | undefined, errors: string[]) {
  if (!props) return;
  for (const [k, raw] of Object.entries(props)) {
    if (k === 'Name') {
      tx.rename(inst.id, String(raw));
      continue;
    }
    if (k === 'Parent') continue;
    if (k === 'CFrame' || (k === 'Rotation' && isPart(inst.cls))) {
      errors.push(`${inst.name}: use Position and Orientation (degrees) instead of ${k}.`);
      continue;
    }
    try {
      const d = propDef(inst.cls, k) ?? (!CLASSES[inst.cls] ? effectiveProps(inst).find((x) => x.name === k) : undefined);
      if (!d) throw new Error(`${inst.cls} has no supported property "${k}". Supported: ${classProps(inst.cls).map((x) => x.name).join(', ')}`);
      if (d.type === 'ref') {
        const text = raw == null || raw === '' ? null : String(raw);
        const target = text ? resolveRef(tx.doc, text) ?? nearbyRef(tx.doc, inst, text) : undefined;
        if (text && !target) throw new Error(`${inst.name}.${k}: "${text}" not found. Use a path like Workspace.Model.Part.Attachment, an id, or the name of a nearby instance.`);
        tx.set(inst.id, k, target ? target.id : null);
      } else tx.set(inst.id, k, coerceValue(CLASSES[inst.cls] ? inst.cls : 'BasePart', k, raw));
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
}

/**
 * A ref written relative to the instance: a sibling's name ("A0"), a dotted path from the
 * parent ("Handle.Tip"), or a name anywhere under the parent or grandparent. Lets one
 * create_instances call wire a Beam to the Attachments it creates next to it.
 */
function nearbyRef(doc: Doc, inst: Inst, text: string): Inst | undefined {
  const parts = text.split('.').filter(Boolean);
  let scope: Inst | undefined = inst.parent ? doc.inst[inst.parent] : undefined;
  for (let depth = 0; scope && depth < 2; depth++) {
    let cur: Inst | undefined = scope;
    for (const p of parts) cur = cur?.children.map((c) => doc.inst[c]).find((c) => c?.name === p);
    if (cur && cur.id !== inst.id) return cur;
    if (parts.length === 1) {
      const hit = descendants(doc, scope.id).map((id) => doc.inst[id]).find((c) => c && c.id !== inst.id && c.name === text);
      if (hit) return hit;
    }
    scope = scope.parent ? doc.inst[scope.parent] : undefined;
  }
  return undefined;
}

function addOffset(props: Record<string, unknown> | undefined, cls: string, offset: number[] | undefined) {
  if (!offset || !props || !isPart(cls) || props.Position === undefined) return props;
  try {
    const pos = coerceValue(cls, 'Position', props.Position) as number[];
    return { ...props, Position: pos.map((v, k) => v + offset[k]) };
  } catch {
    return props;
  }
}

const ref = (doc: Doc, r: string): Inst => {
  const inst = resolveRef(doc, r);
  if (!inst) throw new Error(`Could not find "${r}". Use a path like Workspace.Model.Part or an id from get_game_tree.`);
  return inst;
};

const SCRIPT_CLASSES = ['Script', 'LocalScript', 'ModuleScript'];

// ---- the tools --------------------------------------------------------------------------------

export const TOOL_IMPLS: Record<string, (host: ToolHost, args: Args) => string> = {
  get_game_tree(h, a) {
    const root = optStr(a.root) ? ref(h.doc, optStr(a.root)!) : h.doc.inst[h.doc.root];
    const header = root.id === h.doc.root ? `Game "${h.name}" (${Object.keys(h.doc.inst).length - 1} instances)\n` : '';
    return header + treeText(h.doc, root.id, optInt(a.depth, 1, 20) ?? 6);
  },

  get_instances(h, a) {
    const out = strList(a.refs, 'refs').slice(0, 100).map((r) => {
      const inst = resolveRef(h.doc, r);
      if (!inst) return { ref: r, error: 'not found' };
      const props: Record<string, unknown> = {};
      for (const d of effectiveProps(inst)) if (d.type !== 'source' && inst.p[d.name] !== undefined) props[d.name] = fmtValue(inst, d.name, inst.p[d.name]);
      return {
        id: inst.id,
        path: pathOf(h.doc, inst.id),
        class: inst.cls,
        name: inst.name,
        props,
        children: inst.children.map((c) => `${h.doc.inst[c]?.name} [${h.doc.inst[c]?.cls}]`),
        ...(isScript(inst.cls) ? { lines: String(inst.p.Source ?? '').split('\n').length } : {}),
      };
    });
    return JSON.stringify(out, null, 1);
  },

  find_instances(h, a) {
    const under = optStr(a.under);
    const root = under ? ref(h.doc, under) : h.doc.inst[h.doc.root];
    const name = optStr(a.name);
    const cls = optStr(a.class);
    // "*" matches anything: the pieces around it have to appear in order.
    const pieces = name?.toLowerCase().split('*').filter(Boolean);
    const named = (n: string) => {
      const low = n.toLowerCase();
      let at = 0;
      for (const p of pieces ?? []) {
        const i = low.indexOf(p, at);
        if (i < 0) return false;
        at = i + p.length;
      }
      return true;
    };
    const limit = optInt(a.limit, 1, 500) ?? 100;
    const hits: string[] = [];
    for (const id of descendants(h.doc, root.id)) {
      const inst = h.doc.inst[id];
      if (id === h.doc.root || !inst) continue;
      if (cls && inst.cls !== cls) continue;
      if (pieces && !named(inst.name)) continue;
      hits.push(`${pathOf(h.doc, id)} [${inst.cls}] #${id} ${brief(inst)}`);
      if (hits.length >= limit) break;
    }
    return hits.length ? hits.join('\n') : 'No matches.';
  },

  create_instances(h, a) {
    const items = Array.isArray(a.items) ? a.items : obj(a.items) ? [a.items] : [];
    if (!items.length) throw new Error('items must be a non-empty list of {class, name, parent, props, children}.');
    const offset = vec3(a.offset);
    const tx = new Tx(h.doc);
    const errors: string[] = [];
    const created: Inst[] = [];
    const make = (raw: unknown, parentId: string | undefined) => {
      const spec = obj(raw);
      if (!spec) return void errors.push('Each item must be an object.');
      const cls = String(spec.class ?? spec.className ?? '');
      const name = optStr(spec.name);
      if (!CLASSES[cls] || CLASSES[cls].abstract || CLASSES[cls].service) return void errors.push(`Unsupported class "${cls}". Call list_classes for supported ones.`);
      const parentRef = optStr(spec.parent);
      const parent = parentId ? h.doc.inst[parentId] : parentRef ? resolveRef(h.doc, parentRef) : undefined;
      if (!parent) return void errors.push(`${name ?? cls}: parent ${parentRef ? `"${parentRef}" not found` : 'missing'}.`);
      const inst = tx.create(cls, parent.id, { name: name ?? cls });
      applyProps(tx, inst, addOffset(obj(spec.props), cls, offset), errors);
      created.push(inst);
      if (Array.isArray(spec.children)) for (const c of spec.children) make(c, inst.id);
    };
    for (const item of items.slice(0, 2000)) make(item, undefined);
    const warnings = created.map((i) => placementWarning(h.doc, i)).filter(Boolean);
    const tops = created.filter((i) => !created.some((o) => o.id === i.parent));
    h.commit(tx, `Created ${created.length === 1 ? created[0].name : created.length + ' objects'}`);
    const lines = tops.slice(0, 50).map((i) => `- ${pathOf(h.doc, i.id)} [${i.cls}] #${i.id}${i.children.length ? ` (+${descendants(h.doc, i.id).length - 1} inside)` : ''}`);
    return (
      `Created ${created.length} instance(s).\n${lines.join('\n')}${tops.length > 50 ? `\n… and ${tops.length - 50} more` : ''}` +
      (warnings.length ? `\n\n${warnings.join('\n')}` : '') +
      (errors.length ? `\n\nProblems:\n- ${[...new Set(errors)].slice(0, 30).join('\n- ')}` : '')
    );
  },

  update_instances(h, a) {
    const updates = (Array.isArray(a.updates) ? a.updates : []).map(obj).filter((u): u is Record<string, unknown> => !!u);
    if (!updates.length) throw new Error('updates must be a non-empty list of {ref, props?, name?, parent?}.');
    const tx = new Tx(h.doc);
    const errors: string[] = [];
    const touched: Inst[] = [];
    for (const u of updates.slice(0, 2000)) {
      const r = optStr(u.ref);
      const inst = r ? resolveRef(h.doc, r) : undefined;
      if (!inst) {
        errors.push(`"${r ?? '?'}" not found`);
        continue;
      }
      const name = optStr(u.name);
      if (name) tx.rename(inst.id, name);
      const parent = optStr(u.parent);
      if (parent) {
        const np = resolveRef(h.doc, parent);
        if (!np) errors.push(`parent "${parent}" not found`);
        else
          try {
            tx.reparent(inst.id, np.id);
          } catch (e) {
            errors.push((e as Error).message);
          }
      }
      applyProps(tx, inst, obj(u.props), errors);
      touched.push(inst);
    }
    if (!touched.length && errors.length) throw new Error(`Nothing was updated: ${errors.join('; ')}`);
    const warnings = touched.map((i) => placementWarning(h.doc, i)).filter(Boolean);
    const n = touched.length;
    const patch = h.commit(tx, `Updated ${n === 1 ? touched[0].name : n + ' objects'}`);
    return `Updated ${n} instance(s)${patch ? '' : ' (no changes needed)'}.` + (warnings.length ? `\n${warnings.join('\n')}` : '') + (errors.length ? `\nProblems:\n- ${errors.join('\n- ')}` : '');
  },

  delete_instances(h, a) {
    const tx = new Tx(h.doc);
    const done: string[] = [];
    const errors: string[] = [];
    for (const r of strList(a.refs, 'refs')) {
      const inst = resolveRef(h.doc, r);
      if (!inst) errors.push(`"${r}" not found`);
      else if (CLASSES[inst.cls]?.service || inst.id === h.doc.root || inst.cls === 'Camera') errors.push(`${inst.name} can't be deleted`);
      else if (!h.doc.inst[inst.id]) continue; // already gone with an ancestor
      else {
        done.push(pathOf(h.doc, inst.id));
        tx.remove(inst.id);
      }
    }
    if (!done.length && errors.length) throw new Error(`Nothing was deleted: ${errors.join('; ')}`);
    h.commit(tx, `Deleted ${done.length === 1 ? done[0].split('.').pop() : done.length + ' objects'}`);
    return `Deleted ${done.length}: ${done.slice(0, 30).join(', ')}` + (errors.length ? `\nProblems: ${errors.join('; ')}` : '');
  },

  duplicate_instances(h, a) {
    const src = ref(h.doc, str(a.ref, 'ref'));
    const parentRef = optStr(a.parent);
    const parent = parentRef ? ref(h.doc, parentRef) : src.parent ? h.doc.inst[src.parent] : undefined;
    if (!parent) throw new Error(`${src.name} can't be duplicated.`);
    const count = optInt(a.count, 1, 200) ?? 1;
    const offset = vec3(a.offset);
    const rotate = vec3(a.rotate);
    const pattern = optStr(a.name_pattern);
    if (h.maxInstances && Object.keys(h.doc.inst).length + count * descendants(h.doc, src.id).length > h.maxInstances) throw new Error('That many copies would make the game too big. Make fewer.');
    const tx = new Tx(h.doc);
    const made: string[] = [];
    for (let k = 1; k <= count; k++) {
      const copy = tx.cloneTree(h.doc, src.id, parent.id);
      if (pattern) tx.rename(copy.id, pattern.replace('{n}', String(k)));
      const parts = partsUnder(h.doc, [copy.id]);
      const b = boundsOf(parts);
      if (b) {
        const rot = rotate?.map((v) => v * k);
        const move = offset?.map((v) => v * k);
        for (const part of parts) tx.setMany(part.id, transformPart(part, b.center, rot, move));
      }
      made.push(`${pathOf(h.doc, copy.id)} #${copy.id}`);
    }
    h.commit(tx, `Duplicated ${src.name} ×${count}`);
    return `Made ${made.length} copies:\n${made.join('\n')}`;
  },

  transform_instances(h, a) {
    const ids = strList(a.refs, 'refs').map((r) => ref(h.doc, r).id);
    const parts = partsUnder(h.doc, ids);
    const b = boundsOf(parts);
    if (!b) throw new Error('No parts found in those instances.');
    const moveTo = vec3(a.move_to);
    const translate = moveTo ? moveTo.map((v, k) => v - b.center[k]) : vec3(a.translate);
    const rotate = vec3(a.rotate);
    const tx = new Tx(h.doc);
    for (const part of parts) tx.setMany(part.id, transformPart(part, b.center, rotate, translate));
    h.commit(tx, `Moved ${ids.length === 1 ? h.doc.inst[ids[0]].name : ids.length + ' objects'}`);
    const nb = boundsOf(partsUnder(h.doc, ids))!;
    return `Transformed ${parts.length} part(s). Group center now (${nb.center.map((v) => v.toFixed(1)).join(', ')}), size (${nb.size.map((v) => v.toFixed(1)).join(', ')}).`;
  },

  write_script(h, a) {
    const parent = ref(h.doc, str(a.parent, 'parent'));
    const name = str(a.name, 'name');
    const cls = SCRIPT_CLASSES.includes(String(a.class)) ? String(a.class) : 'Script';
    if (typeof a.source !== 'string') throw new Error('source is required (the complete Luau code).');
    const source = a.source;
    const tx = new Tx(h.doc);
    let inst = parent.children.map((c) => h.doc.inst[c]).find((c) => c && c.name === name && isScript(c.cls));
    const existed = !!inst;
    if (inst && inst.cls !== cls) {
      tx.remove(inst.id);
      inst = undefined;
    }
    if (!inst) inst = tx.create(cls, parent.id, { name });
    tx.set(inst.id, 'Source', source);
    const warn = placementWarning(h.doc, inst);
    h.commit(tx, `${existed ? 'Updated' : 'Wrote'} script ${name}`);
    return `${existed ? 'Replaced' : 'Created'} ${cls} ${pathOf(h.doc, inst.id)} #${inst.id} (${source.split('\n').length} lines).${warn ? '\n' + warn : ''}`;
  },

  read_script(h, a) {
    const inst = ref(h.doc, str(a.ref, 'ref'));
    if (!isScript(inst.cls)) throw new Error(`${inst.name} is a ${inst.cls}, not a script.`);
    const lines = String(inst.p.Source ?? '').split('\n');
    const s = (optInt(a.start_line, 1, 1e6) ?? 1) - 1;
    const e = Math.min(lines.length, optInt(a.end_line, 1, 1e6) ?? lines.length);
    const body = lines
      .slice(s, e)
      .map((l, i) => `${String(s + i + 1).padStart(4)}| ${l}`)
      .join('\n');
    return `${pathOf(h.doc, inst.id)} [${inst.cls}] ${lines.length} lines\n${body}`;
  },

  edit_script(h, a) {
    const inst = ref(h.doc, str(a.ref, 'ref'));
    if (!isScript(inst.cls)) throw new Error(`${inst.name} is not a script.`);
    const oldText = str(a.old_text, 'old_text');
    const newText = typeof a.new_text === 'string' ? a.new_text : '';
    const all = a.replace_all === true;
    const src = String(inst.p.Source ?? '');
    const count = src.split(oldText).length - 1;
    if (count === 0) throw new Error('old_text was not found. Read the script again with read_script and copy the text exactly (including indentation).');
    if (count > 1 && !all) throw new Error(`old_text matches ${count} places. Add more surrounding lines to make it unique, or set replace_all.`);
    const next = all ? src.split(oldText).join(newText) : src.replace(oldText, () => newText);
    const tx = new Tx(h.doc);
    tx.set(inst.id, 'Source', next);
    h.commit(tx, `Edited script ${inst.name}`);
    return `Edited ${pathOf(h.doc, inst.id)} (${all ? count : 1} replacement${count > 1 && all ? 's' : ''}). Now ${next.split('\n').length} lines.`;
  },

  search_scripts(h, a) {
    const pattern = str(a.pattern ?? a.query, 'pattern');
    let re: RegExp | undefined;
    if (a.regex === true) {
      try {
        re = new RegExp(pattern, 'i');
      } catch (e) {
        throw new Error(`Bad regular expression: ${(e as Error).message}`);
      }
    }
    const out: string[] = [];
    for (const id in h.doc.inst) {
      const inst = h.doc.inst[id];
      if (!isScript(inst.cls)) continue;
      const lines = String(inst.p.Source ?? '').split('\n');
      const hits = re ? (h.grep ? h.grep(re, lines) : lines.map((l) => re.test(l))) : lines.map((l) => l.toLowerCase().includes(pattern.toLowerCase()));
      lines.forEach((line, i) => {
        if (out.length < 200 && hits[i]) out.push(`${pathOf(h.doc, id)}:${i + 1}: ${line.trim()}`);
      });
    }
    return out.length ? out.join('\n') : 'No matches.';
  },

  get_selection(h) {
    const sel = h.selection().filter((id) => h.doc.inst[id]);
    if (!sel.length) return 'Nothing is selected.';
    return sel.map((id) => `${pathOf(h.doc, id)} [${h.doc.inst[id].cls}] #${id} ${brief(h.doc.inst[id])}`).join('\n');
  },

  list_classes(_h, a) {
    const classes = Array.isArray(a.classes) ? a.classes.map(String) : [];
    if (!classes.length) {
      const groups = new Map<string, string[]>();
      for (const c of Object.values(CLASSES)) {
        if (c.abstract || c.service || c.noInsert || !c.group) continue;
        groups.set(c.group, [...(groups.get(c.group) ?? []), c.name]);
      }
      return [...groups].map(([g, cs]) => `${g}: ${cs.join(', ')}`).join('\n');
    }
    return classes
      .map((name) => {
        const c = CLASSES[name];
        if (!c) return `${name}: not supported`;
        const props = classProps(name)
          .filter((d) => !d.hidden || d.type === 'source')
          .map((d) => {
            const opts = d.enum ? ` (${Object.keys(ENUMS[d.enum]).join('|')})` : '';
            return `  ${d.name}: ${d.type}${opts} = ${JSON.stringify(d.def)}${d.doc ? ' — ' + d.doc : ''}`;
          });
        return `${name}${c.base ? ' : ' + c.base : ''} — ${c.desc}\n${props.join('\n')}`;
      })
      .join('\n\n');
  },
};

// ---- descriptions and JSON schemas (for clients that take plain JSON Schema) ------------------

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema?: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

const S = (description: string) => ({ type: 'string', description });
const refs = { type: 'array', items: { type: 'string' }, description: 'Paths (e.g. "Workspace.Map.Door") or ids (from #id in listings)' };
const v3 = (description: string) => ({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description });

const instanceSpec = {
  type: 'object',
  properties: {
    class: S('Roblox class, e.g. Part, Model, Folder, SpawnLocation, PointLight, ScreenGui, Frame, TextButton, UICorner, Script'),
    name: S('Instance name'),
    parent: S('Parent path or id. Required on top-level items; children inherit their parent.'),
    props: {
      type: 'object',
      description: 'Property values, e.g. {"Position":[0,5,0],"Size":[4,1,2],"Color":"#ff8800","Material":"Neon","Anchored":true}',
    },
    children: { type: 'array', items: { type: 'object' }, description: 'Nested instances, each with the same shape as an item (class, name, props, children).' },
  },
  required: ['class'],
};

/** Tool descriptions and schemas, in the order they matter most. */
export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'create_instances',
    description:
      'Create many instances in one call, as a tree (children nest). Use it to build maps, models and UIs. Parts: Position is the CENTER in studs (Y up; a part of height h on the ground has Y = h/2), Orientation in degrees, Size in studs; set Anchored=true for map pieces. Colors: "#rrggbb", [r,g,b] 0-255 or names. GUI Size/Position are UDim2 [xScale, xOffset, yScale, yOffset]. Returns the paths and ids created.',
    inputSchema: {
      type: 'object',
      properties: {
        items: { type: 'array', items: instanceSpec, description: 'Top-level instances to create (each needs parent).' },
        offset: v3('Added to every part Position, so you can build at local coordinates and place the whole thing anywhere.'),
      },
      required: ['items'],
    },
  },
  {
    name: 'update_instances',
    description: 'Change properties, rename or reparent existing instances. Batch many updates in one call.',
    inputSchema: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          items: {
            type: 'object',
            properties: { ref: S('Path or id'), props: { type: 'object', description: 'Properties to set' }, name: S('New name'), parent: S('New parent path or id') },
            required: ['ref'],
          },
        },
      },
      required: ['updates'],
    },
  },
  {
    name: 'write_script',
    description:
      'Create a Script (server), LocalScript (client) or ModuleScript with complete Luau source, or replace the source of an existing script with that name under the parent. Server Scripts go in ServerScriptService; LocalScripts in StarterPlayer.StarterPlayerScripts or inside a ScreenGui; shared ModuleScripts and RemoteEvents in ReplicatedStorage.',
    inputSchema: {
      type: 'object',
      properties: {
        parent: S('Parent path or id, e.g. "ServerScriptService" or "StarterGui.HUD"'),
        name: S('Script name'),
        class: { type: 'string', enum: SCRIPT_CLASSES, description: 'Default Script' },
        source: S('Complete Luau source code'),
      },
      required: ['parent', 'name', 'source'],
    },
  },
  {
    name: 'edit_script',
    description: 'Replace an exact piece of text in a script (find and replace). old_text must match exactly once unless replace_all is true. Use for small changes; use write_script for rewrites.',
    inputSchema: {
      type: 'object',
      properties: { ref: S('Script path or id'), old_text: S('Exact text to find'), new_text: S('Replacement text'), replace_all: { type: 'boolean' } },
      required: ['ref', 'old_text', 'new_text'],
    },
  },
  {
    name: 'delete_instances',
    description: 'Delete instances and everything inside them. Services cannot be deleted.',
    inputSchema: { type: 'object', properties: { refs }, required: ['refs'] },
  },
  {
    name: 'duplicate_instances',
    description: 'Copy an instance (with everything inside) one or more times, moving each copy by an offset. Great for rows of platforms, fences, coins.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: S('Path or id to copy'),
        count: { type: 'integer', minimum: 1, maximum: 200 },
        offset: v3('Studs to move each successive copy, e.g. [0,0,-10]'),
        rotate: v3('Degrees to rotate each successive copy around its own center'),
        parent: S('Parent for the copies (default: same parent)'),
        name_pattern: S('e.g. "Platform{n}" ({n} becomes 1, 2, 3…)'),
      },
      required: ['ref'],
    },
  },
  {
    name: 'transform_instances',
    description: 'Move and/or rotate parts, models or folders as a group (rotation is around the group center).',
    inputSchema: {
      type: 'object',
      properties: { refs, translate: v3('Studs [x,y,z]'), rotate: v3('Degrees [x,y,z]'), move_to: v3('Put the group center here (instead of translate)') },
      required: ['refs'],
    },
  },
  {
    name: 'read_script',
    description: "Read a script's Luau source with line numbers.",
    inputSchema: {
      type: 'object',
      properties: { ref: S('Script path or id'), start_line: { type: 'integer' }, end_line: { type: 'integer' } },
      required: ['ref'],
    },
  },
  {
    name: 'get_game_tree',
    description: 'Shows the Explorer tree (or part of it) with names, classes, ids and key info: part position/size/color, script line counts.',
    inputSchema: {
      type: 'object',
      properties: { root: S('Path or id to start from, e.g. "Workspace" or "StarterGui.HUD". Default: whole game.'), depth: { type: 'integer', minimum: 1, maximum: 20 } },
    },
  },
  {
    name: 'get_instances',
    description: 'Returns all properties of one or more instances (colors as hex, vectors as arrays). Script source is not included: use read_script.',
    inputSchema: { type: 'object', properties: { refs }, required: ['refs'] },
  },
  {
    name: 'find_instances',
    description: 'Find instances by name (case-insensitive substring, * wildcard) and/or exact class, optionally inside an ancestor.',
    inputSchema: {
      type: 'object',
      properties: { name: S('Name or pattern'), class: S('Exact class, e.g. Part, Script, TextButton'), under: S('Only search inside this path or id'), limit: { type: 'integer' } },
    },
  },
  {
    name: 'search_scripts',
    description: "Search every script's source for text (or a regular expression). Returns matching lines with script paths.",
    inputSchema: { type: 'object', properties: { pattern: S('Text to find'), regex: { type: 'boolean' } }, required: ['pattern'] },
  },
  {
    name: 'list_classes',
    description: 'List the supported classes, or the properties (types, defaults, enum options) of specific classes.',
    inputSchema: { type: 'object', properties: { classes: { type: 'array', items: { type: 'string' } } } },
  },
];

/** Run a tool by name. Throws with a message for Claude when it fails. */
export function runTool(host: ToolHost, name: string, args: unknown): string {
  const impl = TOOL_IMPLS[name];
  if (!impl) throw new Error(`Unknown tool ${name}`);
  return impl(host, obj(args) ?? {});
}

// The tools Claude uses to build the game. Exposed over MCP, both to the Claude Code
// process this app starts and to any other Claude client you connect (Claude Desktop, Claude Code).

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { CLASSES, classProps, ENUMS, isPart, isScript, propDef } from '../shared/classes';
import { coerceValue, descendants, isAncestor, newId, pathOf, resolveRef, Tx } from '../shared/doc';
import { boundsOf, partsUnder, transformPart } from '../shared/geometry';
import { effectiveProps } from '../shared/rbxlx';
import type { Doc, Inst, PropValue } from '../shared/types';
import { isOpenInBrowser, requestScreenshot, roomSelection, serverPatch } from './realtime';
import { getProject, getSettings, listProjects, recordAIChanges, updateSettings, type Project } from './storage';

export interface ToolContext {
  /** Fixed project for runs started from the studio chat. */
  projectId?: string;
  /** Undo group for this AI turn. */
  runId?: string;
  /** Called after every change so the chat can show progress. */
  onChange?: (summary: string) => void;
}

const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

function fmtValue(inst: Inst, name: string, v: PropValue): unknown {
  const d = propDef(inst.cls, name) ?? classProps('BasePart').find((x) => x.name === name);
  if (!d) return v;
  if (d.type === 'Color3' && Array.isArray(v)) return hex(v);
  if (d.type === 'ColorSequence' && Array.isArray(v)) return v.length >= 6 ? [hex(v.slice(0, 3)), hex(v.slice(3, 6))] : hex(v);
  if (Array.isArray(v)) return v.map((n) => Math.round(n * 1000) / 1000);
  return v;
}

function brief(doc: Doc, inst: Inst): string {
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
  void doc;
  return bits.join(' ');
}

function treeText(doc: Doc, rootId: string, maxDepth: number, maxLines = 1200): string {
  const lines: string[] = [];
  let truncated = 0;
  const walk = (id: string, depth: number) => {
    const inst = doc.inst[id];
    if (!inst) return;
    if (lines.length >= maxLines) {
      truncated++;
      return;
    }
    const b = brief(doc, inst);
    lines.push(`${'  '.repeat(depth)}${inst.name} [${inst.cls}] #${inst.id}${b ? ' ' + b : ''}`);
    if (depth >= maxDepth) {
      if (inst.children.length) lines.push(`${'  '.repeat(depth + 1)}… ${descendants(doc, id).length - 1} descendants (use get_game_tree with root=${inst.id})`);
      return;
    }
    // Collapse long runs of identical simple children.
    const kids = inst.children;
    if (kids.length > 60) {
      kids.slice(0, 40).forEach((c) => walk(c, depth + 1));
      lines.push(`${'  '.repeat(depth + 1)}… ${kids.length - 40} more children (use find_instances with under=${inst.id})`);
    } else kids.forEach((c) => walk(c, depth + 1));
  };
  walk(rootId, 0);
  if (truncated) lines.push(`… output truncated (${truncated} more). Narrow it with root= or depth=.`);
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

type Spec = { class: string; name?: string; parent?: string; props?: Record<string, unknown>; children?: Spec[] };

function applyProps(tx: Tx, inst: Inst, props: Record<string, unknown> | undefined, errors: string[]) {
  if (!props) return;
  for (const [k, raw] of Object.entries(props)) {
    if (k === 'Name') {
      tx.rename(inst.id, String(raw));
      continue;
    }
    if (k === 'Parent') continue;
    if (k === 'CFrame' || k === 'Rotation' && isPart(inst.cls)) {
      errors.push(`${inst.name}: use Position and Orientation (degrees) instead of ${k}.`);
      continue;
    }
    try {
      const d = propDef(inst.cls, k) ?? (!CLASSES[inst.cls] ? effectiveProps(inst).find((x) => x.name === k) : undefined);
      if (!d) throw new Error(`${inst.cls} has no supported property "${k}". Supported: ${classProps(inst.cls).map((x) => x.name).join(', ')}`);
      if (d.type === 'ref') {
        const target = resolveRef(tx.doc, raw == null ? null : String(raw));
        tx.set(inst.id, k, target ? target.id : null);
      } else tx.set(inst.id, k, coerceValue(CLASSES[inst.cls] ? inst.cls : 'BasePart', k, raw));
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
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

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true });

const SCRIPT_CLASSES = ['Script', 'LocalScript', 'ModuleScript'] as const;

export function buildMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer(
    { name: 'zest-studio', version: '1.0.0' },
    {
      instructions:
        'Tools for building a Roblox game in Zest Studio. Start with get_game_tree to see the place. ' +
        'Positions are in studs, Y is up, the ground (Baseplate top) is usually at Y=0. Use create_instances to build (batch many parts in one call), ' +
        'write_script / edit_script for Luau code, and view_game to look at the result.',
    },
  );

  const project = (): Project => {
    const id = ctx.projectId || getSettings().lastProjectId || listProjects()[0]?.id;
    const p = id ? getProject(id) : undefined;
    if (!p) throw new Error('No project is open. Open a game in Zest Studio first (or call open_project).');
    return p;
  };

  const commit = (p: Project, tx: Tx, label: string) => {
    tx.label = label;
    const patch = tx.commit('ai', ctx.runId ?? 'ext-' + newId());
    if (patch) {
      serverPatch(p, patch);
      if (ctx.runId) recordAIChanges(p.meta.id, ctx.runId, label, patch.changes);
      ctx.onChange?.(label);
    }
    return patch;
  };

  const run = async <T>(fn: () => Promise<T> | T) => {
    try {
      return await fn();
    } catch (e) {
      return fail(`Error: ${(e as Error).message}`) as T;
    }
  };

  const ref = (doc: Doc, r: string): Inst => {
    const inst = resolveRef(doc, r);
    if (!inst) throw new Error(`Could not find "${r}". Use a path like Workspace.Model.Part or an id from get_game_tree.`);
    return inst;
  };

  server.registerTool(
    'get_game_tree',
    {
      title: 'Show the game hierarchy',
      description:
        'Shows the Explorer tree of the place (or part of it) with names, classes, ids and key info (part position/size/color, script line counts). ' +
        'Call this first to understand the game before changing it.',
      inputSchema: {
        root: z.string().optional().describe('Path or id to start from, e.g. "Workspace" or "StarterGui.HUD". Default: whole game.'),
        depth: z.number().int().min(1).max(20).optional().describe('Max depth (default 6).'),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const root = args.root ? ref(p.doc, args.root) : p.doc.inst[p.doc.root];
        const header = root.id === p.doc.root ? `Game "${p.meta.name}" (${Object.keys(p.doc.inst).length - 1} instances)\n` : '';
        return text(header + treeText(p.doc, root.id, args.depth ?? 6));
      }),
  );

  server.registerTool(
    'get_instances',
    {
      title: 'Read instance properties',
      description: 'Returns all properties of one or more instances (colors as hex, vectors as arrays). Script source is not included: use read_script.',
      inputSchema: { refs: z.array(z.string()).min(1).max(100).describe('Paths or ids') },
    },
    (args) =>
      run(() => {
        const p = project();
        const out = args.refs.map((r) => {
          const inst = resolveRef(p.doc, r);
          if (!inst) return { ref: r, error: 'not found' };
          const props: Record<string, unknown> = {};
          for (const d of effectiveProps(inst)) if (d.type !== 'source' && inst.p[d.name] !== undefined) props[d.name] = fmtValue(inst, d.name, inst.p[d.name]);
          return {
            id: inst.id, path: pathOf(p.doc, inst.id), class: inst.cls, name: inst.name, props,
            children: inst.children.map((c) => `${p.doc.inst[c]?.name} [${p.doc.inst[c]?.cls}]`),
            ...(isScript(inst.cls) ? { lines: String(inst.p.Source ?? '').split('\n').length } : {}),
          };
        });
        return text(JSON.stringify(out, null, 1));
      }),
  );

  server.registerTool(
    'find_instances',
    {
      title: 'Search instances',
      description: 'Find instances by name (case-insensitive substring, * wildcard) and/or class, optionally under an ancestor.',
      inputSchema: {
        name: z.string().optional(),
        class: z.string().optional().describe('Exact class name, e.g. Part, Script, TextButton'),
        under: z.string().optional().describe('Only search inside this path/id'),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const root = args.under ? ref(p.doc, args.under) : p.doc.inst[p.doc.root];
        const re = args.name ? new RegExp(args.name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'), 'i') : undefined;
        const hits: string[] = [];
        for (const id of descendants(p.doc, root.id)) {
          const inst = p.doc.inst[id];
          if (id === p.doc.root || !inst) continue;
          if (args.class && inst.cls !== args.class) continue;
          if (re && !re.test(inst.name)) continue;
          hits.push(`${pathOf(p.doc, id)} [${inst.cls}] #${id} ${brief(p.doc, inst)}`);
          if (hits.length >= (args.limit ?? 100)) break;
        }
        return text(hits.length ? hits.join('\n') : 'No matches.');
      }),
  );

  const specSchema: z.ZodType<Spec> = z.lazy(() =>
    z.object({
      class: z.string().describe('Roblox class, e.g. Part, Model, Folder, SpawnLocation, PointLight, ScreenGui, TextButton'),
      name: z.string().optional(),
      parent: z.string().optional().describe('Path or id. Required for top-level items; children inherit their parent.'),
      props: z.record(z.string(), z.unknown()).optional().describe('Property values, e.g. {"Position":[0,5,0],"Size":[4,1,2],"Color":"#ff8800","Material":"Neon","Anchored":true}'),
      children: z.array(specSchema).optional(),
    }),
  );

  server.registerTool(
    'create_instances',
    {
      title: 'Create instances',
      description:
        'Create many instances in one call, as a tree (use children for nesting). Use this to build maps, models and UIs. ' +
        'Parts: Position is the CENTER in studs (Y up; a part of height h resting on the ground has Y = h/2), Orientation in degrees, Size in studs. ' +
        'Always set Anchored=true for map pieces. Colors accept "#rrggbb", [r,g,b] 0-255 or names. ' +
        'GUI: Size/Position are UDim2 [xScale, xOffset, yScale, yOffset]. Scripts can be created here too (props.Source) but prefer write_script.',
      inputSchema: {
        items: z.array(specSchema).min(1).max(2000),
        offset: z.array(z.number()).length(3).optional().describe('Added to every part Position (build at local coordinates, place anywhere).'),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const tx = new Tx(p.doc);
        const errors: string[] = [];
        const created: Inst[] = [];
        const make = (spec: Spec, parentId: string | undefined) => {
          if (!CLASSES[spec.class] || CLASSES[spec.class].abstract || CLASSES[spec.class].service) {
            errors.push(`Unsupported class "${spec.class}". Call list_classes for supported ones.`);
            return;
          }
          const parent = parentId ? p.doc.inst[parentId] : spec.parent ? resolveRef(p.doc, spec.parent) : undefined;
          if (!parent) {
            errors.push(`${spec.name ?? spec.class}: parent ${spec.parent ? `"${spec.parent}" not found` : 'missing'}.`);
            return;
          }
          const inst = tx.create(spec.class, parent.id, { name: spec.name ?? spec.class });
          applyProps(tx, inst, addOffset(spec.props, spec.class, args.offset), errors);
          created.push(inst);
          for (const c of spec.children ?? []) make(c, inst.id);
        };
        for (const item of args.items) make(item, undefined);
        const warnings = created.map((i) => placementWarning(p.doc, i)).filter(Boolean);
        const tops = created.filter((i) => !created.some((o) => o.id === i.parent));
        commit(p, tx, `Created ${created.length === 1 ? created[0].name : created.length + ' objects'}`);
        const lines = tops.slice(0, 50).map((i) => `- ${pathOf(p.doc, i.id)} [${i.cls}] #${i.id}${i.children.length ? ` (+${descendants(p.doc, i.id).length - 1} inside)` : ''}`);
        return text(
          `Created ${created.length} instance(s).\n${lines.join('\n')}${tops.length > 50 ? `\n… and ${tops.length - 50} more` : ''}` +
            (warnings.length ? `\n\n${warnings.join('\n')}` : '') +
            (errors.length ? `\n\nProblems:\n- ${[...new Set(errors)].slice(0, 30).join('\n- ')}` : ''),
        );
      }),
  );

  server.registerTool(
    'update_instances',
    {
      title: 'Change instances',
      description: 'Change properties, rename, or reparent existing instances. Batch many updates in one call.',
      inputSchema: {
        updates: z
          .array(
            z.object({
              ref: z.string().describe('Path or id'),
              props: z.record(z.string(), z.unknown()).optional(),
              name: z.string().optional(),
              parent: z.string().optional().describe('New parent path/id'),
            }),
          )
          .min(1)
          .max(2000),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const tx = new Tx(p.doc);
        const errors: string[] = [];
        let n = 0;
        for (const u of args.updates) {
          const inst = resolveRef(p.doc, u.ref);
          if (!inst) {
            errors.push(`"${u.ref}" not found`);
            continue;
          }
          if (u.name) tx.rename(inst.id, u.name);
          if (u.parent) {
            const np = resolveRef(p.doc, u.parent);
            if (!np) errors.push(`parent "${u.parent}" not found`);
            else
              try {
                tx.reparent(inst.id, np.id);
              } catch (e) {
                errors.push((e as Error).message);
              }
          }
          applyProps(tx, inst, u.props, errors);
          n++;
        }
        const warnings = args.updates.map((u) => resolveRef(p.doc, u.ref)).filter((i): i is Inst => !!i).map((i) => placementWarning(p.doc, i)).filter(Boolean);
        const patch = commit(p, tx, `Updated ${n === 1 ? args.updates[0].ref.split('.').pop() : n + ' objects'}`);
        return text(`Updated ${n} instance(s)${patch ? '' : ' (no changes needed)'}.` + (warnings.length ? `\n${warnings.join('\n')}` : '') + (errors.length ? `\nProblems:\n- ${errors.join('\n- ')}` : ''));
      }),
  );

  server.registerTool(
    'delete_instances',
    {
      title: 'Delete instances',
      description: 'Delete instances (and everything inside them). Services cannot be deleted.',
      inputSchema: { refs: z.array(z.string()).min(1).max(2000) },
    },
    (args) =>
      run(() => {
        const p = project();
        const tx = new Tx(p.doc);
        const done: string[] = [];
        const errors: string[] = [];
        for (const r of args.refs) {
          const inst = resolveRef(p.doc, r);
          if (!inst) errors.push(`"${r}" not found`);
          else if (CLASSES[inst.cls]?.service || inst.id === p.doc.root || inst.cls === 'Camera') errors.push(`${inst.name} can't be deleted`);
          else {
            done.push(pathOf(p.doc, inst.id));
            tx.remove(inst.id);
          }
        }
        commit(p, tx, `Deleted ${done.length === 1 ? done[0].split('.').pop() : done.length + ' objects'}`);
        return text(`Deleted ${done.length}: ${done.slice(0, 30).join(', ')}` + (errors.length ? `\nProblems: ${errors.join('; ')}` : ''));
      }),
  );

  server.registerTool(
    'duplicate_instances',
    {
      title: 'Duplicate',
      description: 'Copy an instance (with everything inside) one or more times, moving each copy by an offset. Great for rows of platforms, fences, coins.',
      inputSchema: {
        ref: z.string(),
        count: z.number().int().min(1).max(200).default(1),
        offset: z.array(z.number()).length(3).optional().describe('Studs to move each successive copy, e.g. [0,0,-10]'),
        rotate: z.array(z.number()).length(3).optional().describe('Degrees to rotate each successive copy around its own center'),
        parent: z.string().optional(),
        name_pattern: z.string().optional().describe('e.g. "Platform{n}" — {n} becomes 1,2,3…'),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const src = ref(p.doc, args.ref);
        const parent = args.parent ? ref(p.doc, args.parent) : p.doc.inst[src.parent!];
        const tx = new Tx(p.doc);
        const made: string[] = [];
        for (let k = 1; k <= args.count; k++) {
          const copy = tx.cloneTree(p.doc, src.id, parent.id);
          if (args.name_pattern) tx.rename(copy.id, args.name_pattern.replace('{n}', String(k)));
          const parts = partsUnder(p.doc, [copy.id]);
          const b = boundsOf(parts);
          if (b) {
            const rot = args.rotate?.map((v) => v * k);
            const move = args.offset?.map((v) => v * k);
            for (const part of parts) tx.setMany(part.id, transformPart(part, b.center, rot, move));
          }
          made.push(`${pathOf(p.doc, copy.id)} #${copy.id}`);
        }
        commit(p, tx, `Duplicated ${src.name} ×${args.count}`);
        return text(`Made ${made.length} copies:\n${made.join('\n')}`);
      }),
  );

  server.registerTool(
    'transform_instances',
    {
      title: 'Move / rotate a group',
      description: 'Move and/or rotate parts, models or folders as a group (rotation is around the group center). Use this to reposition whole models.',
      inputSchema: {
        refs: z.array(z.string()).min(1),
        translate: z.array(z.number()).length(3).optional().describe('Studs [x,y,z]'),
        rotate: z.array(z.number()).length(3).optional().describe('Degrees [x,y,z]'),
        move_to: z.array(z.number()).length(3).optional().describe('Put the group center at this position (instead of translate)'),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const ids = args.refs.map((r) => ref(p.doc, r).id);
        const parts = partsUnder(p.doc, ids);
        const b = boundsOf(parts);
        if (!b) throw new Error('No parts found in those instances.');
        const translate = args.move_to ? args.move_to.map((v, k) => v - b.center[k]) : args.translate;
        const tx = new Tx(p.doc);
        for (const part of parts) tx.setMany(part.id, transformPart(part, b.center, args.rotate, translate));
        commit(p, tx, `Moved ${ids.length === 1 ? p.doc.inst[ids[0]].name : ids.length + ' objects'}`);
        const nb = boundsOf(partsUnder(p.doc, ids))!;
        return text(`Transformed ${parts.length} part(s). Group center now (${nb.center.map((v) => v.toFixed(1)).join(', ')}), size (${nb.size.map((v) => v.toFixed(1)).join(', ')}).`);
      }),
  );

  server.registerTool(
    'write_script',
    {
      title: 'Create or replace a script',
      description:
        'Create a Script (server), LocalScript (client) or ModuleScript with full Luau source, or replace the source of an existing one with the same name under the parent. ' +
        'Server Scripts → ServerScriptService. LocalScripts → StarterPlayer.StarterPlayerScripts, StarterGui (inside a ScreenGui) or StarterPlayer.StarterCharacterScripts. ' +
        'Shared ModuleScripts and RemoteEvents → ReplicatedStorage.',
      inputSchema: {
        parent: z.string().describe('Parent path/id, e.g. "ServerScriptService" or "StarterGui.HUD"'),
        name: z.string(),
        class: z.enum(SCRIPT_CLASSES).default('Script'),
        source: z.string().describe('Complete Luau source code'),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const parent = ref(p.doc, args.parent);
        const tx = new Tx(p.doc);
        let inst = parent.children.map((c) => p.doc.inst[c]).find((c) => c && c.name === args.name && isScript(c.cls));
        const existed = !!inst;
        if (inst && inst.cls !== args.class) {
          tx.remove(inst.id);
          inst = undefined;
        }
        if (!inst) inst = tx.create(args.class, parent.id, { name: args.name });
        tx.set(inst.id, 'Source', args.source);
        const warn = placementWarning(p.doc, inst);
        commit(p, tx, `${existed ? 'Updated' : 'Wrote'} script ${args.name}`);
        return text(`${existed ? 'Replaced' : 'Created'} ${args.class} ${pathOf(p.doc, inst.id)} #${inst.id} (${args.source.split('\n').length} lines).${warn ? '\n' + warn : ''}`);
      }),
  );

  server.registerTool(
    'read_script',
    {
      title: 'Read a script',
      description: 'Read a script\'s Luau source with line numbers.',
      inputSchema: { ref: z.string(), start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional() },
    },
    (args) =>
      run(() => {
        const p = project();
        const inst = ref(p.doc, args.ref);
        if (!isScript(inst.cls)) throw new Error(`${inst.name} is a ${inst.cls}, not a script.`);
        const lines = String(inst.p.Source ?? '').split('\n');
        const s = (args.start_line ?? 1) - 1;
        const e = Math.min(lines.length, args.end_line ?? lines.length);
        const body = lines.slice(s, e).map((l, i) => `${String(s + i + 1).padStart(4)}| ${l}`).join('\n');
        return text(`${pathOf(p.doc, inst.id)} [${inst.cls}] ${lines.length} lines\n${body}`);
      }),
  );

  server.registerTool(
    'edit_script',
    {
      title: 'Edit part of a script',
      description: 'Replace an exact piece of text in a script (like find & replace). old_text must match exactly once unless replace_all is true. Use for small changes; use write_script for rewrites.',
      inputSchema: {
        ref: z.string(),
        old_text: z.string().min(1),
        new_text: z.string(),
        replace_all: z.boolean().optional(),
      },
    },
    (args) =>
      run(() => {
        const p = project();
        const inst = ref(p.doc, args.ref);
        if (!isScript(inst.cls)) throw new Error(`${inst.name} is not a script.`);
        const src = String(inst.p.Source ?? '');
        const count = src.split(args.old_text).length - 1;
        if (count === 0) throw new Error('old_text was not found. Read the script again with read_script and copy the text exactly (including indentation).');
        if (count > 1 && !args.replace_all) throw new Error(`old_text matches ${count} places. Add more surrounding lines to make it unique, or set replace_all.`);
        const next = args.replace_all ? src.split(args.old_text).join(args.new_text) : src.replace(args.old_text, () => args.new_text);
        const tx = new Tx(p.doc);
        tx.set(inst.id, 'Source', next);
        commit(p, tx, `Edited script ${inst.name}`);
        return text(`Edited ${pathOf(p.doc, inst.id)} (${args.replace_all ? count : 1} replacement${count > 1 && args.replace_all ? 's' : ''}). Now ${next.split('\n').length} lines.`);
      }),
  );

  server.registerTool(
    'search_scripts',
    {
      title: 'Search all scripts',
      description: 'Search every script\'s source for text (or a regular expression). Returns matching lines with script paths.',
      inputSchema: { pattern: z.string().min(1), regex: z.boolean().optional() },
    },
    (args) =>
      run(() => {
        const p = project();
        const re = args.regex ? new RegExp(args.pattern, 'i') : undefined;
        const out: string[] = [];
        for (const id in p.doc.inst) {
          const inst = p.doc.inst[id];
          if (!isScript(inst.cls)) continue;
          String(inst.p.Source ?? '').split('\n').forEach((line, i) => {
            if (out.length < 200 && (re ? re.test(line) : line.toLowerCase().includes(args.pattern.toLowerCase()))) out.push(`${pathOf(p.doc, id)}:${i + 1}: ${line.trim()}`);
          });
        }
        return text(out.length ? out.join('\n') : 'No matches.');
      }),
  );

  server.registerTool(
    'get_selection',
    {
      title: 'What the user selected',
      description: 'Returns what the user currently has selected in the editor. Use it when they say "this", "these" or "the selected".',
      inputSchema: {},
    },
    () =>
      run(() => {
        const p = project();
        const sel = roomSelection(p.meta.id).filter((id) => p.doc.inst[id]);
        if (!sel.length) return text('Nothing is selected.');
        return text(sel.map((id) => `${pathOf(p.doc, id)} [${p.doc.inst[id].cls}] #${id} ${brief(p.doc, p.doc.inst[id])}`).join('\n'));
      }),
  );

  server.registerTool(
    'view_game',
    {
      title: 'Look at the game',
      description:
        'Take a screenshot of the 3D viewport (and on-screen UI) so you can check how your build looks. Optionally frame specific instances or pick a camera angle. Requires the project to be open in the browser.',
      inputSchema: {
        focus: z.array(z.string()).optional().describe('Frame these instances'),
        angle: z.enum(['current', 'front', 'back', 'left', 'right', 'top', 'iso']).optional(),
      },
    },
    async (args) => {
      try {
        const p = project();
        if (!isOpenInBrowser(p.meta.id)) return fail('The game is not open in a browser tab, so I cannot see the viewport. Ask the user to open it in Zest Studio.');
        const focus = args.focus?.map((r) => resolveRef(p.doc, r)?.id).filter((x): x is string => !!x);
        const data = await requestScreenshot(p.meta.id, { focus, angle: args.angle });
        return { content: [{ type: 'image' as const, data, mimeType: 'image/jpeg' }] };
      } catch (e) {
        return fail(`Error: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    'list_classes',
    {
      title: 'Supported classes',
      description: 'List the Roblox classes this editor supports, or details (properties, types, defaults, enum options) for specific classes.',
      inputSchema: { classes: z.array(z.string()).optional() },
    },
    (args) =>
      run(() => {
        if (!args.classes?.length) {
          const groups = new Map<string, string[]>();
          for (const c of Object.values(CLASSES)) {
            if (c.abstract || c.service || c.noInsert || !c.group) continue;
            groups.set(c.group, [...(groups.get(c.group) ?? []), c.name]);
          }
          return text([...groups].map(([g, cs]) => `${g}: ${cs.join(', ')}`).join('\n'));
        }
        return text(
          args.classes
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
            .join('\n\n'),
        );
      }),
  );

  // Project management (useful when connecting from another Claude client).
  server.registerTool(
    'list_projects',
    { title: 'List games', description: 'List the games (projects) in Zest Studio. The active one is marked.', inputSchema: {} },
    () =>
      run(() => {
        const active = ctx.projectId || getSettings().lastProjectId;
        return text(listProjects().map((m) => `${m.id === active ? '▶' : ' '} ${m.name} (id ${m.id}, ${m.instanceCount ?? 0} instances, ${m.scriptCount ?? 0} scripts)`).join('\n') || 'No games yet.');
      }),
  );

  if (!ctx.projectId) {
    server.registerTool(
      'open_project',
      { title: 'Switch game', description: 'Choose which game the other tools work on.', inputSchema: { project_id: z.string() } },
      (args) =>
        run(() => {
          const p = getProject(args.project_id) ?? getProject(listProjects().find((m) => m.name.toLowerCase() === args.project_id.toLowerCase())?.id ?? '');
          if (!p) throw new Error('No such project. Use list_projects.');
          updateSettings({ lastProjectId: p.meta.id });
          return text(`Now working on "${p.meta.name}".`);
        }),
    );
  }

  return server;
}

export { isAncestor };

// The tools Claude uses to build the game, exposed over MCP: to the Claude Code process this
// app starts and to any other Claude client you connect (Claude Desktop, Claude Code).
// The tool logic itself lives in shared/aitools.ts, which the browser build uses too.

import vm from 'node:vm';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { runTool, TOOL_SPECS, type ToolHost } from '../shared/aitools';
import { normalizeSkillPrefs, READ_SKILL_SPEC, readSkill, skillCatalog } from '../shared/skills';
import { applyPatch, isAncestor, newId, resolveRef, type Tx } from '../shared/doc';
import { CLOUD, LIMITS, SITE } from './config';
import { broadcast, isOpenInBrowser, requestScreenshot, roomSelection, serverPatch } from './realtime';
import type { Project, Store } from './storage';

export interface ToolContext {
  /** Whose games these tools can see. */
  store: Store;
  /** Fixed project for runs started from the studio chat. */
  projectId?: string;
  /** Undo group for this AI turn. */
  runId?: string;
  /** Called after every change so the chat can show progress. */
  onChange?: (summary: string) => void;
}

/** On a shared server a pattern that would take forever is stopped, so it can't hold everyone up. */
export function timedGrep(re: RegExp, lines: string[]): boolean[] {
  try {
    return vm.runInNewContext('lines.map((l) => re.test(l))', { re, lines }, { timeout: 500 }) as boolean[];
  } catch {
    throw new Error('That pattern takes too long to search for. Use a simpler one, or plain text.');
  }
}

/** The same worry on Cloudflare, which has no way to stop a search half-way: patterns that can explode are refused. */
export function carefulGrep(re: RegExp, lines: string[]): boolean[] {
  if (canExplode(re.source)) throw new Error('That pattern could take forever to search for. Use a simpler one, or plain text.');
  return lines.map((l) => re.test(l.length > 1000 ? l.slice(0, 1000) : l));
}

/** A repeat inside a repeat ("(a+)+", "(a|b)*"), a look-back at a group, or many open-ended repeats. */
export function canExplode(source: string): boolean {
  const s = source.replace(/\\[1-9k]/g, '\u0000').replace(/\\./g, 'x').replace(/\[(?:[^\]])*\]/g, 'x');
  if (s.includes('\u0000')) return true;
  const open: boolean[] = [];
  let loose = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const repeats = /^(?:[+*]|\{\d+,\d*\})/.test(s.slice(i, i + 12));
    if (c === '(') open.push(false);
    else if (c === ')') {
      const risky = open.pop() ?? false;
      if (risky && /^(?:[+*]|\{\d+)/.test(s.slice(i + 1, i + 12))) return true;
      if (risky && open.length) open[open.length - 1] = true;
    } else if (repeats || c === '|') {
      if (repeats && ++loose > 3) return true;
      if (open.length) open[open.length - 1] = true;
    }
  }
  return false;
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true });
const desc = (name: string) => TOOL_SPECS.find((t) => t.name === name)?.description ?? name;

type Spec = { class: string; name?: string; parent?: string; props?: Record<string, unknown>; children?: Spec[] };
const specSchema: z.ZodType<Spec> = z.lazy(() =>
  z.object({
    class: z.string().describe('Roblox class, e.g. Part, Model, Folder, SpawnLocation, PointLight, ScreenGui, TextButton'),
    name: z.string().optional(),
    parent: z.string().optional().describe('Path or id. Required for top-level items; children inherit their parent.'),
    props: z.record(z.string(), z.unknown()).optional().describe('Property values, e.g. {"Position":[0,5,0],"Size":[4,1,2],"Color":"#ff8800","Material":"Neon","Anchored":true}'),
    children: z.array(specSchema).optional(),
  }),
);
const refs = z.array(z.string()).min(1).describe('Paths or ids');
const vec3 = z.array(z.number()).length(3);

/** Input schemas for the shared tools (MCP needs zod; the shared module carries the logic). */
const SCHEMAS: Record<string, z.ZodRawShape> = {
  get_game_tree: {
    root: z.string().optional().describe('Path or id to start from, e.g. "Workspace" or "StarterGui.HUD". Default: whole game.'),
    depth: z.number().int().min(1).max(20).optional().describe('Max depth (default 6).'),
  },
  get_instances: { refs: refs.max(100) },
  find_instances: {
    name: z.string().optional(),
    class: z.string().optional().describe('Exact class name, e.g. Part, Script, TextButton'),
    under: z.string().optional().describe('Only search inside this path/id'),
    limit: z.number().int().min(1).max(500).optional(),
  },
  create_instances: {
    items: z.array(specSchema).min(1).max(2000),
    offset: vec3.optional().describe('Added to every part Position (build at local coordinates, place anywhere).'),
  },
  update_instances: {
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
  delete_instances: { refs: refs.max(2000) },
  duplicate_instances: {
    ref: z.string(),
    count: z.number().int().min(1).max(200).default(1),
    offset: vec3.optional().describe('Studs to move each successive copy, e.g. [0,0,-10]'),
    rotate: vec3.optional().describe('Degrees to rotate each successive copy around its own center'),
    parent: z.string().optional(),
    name_pattern: z.string().optional().describe('e.g. "Platform{n}" — {n} becomes 1,2,3…'),
  },
  transform_instances: {
    refs,
    translate: vec3.optional().describe('Studs [x,y,z]'),
    rotate: vec3.optional().describe('Degrees [x,y,z]'),
    move_to: vec3.optional().describe('Put the group center at this position (instead of translate)'),
  },
  write_script: {
    parent: z.string().describe('Parent path/id, e.g. "ServerScriptService" or "StarterGui.HUD"'),
    name: z.string(),
    class: z.enum(['Script', 'LocalScript', 'ModuleScript']).default('Script'),
    source: z.string().describe('Complete Luau source code'),
  },
  read_script: { ref: z.string(), start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional() },
  edit_script: { ref: z.string(), old_text: z.string().min(1), new_text: z.string(), replace_all: z.boolean().optional() },
  search_scripts: { pattern: z.string().min(1), regex: z.boolean().optional() },
  get_selection: {},
  list_classes: { classes: z.array(z.string()).optional() },
};

const TITLES: Record<string, string> = {
  get_game_tree: 'Show the game hierarchy',
  get_instances: 'Read instance properties',
  find_instances: 'Search instances',
  create_instances: 'Create instances',
  update_instances: 'Change instances',
  delete_instances: 'Delete instances',
  duplicate_instances: 'Duplicate',
  transform_instances: 'Move / rotate a group',
  write_script: 'Create or replace a script',
  read_script: 'Read a script',
  edit_script: 'Edit part of a script',
  search_scripts: 'Search all scripts',
  get_selection: 'What the user selected',
  list_classes: 'Supported classes',
};

const EXTRA_DESC: Record<string, string> = {
  get_game_tree: ' Call this first to understand the game before changing it.',
  get_selection: 'Returns what the user currently has selected in the editor. Use it when they say "this", "these" or "the selected".',
};

export function buildMcpServer(ctx: ToolContext): McpServer {
  const { store } = ctx;
  const server = new McpServer(
    { name: 'zest-studio', version: '1.0.0' },
    {
      instructions:
        'Tools for building a Roblox game in Zest Studio. Start with get_game_tree to see the place. ' +
        'Positions are in studs, Y is up, the ground (Baseplate top) is usually at Y=0. Use create_instances to build (batch many parts in one call), ' +
        'write_script / edit_script for Luau code, and view_game to look at the result. ' +
        'Expert guides for 3D models, animation, VFX, modern UI and game systems: list_skills, then read_skill before building that kind of thing.',
    },
  );

  const project = (): Project => {
    const id = ctx.projectId || store.getSettings().lastProjectId || store.listProjects()[0]?.id;
    const p = id ? store.getProject(id) : undefined;
    if (!p) throw new Error('No project is open. Open a game in Zest Studio first (or call open_project).');
    return p;
  };

  // Someone building from their Claude app (or another client): tell the game's open pages Claude is
  // at work, so the team in Play mode builds along. Builds started in Zest have their own events.
  const working = (tool: string) => {
    if (ctx.runId) return;
    try {
      broadcast(project().meta.id, { t: 'ai', ev: { kind: 'outside', name: tool } });
    } catch {
      /* no game yet */
    }
  };

  const host = (p: Project): ToolHost => ({
    doc: p.doc,
    name: p.meta.name,
    selection: () => roomSelection(p.meta.id),
    maxInstances: Number.isFinite(LIMITS.instances) ? LIMITS.instances : undefined,
    grep: CLOUD ? carefulGrep : SITE ? timedGrep : undefined,
    commit: (tx: Tx, label: string) => {
      tx.label = label;
      const patch = tx.commit('ai', ctx.runId ?? 'ext-' + newId());
      if (patch) {
        const grew = patch.changes.some((c) => c.after && !c.before);
        if (grew && Object.keys(p.doc.inst).length > LIMITS.instances) {
          applyPatch(p.doc, patch, 'before'); // the edit is already in the game: take it back
          throw new Error(`This game is full (${LIMITS.instances.toLocaleString('en')} things is the most). Delete some, or build with fewer, bigger parts.`);
        }
        serverPatch(p, patch);
        if (ctx.runId) store.recordAIChanges(p.meta.id, ctx.runId, label, patch.changes);
        ctx.onChange?.(label);
      }
      return patch;
    },
  });

  for (const [name, inputSchema] of Object.entries(SCHEMAS)) {
    const description = name === 'get_selection' ? EXTRA_DESC.get_selection : desc(name) + (EXTRA_DESC[name] ?? '');
    server.registerTool(name, { title: TITLES[name], description, inputSchema }, (args: unknown) => {
      working(name);
      try {
        return text(runTool(host(project()), name, args));
      } catch (e) {
        return fail(`Error: ${(e as Error).message}`);
      }
    });
  }

  server.registerTool(
    'view_game',
    {
      title: 'Look at the game',
      description:
        'Take a screenshot of the 3D viewport (and on-screen UI) so you can check how your build looks. Optionally frame specific instances or pick a camera angle. Needs the game on the user\'s screen: if they stepped away it fails, so check with get_game_tree and carry on.',
      inputSchema: {
        focus: z.array(z.string()).optional().describe('Frame these instances'),
        angle: z.enum(['current', 'front', 'back', 'left', 'right', 'top', 'iso']).optional(),
      },
    },
    async (args) => {
      working('view_game');
      try {
        const p = project();
        if (!isOpenInBrowser(p.meta.id)) return fail('The game is not on the user’s screen, so there is no picture. If you are in the middle of a build, check your work with get_game_tree and carry on; otherwise ask the user to open it in Zest Studio.');
        const focus = args.focus?.map((r) => resolveRef(p.doc, r)?.id).filter((x): x is string => !!x);
        const data = await requestScreenshot(p.meta.id, { focus, angle: args.angle });
        return { content: [{ type: 'image' as const, data, mimeType: 'image/jpeg' }] };
      } catch (e) {
        return fail(`Error: ${(e as Error).message}`);
      }
    },
  );

  // Skills: expert guides (see shared/skills). Runs started by Zest list them in the system
  // prompt; other Claude clients can list them here.
  const skillPrefs = () => normalizeSkillPrefs(store.getSettings().skills);
  server.registerTool(
    READ_SKILL_SPEC.name,
    { title: 'Read a skill guide', description: READ_SKILL_SPEC.description, inputSchema: { id: z.string().describe('Skill id, e.g. "particle-vfx"') } },
    (args) => {
      working('read_skill');
      try {
        return text(readSkill(skillPrefs(), args));
      } catch (e) {
        return fail(`Error: ${(e as Error).message}`);
      }
    },
  );
  if (!ctx.runId) {
    server.registerTool('list_skills', { title: 'List skill guides', description: 'List the expert guides (3D models, animation, VFX, UI, game systems…) you can load with read_skill.', inputSchema: {} }, () =>
      text(skillCatalog(skillPrefs()) || 'All skills are switched off.'),
    );
  }

  // Project management (useful when connecting from another Claude client).
  server.registerTool('list_projects', { title: 'List games', description: 'List the games (projects) in Zest Studio. The active one is marked.', inputSchema: {} }, () => {
    const active = ctx.projectId || store.getSettings().lastProjectId;
    return text(store.listProjects().map((m) => `${m.id === active ? '▶' : ' '} ${m.name} (id ${m.id}, ${m.instanceCount ?? 0} instances, ${m.scriptCount ?? 0} scripts)`).join('\n') || 'No games yet.');
  });

  if (!ctx.projectId) {
    server.registerTool('open_project', { title: 'Switch game', description: 'Choose which game the other tools work on.', inputSchema: { project_id: z.string() } }, (args) => {
      const p = store.getProject(args.project_id) ?? store.getProject(store.listProjects().find((m) => m.name.toLowerCase() === args.project_id.toLowerCase())?.id ?? '');
      if (!p) return fail('No such project. Use list_projects.');
      store.updateSettings({ lastProjectId: p.meta.id });
      working('open_project');
      return text(`Now working on "${p.meta.name}".`);
    });
  }

  return server;
}

export { isAncestor };

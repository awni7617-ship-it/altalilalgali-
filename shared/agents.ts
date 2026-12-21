// The AI team you see in Play mode. Claude does the real work through its tools; each step it
// takes is acted out by the bot whose job it is (the Builder flies to the spot where parts are
// being made, the Scripter types up scripts, and so on). Everything here is pure, so the same
// rules drive the bots in both builds and are unit-tested.

import { CLASSES, isScript } from './classes';
import { resolveRef } from './doc';
import { boundsOf, isPartLike } from './geometry';
import type { Change, Doc, Inst } from './types';

export type AgentId = 'lead' | 'builder' | 'artist' | 'scripter' | 'ui';

export interface AgentDef {
  id: AgentId;
  name: string;
  role: string;
  /** Body color. */
  color: string;
  /** What it does, for the roster. */
  blurb: string;
}

export const AGENTS: AgentDef[] = [
  { id: 'lead', name: 'Zip', role: 'Lead', color: '#ffc531', blurb: 'Plans the game and talks to you' },
  { id: 'builder', name: 'Bolt', role: 'Builder', color: '#ff7a2f', blurb: 'Builds maps, models and obstacles' },
  { id: 'artist', name: 'Nova', role: 'VFX artist', color: '#b46bff', blurb: 'Lighting, particles, sky and sound' },
  { id: 'scripter', name: 'Byte', role: 'Scripter', color: '#2fcf7a', blurb: 'Writes the Luau game logic' },
  { id: 'ui', name: 'Pixel', role: 'UI designer', color: '#3b9dff', blurb: 'Menus, shops and HUDs' },
];

export const agentDef = (id: AgentId) => AGENTS.find((a) => a.id === id)!;

const GROUP_AGENT: Record<string, AgentId> = {
  Parts: 'builder',
  Containers: 'builder',
  Constraints: 'builder',
  Characters: 'builder',
  Decals: 'builder',
  Interaction: 'builder',
  Effects: 'artist',
  Lights: 'artist',
  'Sky & Post Effects': 'artist',
  Sound: 'artist',
  GUI: 'ui',
  'GUI Modifiers': 'ui',
  Scripts: 'scripter',
  Networking: 'scripter',
  Values: 'scripter',
};

/** Whose job an instance of this class is. */
export function agentForClass(cls: string): AgentId {
  if (isScript(cls)) return 'scripter';
  if (cls === 'Lighting') return 'artist';
  if (cls === 'StarterGui') return 'ui';
  return GROUP_AGENT[CLASSES[cls]?.group ?? ''] ?? 'builder';
}

/** The agent with the most votes; ties go to the earlier one in AGENTS order. */
function winner(votes: Map<AgentId, number>, fallback: AgentId): AgentId {
  let best: AgentId = fallback;
  let n = 0;
  for (const a of AGENTS) {
    const v = votes.get(a.id) ?? 0;
    if (v > n) {
      best = a.id;
      n = v;
    }
  }
  return best;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function specClasses(items: unknown, out: string[] = [], depth = 0): string[] {
  if (!Array.isArray(items) || depth > 12) return out;
  for (const s of items as { class?: unknown; className?: unknown; children?: unknown }[]) {
    if (!s || typeof s !== 'object') continue;
    out.push(String(s.class ?? s.className ?? ''));
    specClasses(s.children, out, depth + 1);
  }
  return out;
}

export interface ToolIntent {
  agent: AgentId;
  /** Short status for its speech bubble, e.g. "Building Lava Tower". */
  text: string;
  /** True for steps that change the game (the bot gets to work); false for looking around. */
  edits: boolean;
}

const VERB: Record<AgentId, string> = { lead: 'Setting up', builder: 'Building', artist: 'Adding effects:', scripter: 'Setting up', ui: 'Designing' };

/**
 * What a tool call is about to do, and which bot does it. `doc` resolves refs (for
 * update_instances); `skillName` turns a skill id into its title.
 */
export function describeTool(name: string, input: unknown, doc?: Doc, skillName?: (id: string) => string | undefined): ToolIntent {
  const a = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const lastName = (ref: string) => (doc ? resolveRef(doc, ref)?.name : undefined) ?? ref.split(/[./]/).pop() ?? ref;
  switch (name) {
    case 'create_instances': {
      const classes = specClasses(a.items);
      const votes = new Map<AgentId, number>();
      for (const c of classes) votes.set(agentForClass(c), (votes.get(agentForClass(c)) ?? 0) + 1);
      const agent = winner(votes, 'builder');
      const items = Array.isArray(a.items) ? (a.items as { name?: unknown }[]) : [];
      const one = items.length === 1 && str(items[0]?.name);
      const what = one || plural(classes.length || items.length, 'object');
      return { agent, text: `${VERB[agent]} ${what}`, edits: true };
    }
    case 'update_instances': {
      const ups = Array.isArray(a.updates) ? (a.updates as { ref?: unknown }[]) : [];
      const votes = new Map<AgentId, number>();
      for (const u of ups) {
        const inst = doc ? resolveRef(doc, str(u?.ref)) : undefined;
        const ag = inst ? agentForClass(inst.cls) : 'builder';
        votes.set(ag, (votes.get(ag) ?? 0) + 1);
      }
      const agent = winner(votes, 'builder');
      const what = ups.length === 1 ? lastName(str(ups[0]?.ref)) : plural(ups.length, 'object');
      return { agent, text: `Tweaking ${what}`, edits: true };
    }
    case 'delete_instances': {
      const refs = Array.isArray(a.refs) ? (a.refs as unknown[]).map(str) : [];
      return { agent: 'builder', text: `Clearing ${refs.length === 1 ? lastName(refs[0]) : plural(refs.length, 'object')}`, edits: true };
    }
    case 'duplicate_instances': {
      const n = Number(a.count) > 1 ? ` ×${Math.round(Number(a.count))}` : '';
      return { agent: 'builder', text: `Copying ${lastName(str(a.ref))}${n}`, edits: true };
    }
    case 'transform_instances': {
      const refs = Array.isArray(a.refs) ? (a.refs as unknown[]).map(str) : [];
      return { agent: 'builder', text: `Moving ${refs.length === 1 ? lastName(refs[0]) : plural(refs.length, 'object')}`, edits: true };
    }
    case 'write_script':
      return { agent: 'scripter', text: `Writing ${str(a.name) || 'a script'}`, edits: true };
    case 'edit_script':
      return { agent: 'scripter', text: `Editing ${lastName(str(a.ref)) || 'a script'}`, edits: true };
    case 'read_script':
      return { agent: 'scripter', text: `Reading ${lastName(str(a.ref)) || 'a script'}`, edits: false };
    case 'search_scripts':
      return { agent: 'scripter', text: 'Searching the scripts', edits: false };
    case 'view_game':
      return { agent: 'lead', text: 'Checking how it looks', edits: false };
    case 'read_skill': {
      const id = str(a.id) || str(a.skill) || str(a.name);
      return { agent: 'lead', text: `Reading the ${skillName?.(id) ?? id ?? 'skill'} guide`, edits: false };
    }
    case 'list_skills':
      return { agent: 'lead', text: 'Picking skill guides', edits: false };
    case 'get_game_tree':
    case 'get_instances':
    case 'find_instances':
    case 'get_selection':
    case 'list_classes':
      return { agent: 'lead', text: 'Looking over the game', edits: false };
    default:
      return { agent: 'lead', text: 'Working on it', edits: false };
  }
}

export interface Job {
  agent: AgentId;
  /** Where to go (studs), or null for work with no place in the world (a server script, a menu). */
  at: number[] | null;
  /** How big the area is (studs), to keep a sensible distance. */
  radius: number;
  /** New part-like instances: they appear when the bot arrives. */
  newParts: string[];
  added: number;
  changed: number;
  removed: number;
}

/** The nearest part-like ancestor's position, for things like lights and effects inside a part. */
function anchorOf(doc: Doc, inst: Inst | null | undefined): Inst | undefined {
  let cur: Inst | undefined = inst ?? undefined;
  for (let k = 0; cur && k < 64; k++) {
    if (isPartLike(cur)) return cur;
    cur = cur.parent ? doc.inst[cur.parent] : undefined;
  }
  return undefined;
}

/**
 * Split one change set from Claude into jobs, one per bot that has work in it, with where each
 * one should go. Deleted things use their last known position.
 */
export function jobsForChanges(changes: Change[], doc: Doc): Job[] {
  const by = new Map<AgentId, { parts: Map<string, Inst>; job: Job }>();
  for (const c of changes) {
    const inst = c.after ?? c.before;
    if (!inst) continue;
    // A part's own descendants (lights, effects, decals) belong to the artist, but happen at the part.
    const agent = agentForClass(inst.cls);
    let e = by.get(agent);
    if (!e) {
      e = { parts: new Map(), job: { agent, at: null, radius: 4, newParts: [], added: 0, changed: 0, removed: 0 } };
      by.set(agent, e);
    }
    if (!c.before) e.job.added++;
    else if (!c.after) e.job.removed++;
    else e.job.changed++;
    if (isPartLike(inst) && Array.isArray(inst.p.Position) && Array.isArray(inst.p.Size)) {
      e.parts.set(inst.id, inst);
      if (!c.before && c.after) e.job.newParts.push(inst.id);
    } else {
      const anchor = anchorOf(doc, c.after ? doc.inst[inst.parent ?? ''] : changes.find((x) => x.id === inst.parent)?.before ?? doc.inst[inst.parent ?? '']);
      if (anchor && Array.isArray(anchor.p.Position) && Array.isArray(anchor.p.Size)) e.parts.set(anchor.id, anchor);
    }
  }
  const out: Job[] = [];
  for (const { parts, job } of by.values()) {
    const b = boundsOf([...parts.values()]);
    if (b) {
      job.at = b.center.map((v) => Math.round(v * 100) / 100);
      job.radius = Math.max(2, Math.min(120, Math.hypot(b.size[0], b.size[2]) / 2));
    }
    out.push(job);
  }
  // The bot with the most to do goes first.
  return out.sort((x, y) => y.added + y.changed + y.removed - (x.added + x.changed + x.removed));
}

/** "Built 12 objects", "Added 3 effects"… for a finished job. */
export function jobSummary(job: Job): string {
  const noun: Record<AgentId, string> = { lead: 'thing', builder: 'part', artist: 'effect', scripter: 'script piece', ui: 'UI piece' };
  const n = noun[job.agent];
  if (job.added) return `${job.agent === 'builder' ? 'Built' : 'Added'} ${plural(job.added, n)}`;
  if (job.removed && !job.changed) return `Removed ${plural(job.removed, n)}`;
  return `Updated ${plural(job.changed + job.removed, n)}`;
}

// ---- the "what next" ideas Claude suggests at the end of a reply ------------------------------

/**
 * Takes the last "IDEAS: a | b | c" line out of a reply. Returns the reply without it and the
 * ideas (at most 4, each short).
 */
export function splitIdeas(text: string): { text: string; ideas: string[] } {
  const re = /(?:^|\n)[ \t]*(?:[-*>]\s*)?(?:\*\*|__)?\s*(?:next\s+)?ideas?\s*:?\s*(?:\*\*|__)?\s*:?\s*([^\n]*\|[^\n]*)\s*$/i;
  const m = re.exec(text.trimEnd());
  if (!m) return { text, ideas: [] };
  const ideas = m[1]
    .split('|')
    .map((s) => s.replace(/^[\s*_`"“]+|[\s*_`"”.]+$/g, '').trim())
    .filter((s) => s.length > 1 && s.length <= 60)
    .slice(0, 4);
  return { text: text.trimEnd().slice(0, m.index).trimEnd(), ideas };
}

/** Extra instructions sent with a message from Play mode: where the player is and what they want. */
export function playContext(player?: number[] | null): string {
  const at = player && player.every(Number.isFinite) ? ` They are standing at [${player.map((v) => Math.round(v)).join(', ')}].` : '';
  return [
    `The user is in Play mode, walking around their game as a player (often on a phone) while your AI team of bots builds around them.${at}`,
    'When where to build is up to you, build where they can see it (in front of or around them) and keep the spawn area clear.',
    'Make big, complete, good-looking changes in one go: the user wants the AI to do everything.',
  ].join('\n');
}

/** How to reply in Play mode when Claude answers in prose (step-by-step builds and Claude Code). */
export const PLAY_REPLY_STYLE = [
  'Reply in 1 to 3 short, friendly sentences (no lists, no code). Then end with one last line exactly like:',
  'IDEAS: <idea> | <idea> | <idea>',
  'with three short next steps for this game (at most 6 words each) that the user can tap.',
].join('\n');

// Skills: expert guides Claude reads while it builds (3D modeling, animation, VFX, modern UI,
// game systems…). Each skill has a one-line summary that is always in Claude's instructions
// (the catalog), and a full guide that is attached to a message when the request matches its
// keywords, when the user picks it, when it is set to "always use", or when Claude asks for it
// with the read_skill tool. The same library is used by the self-hosted server and the
// claude.ai artifact. People can switch skills off, pin them, and write their own.

import { ANIMATION_SKILLS } from './animation';
import { CODE_SKILLS } from './code';
import { GAMEPLAY_SKILLS } from './gameplay';
import { MODEL_SKILLS } from './models';
import { PUBLISH_SKILLS } from './publish';
import { UI_SKILLS } from './ui';
import { VFX_SKILLS } from './vfx';

export type SkillCat = 'models' | 'animation' | 'vfx' | 'ui' | 'gameplay' | 'code' | 'publish' | 'custom';

export interface Skill {
  id: string;
  name: string;
  cat: SkillCat;
  /** One line: what it's for. Always shown to Claude in the catalog. */
  summary: string;
  /** Lowercase words and phrases that make this skill relevant to a request. */
  keywords: string[];
  /** The full guide (Markdown). */
  body: string;
  /** Written by the user. */
  custom?: boolean;
}

export const SKILL_CATS: { id: SkillCat; name: string; desc: string }[] = [
  { id: 'models', name: '3D models & building', desc: 'Low-poly modeling with parts, nature, buildings, vehicles, characters, Blender meshes, level design.' },
  { id: 'animation', name: 'Animation', desc: 'Tweens, procedural motion, character and rig animation, doors and platforms, cutscenes, UI motion.' },
  { id: 'vfx', name: 'VFX & lighting', desc: 'Particles, beams and trails, lighting moods, post effects, glow, impacts, weather, sound.' },
  { id: 'ui', name: 'UI & UX', desc: 'Modern and simulator-style UI, shops, HUDs, menus, loading screens, dialogs, mobile layouts.' },
  { id: 'gameplay', name: 'Game systems', desc: 'Obbies, simulators, tycoons, combat, rounds, NPC AI, pets, tools, quests, monetization.' },
  { id: 'code', name: 'Scripting & performance', desc: 'Architecture, saving data, security and anti-exploit, performance, movement.' },
  { id: 'publish', name: 'Publishing', desc: 'Thumbnails, icons, game page and launch checklist.' },
  { id: 'custom', name: 'Your skills', desc: 'Skills you wrote or imported.' },
];

// Guides are written with ~~~ code fences so they can live in template strings.
const fix = (s: Skill): Skill => ({ ...s, body: s.body.replace(/~~~/g, '```').trim() });

export const BUILTIN_SKILLS: Skill[] = [
  ...MODEL_SKILLS,
  ...ANIMATION_SKILLS,
  ...VFX_SKILLS,
  ...UI_SKILLS,
  ...GAMEPLAY_SKILLS,
  ...CODE_SKILLS,
  ...PUBLISH_SKILLS,
].map(fix);

// ---- preferences ------------------------------------------------------------------------------

export interface SkillPrefs {
  /** Built-in or custom skill ids switched off. */
  disabled: string[];
  /** Always attached to every message. */
  always: string[];
  /** The user's own skills. */
  custom: Skill[];
  /** How many matching skills to attach automatically per message (0 = only on request). */
  auto: number;
}

export const DEFAULT_SKILL_PREFS: SkillPrefs = { disabled: [], always: [], custom: [], auto: 3 };

export const SKILL_LIMITS = { customCount: 40, bodyChars: 24000, summaryChars: 200, nameChars: 60, maxAuto: 5 };

const strList = (v: unknown, max = 200): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 80)))].slice(0, max) : [];

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'skill'
  );
}

/** A custom skill as typed or imported, cleaned up. Returns undefined when unusable. */
export function cleanSkill(raw: unknown): Skill | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const name = String(o.name ?? '').trim().slice(0, SKILL_LIMITS.nameChars);
  const body = String(o.body ?? '').trim().slice(0, SKILL_LIMITS.bodyChars);
  if (!name || !body) return undefined;
  const id = typeof o.id === 'string' && /^custom-[a-z0-9-]+$/.test(o.id) ? o.id : `custom-${slugify(name)}`;
  const keywords = (Array.isArray(o.keywords) ? o.keywords : String(o.keywords ?? '').split(','))
    .map((k) => String(k).toLowerCase().trim())
    .filter(Boolean)
    .slice(0, 30);
  return {
    id,
    name,
    cat: 'custom',
    summary: String(o.summary ?? '').trim().slice(0, SKILL_LIMITS.summaryChars) || body.split('\n').find((l) => l.trim() && !l.startsWith('#'))?.slice(0, 160) || name,
    keywords,
    body,
    custom: true,
  };
}

export function normalizeSkillPrefs(raw: unknown): SkillPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const custom: Skill[] = [];
  for (const c of Array.isArray(o.custom) ? o.custom : []) {
    const s = cleanSkill(c);
    if (s && !custom.some((x) => x.id === s.id) && custom.length < SKILL_LIMITS.customCount) custom.push(s);
  }
  const auto = typeof o.auto === 'number' && Number.isFinite(o.auto) ? Math.max(0, Math.min(SKILL_LIMITS.maxAuto, Math.round(o.auto))) : DEFAULT_SKILL_PREFS.auto;
  return { disabled: strList(o.disabled), always: strList(o.always, 12), custom, auto };
}

/** Every skill: built in, then the user's. */
export function skillLibrary(prefs: SkillPrefs): Skill[] {
  return [...BUILTIN_SKILLS, ...prefs.custom];
}

export function enabledSkills(prefs: SkillPrefs): Skill[] {
  const off = new Set(prefs.disabled);
  return skillLibrary(prefs).filter((s) => !off.has(s.id));
}

export function findSkill(prefs: SkillPrefs, idOrName: string): Skill | undefined {
  const q = idOrName.trim().toLowerCase();
  const all = skillLibrary(prefs);
  return all.find((s) => s.id === q) ?? all.find((s) => s.name.toLowerCase() === q) ?? all.find((s) => s.id.includes(q) || s.name.toLowerCase().includes(q));
}

// ---- choosing skills for a message --------------------------------------------------------------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How well a skill fits a request (0 = not at all). */
export function scoreSkill(skill: Skill, text: string): number {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9#+\s'-]/g, ' ').replace(/\s+/g, ' ')} `;
  let score = 0;
  for (const k of skill.keywords) {
    const kw = k.toLowerCase().trim();
    if (!kw) continue;
    if (kw.includes(' ')) {
      if (t.includes(` ${kw}`)) score += 3;
    } else if (new RegExp(`\\s${escapeRe(kw)}(s|es|ing|ed|er|y)?\\s`).test(t)) score += kw.length >= 4 ? 2 : 1;
  }
  return score;
}

export interface PickedSkills {
  skills: Skill[];
  /** Why each was attached. */
  why: Record<string, 'always' | 'chosen' | 'matched'>;
}

/** The skills to attach to one message: always-on, the user's picks, then the best matches. */
export function pickSkills(text: string, prefs: SkillPrefs, chosen: string[] = []): PickedSkills {
  const enabled = enabledSkills(prefs);
  const byId = new Map(skillLibrary(prefs).map((s) => [s.id, s]));
  const out: Skill[] = [];
  const why: PickedSkills['why'] = {};
  const add = (s: Skill | undefined, reason: PickedSkills['why'][string]) => {
    if (s && !why[s.id]) {
      out.push(s);
      why[s.id] = reason;
    }
  };
  for (const id of chosen) add(byId.get(id), 'chosen');
  for (const id of prefs.always) if (enabled.some((s) => s.id === id)) add(byId.get(id), 'always');
  if (prefs.auto > 0) {
    const ranked = enabled
      .map((s) => ({ s, score: scoreSkill(s, text) }))
      .filter((x) => x.score >= 2 && !why[x.s.id])
      .sort((a, b) => b.score - a.score)
      .slice(0, prefs.auto);
    for (const r of ranked) add(r.s, 'matched');
  }
  return { skills: out, why };
}

/** The catalog of enabled skills, for Claude's standing instructions. */
export function skillCatalog(prefs: SkillPrefs): string {
  const skills = enabledSkills(prefs);
  if (!skills.length) return '';
  const lines: string[] = [];
  for (const cat of SKILL_CATS) {
    const inCat = skills.filter((s) => s.cat === cat.id);
    if (!inCat.length) continue;
    lines.push(`${cat.name}:`);
    for (const s of inCat) lines.push(`- ${s.id}: ${s.summary}`);
  }
  return `# Skills
You have expert guides (skills). Guides that fit the request are attached to the message under "Skill guides". When the task touches a skill that isn't attached, call read_skill with its id BEFORE building that part, and follow it. Don't mention skills to the user unless they ask.
${lines.join('\n')}`;
}

/** One skill as attached text. */
export function skillText(s: Skill): string {
  return `## Skill: ${s.name} (${s.id})\n${s.body}`;
}

export function attachedSkillsText(skills: Skill[], budgetChars = 60000): string {
  if (!skills.length) return '';
  const parts: string[] = [];
  let used = 0;
  for (const s of skills) {
    const t = skillText(s);
    if (used + t.length > budgetChars) {
      parts.push(`## Skill: ${s.name} (${s.id})\n(Too long to attach here; call read_skill("${s.id}") if you need it.)`);
      continue;
    }
    parts.push(t);
    used += t.length;
  }
  return `\n\n---\nSkill guides for this request (follow them):\n\n${parts.join('\n\n')}`;
}

export const READ_SKILL_SPEC = {
  name: 'read_skill',
  description: 'Load the full guide for one of your skills (see the Skills list in your instructions) before building that kind of thing. Takes the skill id.',
  inputSchema: {
    type: 'object' as const,
    properties: { id: { type: 'string', description: 'Skill id from the Skills list, e.g. "particle-vfx"' } },
    required: ['id'],
  },
};

export function readSkill(prefs: SkillPrefs, input: unknown): string {
  const id = String((input as { id?: unknown; skill?: unknown; name?: unknown })?.id ?? (input as { skill?: unknown })?.skill ?? (input as { name?: unknown })?.name ?? '').trim();
  if (!id) throw new Error('Give the skill id, e.g. {"id": "particle-vfx"}.');
  const s = findSkill(prefs, id);
  if (!s) throw new Error(`No skill "${id}". Skills: ${enabledSkills(prefs).map((x) => x.id).join(', ')}`);
  if (prefs.disabled.includes(s.id)) throw new Error(`The user switched the "${s.name}" skill off.`);
  return skillText(s);
}

// ---- SKILL.md import / export (the format Claude's own skills use) -----------------------------

export function skillToMarkdown(s: Skill): string {
  const esc = (v: string) => v.replace(/\n/g, ' ').replace(/"/g, '\\"');
  return `---\nname: "${esc(s.name)}"\ndescription: "${esc(s.summary)}"\nkeywords: "${esc(s.keywords.join(', '))}"\n---\n\n${s.body}\n`;
}

/** Read a SKILL.md (front matter with name/description) or any Markdown file as a custom skill. */
export function parseSkillMarkdown(text: string, filename = 'skill.md'): Skill | undefined {
  let body = text.replace(/\r\n/g, '\n');
  const meta: Record<string, string> = {};
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (fm) {
    for (const line of fm[1].split('\n')) {
      const m = /^([A-Za-z_-]+)\s*:\s*(.*)$/.exec(line);
      if (m) meta[m[1].toLowerCase()] = m[2].trim().replace(/^["']|["']$/g, '').replace(/\\"/g, '"');
    }
    body = body.slice(fm[0].length);
  }
  const heading = /^#\s+(.+)$/m.exec(body)?.[1];
  const name = meta.name || heading || filename.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ');
  return cleanSkill({ name, summary: meta.description, keywords: meta.keywords ?? '', body });
}

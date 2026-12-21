// Live build: Claude writes the whole change as a stream of small JSON objects, and each one
// runs in the game the moment it is complete. One Claude pass instead of several tool rounds
// (each of which thinks and re-reads everything), and the user watches it appear piece by piece.

import type { ToolSpec } from './aitools';

/** How Claude builds: a trade between waiting and care. */
export type Speed = 'fast' | 'balanced' | 'careful';
export const SPEEDS: { id: Speed; label: string; hint: string }[] = [
  { id: 'fast', label: 'Fast', hint: 'Plans briefly, then builds live, piece by piece. Best for most things.' },
  { id: 'balanced', label: 'Balanced', hint: 'Thinks longer before it builds live. Better for big games and tricky scripts.' },
  { id: 'careful', label: 'Careful', hint: 'Builds step by step and can read your scripts and check its work. Slowest.' },
];
export const normalizeSpeed = (v: unknown): Speed => (v === 'balanced' || v === 'careful' ? v : 'fast');

/** The tools that change the game: the only ones a live build can use. */
export const LIVE_TOOLS = ['create_instances', 'update_instances', 'write_script', 'edit_script', 'delete_instances', 'duplicate_instances', 'transform_instances'];

/** One step Claude wrote. */
export type LiveStep =
  | { kind: 'say'; text: string }
  | { kind: 'do'; tool: string; args: Record<string, unknown> }
  | { kind: 'done'; text: string; ideas: string[] }
  | { kind: 'bad'; error: string; raw: string };

/** The answer format, for the end of the prompt. */
export function liveRules(specs: ToolSpec[], opts: { ideas: boolean }): string {
  const tools = specs
    .filter((s) => LIVE_TOOLS.includes(s.name))
    .map((s) => `- ${s.name}: ${s.description}\n  args: ${JSON.stringify(s.inputSchema?.properties ?? {})}`)
    .join('\n');
  return `

---
# How to answer: live build
You can't call tools in this view. Instead, write your whole answer as JSON objects, ONE PER LINE, and nothing else (no Markdown, no code fences, no text between lines). Each line runs in the user's game the moment you finish it, so they watch their game appear piece by piece while you write.

1. FIRST line, straight away: {"say":"<one short, excited sentence saying what you're building>"}
2. Then the work, one action per line, in build order (ground and big pieces first, then details, lights and effects, then scripts, then UI): {"do":"<action>","args":{...}}
   - Split a big build into several create_instances lines, one per area or model (for example one line per few obby stages), so the user sees progress. Keep each line under about 8 KB.
   - A later line can use things an earlier line made by their path, e.g. "Workspace.Obby.Stage3".
   - Scripts: {"do":"write_script","args":{"parent":"ServerScriptService","name":"LavaKill","source":"<complete Luau>"}}. The source is a JSON string: escape quotes and backslashes, and write line breaks as \\n.
   - You may put a short {"say":"..."} line between steps (for example "Now the lava!").
3. LAST line: {"done":"<1 to 3 short, friendly sentences: what you built and how to test it>"${opts.ideas ? ',"ideas":["<next step>","<next step>","<next step>"]' : ''}}${opts.ideas ? '\n   The ideas are three short next steps for this game (at most 6 words each) that the user can tap.' : ''}

If the request needs no changes (a question), write just the say and done lines.

Actions you can use:
${tools}`;
}

/**
 * Pulls complete top-level JSON objects out of streamed text. Text outside objects (a stray
 * sentence, a code fence) is skipped. Raw line breaks and tabs inside strings, which JSON does
 * not allow but long scripts often contain, are escaped on the way.
 */
export class ObjectStream {
  private buf = '';
  private obj = '';
  private depth = 0;
  private inStr = false;
  private esc = false;
  /** Text that was not part of any object. */
  stray = '';

  push(delta: string): string[] {
    const out: string[] = [];
    for (const ch of delta) {
      if (this.depth === 0) {
        if (ch === '{') {
          this.depth = 1;
          this.obj = '{';
        } else this.stray += ch;
        continue;
      }
      if (this.inStr) {
        if (this.esc) {
          this.esc = false;
          this.obj += ch;
        } else if (ch === '\\') {
          this.esc = true;
          this.obj += ch;
        } else if (ch === '"') {
          this.inStr = false;
          this.obj += ch;
        } else if (ch === '\n') this.obj += '\\n';
        else if (ch === '\r') continue;
        else if (ch === '\t') this.obj += '\\t';
        else this.obj += ch;
        continue;
      }
      this.obj += ch;
      if (ch === '"') this.inStr = true;
      else if (ch === '{') this.depth++;
      else if (ch === '}') {
        this.depth--;
        if (this.depth === 0) {
          out.push(this.obj);
          this.obj = '';
        }
      }
    }
    this.buf = this.obj;
    return out;
  }

  /** An object that was still open when the text ended (cut short). */
  get unfinished(): string {
    return this.depth > 0 ? this.buf : '';
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Read one object Claude wrote. */
export function parseStep(raw: string): LiveStep {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    return { kind: 'bad', error: `This step wasn’t valid JSON (${(e as Error).message}).`, raw };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { kind: 'bad', error: 'This step wasn’t an object.', raw };
  const o = v as Record<string, unknown>;
  if (typeof o.do === 'string' || typeof o.tool === 'string') {
    const tool = str(o.do) || str(o.tool);
    const args = o.args && typeof o.args === 'object' && !Array.isArray(o.args) ? (o.args as Record<string, unknown>) : {};
    if (!LIVE_TOOLS.includes(tool)) return { kind: 'bad', error: `“${tool}” isn’t an action that can be used here.`, raw };
    return { kind: 'do', tool, args };
  }
  if ('done' in o) {
    const ideas = Array.isArray(o.ideas) ? o.ideas.map((x) => String(x).trim()).filter(Boolean).slice(0, 3) : [];
    return { kind: 'done', text: str(o.done).trim(), ideas };
  }
  if (typeof o.say === 'string') return { kind: 'say', text: o.say.trim() };
  return { kind: 'bad', error: 'This step had no say, do or done.', raw };
}

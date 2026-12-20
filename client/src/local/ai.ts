// Claude in the artifact build. There is no Claude Code process here: the page asks Claude
// through the claude.ai runtime's `sample` capability, on the viewer's own Claude plan, and
// hands it the same building tools the server exposes over MCP (shared/aitools), running them
// right here against the open game. Progress is reported with the same events the server
// sends, so the AI panel works unchanged.

import { brief, runTool, TOOL_SPECS, treeText, type ToolHost } from '@shared/aitools';
import { newId, pathOf, type Tx } from '@shared/doc';
import { systemPrompt } from '@shared/prompt';
import { attachedSkillsText, pickSkills, READ_SKILL_SPEC, readSkill, skillCatalog, type Skill, type SkillPrefs } from '@shared/skills';
import type { ChatMessage, ChatPart } from '@shared/types';
import type { UsageInfo } from '../api';
import { ls } from '../lib/ls';
import { editor, emitAIEvent, useEditorUI } from '../studio/editor';
import { activeRuns, loadSettings, LOCAL_MODELS } from './api';
import { use, type Sample, type SampleError, type SampleOptions, type SampleTool, type Turn } from './runtime';
import { store } from './store';

interface RunBody {
  prompt: string;
  model?: string;
  effort?: string;
  /** Base64 JPEG of the viewport. */
  image?: string;
  selection?: string[];
  /** Skill ids picked for this message. */
  skills?: string[];
  /** Extra instructions for this message (Play mode). */
  context?: string;
}

// ---- usage: the page can't see your plan's numbers, only whether a limit was hit ---------------

interface LocalUsage {
  day: string;
  runs: number;
  ok: number;
  /** When a usage limit was last hit (ms). */
  limitedAt?: number;
}
const dayKey = () => new Date().toLocaleDateString('en-CA');
function readUsage(): LocalUsage {
  const u = ls.json<LocalUsage>('zest.usage', { day: dayKey(), runs: 0, ok: 0 });
  return u.day === dayKey() ? u : { day: dayKey(), runs: 0, ok: 0, limitedAt: u.limitedAt };
}
function noteRun(ok: boolean, limited: boolean) {
  const u = readUsage();
  u.runs++;
  if (ok) u.ok++;
  if (limited) u.limitedAt = Date.now();
  else if (ok) delete u.limitedAt;
  ls.set('zest.usage', JSON.stringify(u));
}
/** For the Play view's usage card. */
export function localUsage(): UsageInfo {
  const u = readUsage();
  // claude.ai doesn't say when a limit resets; treat a hit as fresh for 5 hours.
  const limited = u.limitedAt && Date.now() - u.limitedAt < 5 * 3600_000;
  return {
    windows: u.limitedAt ? { five_hour: { status: limited ? 'rejected' : 'allowed', at: u.limitedAt } } : {},
    today: { day: u.day, runs: u.runs, ok: u.ok },
    exact: false,
  };
}

const TIERS = new Set(['default', 'complex', 'quick']);
const EFFORTS = new Set(['low', 'medium', 'high']);

function modelLabel(id: string): string {
  return LOCAL_MODELS.find((m) => m.id === id)?.label ?? id;
}
const TIER_LABEL: Record<string, string> = { default: 'Claude (balanced)', complex: 'Claude (most capable)', quick: 'Claude (fast)' };

function jpegBlob(b64: string): Blob {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Blob([bytes], { type: b64.startsWith('iVBOR') ? 'image/png' : 'image/jpeg' });
}

/** One answer with no tools: the thumbnail designer asks for a JSON layout this way. */
export async function askOnce(body: { prompt: string; system?: string; image?: string; model?: string }): Promise<{ text: string; model: string }> {
  const sample = await use<Sample>('sample');
  if (!sample) throw new Error('Claude isn’t available in this view. Open this page on claude.ai while signed in.');
  const settings = await loadSettings();
  const model = (body.model || settings.model || 'default').trim();
  const limits = await sample.limits().catch(() => null);
  const img = body.image?.replace(/^data:image\/\w+;base64,/, '');
  const images = img && limits?.images ? [jpegBlob(img)].filter((b) => b.size <= limits.images!.maxInputBytes) : [];
  const opts: SampleOptions = { cache: false, images: images.length ? images : undefined };
  if (TIERS.has(model)) opts.modelTier = model as SampleOptions['modelTier'];
  else {
    opts.model = model;
    opts.modelTier = /opus/i.test(model) ? 'complex' : 'default';
  }
  const turns: Turn[] = body.system
    ? [
        { role: 'user', content: `${body.system}\n(Those are your standing instructions.)` },
        { role: 'assistant', content: 'Understood.' },
        { role: 'user', content: body.prompt },
      ]
    : [{ role: 'user', content: body.prompt }];
  try {
    const res = await sample(turns, opts);
    return { text: res.text, model: res.modelApplied ? modelLabel(res.modelApplied) : (TIER_LABEL[res.modelTierApplied ?? 'default'] ?? 'Claude') };
  } catch (err) {
    throw new Error(friendly((err ?? {}) as SampleError));
  }
}

/** A past assistant reply as plain text for the conversation Claude sees. */
function replyText(m: ChatMessage): string {
  const text = (m.parts ?? [])
    .filter((p): p is ChatPart & { type: 'text' } => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
  const tools = (m.parts ?? []).filter((p): p is ChatPart & { type: 'tool' } => p.type === 'tool').map((p) => `${p.name}${p.ok === false ? ' (failed)' : ''}`);
  return [text, tools.length ? `[Tools used: ${tools.join(', ')}]` : ''].filter(Boolean).join('\n') || '(no reply)';
}

function gameContext(projectName: string, selection: string[], treeLines: number, hasImage: boolean): string {
  const doc = editor.doc;
  const sel = selection.filter((id) => doc.inst[id]);
  return [
    '',
    '---',
    `Game "${projectName}" right now (${Object.keys(doc.inst).length - 1} instances; # marks ids you can use as refs):`,
    treeText(doc, doc.root, 6, treeLines),
    '',
    sel.length ? `The user has selected:\n${sel.map((id) => `${pathOf(doc, id)} [${doc.inst[id].cls}] #${id} ${brief(doc.inst[id])}`).join('\n')}` : 'Nothing is selected.',
    hasImage ? 'A picture of the viewport (what the user sees) is attached.' : '',
  ]
    .filter((l, i) => l || i < 2)
    .join('\n');
}

const bytes = (turns: Turn[]) => turns.reduce((n, t) => n + new TextEncoder().encode(t.content).length, 0);

export function friendly(e: SampleError): string {
  switch (e.code) {
    case 'not_granted':
      return 'This page isn’t allowed to use Claude, so it can’t build for you. Reload the page and choose Allow when claude.ai asks.';
    case 'sampling_disabled':
    case 'capability_disabled':
    case 'capability_removed':
    case 'not_declared':
      return 'Claude isn’t available for your account in this view.';
    case 'rate_limited':
      return e.reason === 'usage_limit'
        ? 'You’ve reached your Claude usage limit for now. It resets after a while; try again later (claude.ai shows when).'
        : 'Too many requests at once. Wait a moment, then send again.';
    case 'session_expired':
      return 'Your claude.ai session expired. Sign in again, then send your message again.';
    case 'prompt_too_large':
      return 'This game is too big to send to Claude in one go. Select the part you want changed and ask about just that.';
    case 'refused':
      return 'Claude declined this request. Try asking for it differently.';
    case 'empty_completion':
      return 'Claude didn’t answer. Try rephrasing, or ask for a smaller step.';
    case 'image_rejected':
    case 'images_unavailable':
      return 'The viewport picture couldn’t be sent. Turn the snapshot off and try again.';
    case 'invalid_json':
      return 'Claude’s answer couldn’t be read. Try again.';
    default:
      return `Claude had a connection problem. Try again in a moment.${e.message ? `\n\n(${e.message.slice(0, 300)})` : ''}`;
  }
}

export async function startRun(projectId: string, body: RunBody): Promise<{ runId: string }> {
  const sample = await use<Sample>('sample');
  if (!sample) throw new Error('Claude isn’t available in this view. Open this page on claude.ai while signed in.');
  const settings = await loadSettings();
  const model = (body.model || settings.model || 'default').trim();
  const runId = `ai-${newId()}`;
  const history = await store.loadChat(projectId);
  const picked = pickSkills(body.prompt, settings.skills, body.skills);
  const userMsg: ChatMessage = { id: newId(), role: 'user', ts: Date.now(), text: body.prompt, image: !!body.image };
  const assistant: ChatMessage = {
    id: newId(),
    role: 'assistant',
    ts: Date.now(),
    parts: [],
    model: modelLabel(model),
    tx: runId,
    skills: picked.skills.length ? picked.skills.map((s) => s.name) : undefined,
  };
  const ctl = new AbortController();
  activeRuns.set(projectId, () => ctl.abort());
  // Events carry copies: the panel keeps its own state.
  emitAIEvent({ kind: 'start', runId, user: { ...userMsg }, assistant: { ...assistant, parts: [] } });
  void store.saveChat(projectId, [...history, userMsg]).catch(() => undefined);
  void run({ sample, projectId, body, model, history, userMsg, assistant, ctl, prefs: settings.skills, skills: picked.skills }).finally(() =>
    activeRuns.delete(projectId),
  );
  return { runId };
}

async function run(r: {
  sample: Sample;
  projectId: string;
  body: RunBody;
  model: string;
  history: ChatMessage[];
  userMsg: ChatMessage;
  assistant: ChatMessage;
  ctl: AbortController;
  prefs: SkillPrefs;
  /** Skill guides attached to this message. */
  skills: Skill[];
}) {
  const { sample, projectId, body, model, assistant, ctl, prefs } = r;
  const parts = assistant.parts!;
  const started = Date.now();
  let changed = false;
  let toolCalls = 0;

  const addText = (delta: string) => {
    const last = parts[parts.length - 1];
    if (last?.type !== 'text') {
      delta = delta.replace(/^\s+/, ''); // rounds are joined with blank lines
      if (!delta) return;
      parts.push({ type: 'text', text: delta });
    } else last.text += delta;
    emitAIEvent({ kind: 'text', delta });
  };

  const gameOpen = () => editor.projectId === projectId && !!useEditorUI.getState().meta;
  const host: ToolHost = {
    get doc() {
      return editor.doc;
    },
    name: useEditorUI.getState().meta?.name ?? 'Game',
    selection: () => useEditorUI.getState().selection,
    commit: (tx: Tx, label: string) => {
      tx.label = label;
      const patch = tx.commit('ai', assistant.tx);
      if (patch) {
        editor.aiCommitted(patch);
        changed = true;
      }
      return patch;
    },
  };

  /** Run one tool call from Claude, showing it in the chat. */
  const call = (name: string, input: unknown): string => {
    if (ctl.signal.aborted) throw new Error('Stopped by the user.');
    const isSkill = name === READ_SKILL_SPEC.name;
    if (!isSkill && !gameOpen()) throw new Error('The game was closed, so nothing was changed. Tell the user to reopen it.');
    const id = newId();
    const part: ChatPart & { type: 'tool' } = { type: 'tool', id, name, input };
    parts.push(part);
    toolCalls++;
    emitAIEvent({ kind: 'tool', id, name, input });
    try {
      const result = isSkill ? readSkill(prefs, input) : runTool(host, name, input);
      part.ok = true;
      part.result = result.slice(0, 1500);
      emitAIEvent({ kind: 'tool_result', id, ok: true, result: part.result });
      return result.length > 30000 ? `${result.slice(0, 30000)}\n… (cut; ask for less at a time)` : result;
    } catch (e) {
      const msg = (e as Error).message || String(e);
      part.ok = false;
      part.result = msg;
      emitAIEvent({ kind: 'tool_result', id, ok: false, result: msg });
      throw new Error(msg);
    }
  };

  try {
    const limits = await sample.limits().catch(() => null);
    const images = body.image && limits?.images ? [jpegBlob(body.image)].filter((b) => b.size <= limits.images!.maxInputBytes) : [];
    const canUseTools = !!limits?.tools;
    const maxTools = limits?.tools?.maxCount ?? TOOL_SPECS.length + 1;
    const specs = TOOL_SPECS.slice(0, Math.max(1, maxTools - 1));
    // Claude can load any other skill guide itself (when tools are available).
    const withSkillTool = canUseTools && maxTools > specs.length;
    const catalog = withSkillTool ? skillCatalog(prefs) : '';

    // Standing instructions, then the conversation so far, then this message with the game state.
    const rules: Turn = {
      role: 'user',
      content: `${systemPrompt('browser')}${catalog ? `\n\n${catalog}` : ''}\n(Those are your standing instructions. The conversation follows.)`,
    };
    const past: Turn[] = [];
    for (const m of r.history.slice(-16)) {
      if (m.role === 'user' && m.text?.trim()) past.push({ role: 'user', content: m.text });
      else if (m.role === 'assistant') past.push({ role: 'assistant', content: replyText(m) });
    }
    const jsonMode = !canUseTools;
    const jsonRules = jsonMode
      ? `\n\nIn this view you can't call tools directly. Instead reply with ONLY one JSON object: {"reply": "<short message to the user>", "actions": [{"tool": "<tool name>", "args": {…}}]}. The actions run in order. Tools:\n${specs
          .map((s) => `- ${s.name}: ${s.description} Args: ${JSON.stringify(s.inputSchema?.properties ?? {})}`)
          .join('\n')}`
      : '';
    let treeLines = 350;
    let skillBudget = 60000;
    const build = () => [
      rules,
      ...past,
      {
        role: 'user' as const,
        content:
          body.prompt +
          attachedSkillsText(r.skills, skillBudget) +
          gameContext(host.name, body.selection ?? [], treeLines, images.length > 0) +
          (body.context ? `\n\n---\n${body.context}` : '') +
          jsonRules,
      },
    ];
    let turns = build();
    const max = (limits?.maxPromptBytes ?? 262144) * 0.92;
    while (bytes(turns) > max && past.length) {
      past.shift();
      turns = build();
    }
    if (bytes(turns) > max) {
      treeLines = 80;
      skillBudget = 12000;
      turns = build();
    }

    const opts: SampleOptions = { signal: ctl.signal, cache: false, images: images.length ? images : undefined };
    if (TIERS.has(model)) opts.modelTier = model as SampleOptions['modelTier'];
    else {
      opts.model = model;
      opts.modelTier = /opus/i.test(model) ? 'complex' : 'default';
    }
    if (r.body.effort && EFFORTS.has(r.body.effort)) opts.effort = r.body.effort as SampleOptions['effort'];

    if (!jsonMode) {
      const tools: SampleTool[] = [...specs, ...(withSkillTool ? [READ_SKILL_SPEC] : [])].map((s) => ({
        name: s.name,
        description: s.description,
        inputSchema: s.inputSchema,
        execute: (input) => call(s.name, input),
      }));
      const res = await sample(turns, { ...opts, tools, onText: ({ delta }) => addText(delta) });
      assistant.model = res.modelApplied
        ? modelLabel(res.modelApplied)
        : `${TIER_LABEL[res.modelTierApplied ?? 'default'] ?? 'Claude'}${opts.model ? ` (${modelLabel(opts.model)} wasn’t available)` : ''}`;
      if (res.truncated) addText('\n\n_(Claude ran out of room for this message. Say “continue” to finish.)_');
    } else {
      const out = await sample.json<{ reply?: unknown; actions?: unknown }>(turns, opts);
      const actions = Array.isArray(out?.actions) ? out.actions : [];
      for (const a of actions as { tool?: unknown; args?: unknown }[]) {
        if (ctl.signal.aborted) break;
        try {
          call(String(a?.tool ?? ''), a?.args ?? {});
        } catch {
          /* shown in its chip */
        }
      }
      addText(typeof out?.reply === 'string' && out.reply.trim() ? out.reply : actions.length ? 'Done.' : '(no reply)');
    }
    noteRun(true, false);
    emitAIEvent({ kind: 'limits', info: { status: 'allowed' } });
  } catch (err) {
    const e = (err ?? {}) as SampleError;
    const limited = e.code === 'rate_limited' && e.reason === 'usage_limit';
    if (e.code !== 'cancelled' && !ctl.signal.aborted) noteRun(false, limited);
    if (limited) emitAIEvent({ kind: 'limits', info: { status: 'rejected' } });
    if (e.code === 'cancelled' || ctl.signal.aborted) addText('\n\n_(stopped)_');
    else {
      if (e.code === 'refused') {
        // The partial answer is withdrawn.
        for (let i = parts.length - 1; i >= 0; i--) if (parts[i].type === 'text') parts.splice(i, 1);
      }
      parts.push({ type: 'text', text: friendly(e) });
      assistant.stats = { error: String(e.code ?? e.message ?? 'error') };
    }
  }

  assistant.stats = { ...(assistant.stats ?? {}), durationMs: Date.now() - started, turns: toolCalls };
  if (!parts.length) parts.push({ type: 'text', text: '(no reply)' });
  emitAIEvent({ kind: 'done', message: { ...assistant, parts: parts.map((p) => ({ ...p })) }, undoable: changed && editor.hasUndoGroup(assistant.tx!) });
  await store.saveChat(projectId, [...r.history, r.userMsg, assistant]).catch(() => undefined);
}

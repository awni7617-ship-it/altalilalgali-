// Claude in the artifact build. There is no Claude Code process here: the page asks Claude
// through the claude.ai runtime's `sample` capability, on the viewer's own Claude plan, and
// runs the same building tools the server exposes over MCP (shared/aitools) right here
// against the open game. Progress is reported with the same events the server sends.
//
// Two ways to build:
// - Live (Fast and Balanced): ONE Claude pass. Claude writes every change as a line of JSON
//   and each line runs the moment it arrives (shared/livebuild), so the game appears while
//   Claude is still writing. Every tool round would otherwise think and re-read everything.
// - Step by step (Careful): Claude calls the tools itself over several rounds, so it can read
//   scripts and check its work, at the cost of waiting for each round.
//
// Away and back: Claude can only work while this page runs. A build keeps going while you look
// around the app (the game stays open, see editor.hold), and saves its progress as it goes. If
// the page sleeps (phone locked, browser closed) the build pauses, and picks up where it stopped
// the moment you're back: a new pass is told what was already done and finishes the rest.

import { PLAY_REPLY_STYLE } from '@shared/agents';
import { brief, runTool, TOOL_SPECS, treeText, type ToolHost } from '@shared/aitools';
import { isScript } from '@shared/classes';
import { liveRules, ObjectStream, parseStep, type Speed } from '@shared/livebuild';
import { continuation, doneSteps, MAX_AUTO_RESUMES, originalPrompt, PAUSED_TEXT, shortSummary, type JobState, type PauseReason } from '@shared/jobs';
import { newId, pathOf, type Tx } from '@shared/doc';
import { systemPrompt } from '@shared/prompt';
import { attachedSkillsText, pickSkills, READ_SKILL_SPEC, readSkill, skillCatalog, type Skill, type SkillPrefs } from '@shared/skills';
import type { ChatMessage, ChatPart } from '@shared/types';
import type { QueuedAsk, UsageInfo } from '../api';
import { ls } from '../lib/ls';
import { editor, emitAIEvent as emitEvent, useEditorUI } from '../studio/editor';
import { activeRuns, loadSettings, LOCAL_MODELS } from './api';
import { use, type Sample, type SampleError, type SampleOptions, type SampleTool, type Turn } from './runtime';
import { patchJob, readLocalJobs } from './jobs';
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
  mode?: 'play' | 'studio';
  /** Finish the build that was cut off. */
  resume?: boolean;
  queue?: boolean;
}

/** The conversation as it is right now, for a game Claude is building in (the store lags behind). */
export const liveChats = new Map<string, () => ChatMessage[]>();

/** Whether Claude has been asked anything in this view yet (the first call asks to allow it). */
let askedBefore = false;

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
  const tools = (m.parts ?? [])
    .filter((p): p is ChatPart & { type: 'tool' } => p.type === 'tool')
    .map((p) => `${p.name}${p.ok === false ? ` (failed: ${String(p.result ?? '').slice(0, 160)})` : ''}`);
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

/** Every script's source (selected ones first, then the shortest), up to a budget. */
function scriptsContext(selection: string[], budget: number): string {
  const doc = editor.doc;
  const sel = new Set(selection);
  const scripts = Object.values(doc.inst)
    .filter((i) => isScript(i.cls))
    .sort((a, b) => Number(sel.has(b.id)) - Number(sel.has(a.id)) || String(a.p.Source ?? '').length - String(b.p.Source ?? '').length);
  if (!scripts.length) return '\n\nThere are no scripts yet.';
  const out = ['', '', 'Scripts (complete source, so you can edit them with edit_script):'];
  const skipped: string[] = [];
  let used = 0;
  for (const s of scripts) {
    const src = String(s.p.Source ?? '');
    if (used + src.length > budget) {
      skipped.push(pathOf(doc, s.id));
      continue;
    }
    used += src.length;
    out.push(`### ${pathOf(doc, s.id)} [${s.cls}] #${s.id}`, src.trim() ? src : '(empty)');
  }
  if (skipped.length) out.push(`(Not shown, too long: ${skipped.join(', ')}. To change one of these, replace it whole with write_script.)`);
  return out.join('\n');
}

/** Whether there is anything to see yet (a picture of an empty baseplate only slows Claude down). */
function worldHasContent(): boolean {
  const doc = editor.doc;
  let n = 0;
  for (const i of Object.values(doc.inst)) {
    if (i.name === 'Baseplate' || i.cls === 'SpawnLocation' || i.cls === 'Terrain') continue;
    if (/Part$|^Model$|^MeshPart$/.test(i.cls) && ++n >= 3) return true;
  }
  return false;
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

/** Builds whose answer is out but still being saved, until they let go of the game. */
const finishing = new Map<string, Promise<unknown>>();

/** Ask Claude: now, or right after whatever is running or already waiting. */
export async function ask(projectId: string, body: RunBody): Promise<{ runId?: string; queued?: number }> {
  await finishing.get(projectId);
  if (activeRuns.has(projectId) || queues.get(projectId)?.length) return { queued: enqueue(projectId, body) };
  return startRun(projectId, body);
}

export async function startRun(projectId: string, body: RunBody): Promise<{ runId: string }> {
  if (activeRuns.has(projectId)) throw new Error('Claude is still working on the last message.');
  // Held from here, so two starts at once (a tap and an automatic pick-up) can't both go.
  activeRuns.set(projectId, () => undefined);
  try {
    return await begin(projectId, body);
  } catch (e) {
    activeRuns.delete(projectId);
    throw e;
  }
}

async function begin(projectId: string, body: RunBody): Promise<{ runId: string }> {
  const sample = await use<Sample>('sample');
  if (!sample) throw new Error('Claude isn’t available in this view. Open this page on claude.ai while signed in.');
  // The game may still be loading (you typed the idea on the home screen).
  for (let i = 0; i < 40 && editor.projectId === projectId && !editor.isOpen(projectId); i++) await sleep(250);
  if (!editor.isOpen(projectId)) throw new Error('Open the game first.');
  const settings = await loadSettings();
  const model = (body.model || settings.model || 'default').trim();
  const runId = `ai-${newId()}`;
  const history = await store.loadChat(projectId);
  for (const m of history) if (m.pending) m.pending = false;
  let resumes = 0;
  if (body.resume) {
    // Finish the build that was cut off: the same request, with what was already done.
    const job = (await readLocalJobs())[projectId];
    const lastUser = [...history].reverse().find((m) => m.role === 'user');
    const original = job?.prompt || originalPrompt(lastUser?.text ?? '');
    if (!original) throw new Error('There’s no build to continue.');
    const tail = history[history.length - 1];
    const c = continuation(original, doneSteps(tail?.role === 'assistant' ? tail : undefined, editor.doc));
    body = { ...body, prompt: c.prompt, context: [c.context, body.context].filter(Boolean).join('\n\n'), mode: body.mode ?? job?.mode };
    resumes = (job?.resumes ?? 0) + 1;
  }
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
  activeRuns.set(projectId, () => ctl.abort('user'));
  liveChats.set(projectId, () => [...history, userMsg, { ...assistant, parts: (assistant.parts ?? []).map((p) => ({ ...p })) }]);
  // Events carry copies: the panel keeps its own state.
  const speed = settings.speed;
  emitEvent({ kind: 'start', runId, user: { ...userMsg }, assistant: { ...assistant, parts: [] }, speed, firstCall: !askedBefore });
  askedBefore = true;
  void store.saveChat(projectId, [...history, userMsg]).catch(() => undefined);
  void patchJob(projectId, {
    name: useEditorUI.getState().meta?.name ?? 'Game',
    prompt: originalPrompt(body.prompt).slice(0, 2000),
    state: 'running',
    startedAt: Date.now(),
    endedAt: undefined,
    steps: 0,
    summary: undefined,
    why: undefined,
    resumes,
    mode: body.mode,
    model,
  });
  const work = run({ sample, projectId, body, model, speed, history, userMsg, assistant, ctl, prefs: settings.skills, skills: picked.skills })
    .catch((): JobState => 'failed')
    .then((state) => {
      activeRuns.delete(projectId);
      liveChats.delete(projectId);
      finishing.delete(projectId);
      return state;
    });
  works.set(projectId, work);
  // Keep the game open while Claude builds (and for what comes next), even if you go to the home
  // screen meanwhile.
  editor.hold(
    work.then((state) => afterRun(projectId, state)),
    () => ctl.abort('switched'),
  );
  return { runId };
}

// ---- one after another, and picking up again ---------------------------------------------------

interface Queued extends QueuedAsk {
  body: RunBody;
}
const queues = new Map<string, Queued[]>();

export const queueOf = (projectId: string): QueuedAsk[] => (queues.get(projectId) ?? []).map(({ id, prompt, at }) => ({ id, prompt, at }));
const emitQueue = (projectId: string) => editor.projectId === projectId && emitEvent({ kind: 'queue', items: queueOf(projectId) });

/** Claude is busy: this message goes next. */
export function enqueue(projectId: string, body: RunBody): number {
  const q = queues.get(projectId) ?? [];
  if (q.length >= 5) throw new Error('Five messages are already waiting. Let the team catch up first.');
  q.push({ id: newId(), prompt: body.prompt, at: Date.now(), body: { ...body, queue: false } });
  queues.set(projectId, q);
  emitQueue(projectId);
  return q.length;
}

export function unqueue(projectId: string, id: string) {
  const q = queues.get(projectId) ?? [];
  queues.set(
    projectId,
    q.filter((x) => x.id !== id),
  );
  emitQueue(projectId);
}

const works = new Map<string, Promise<unknown>>();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolves once the page is on screen. */
const onScreen = () =>
  new Promise<void>((resolve) => {
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', look);
      resolve();
    };
    document.addEventListener('visibilitychange', look);
    look();
  });

/** What follows a build. The game stays open until this settles. */
async function afterRun(projectId: string, state: JobState) {
  if (state === 'paused') {
    // Asleep: carry on once you're back, also when you left from the home screen.
    if (!editor.isOpen(projectId)) return;
    await onScreen();
    await sleep(1200);
    await maybeResume(projectId);
    return;
  }
  if (!queues.get(projectId)?.length) return;
  if (state !== 'done') {
    queues.delete(projectId);
    emitQueue(projectId);
    return;
  }
  await sleep(800);
  await startNext(projectId);
}

/** Send the first message that is waiting. If Claude is busy, the end of that build calls this. */
async function startNext(projectId: string) {
  if (activeRuns.has(projectId) || !editor.isOpen(projectId)) return;
  const next = queues.get(projectId)?.shift();
  if (!next) return;
  emitQueue(projectId);
  await startRun(projectId, next.body).catch((e) => useEditorUI.getState().log('error', `Couldn’t send the next message: ${(e as Error).message}`));
}

/** Builds already picked up again in this visit (each pause is tried once by itself). */
const autoTried = new Set<string>();

/**
 * A build that paused when the page slept picks up again by itself when you're back (a few times
 * at most; after that, or after a restart, you tap Keep building). `force`: you tapped it.
 */
export async function maybeResume(projectId: string, force = false): Promise<boolean> {
  if (!projectId || activeRuns.has(projectId) || document.visibilityState !== 'visible') return false;
  const job = (await readLocalJobs())[projectId];
  if (!job || job.state !== 'paused') return false;
  const key = `${projectId}:${job.updatedAt}`;
  if (!force && ((job.resumes ?? 0) >= MAX_AUTO_RESUMES || autoTried.has(key))) return false;
  for (let i = 0; i < 60 && !editor.isOpen(projectId); i++) await sleep(250);
  if (!editor.isOpen(projectId) || activeRuns.has(projectId) || (!force && autoTried.has(key))) return false;
  autoTried.add(key);
  try {
    await startRun(projectId, { prompt: '', resume: true, mode: job.mode });
    return true;
  } catch (e) {
    useEditorUI.getState().log('error', `Couldn’t pick the build up again: ${(e as Error).message}`);
    return false;
  }
}

/** The view opened a game: a build cut off when the page closed shows as paused (and picks up). */
export async function checkCutOff(projectId: string, messages: ChatMessage[]): Promise<ChatMessage[]> {
  if (activeRuns.has(projectId)) return messages;
  const jobs = await readLocalJobs();
  const job = jobs[projectId];
  const last = messages[messages.length - 1];
  const cut = last?.role === 'assistant' && !!last.pending;
  if (cut) {
    messages = [...messages.slice(0, -1), { ...last, pending: false, stats: { ...(last.stats ?? {}), paused: true }, parts: [...(last.parts ?? []), { type: 'text', text: PAUSED_TEXT.away }] }];
    void store.saveChat(projectId, messages).catch(() => undefined);
  }
  if (cut && job?.state !== 'paused') await patchJob(projectId, { state: 'paused', why: 'away' });
  if ((await readLocalJobs())[projectId]?.state === 'paused') setTimeout(() => void maybeResume(projectId), 1500);
  else if (queues.get(projectId)?.length) setTimeout(() => void startNext(projectId), 1500);
  return messages;
}

// Back to the page (phone unlocked, tab shown again): a paused build carries on.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const id = editor.projectId;
  if (id && editor.isOpen(id)) setTimeout(() => void maybeResume(id), 1500);
});

/** Stop waiting on a build that went quiet after the page slept, and pick it up again now. */
export function restartBuild(projectId: string) {
  restartAsked.add(projectId);
  activeRuns.get(projectId)?.();
}
const restartAsked = new Set<string>();

async function run(r: {
  sample: Sample;
  projectId: string;
  body: RunBody;
  model: string;
  speed: Speed;
  history: ChatMessage[];
  userMsg: ChatMessage;
  assistant: ChatMessage;
  ctl: AbortController;
  prefs: SkillPrefs;
  /** Skill guides attached to this message. */
  skills: Skill[];
}): Promise<JobState> {
  const { sample, projectId, body, model, assistant, ctl, prefs } = r;
  const parts = assistant.parts!;
  const started = Date.now();
  let changed = false;
  let toolCalls = 0;
  let finished = false;
  // Claude's whole answer arrived (a stop or a switch right after that changes nothing).
  let complete = false;
  // Only this game's views hear about it (you may have opened another game meanwhile).
  const emitAIEvent = (ev: Record<string, unknown>) => {
    if (editor.projectId === projectId) emitEvent(ev);
  };

  // Progress is saved as it goes, so a page that goes away mid-build loses next to nothing.
  let away = document.visibilityState === 'hidden';
  let lastSaved = 0;
  let saving: Promise<void> | null = null;
  let saveAgain = false;
  const saveProgress = (now = false) => {
    void patchJob(projectId, { steps: toolCalls }, now);
    if (saving) {
      saveAgain ||= now;
      return;
    }
    if (!now && Date.now() - lastSaved < 4000) return;
    lastSaved = Date.now();
    const steps = toolCalls;
    const snap: ChatMessage = { ...assistant, parts: parts.map((p) => ({ ...p })), pending: true };
    // The game first, then the chat: a cut-off chat must never list a step the saved game lacks.
    saving = (async () => {
      if (editor.isOpen(projectId)) await editor.flushSave();
      await store.saveChat(projectId, [...r.history, r.userMsg, snap]);
      await patchJob(projectId, { steps });
    })()
      .catch(() => undefined)
      .finally(() => {
        saving = null;
        if (saveAgain && !finished) saveProgress(true);
        saveAgain = false;
      });
  };
  // Keep the screen on while Claude builds (where the browser allows it).
  let wake: WakeLockSentinel | null = null;
  const lockScreen = async () => {
    try {
      if (!wake && !finished && document.visibilityState === 'visible' && navigator.wakeLock) {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener('release', () => (wake = null));
      }
    } catch {
      /* not allowed here: fine */
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      away = true;
      saveProgress(true);
    } else void lockScreen();
  };
  const onHide = () => saveProgress(true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onHide);
  void lockScreen();

  const addText = (delta: string) => {
    const last = parts[parts.length - 1];
    if (last?.type !== 'text') {
      delta = delta.replace(/^\s+/, ''); // rounds are joined with blank lines
      if (!delta) return;
      parts.push({ type: 'text', text: delta });
    } else last.text += delta;
    emitAIEvent({ kind: 'text', delta });
  };

  const gameOpen = () => editor.isOpen(projectId);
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
      saveProgress();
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
    const canUseTools = !!limits?.tools;
    // Live unless you asked for Careful (and the view can run tools).
    const live = r.speed !== 'careful' || !canUseTools;
    const fast = r.speed === 'fast';
    const wantImage = !!body.image && (!live || worldHasContent());
    const images = wantImage && limits?.images ? [jpegBlob(body.image!)].filter((b) => b.size <= limits.images!.maxInputBytes) : [];
    const maxTools = limits?.tools?.maxCount ?? TOOL_SPECS.length + 1;
    const specs = TOOL_SPECS.slice(0, Math.max(1, maxTools - 1));
    // Step by step, Claude can load any other skill guide itself.
    const withSkillTool = !live && maxTools > specs.length;
    const catalog = withSkillTool ? skillCatalog(prefs) : '';
    const play = body.mode === 'play';

    // Standing instructions, then the conversation so far, then this message with the game state.
    const rules: Turn = {
      role: 'user',
      content: `${systemPrompt(live ? 'live' : 'browser')}${catalog ? `\n\n${catalog}` : ''}\n(Those are your standing instructions. The conversation follows.)`,
    };
    const past: Turn[] = [];
    for (const m of r.history.slice(-16)) {
      if (m.role === 'user' && m.text?.trim()) past.push({ role: 'user', content: m.text });
      else if (m.role === 'assistant') past.push({ role: 'assistant', content: replyText(m) });
    }
    let treeLines = 350;
    let skillBudget = live ? (fast ? 16000 : 40000) : 60000;
    let scriptBudget = fast ? 24000 : 48000;
    const build = () => [
      rules,
      ...past,
      {
        role: 'user' as const,
        content:
          body.prompt +
          attachedSkillsText(r.skills, skillBudget) +
          gameContext(host.name, body.selection ?? [], treeLines, images.length > 0) +
          (live ? scriptsContext(body.selection ?? [], scriptBudget) : '') +
          (body.context ? `\n\n---\n${body.context}` : '') +
          (play && !live ? `\n${PLAY_REPLY_STYLE}` : '') +
          (live ? liveRules(TOOL_SPECS, { ideas: play }) : ''),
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
      scriptBudget = 8000;
      turns = build();
    }

    const opts: SampleOptions = { signal: ctl.signal, cache: false, images: images.length ? images : undefined };
    if (TIERS.has(model)) opts.modelTier = model as SampleOptions['modelTier'];
    else {
      opts.model = model;
      opts.modelTier = /opus/i.test(model) ? 'complex' : 'default';
    }
    // Fast thinks briefly before it starts writing, unless you picked an effort yourself.
    const effort = body.effort && EFFORTS.has(body.effort) ? body.effort : fast ? 'low' : '';
    if (effort) opts.effort = effort as SampleOptions['effort'];

    const applyModel = (res: { modelApplied?: string; modelTierApplied?: string }) => {
      assistant.model = res.modelApplied
        ? modelLabel(res.modelApplied)
        : `${TIER_LABEL[res.modelTierApplied ?? 'default'] ?? 'Claude'}${opts.model ? ` (${modelLabel(opts.model)} wasn’t available)` : ''}`;
    };

    if (live) {
      const stream = new ObjectStream();
      let steps = 0;
      let doneText = '';
      let ideas: string[] = [];
      const problems: string[] = [];
      const para = (text: string) => {
        const last = parts[parts.length - 1];
        addText(last?.type === 'text' && last.text.trim() ? `\n\n${text}` : text);
      };
      const handle = (raw: string) => {
        steps++;
        const step = parseStep(raw);
        if (step.kind === 'say') {
          if (step.text) para(step.text);
        } else if (step.kind === 'do') {
          try {
            call(step.tool, step.args);
          } catch (e) {
            if (ctl.signal.aborted) throw e;
            problems.push(`${step.tool.replace(/_/g, ' ')}: ${(e as Error).message}`);
          }
        } else if (step.kind === 'done') {
          doneText = step.text;
          ideas = step.ideas;
        } else problems.push(step.error);
      };
      try {
        const res = await sample(turns, {
          ...opts,
          onText: ({ delta }) => {
            for (const raw of stream.push(delta)) handle(raw);
          },
        });
        applyModel(res);
        finished = complete = true;
        if (stream.unfinished) problems.push('The last step was cut off before it was finished.');
        if (res.truncated || stream.unfinished) para('_(Claude ran out of room for this message. Say “continue” to finish.)_');
      } finally {
        // Whatever happened, say what was done.
        if (!steps && stream.stray.trim()) para(stream.stray.trim());
        if (doneText) para(doneText);
        else if (changed && finished) para('Done!');
        if (problems.length) {
          const what = problems.slice(0, 2).join('; ').slice(0, 300).replace(/[_*`]/g, ' ');
          para(`⚠️ ${problems.length === 1 ? 'One step' : `${problems.length} steps`} didn’t work (${what}). Say “fix it” and the team will sort it out.`);
        }
        if (ideas.length) addText(play ? `\n\nIDEAS: ${ideas.join(' | ')}` : `\n\n_Next ideas: ${ideas.join(' · ')}_`);
      }
    } else {
      const tools: SampleTool[] = [...specs, ...(withSkillTool ? [READ_SKILL_SPEC] : [])].map((s) => ({
        name: s.name,
        description: s.description,
        inputSchema: s.inputSchema,
        execute: (input) => call(s.name, input),
      }));
      const res = await sample(turns, { ...opts, tools, onText: ({ delta }) => addText(delta) });
      applyModel(res);
      finished = complete = true;
      if (res.truncated) addText('\n\n_(Claude ran out of room for this message. Say “continue” to finish.)_');
    }
    noteRun(true, false);
    emitAIEvent({ kind: 'limits', info: { status: 'allowed' } });
  } catch (err) {
    const e = (err ?? {}) as SampleError;
    const reason = ctl.signal.aborted ? ctl.signal.reason : undefined;
    const restart = restartAsked.delete(projectId);
    // Paused, not failed: you opened another game, asked to pick it up again, or the page slept
    // and the connection to Claude dropped meanwhile.
    const HARD = ['refused', 'not_granted', 'sampling_disabled', 'capability_disabled', 'capability_removed', 'not_declared', 'prompt_too_large', 'rate_limited', 'image_rejected', 'images_unavailable', 'invalid_json', 'session_expired'];
    const why: PauseReason | undefined =
      reason === 'switched' ? 'switched' : restart || (!ctl.signal.aborted && (away || document.visibilityState === 'hidden') && !HARD.includes(String(e.code))) ? 'away' : undefined;
    const limited = e.code === 'rate_limited' && e.reason === 'usage_limit';
    if (why) {
      addText(`\n\n${PAUSED_TEXT[why]}`);
      assistant.stats = { ...(assistant.stats ?? {}), paused: true };
    } else {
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
  }
  finished = true;
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', onHide);
  void (wake as WakeLockSentinel | null)?.release().catch(() => undefined);

  const paused = !!assistant.stats?.paused;
  const state: JobState = paused ? 'paused' : assistant.stats?.error ? 'failed' : ctl.signal.aborted && !complete ? 'stopped' : 'done';
  assistant.stats = { ...(assistant.stats ?? {}), durationMs: Date.now() - started, turns: toolCalls };
  if (!parts.length) parts.push({ type: 'text', text: '(no reply)' });
  finishing.set(projectId, works.get(projectId) ?? Promise.resolve());
  emitAIEvent({ kind: 'done', message: { ...assistant, parts: parts.map((p) => ({ ...p })) }, undoable: changed && editor.hasUndoGroup(assistant.tx!), away: away && state === 'done' });
  await saving;
  if (editor.isOpen(projectId)) await editor.flushSave();
  const chatSaved = store.saveChat(projectId, [...r.history, r.userMsg, assistant]).catch(() => undefined);
  await patchJob(projectId, {
    state,
    why: paused ? (ctl.signal.reason === 'switched' ? 'switched' : 'away') : undefined,
    steps: toolCalls,
    endedAt: paused ? undefined : Date.now(),
    summary: shortSummary(assistant),
  });
  await chatSaved;
  return state;
}

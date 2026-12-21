// Talks to Claude for a game: builds the message, follows Claude's answer as it streams, and keeps
// the chat, the progress and the build records. Claude itself always runs in Claude Code on
// somebody's own computer with their own plan (no API key here): on a personal studio that is this
// computer, on a website it is the computer each person linked with zest-connect (see bridge.ts).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { newId } from '../shared/doc';
import type { ChatMessage, ChatPart } from '../shared/types';
import { computerStatus, startOnComputer } from './bridge';
import { EFFORTS, findClaude, keepAwake, startClaude, type ClaudeStatus, type RunHandle, type RunHooks, type RunSpec } from './claudecode';
import { CLAUDE, DATA_DIR, KEEP_AWAKE, LIMITS, PORT, ROOT_DIR, SITE } from './config';
import { attachedSkillsText, normalizeSkillPrefs, pickSkills, skillCatalog } from '../shared/skills';
import { PLAY_REPLY_STYLE } from '../shared/agents';
import { treeText } from '../shared/aitools';
import { normalizeSpeed } from '../shared/livebuild';
import { continuation, doneSteps, originalPrompt, PAUSED_TEXT, shortSummary } from '../shared/jobs';
import { SYSTEM_PROMPT } from './prompt';
import { broadcast } from './realtime';
import type { Store } from './storage';

export { EFFORTS };

export const MODELS = [
  { id: 'opus', label: 'Claude Opus', hint: 'Smartest. Best for big builds & tricky scripts. Uses limits fastest.' },
  { id: 'sonnet', label: 'Claude Sonnet', hint: 'Great balance of speed and quality. Recommended.' },
  { id: 'haiku', label: 'Claude Haiku', hint: 'Fastest and lightest on your limits. Good for small edits.' },
];

function candidateBins(): string[] {
  const exe = process.platform === 'win32' ? 'claude.cmd' : 'claude';
  const list = [CLAUDE.bin, path.join(ROOT_DIR, 'node_modules', '.bin', exe)].filter(Boolean);
  list.push('claude');
  return list;
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // Never bill an API key: force the subscription login (or CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`).
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.CLAUDECODE;
  return env;
}

/** What the page hears: on a website also whether a computer is linked and which one. */
export type ClaudeState = ClaudeStatus & { connect?: 'none' | 'offline' | 'no-claude' | 'signed-out' | 'ready'; device?: string };

let statusCache: { at: number; value: ClaudeStatus } | undefined;

export async function claudeStatus(store: Store | undefined, force = false): Promise<ClaudeState> {
  if (SITE) return store ? computerStatus(store, force) : { installed: false };
  if (!force && statusCache && Date.now() - statusCache.at < 30000) return statusCache.value;
  const value = await findClaude(candidateBins(), cleanEnv());
  if (value.authMethod === 'api_key' || value.authMethod === 'apiKey') value.message = 'Claude Code is using an API key. Run "claude auth login" and pick your Claude subscription to use Pro instead.';
  statusCache = { at: Date.now(), value };
  return value;
}

const WORKSPACE = path.join(DATA_DIR, 'claude-workspace');

/** Start Claude Code: here, or on the person's own computer. */
async function launch(store: Store, spec: RunSpec, hooks: RunHooks, o: { mcpToken?: string; label: string; device?: string }): Promise<{ handle: RunHandle; device?: string }> {
  if (SITE) return startOnComputer(store, spec, hooks, o);
  const status = await claudeStatus(store);
  if (!status.installed || !status.bin) throw new Error(status.message || 'Claude Code is not installed.');
  const mcpServers = o.mcpToken ? { studio: { type: 'http', url: `http://127.0.0.1:${PORT}/mcp/${o.mcpToken}` } } : {};
  const handle = startClaude(status.bin, spec, { workspace: WORKSPACE, env: cleanEnv(), mcpConfig: JSON.stringify({ mcpServers }) }, hooks);
  if (KEEP_AWAKE && spec.build) keepAwake(handle.pid);
  return { handle };
}

// Each build gets its own key to the game tools: good for that one game, until the build ends.
const runTokens = new Map<string, { store: Store; projectId: string; runId: string }>();
export const runAccess = (token: string) => runTokens.get(token);

// ---------------------------------------------------------------------------------------

interface Run {
  id: string;
  projectId: string;
  store: Store;
  handle?: RunHandle;
  message: ChatMessage;
  stopped: boolean;
  /** Ends the run from here when Claude can't be reached to say so itself. */
  giveUp?: () => void;
}

const runs = new Map<string, Run>(); // by projectId

export const isRunning = (projectId: string) => runs.has(projectId);
const runsOf = (store: Store) => [...runs.values()].filter((r) => r.store === store).length;
export const isUserBusy = (uid: string) => [...runs.values()].some((r) => r.store.uid === uid);

export interface RunOptions {
  store: Store;
  projectId: string;
  prompt: string;
  model?: string;
  effort?: string;
  image?: string; // base64 jpeg of the viewport
  selection?: string[];
  /** Skill ids the user picked for this message. */
  skills?: string[];
  /** Extra instructions for this message (Play mode: where the player is). */
  context?: string;
  /** Play mode asks for short replies and next-step ideas. */
  mode?: 'play' | 'studio';
  /** Finish the build that was cut off: the message is made from it. */
  resume?: boolean;
  /** Claude is busy with this game: run it next instead of refusing. */
  queue?: boolean;
}

// ---- builds that carry on while you're away --------------------------------------------------
// Runs live here, not in the browser: close the page or lock your phone and Claude keeps going.
// Each game's latest build is written down (Store.writeJob) so the home screen can show it when you
// come back, and one that was cut off by a restart can be continued.

interface Queued {
  id: string;
  at: number;
  opts: RunOptions;
}
const queues = new Map<string, Queued[]>();

export const queueOf = (projectId: string) => (queues.get(projectId) ?? []).map((q) => ({ id: q.id, prompt: q.opts.prompt, at: q.at }));
const emitQueue = (projectId: string) => broadcast(projectId, { t: 'ai', ev: { kind: 'queue', items: queueOf(projectId) } });

/** Ask Claude: now, or after the build that is running (when asked to queue). */
export async function ask(opts: RunOptions): Promise<{ runId?: string; queued?: number }> {
  // Also behind messages already waiting (between two builds nothing runs for a moment).
  if (runs.has(opts.projectId) ? opts.queue : !opts.resume && queues.get(opts.projectId)?.length) {
    const q = queues.get(opts.projectId) ?? [];
    if (q.length >= 5) throw new Error('Five messages are already waiting. Let the team catch up first.');
    q.push({ id: newId(), at: Date.now(), opts: { ...opts, queue: false } });
    queues.set(opts.projectId, q);
    emitQueue(opts.projectId);
    return { queued: q.length };
  }
  return startRun(opts);
}

export function unqueue(projectId: string, id: string): boolean {
  const q = queues.get(projectId);
  const i = q?.findIndex((x) => x.id === id) ?? -1;
  if (!q || i < 0) return false;
  q.splice(i, 1);
  emitQueue(projectId);
  return true;
}

function runNext(projectId: string) {
  if (runs.has(projectId)) return; // the end of that build comes back here
  const next = queues.get(projectId)?.shift();
  if (!next) return;
  emitQueue(projectId);
  startRun(next.opts).catch((e) => {
    broadcast(projectId, { t: 'ai', ev: { kind: 'notice', text: `Couldn’t start the next message: ${(e as Error).message}` } });
    queues.delete(projectId);
    emitQueue(projectId);
  });
}

export async function startRun(opts: RunOptions): Promise<{ runId: string }> {
  if (runs.has(opts.projectId)) throw new Error('Claude is already working on this game. Wait or press Stop.');
  const { store } = opts;
  const project = store.getProject(opts.projectId);
  if (!project) throw new Error('Project not found');
  const status = await claudeStatus(store);
  if (!status.installed) throw new Error(status.message || 'Claude Code is not installed.');
  if (runs.has(opts.projectId)) throw new Error('Claude is already working on this game. Wait or press Stop.');
  if (runsOf(store) >= LIMITS.runs) throw new Error(`${LIMITS.runs} games are already building. Wait for one to finish.`);

  const chat = store.getChat(opts.projectId);
  const job = store.readJobs()[opts.projectId];
  let resumes = 0;
  if (opts.resume) {
    // Finish the build that was cut off: the same request, with what was already done.
    const lastUser = [...chat.messages].reverse().find((m) => m.role === 'user');
    const original = job?.prompt || originalPrompt(lastUser?.text ?? '');
    if (!original) throw new Error('There’s no build to continue.');
    const tail = chat.messages[chat.messages.length - 1];
    const c = continuation(original, doneSteps(tail?.role === 'assistant' ? tail : undefined, project.doc));
    opts = { ...opts, prompt: c.prompt, context: [c.context, opts.context].filter(Boolean).join('\n\n'), mode: opts.mode ?? job?.mode };
    resumes = (job?.resumes ?? 0) + 1;
  }
  const settings = store.getSettings();
  const model = cleanModel(opts.model || settings.model);
  const speed = normalizeSpeed(settings.speed);
  // Fast: Claude thinks briefly before each step, unless you picked an effort yourself.
  const effort = opts.effort || settings.effort || (speed === 'fast' ? 'low' : '');
  const runId = 'ai-' + newId();

  // A model switch starts a fresh Claude session (the history stays visible in the chat).
  const resume = chat.sessionId && chat.model === model ? chat.sessionId : undefined;

  // Skills: the catalog goes in the system prompt, matching guides with the message.
  const skillPrefs = normalizeSkillPrefs(settings.skills);
  const picked = pickSkills(opts.prompt, skillPrefs, opts.skills);

  const userMsg: ChatMessage = { id: newId(), role: 'user', ts: Date.now(), text: opts.prompt, image: !!opts.image };
  const assistant: ChatMessage = {
    id: newId(),
    role: 'assistant',
    ts: Date.now(),
    parts: [],
    model,
    tx: runId,
    skills: picked.skills.length ? picked.skills.map((s) => s.name) : undefined,
  };
  chat.messages.push(userMsg, assistant);
  chat.model = model;
  store.saveChat(opts.projectId);
  broadcast(opts.projectId, { t: 'ai', ev: { kind: 'start', runId, user: userMsg, assistant } });
  const startedAt = Date.now();
  let steps = 0;
  store.writeJob(opts.projectId, {
    name: project.meta.name,
    prompt: originalPrompt(opts.prompt).slice(0, 2000),
    state: 'running',
    startedAt,
    endedAt: undefined,
    steps: 0,
    summary: undefined,
    why: undefined,
    resumes,
    mode: opts.mode,
    model,
  });

  const run: Run = { id: runId, projectId: opts.projectId, store, message: assistant, stopped: false };
  runs.set(opts.projectId, run);
  const mcpToken = 'run-' + crypto.randomBytes(24).toString('hex');
  runTokens.set(mcpToken, { store, projectId: opts.projectId, runId });

  // Build the user turn (text + optional viewport image + selection context).
  let promptText = opts.prompt;
  const sel = (opts.selection ?? []).map((id) => project.doc.inst[id]).filter(Boolean);
  if (sel.length) promptText += `\n\n[Currently selected in the editor: ${sel.slice(0, 20).map((i) => `${i.name} [${i.cls}] #${i.id}`).join(', ')}]`;
  promptText += attachedSkillsText(picked.skills);
  if (speed === 'fast') {
    // Save Claude a round: it gets the tree now, and doesn't stop to look at screenshots.
    promptText += `\n\n---\nThe user is watching and waiting, so be quick: don't call view_game or get_game_tree (the game tree is below), and do the work in as few, big tool calls as you can (several tools in one turn when they don't depend on each other).\n\nGame tree right now:\n${treeText(project.doc, project.doc.root, 6, 250)}`;
  }
  if (opts.context) promptText += `\n\n---\n${opts.context}`;
  if (opts.mode === 'play') promptText += `\n\n${PLAY_REPLY_STYLE}`;
  const content: unknown[] = [{ type: 'text', text: promptText }];
  if (opts.image) {
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: opts.image } });
    content.push({ type: 'text', text: '(Attached: a screenshot of the editor viewport right now.)' });
  }

  const emit = (ev: Record<string, unknown>) => broadcast(opts.projectId, { t: 'ai', ev: { runId, ...ev } });
  const parts = assistant.parts!;
  const toolIndex = new Map<string, ChatPart & { type: 'tool' }>();
  let resultSeen = false;
  let lastSave = 0;

  const saveSoon = () => {
    if (Date.now() - lastSave > 1500) {
      lastSave = Date.now();
      store.saveChat(opts.projectId);
      store.writeJob(opts.projectId, { steps });
    }
  };

  const handle = (line: string) => {
    let m: Record<string, any>;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    switch (m.type) {
      case 'system':
        if (m.subtype === 'init') {
          if (m.session_id) chat.sessionId = m.session_id;
          const studio = (m.mcp_servers as { name: string; status: string }[] | undefined)?.find((s) => s.name === 'studio');
          if (studio && studio.status !== 'connected') emit({ kind: 'notice', text: `Studio tools failed to connect (${studio.status}).` });
          emit({ kind: 'init', model: m.model });
        }
        break;
      case 'stream_event': {
        const e = m.event;
        if (m.parent_tool_use_id) break;
        if (e?.type === 'content_block_delta') {
          if (e.delta?.type === 'text_delta') emit({ kind: 'text', delta: e.delta.text });
          else if (e.delta?.type === 'thinking_delta') emit({ kind: 'thinking', delta: e.delta.thinking });
        } else if (e?.type === 'content_block_start' && e.content_block?.type === 'tool_use') {
          emit({ kind: 'tool_pending', id: e.content_block.id, name: String(e.content_block.name).replace(/^mcp__studio__/, '') });
        }
        break;
      }
      case 'assistant': {
        if (m.parent_tool_use_id) break;
        for (const block of m.message?.content ?? []) {
          if (block.type === 'text' && block.text) {
            const last = parts[parts.length - 1];
            if (last?.type === 'text') last.text += block.text;
            else parts.push({ type: 'text', text: block.text });
            emit({ kind: 'text_done', text: block.text });
          } else if (block.type === 'thinking' && block.thinking) {
            parts.push({ type: 'thinking', text: block.thinking });
          } else if (block.type === 'tool_use') {
            const part = { type: 'tool' as const, id: block.id, name: String(block.name).replace(/^mcp__studio__/, ''), input: block.input };
            parts.push(part);
            toolIndex.set(block.id, part);
            emit({ kind: 'tool', id: block.id, name: part.name, input: block.input });
          }
        }
        saveSoon();
        break;
      }
      case 'user': {
        for (const block of m.message?.content ?? []) {
          if (block.type !== 'tool_result') continue;
          const part = toolIndex.get(block.tool_use_id);
          const raw = Array.isArray(block.content) ? block.content : [{ type: 'text', text: String(block.content ?? '') }];
          const textOut = raw.filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n');
          const hasImage = raw.some((c: { type: string }) => c.type === 'image');
          const result = (hasImage ? '[screenshot] ' : '') + textOut.slice(0, 4000);
          if (part) {
            part.result = result;
            part.ok = !block.is_error;
          }
          steps++;
          emit({ kind: 'tool_result', id: block.tool_use_id, ok: !block.is_error, result: result.slice(0, 1500) });
        }
        saveSoon();
        break;
      }
      case 'rate_limit_event':
        noteUsage(store, m.rate_limit_info);
        emit({ kind: 'limits', info: m.rate_limit_info });
        break;
      case 'result':
        resultSeen = true;
        if (m.session_id) chat.sessionId = m.session_id;
        assistant.stats = {
          durationMs: m.duration_ms,
          turns: m.num_turns,
          costUsd: m.total_cost_usd,
          error: m.is_error && !run.stopped ? String(m.result || m.subtype || 'error') : undefined,
        };
        if (m.is_error && !run.stopped && !parts.some((p) => p.type === 'text')) parts.push({ type: 'text', text: friendlyError(String(m.result || m.subtype || 'Unknown error')) });
        break;
    }
  };

  const finish: RunHooks['end'] = ({ code, stderr, error, lost }) => {
    runTokens.delete(mcpToken);
    if (runs.get(opts.projectId) !== run) return;
    runs.delete(opts.projectId);
    // The computer went away before Claude's answer was complete: a build to pick up, not a failure.
    const paused = !!lost && !run.stopped && !resultSeen;
    if (run.stopped) parts.push({ type: 'text', text: '_(stopped)_' });
    else if (paused) {
      parts.push({ type: 'text', text: PAUSED_TEXT.offline });
      assistant.stats = { ...(assistant.stats ?? {}), paused: true };
    }
    else if (!resultSeen) {
      const msg = error || stderr || `Claude Code exited with code ${code}`;
      // A stale session id (e.g. Claude Code data was cleared) — forget it so the next turn starts fresh.
      if (/session|resume|conversation/i.test(msg)) chat.sessionId = undefined;
      parts.push({ type: 'text', text: friendlyError(msg) });
      assistant.stats = { ...(assistant.stats ?? {}), error: msg.slice(0, 500) };
    }
    store.saveChat(opts.projectId);
    const failed = !!assistant.stats?.error && !run.stopped;
    countRun(store, !failed && !run.stopped && !paused);
    store.writeJob(opts.projectId, { state: run.stopped ? 'stopped' : paused ? 'paused' : failed ? 'failed' : 'done', why: paused ? 'offline' : undefined, steps, endedAt: Date.now(), summary: shortSummary(assistant) });
    emit({ kind: 'done', message: assistant, undoable: !!store.getAIHistory(opts.projectId)[runId] });
    // Next in line (a stop or a failure clears the line: the next ones would likely go wrong too).
    if (run.stopped || failed || paused) {
      if (queues.get(opts.projectId)?.length) {
        queues.delete(opts.projectId);
        emitQueue(opts.projectId);
      }
    } else if (queues.get(opts.projectId)?.length) setTimeout(() => runNext(opts.projectId), 800);
  };
  run.giveUp = () => finish({ code: null, stderr: '' });

  const system = [SYSTEM_PROMPT, skillCatalog(skillPrefs)].filter(Boolean).join('\n\n');
  const spec: RunSpec = { id: runId, model, effort: EFFORTS.includes(effort) ? effort : undefined, resume, system, content, build: true };
  try {
    const started = await launch(
      store,
      spec,
      { line: handle, end: finish, notice: (text) => emit({ kind: 'notice', text }) },
      { mcpToken, label: originalPrompt(opts.prompt), device: chat.sessionDevice },
    );
    run.handle = started.handle;
    if (started.device) chat.sessionDevice = started.device;
    if (run.stopped) started.handle.stop();
  } catch (e) {
    finish({ code: null, stderr: '', error: `Could not start Claude Code: ${(e as Error).message}` });
  }
  return { runId };
}

function friendlyError(msg: string): string {
  if (/usage limit|rate limit|limit reached|429/i.test(msg)) return `⏳ You've hit your Claude usage limit for now. ${msg.match(/reset[^.]*\.?/i)?.[0] ?? 'It resets in a few hours.'} Tip: switch to Haiku for small edits.`;
  if (/not logged in|login|authenticat|401|invalid api key|oauth/i.test(msg)) return '🔑 Claude Code isn\'t signed in. Open a terminal and run `claude auth login`, choose your Claude account, then try again.';
  if (/model/i.test(msg) && /not (found|available)|invalid/i.test(msg)) return `That model isn't available on your plan. Pick another model in the AI panel.\n\n(${msg.slice(0, 300)})`;
  return `Something went wrong talking to Claude:\n\n\`\`\`\n${msg.slice(0, 1200)}\n\`\`\``;
}

export function stopRun(projectId: string): boolean {
  const run = runs.get(projectId);
  if (!run) return false;
  run.stopped = true;
  run.handle?.stop();
  setTimeout(() => {
    if (runs.get(projectId) !== run) return;
    run.handle?.stop(true);
    setTimeout(() => run.giveUp?.(), 1500);
  }, 4000);
  return true;
}

export function stopAll() {
  for (const id of runs.keys()) stopRun(id);
}

/** Before the server stops: keep what the builds in progress have written so far. */
export function saveRuns() {
  for (const r of runs.values()) r.store.saveChat(r.projectId);
}

/** An account is being deleted: end everything it has running. */
export function dropUser(store: Store) {
  for (const r of [...runs.values()]) {
    if (r.store !== store) continue;
    queues.delete(r.projectId);
    r.stopped = true;
    r.handle?.stop(true);
    r.giveUp?.();
  }
}

/** A model alias or id, and nothing that could be read as another argument. */
function cleanModel(v: unknown): string {
  const m = String(v || CLAUDE.defaultModel).trim();
  if (!/^[A-Za-z0-9][\w.:@/[\]-]{0,99}$/.test(m)) throw new Error('That model name doesn’t look right. Pick another model in Settings.');
  return m;
}

// ---------------------------------------------------------------------------------------
// One-shot answers (no tools, no session): used by the thumbnail designer.

export interface OnceOptions {
  prompt: string;
  system?: string;
  image?: string; // base64 png/jpeg
  model?: string;
  effort?: string;
  timeoutMs?: number;
}

const onceRunning = new Map<string, number>();

export async function askOnce(store: Store, opts: OnceOptions): Promise<{ text: string; model: string }> {
  const status = await claudeStatus(store);
  if (!status.installed) throw new Error(status.message || 'Claude Code is not installed.');
  const busy = onceRunning.get(store.uid) ?? 0;
  if (busy >= 2) throw new Error('Claude is already designing. Wait a moment.');
  const settings = store.getSettings();
  const model = cleanModel(opts.model || settings.model);
  const effort = opts.effort || settings.effort;

  const content: unknown[] = [];
  if (opts.image) {
    const media = opts.image.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
    content.push({ type: 'image', source: { type: 'base64', media_type: media, data: opts.image } });
  }
  content.push({ type: 'text', text: opts.prompt });
  const spec: RunSpec = {
    id: 'once-' + newId(),
    model,
    effort: effort && EFFORTS.includes(effort) ? effort : undefined,
    system: opts.system || 'You are a helpful design assistant. Answer exactly in the format asked.',
    content,
    build: false,
  };

  onceRunning.set(store.uid, busy + 1);
  let handle: RunHandle | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise((resolve, reject) => {
      let text = '';
      let result: { text: string; error?: string } | undefined;
      timer = setTimeout(() => {
        handle?.stop(true);
        reject(new Error('Claude took too long to answer. Try again or pick a faster model.'));
      }, opts.timeoutMs ?? 240_000);
      const line = (raw: string) => {
        let m: Record<string, any>;
        try {
          m = JSON.parse(raw);
        } catch {
          return;
        }
        if (m.type === 'assistant' && !m.parent_tool_use_id) {
          for (const b of m.message?.content ?? []) if (b.type === 'text' && b.text) text += b.text;
        } else if (m.type === 'rate_limit_event') {
          noteUsage(store, m.rate_limit_info);
        } else if (m.type === 'result') {
          result = m.is_error ? { text, error: String(m.result || m.subtype || 'error') } : { text: typeof m.result === 'string' && m.result ? m.result : text };
        }
      };
      const end: RunHooks['end'] = ({ code, stderr, error, lost }) => {
        if (result?.error) reject(new Error(friendlyError(result.error)));
        else if (result) resolve({ text: result.text, model });
        else if (lost) reject(new Error('Your computer went offline before Claude finished. Try again once it’s back.'));
        else reject(new Error(friendlyError(error || stderr || `Claude Code exited with code ${code}`)));
      };
      launch(store, spec, { line, end }, { label: 'Thumbnail design' }).then((s) => (handle = s.handle), reject);
    });
  } finally {
    clearTimeout(timer);
    const left = (onceRunning.get(store.uid) ?? 1) - 1;
    if (left > 0) onceRunning.set(store.uid, left);
    else onceRunning.delete(store.uid);
  }
}

// ---------------------------------------------------------------------------------------
// Usage: what Claude Code reports about your plan's limits (rate_limit_event), kept per window
// so the Play view can show how much is left. Claude Code only sends these with responses, so
// the numbers are as of your last message.

export interface UsageWindow {
  /** Fraction used, 0..1 (can pass 1 a little). Absent when Claude Code didn't say. */
  utilization?: number;
  /** Unix seconds. */
  resetsAt?: number;
  status: string;
  /** When we heard this (ms). */
  at: number;
}

export interface UsageInfo {
  windows: Record<string, UsageWindow>;
  today: { day: string; runs: number; ok: number };
}

const usageFile = (store: Store) => path.join(store.dir, 'usage.json');

function loadUsage(store: Store): UsageInfo {
  try {
    const j = JSON.parse(fs.readFileSync(usageFile(store), 'utf8')) as UsageInfo;
    return { windows: j.windows && typeof j.windows === 'object' ? j.windows : {}, today: j.today ?? { day: '', runs: 0, ok: 0 } };
  } catch {
    return { windows: {}, today: { day: '', runs: 0, ok: 0 } };
  }
}

function saveUsage(store: Store, u: UsageInfo) {
  try {
    if (!store.gone) fs.writeFileSync(usageFile(store), JSON.stringify(u));
  } catch {
    /* not worth failing a run over */
  }
}

const dayKey = () => new Date().toLocaleDateString('en-CA');

function noteUsage(store: Store, info: unknown) {
  if (!info || typeof info !== 'object') return;
  const i = info as { status?: unknown; resetsAt?: unknown; rateLimitType?: unknown; utilization?: unknown };
  const kind = typeof i.rateLimitType === 'string' && /^[a-z0-9_]{1,40}$/.test(i.rateLimitType) ? i.rateLimitType : 'five_hour';
  const u = loadUsage(store);
  const prev = Object.hasOwn(u.windows, kind) ? u.windows[kind] : undefined;
  u.windows[kind] = {
    status: typeof i.status === 'string' ? i.status : prev?.status ?? 'allowed',
    utilization: typeof i.utilization === 'number' && Number.isFinite(i.utilization) ? i.utilization : prev && prev.resetsAt === i.resetsAt ? prev.utilization : undefined,
    resetsAt: typeof i.resetsAt === 'number' ? i.resetsAt : prev?.resetsAt,
    at: Date.now(),
  };
  saveUsage(store, u);
}

function countRun(store: Store, ok: boolean) {
  const u = loadUsage(store);
  if (u.today.day !== dayKey()) u.today = { day: dayKey(), runs: 0, ok: 0 };
  u.today.runs++;
  if (ok) u.today.ok++;
  saveUsage(store, u);
}

export function getUsage(store: Store): UsageInfo {
  const u = loadUsage(store);
  const now = Date.now() / 1000;
  // A window that has reset is fresh again.
  const windows: Record<string, UsageWindow> = {};
  for (const [k, w] of Object.entries(u.windows)) windows[k] = w.resetsAt && w.resetsAt < now ? { status: 'allowed', utilization: 0, at: w.at } : w;
  return { windows, today: u.today.day === dayKey() ? u.today : { day: dayKey(), runs: 0, ok: 0 } };
}

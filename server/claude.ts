// Runs Claude through the Claude Code CLI that is installed and signed in on this computer
// (your Claude Pro/Max subscription — no API key). Each chat turn spawns `claude -p` with
// this app's MCP tools and streams the result to the browser.

import { execFile, spawn as spawnPlain } from 'node:child_process';
import crypto from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
// cross-spawn handles Windows .cmd shims and argument quoting.
import { spawn } from 'cross-spawn';
import { newId } from '../shared/doc';
import type { ChatMessage, ChatPart } from '../shared/types';
import { CLAUDE, DATA_DIR, INTERNAL_MCP_TOKEN, KEEP_AWAKE, PORT, ROOT_DIR } from './config';
import { attachedSkillsText, normalizeSkillPrefs, pickSkills, skillCatalog } from '../shared/skills';
import { PLAY_REPLY_STYLE } from '../shared/agents';
import { treeText } from '../shared/aitools';
import { normalizeSpeed } from '../shared/livebuild';
import { continuation, doneSteps, JOBS_KEY, normalizeJobs, originalPrompt, shortSummary, type BuildJob, type Jobs } from '../shared/jobs';
import { SYSTEM_PROMPT } from './prompt';
import { broadcast } from './realtime';
import { getAIHistory, getChat, getProject, getSettings, kvGet, kvPut, saveChat } from './storage';

export const MODELS = [
  { id: 'opus', label: 'Claude Opus', hint: 'Smartest. Best for big builds & tricky scripts. Uses limits fastest.' },
  { id: 'sonnet', label: 'Claude Sonnet', hint: 'Great balance of speed and quality. Recommended.' },
  { id: 'haiku', label: 'Claude Haiku', hint: 'Fastest and lightest on your limits. Good for small edits.' },
];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

function candidateBins(): string[] {
  const exe = process.platform === 'win32' ? 'claude.cmd' : 'claude';
  const list = [CLAUDE.bin, path.join(ROOT_DIR, 'node_modules', '.bin', exe)].filter(Boolean);
  list.push('claude');
  return list;
}

let resolvedBin: string | undefined;

function runQuick(bin: string, args: string[], timeout = 20000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const env = cleanEnv();
    const child = execFile(bin, args, { timeout, env, shell: process.platform === 'win32', windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: (stdout || stderr || (err ? err.message : '')).toString() });
    });
    child.stdin?.end();
  });
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // Never bill an API key: force the subscription login (or CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`).
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.CLAUDECODE;
  return env;
}

export interface ClaudeStatus {
  installed: boolean;
  version?: string;
  bin?: string;
  loggedIn?: boolean;
  authMethod?: string;
  message?: string;
}

let statusCache: { at: number; value: ClaudeStatus } | undefined;

export async function claudeStatus(force = false): Promise<ClaudeStatus> {
  if (!force && statusCache && Date.now() - statusCache.at < 30000) return statusCache.value;
  let value: ClaudeStatus = { installed: false, message: 'Claude Code is not installed. Run: npm install -g @anthropic-ai/claude-code' };
  for (const bin of candidateBins()) {
    if (bin.includes(path.sep) && !fs.existsSync(bin)) continue;
    const v = await runQuick(bin, ['--version'], 15000);
    if (!v.ok || !/\d+\.\d+/.test(v.out)) continue;
    resolvedBin = bin;
    value = { installed: true, version: v.out.trim().split('\n')[0], bin };
    const auth = await runQuick(bin, ['auth', 'status', '--json'], 15000);
    try {
      const j = JSON.parse(auth.out) as { loggedIn?: boolean; authMethod?: string };
      value.loggedIn = !!j.loggedIn;
      value.authMethod = j.authMethod;
      if (j.authMethod === 'api_key' || j.authMethod === 'apiKey') value.message = 'Claude Code is using an API key. Run "claude auth login" and pick your Claude subscription to use Pro instead.';
    } catch {
      value.loggedIn = process.env.CLAUDE_CODE_OAUTH_TOKEN ? true : undefined;
    }
    if (value.loggedIn === false) value.message = 'Claude Code is installed but not signed in. Run "claude auth login" in a terminal and choose your Claude account.';
    break;
  }
  statusCache = { at: Date.now(), value };
  return value;
}

// ---------------------------------------------------------------------------------------

interface Run {
  id: string;
  projectId: string;
  child: ChildProcess;
  message: ChatMessage;
  stopped: boolean;
}

const runs = new Map<string, Run>(); // by projectId

export const isRunning = (projectId: string) => runs.has(projectId);

/** Write the system prompt where the CLI can read it (one file per distinct prompt). */
function systemPromptFile(dir: string, prompt: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const name = `system-${crypto.createHash('sha1').update(prompt).digest('hex').slice(0, 12)}.md`;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, prompt);
    fs.renameSync(tmp, file);
    // Old prompts (settings changed since) are no longer needed once their runs have started.
    for (const f of fs.readdirSync(dir)) {
      if (!/^system-[0-9a-f]{12}\.md$/.test(f) || f === name) continue;
      try {
        if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 10 * 60_000) fs.rmSync(path.join(dir, f), { force: true });
      } catch {
        /* another run removed it */
      }
    }
  }
  return file;
}

export interface RunOptions {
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
// Each game's latest build is written down (kv "jobs") so the home screen can show it when you
// come back, and one that was cut off by a restart can be continued.

export function readJobs(): Jobs {
  return normalizeJobs(kvGet(JOBS_KEY));
}

function writeJob(projectId: string, change: Partial<BuildJob>) {
  const jobs = readJobs();
  const prev = jobs[projectId];
  jobs[projectId] = { ...(prev ?? { projectId, name: 'Game', prompt: '', state: 'running', startedAt: Date.now(), steps: 0 }), ...change, projectId, updatedAt: Date.now() } as BuildJob;
  kvPut(JOBS_KEY, jobs);
}

export function forgetJob(projectId: string) {
  const jobs = readJobs();
  if (!jobs[projectId]) return;
  delete jobs[projectId];
  kvPut(JOBS_KEY, jobs);
}

/** At startup: builds that were running when the app stopped can't carry on by themselves. */
export function recoverJobs() {
  const jobs = readJobs();
  let changed = false;
  for (const j of Object.values(jobs)) {
    if (j.state !== 'running') continue;
    j.state = 'paused';
    j.why = 'restart';
    j.updatedAt = Date.now();
    changed = true;
  }
  if (changed) kvPut(JOBS_KEY, jobs);
}

/** Keep this computer from going to sleep while Claude builds (the helper ends with the run). */
function keepAwake(pid: number | undefined) {
  if (!KEEP_AWAKE || !pid) return;
  try {
    let helper: ChildProcess;
    if (process.platform === 'darwin') helper = spawnPlain('caffeinate', ['-i', '-w', String(pid)], { stdio: 'ignore' });
    else if (process.platform === 'win32') {
      const ps =
        `$t=Add-Type -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);' -Name Awake -Namespace Zest -PassThru;` +
        `[void]$t::SetThreadExecutionState([uint32]2147483649); Wait-Process -Id ${pid} -ErrorAction SilentlyContinue`;
      helper = spawnPlain('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', windowsHide: true });
    } else helper = spawnPlain('systemd-inhibit', ['--what=idle:sleep', '--who=Zest Studio', '--why=Claude is building your game', 'tail', `--pid=${pid}`, '-f', '/dev/null'], { stdio: 'ignore' });
    helper.on('error', () => undefined);
    helper.unref();
  } catch {
    /* staying awake is a nicety */
  }
}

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
  const project = getProject(opts.projectId);
  if (!project) throw new Error('Project not found');
  const status = await claudeStatus();
  if (!status.installed || !resolvedBin) throw new Error(status.message || 'Claude Code is not installed.');

  const chat = getChat(opts.projectId);
  const job = readJobs()[opts.projectId];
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
  const settings = getSettings();
  const model = (opts.model || settings.model || CLAUDE.defaultModel).trim();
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
  saveChat(opts.projectId);
  broadcast(opts.projectId, { t: 'ai', ev: { kind: 'start', runId, user: userMsg, assistant } });
  const startedAt = Date.now();
  let steps = 0;
  writeJob(opts.projectId, {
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

  const mcpUrl = `http://127.0.0.1:${PORT}/mcp/${INTERNAL_MCP_TOKEN}?project=${encodeURIComponent(opts.projectId)}&run=${runId}`;
  const workspace = path.join(DATA_DIR, 'claude-workspace');
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model', model,
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', JSON.stringify({ mcpServers: { studio: { type: 'http', url: mcpUrl } } }),
    '--allowedTools', 'mcp__studio',
    // From a file: the prompt is far longer than a Windows command line allows.
    '--system-prompt-file', systemPromptFile(workspace, [SYSTEM_PROMPT, skillCatalog(skillPrefs)].filter(Boolean).join('\n\n')),
  ];
  if (effort && EFFORTS.includes(effort)) args.push('--effort', effort);
  if (resume) args.push('--resume', resume);

  let child: ChildProcess;
  try {
    child = spawn(resolvedBin, args, { cwd: workspace, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    const msg = (e as Error).message;
    assistant.parts!.push({ type: 'text', text: friendlyError(`Could not start Claude Code: ${msg}`) });
    assistant.stats = { error: msg };
    saveChat(opts.projectId);
    writeJob(opts.projectId, { state: 'failed', endedAt: Date.now(), summary: shortSummary(assistant) });
    broadcast(opts.projectId, { t: 'ai', ev: { runId, kind: 'done', message: assistant } });
    return { runId };
  }
  const run: Run = { id: runId, projectId: opts.projectId, child, message: assistant, stopped: false };
  runs.set(opts.projectId, run);
  keepAwake(child.pid);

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
  child.stdin!.on('error', () => {});
  child.stdin!.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');

  const emit = (ev: Record<string, unknown>) => broadcast(opts.projectId, { t: 'ai', ev: { runId, ...ev } });
  const parts = assistant.parts!;
  const toolIndex = new Map<string, ChatPart & { type: 'tool' }>();
  let stderr = '';
  let buf = '';
  let resultSeen = false;
  let lastSave = 0;

  const saveSoon = () => {
    if (Date.now() - lastSave > 1500) {
      lastSave = Date.now();
      saveChat(opts.projectId);
      writeJob(opts.projectId, { steps });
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
        noteUsage(m.rate_limit_info);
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

  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) handle(line);
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (c: string) => {
    stderr = (stderr + c).slice(-4000);
  });

  const finish = (code: number | null, err?: Error) => {
    if (!runs.has(opts.projectId) || runs.get(opts.projectId) !== run) return;
    runs.delete(opts.projectId);
    if (buf.trim()) handle(buf.trim());
    if (run.stopped) parts.push({ type: 'text', text: '_(stopped)_' });
    else if (!resultSeen) {
      const msg = err?.message || stderr.trim() || `Claude Code exited with code ${code}`;
      // A stale session id (e.g. Claude Code data was cleared) — forget it so the next turn starts fresh.
      if (/session|resume|conversation/i.test(msg)) chat.sessionId = undefined;
      parts.push({ type: 'text', text: friendlyError(msg) });
      assistant.stats = { ...(assistant.stats ?? {}), error: msg.slice(0, 500) };
    }
    saveChat(opts.projectId);
    const failed = !!assistant.stats?.error && !run.stopped;
    countRun(!failed && !run.stopped);
    writeJob(opts.projectId, { state: run.stopped ? 'stopped' : failed ? 'failed' : 'done', steps, endedAt: Date.now(), summary: shortSummary(assistant) });
    emit({ kind: 'done', message: assistant, undoable: !!getAIHistory(opts.projectId)[runId] });
    // Next in line (a stop or a failure clears the line: the next ones would likely go wrong too).
    if (run.stopped || failed) {
      if (queues.get(opts.projectId)?.length) {
        queues.delete(opts.projectId);
        emitQueue(opts.projectId);
      }
    } else if (queues.get(opts.projectId)?.length) setTimeout(() => runNext(opts.projectId), 800);
  };
  child.on('error', (e) => finish(null, e));
  child.on('close', (code) => finish(code));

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
  run.child.kill('SIGINT');
  setTimeout(() => {
    if (runs.get(projectId) === run) run.child.kill('SIGKILL');
  }, 4000);
  return true;
}

export function stopAll() {
  for (const id of runs.keys()) stopRun(id);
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

let onceRunning = 0;

export async function askOnce(opts: OnceOptions): Promise<{ text: string; model: string }> {
  const status = await claudeStatus();
  if (!status.installed || !resolvedBin) throw new Error(status.message || 'Claude Code is not installed.');
  if (onceRunning >= 2) throw new Error('Claude is already designing — wait a moment.');
  const settings = getSettings();
  const model = (opts.model || settings.model || CLAUDE.defaultModel).trim();
  const workspace = path.join(DATA_DIR, 'claude-workspace');
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', model,
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', JSON.stringify({ mcpServers: {} }),
    '--no-session-persistence',
    '--system-prompt-file', systemPromptFile(workspace, opts.system || 'You are a helpful design assistant. Answer exactly in the format asked.'),
  ];
  const effort = opts.effort || settings.effort;
  if (effort && EFFORTS.includes(effort)) args.push('--effort', effort);

  const content: unknown[] = [];
  if (opts.image) {
    const media = opts.image.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
    content.push({ type: 'image', source: { type: 'base64', media_type: media, data: opts.image } });
  }
  content.push({ type: 'text', text: opts.prompt });

  onceRunning++;
  try {
    return await new Promise((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = spawn(resolvedBin!, args, { cwd: workspace, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      } catch (e) {
        reject(new Error(`Could not start Claude Code: ${(e as Error).message}`));
        return;
      }
      let buf = '';
      let stderr = '';
      let text = '';
      let result: { text: string; error?: string } | undefined;
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Claude took too long to answer. Try again or pick a faster model.'));
      }, opts.timeoutMs ?? 240_000);
      const handle = (line: string) => {
        let m: Record<string, any>;
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.type === 'assistant' && !m.parent_tool_use_id) {
          for (const b of m.message?.content ?? []) if (b.type === 'text' && b.text) text += b.text;
        } else if (m.type === 'rate_limit_event') {
          noteUsage(m.rate_limit_info);
        } else if (m.type === 'result') {
          result = m.is_error ? { text, error: String(m.result || m.subtype || 'error') } : { text: typeof m.result === 'string' && m.result ? m.result : text };
        }
      };
      child.stdin!.on('error', () => {});
      child.stdin!.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
      child.stdout!.setEncoding('utf8');
      child.stdout!.on('data', (chunk: string) => {
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) handle(line);
        }
      });
      child.stderr!.setEncoding('utf8');
      child.stderr!.on('data', (c: string) => {
        stderr = (stderr + c).slice(-4000);
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (buf.trim()) handle(buf.trim());
        if (result?.error) reject(new Error(friendlyError(result.error)));
        else if (result) resolve({ text: result.text, model });
        else reject(new Error(friendlyError(stderr.trim() || `Claude Code exited with code ${code}`)));
      });
    });
  } finally {
    onceRunning--;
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

const usageFile = () => path.join(DATA_DIR, 'usage.json');
let usage: UsageInfo | undefined;

function loadUsage(): UsageInfo {
  if (usage) return usage;
  try {
    const j = JSON.parse(fs.readFileSync(usageFile(), 'utf8')) as UsageInfo;
    usage = { windows: j.windows && typeof j.windows === 'object' ? j.windows : {}, today: j.today ?? { day: '', runs: 0, ok: 0 } };
  } catch {
    usage = { windows: {}, today: { day: '', runs: 0, ok: 0 } };
  }
  return usage;
}

function saveUsage() {
  try {
    fs.writeFileSync(usageFile(), JSON.stringify(loadUsage()));
  } catch {
    /* not worth failing a run over */
  }
}

const dayKey = () => new Date().toLocaleDateString('en-CA');

function noteUsage(info: unknown) {
  if (!info || typeof info !== 'object') return;
  const i = info as { status?: unknown; resetsAt?: unknown; rateLimitType?: unknown; utilization?: unknown };
  const kind = typeof i.rateLimitType === 'string' && i.rateLimitType ? i.rateLimitType : 'five_hour';
  const u = loadUsage();
  const prev = u.windows[kind];
  u.windows[kind] = {
    status: typeof i.status === 'string' ? i.status : prev?.status ?? 'allowed',
    utilization: typeof i.utilization === 'number' && Number.isFinite(i.utilization) ? i.utilization : prev && prev.resetsAt === i.resetsAt ? prev.utilization : undefined,
    resetsAt: typeof i.resetsAt === 'number' ? i.resetsAt : prev?.resetsAt,
    at: Date.now(),
  };
  saveUsage();
}

function countRun(ok: boolean) {
  const u = loadUsage();
  if (u.today.day !== dayKey()) u.today = { day: dayKey(), runs: 0, ok: 0 };
  u.today.runs++;
  if (ok) u.today.ok++;
  saveUsage();
}

export function getUsage(): UsageInfo {
  const u = loadUsage();
  const now = Date.now() / 1000;
  // A window that has reset is fresh again.
  const windows: Record<string, UsageWindow> = {};
  for (const [k, w] of Object.entries(u.windows)) windows[k] = w.resetsAt && w.resetsAt < now ? { status: 'allowed', utilization: 0, at: w.at } : w;
  return { windows, today: u.today.day === dayKey() ? u.today : { day: dayKey(), runs: 0, ok: 0 } };
}

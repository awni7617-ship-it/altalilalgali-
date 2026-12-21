// Starting Claude Code: used by a personal studio (which runs it on this computer) and by
// zest-connect (which runs it on each person's own computer for the website). It is always the
// Claude Code that person installed and signed in to, run as it comes.

import { spawn as spawnPlain, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
// cross-spawn handles Windows .cmd shims and argument quoting.
import { spawn } from 'cross-spawn';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const INSTALL_CLAUDE = 'npm install -g @anthropic-ai/claude-code';

export interface ClaudeStatus {
  installed: boolean;
  version?: string;
  bin?: string;
  loggedIn?: boolean;
  authMethod?: string;
  message?: string;
}

/** One thing to ask Claude Code. */
export interface RunSpec {
  id: string;
  model: string;
  effort?: string;
  /** Carry on this Claude session. */
  resume?: string;
  system: string;
  /** The user turn: text and image blocks. */
  content: unknown[];
  /** A build (uses the game tools, streams as it goes) or a single answer. */
  build: boolean;
}

export interface RunEnd {
  code: number | null;
  stderr: string;
  /** It could not start, or was lost on the way. */
  error?: string;
  /** Site mode: the computer went away in the middle. */
  lost?: boolean;
}

export interface RunHooks {
  line(line: string): void;
  end(r: RunEnd): void;
  /** Something to tell the person while it runs (their computer dropped off, or came back). */
  notice?(text: string): void;
}

export interface RunHandle {
  pid?: number;
  /** Ask it to stop; `force` doesn't wait. */
  stop(force?: boolean): void;
}

function runQuick(bin: string, args: string[], env: NodeJS.ProcessEnv, timeout = 15_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => child.kill(), timeout);
    const done = (ok: boolean, why = '') => (clearTimeout(timer), resolve({ ok, out: out || err || why }));
    child.stdout!.on('data', (c) => (out += c));
    child.stderr!.on('data', (c) => (err += c));
    child.on('error', (e) => done(false, e.message));
    child.on('close', (code) => done(code === 0));
  });
}

/** Find Claude Code and see whether it is signed in. */
export async function findClaude(bins: string[], env: NodeJS.ProcessEnv): Promise<ClaudeStatus> {
  for (const bin of bins) {
    if (bin.includes(path.sep) && !fs.existsSync(bin)) continue;
    const v = await runQuick(bin, ['--version'], env);
    if (!v.ok || !/\d+\.\d+/.test(v.out)) continue;
    const value: ClaudeStatus = { installed: true, version: v.out.trim().split('\n')[0].slice(0, 60), bin };
    const auth = await runQuick(bin, ['auth', 'status', '--json'], env);
    try {
      const j = JSON.parse(auth.out) as { loggedIn?: boolean; authMethod?: string };
      value.loggedIn = !!j.loggedIn;
      value.authMethod = typeof j.authMethod === 'string' ? j.authMethod.slice(0, 40) : undefined;
    } catch {
      value.loggedIn = env.CLAUDE_CODE_OAUTH_TOKEN ? true : undefined;
    }
    if (value.loggedIn === false) value.message = 'Claude Code is installed but not signed in. Run "claude auth login" in a terminal and choose your Claude account.';
    return value;
  }
  return { installed: false, message: `Claude Code is not installed. Run: ${INSTALL_CLAUDE}` };
}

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

/**
 * Claude Code's arguments. Claude gets the game tools and nothing else: none of its own tools (no
 * files, no commands), none of the computer's settings, hooks or other connections.
 */
export function claudeArgs(spec: RunSpec, systemFile: string, mcpConfig: string): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    ...(spec.build ? ['--include-partial-messages'] : ['--no-session-persistence']),
    '--model', spec.model,
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', mcpConfig,
    ...(spec.build ? ['--allowedTools', 'mcp__studio'] : []),
    // From a file: the prompt is far longer than a Windows command line allows.
    '--system-prompt-file', systemFile,
  ];
  if (spec.effort && EFFORTS.includes(spec.effort)) args.push('--effort', spec.effort);
  if (spec.resume) args.push('--resume', spec.resume);
  return args;
}

/** Start Claude Code for one request. Throws when it can't be started at all. */
export function startClaude(bin: string, spec: RunSpec, o: { workspace: string; env: NodeJS.ProcessEnv; mcpConfig: string }, hooks: RunHooks): RunHandle {
  const args = claudeArgs(spec, systemPromptFile(o.workspace, spec.system), o.mcpConfig);
  const child: ChildProcess = spawn(bin, args, { cwd: o.workspace, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  let buf = '';
  let ended = false;
  const end = (r: Omit<RunEnd, 'stderr'>) => {
    if (ended) return;
    ended = true;
    if (buf.trim()) hooks.line(buf.trim());
    hooks.end({ ...r, stderr: stderr.trim() });
  };
  child.stdin!.on('error', () => {});
  child.stdin!.end(JSON.stringify({ type: 'user', message: { role: 'user', content: spec.content } }) + '\n');
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) hooks.line(line);
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (c: string) => {
    stderr = (stderr + c).slice(-4000);
  });
  child.on('error', (e) => end({ code: null, error: e.message }));
  child.on('close', (code) => end({ code }));
  return { pid: child.pid, stop: (force) => void child.kill(force ? 'SIGKILL' : 'SIGINT') };
}

/** Keep this computer from going to sleep while Claude builds (the helper ends with the run). */
export function keepAwake(pid: number | undefined) {
  if (!pid) return;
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

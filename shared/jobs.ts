// Builds that carry on while you're away. Each game's latest Claude build is written down (kv
// key "jobs") as it goes, so the home screen can show what is building, what finished while you
// were gone, and a build that was cut off can pick up where it stopped.

import { describeTool } from './agents';
import type { ChatMessage, Doc } from './types';

export type JobState = 'running' | 'paused' | 'done' | 'failed' | 'stopped';
/** Why a build paused: you left the page, the app restarted, you opened another game, or the computer running Claude went offline. */
export type PauseReason = 'away' | 'restart' | 'switched' | 'offline';

/** What the chat says when a build pauses. */
export const PAUSED_TEXT: Record<PauseReason, string> = {
  away: '_(Paused: the page went to sleep. It picks up where it stopped when you’re back.)_',
  restart: '_(Paused: Zest restarted. Tap Keep building to finish.)_',
  switched: '_(Paused: you opened another game. It picks up when you come back to this one.)_',
  offline: '_(Paused: the computer running Claude went offline. Once it’s back, tap Keep building to finish.)_',
};

export interface BuildJob {
  projectId: string;
  /** The game's name. */
  name: string;
  /** What you asked for (a continuation keeps the original request). */
  prompt: string;
  state: JobState;
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
  /** Steps done so far (tool calls). */
  steps: number;
  /** The finished answer, short. */
  summary?: string;
  why?: PauseReason;
  /** How many times it has picked up again after a pause. */
  resumes?: number;
  mode?: 'play' | 'studio';
  model?: string;
}

export type Jobs = Record<string, BuildJob>;
export const JOBS_KEY = 'jobs';
/** A build picks itself up again at most this many times; after that you tap Continue. */
export const MAX_AUTO_RESUMES = 3;
/** Finished builds stay on the home screen this long. */
export const JOB_KEEP_MS = 3 * 86400_000;
/** The words a continuation is sent with (shown in the chat). */
export const KEEP_GOING = 'Keep going';

const STATES = new Set<JobState>(['running', 'paused', 'done', 'failed', 'stopped']);

export function normalizeJobs(v: unknown, now = Date.now()): Jobs {
  const out: Jobs = {};
  if (!v || typeof v !== 'object') return out;
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    const j = raw as Partial<BuildJob>;
    if (!j || typeof j !== 'object' || typeof j.prompt !== 'string' || !STATES.has(j.state as JobState)) continue;
    const updatedAt = Number(j.updatedAt) || 0;
    if (j.state !== 'running' && j.state !== 'paused' && now - updatedAt > JOB_KEEP_MS) continue;
    out[id] = {
      projectId: id,
      name: typeof j.name === 'string' ? j.name.slice(0, 80) : 'Game',
      prompt: j.prompt.slice(0, 2000),
      state: j.state as JobState,
      startedAt: Number(j.startedAt) || updatedAt,
      updatedAt,
      endedAt: Number(j.endedAt) || undefined,
      steps: Math.max(0, Number(j.steps) || 0),
      summary: typeof j.summary === 'string' ? j.summary.slice(0, 400) : undefined,
      why: j.why === 'away' || j.why === 'restart' || j.why === 'switched' || j.why === 'offline' ? j.why : undefined,
      resumes: Math.max(0, Number(j.resumes) || 0),
      mode: j.mode === 'play' || j.mode === 'studio' ? j.mode : undefined,
      model: typeof j.model === 'string' ? j.model.slice(0, 100) : undefined,
    };
  }
  return out;
}

/** "Keep going: build a lava obby" → "build a lava obby". */
export const originalPrompt = (text: string) => text.replace(new RegExp(`^${KEEP_GOING}:\\s*`), '');

/** A short, plain version of a finished answer for the home screen. */
export function shortSummary(m: ChatMessage | undefined): string {
  const text = (m?.parts ?? [])
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join(' ')
    .replace(/IDEAS:.*$/s, '')
    .replace(/_\(.*?\)_|[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

/** What an interrupted build already did, for the message that asks Claude to finish it. */
export function doneSteps(m: ChatMessage | undefined, doc?: Doc): string[] {
  const out: string[] = [];
  for (const p of m?.parts ?? []) {
    if (p.type !== 'tool' || p.ok === false || p.result === undefined) continue;
    if (!/create|update|delete|duplicate|transform|write|edit/.test(p.name)) continue;
    out.push(describeTool(p.name, p.input, doc).text);
  }
  return out;
}

/** The message (shown) and the extra instructions (sent along) that finish an interrupted build. */
export function continuation(prompt: string, done: string[]): { prompt: string; context: string } {
  const original = originalPrompt(prompt);
  const list = done.length > 40 ? [...done.slice(0, 40), `…and ${done.length - 40} more`] : done;
  return {
    prompt: `${KEEP_GOING}: ${original}`,
    context:
      `You were partway through this request when you were cut off (the user stepped away or the connection dropped). ` +
      `The game above already has everything you made before. Don't start over and don't redo what is there: look at the game, then finish what is missing. ` +
      `If it is all done, check it once and say so.\n` +
      (list.length ? `Done before the cut:\n${list.map((s) => `- ${s}`).join('\n')}` : 'Nothing was changed before the cut.'),
  };
}

/** The latest assistant message, and whether it ended (a cut-off one has no stats). */
export function lastReply(messages: ChatMessage[]): ChatMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') return messages[i];
  return undefined;
}

/** Builds worth showing on the home screen: running, paused, or finished since you last looked. */
export function jobsToShow(jobs: Jobs, seen: Record<string, number>, now = Date.now()): BuildJob[] {
  return Object.values(jobs)
    .filter(
      (j) =>
        j.state === 'running' ||
        j.state === 'paused' ||
        (j.state !== 'stopped' && (j.endedAt ?? j.updatedAt) > (seen[j.projectId] ?? 0) && now - (j.endedAt ?? j.updatedAt) < JOB_KEEP_MS),
    )
    .sort((a, b) => order(a) - order(b) || b.updatedAt - a.updatedAt);
}
const order = (j: BuildJob) => (j.state === 'running' ? 0 : j.state === 'paused' ? 1 : 2);

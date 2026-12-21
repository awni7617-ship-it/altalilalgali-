// What Claude is doing right now, for a progress bar you can trust: which phase it's in, for
// how long, how many steps it took and what it made. Fed by the same AI events and patches as
// the chat, in both builds, so the Play view and the Studio panel show the same thing.

import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { agentDef, describeTool, type AgentId } from '@shared/agents';
import { isScript } from '@shared/classes';
import { editor, onAIEvent, onAIPatch } from './editor';

export type BuildPhase = 'idle' | 'starting' | 'thinking' | 'writing' | 'building' | 'done' | 'failed' | 'stopped';

export interface BuildProgress {
  phase: BuildPhase;
  startedAt: number;
  /** When Claude first wrote or did something (0 = not yet). */
  firstAt: number;
  /** The latest sign of life. */
  lastAt: number;
  endedAt: number;
  steps: number;
  failed: number;
  /** New instances. */
  made: number;
  /** Scripts written or edited. */
  scripts: number;
  agent: AgentId;
  label: string;
  /** The first message in this view: claude.ai may ask to allow Claude first. */
  firstCall: boolean;
  speed: string;
}

const IDLE: BuildProgress = {
  phase: 'idle',
  startedAt: 0,
  firstAt: 0,
  lastAt: 0,
  endedAt: 0,
  steps: 0,
  failed: 0,
  made: 0,
  scripts: 0,
  agent: 'lead',
  label: '',
  firstCall: false,
  speed: '',
};

export const useBuildProgress = create<BuildProgress>(() => IDLE);
const set = useBuildProgress.setState;
const get = useBuildProgress.getState;

const active = (p: BuildPhase) => p === 'starting' || p === 'thinking' || p === 'writing' || p === 'building';

let wired = false;
/** Start following Claude's events (once; safe to call from every view). */
export function trackBuildProgress() {
  if (wired) return;
  wired = true;
  onAIEvent((ev) => {
    const now = Date.now();
    switch (ev.kind) {
      case 'start': {
        // The clock started when you pressed Send (see markSending).
        const s = get();
        const startedAt = s.phase === 'starting' && now - s.startedAt < 15000 ? s.startedAt : now;
        set({ ...IDLE, phase: 'starting', startedAt, lastAt: now, firstCall: !!ev.firstCall, speed: String(ev.speed ?? '') });
        break;
      }
      case 'thinking':
        if (active(get().phase)) set({ phase: get().phase === 'building' ? 'building' : 'thinking', lastAt: now });
        break;
      case 'text': {
        const s = get();
        if (!active(s.phase)) break;
        set({ firstAt: s.firstAt || now, lastAt: now, phase: s.phase === 'building' ? 'building' : 'writing' });
        break;
      }
      case 'tool_pending':
      case 'tool': {
        const s = get();
        if (!active(s.phase)) break;
        const intent = describeTool(String(ev.name ?? ''), ev.kind === 'tool' ? ev.input : undefined, editor.doc);
        set({ firstAt: s.firstAt || now, lastAt: now, phase: 'building', agent: intent.agent, label: intent.text });
        break;
      }
      case 'tool_result': {
        const s = get();
        if (!active(s.phase)) break;
        set({ lastAt: now, steps: s.steps + 1, failed: s.failed + (ev.ok === false ? 1 : 0) });
        break;
      }
      case 'done': {
        const s = get();
        const text = (ev.message?.parts ?? [])
          .filter((p: { type: string }) => p.type === 'text')
          .map((p: { text: string }) => p.text)
          .join('\n');
        const err = ev.message?.stats?.error;
        const phase: BuildPhase = /_\(stopped\)_/.test(text) || err === 'cancelled' ? 'stopped' : err ? 'failed' : 'done';
        set({ phase, endedAt: now, lastAt: now, firstAt: s.firstAt || now });
        break;
      }
      case 'cleared':
        set(IDLE);
        break;
    }
  });
  onAIPatch((patch) => {
    const s = get();
    if (!active(s.phase)) return;
    let made = 0;
    let scripts = 0;
    for (const c of patch.changes) {
      if (!c.before && c.after) made++;
      const inst = c.after ?? c.before;
      if (inst && isScript(inst.cls) && c.after && (!c.before || c.before.p.Source !== c.after.p.Source)) scripts++;
    }
    set({ made: s.made + made, scripts: s.scripts + scripts, lastAt: Date.now() });
  });
}

/** You pressed Send: show it at once, before the backend has answered. */
export function markSending() {
  if (active(get().phase)) return;
  const now = Date.now();
  set({ ...IDLE, phase: 'starting', startedAt: now, lastAt: now });
}

/** Sending failed before Claude started. */
export function markSendFailed() {
  if (get().phase === 'starting') set(IDLE);
}

/** Seconds since `from`, ticking once a second while `on`. */
export function useElapsed(from: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on, from]);
  return from ? Math.max(0, Math.floor(((on ? now : Date.now()) - from) / 1000)) : 0;
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export interface ProgressView {
  /** The phase as shown: "starting" turns into "thinking" after a moment of silence. */
  phase: BuildPhase;
  title: string;
  detail: string;
  /** Something may be wrong or slow. */
  slow: boolean;
  elapsed: number;
  agent: AgentId;
}

/** Words for the progress bar. Honest: it says what is known, and how long that usually takes. */
export function describeProgress(p: BuildProgress, now = Date.now()): ProgressView {
  const elapsed = p.startedAt ? Math.floor(((p.endedAt || now) - p.startedAt) / 1000) : 0;
  const quiet = Math.floor((now - (p.lastAt || p.startedAt)) / 1000);
  let phase = p.phase;
  if (phase === 'starting' && elapsed >= 3) phase = 'thinking';
  const lead = agentDef('lead').name;
  const counts = [p.steps ? `${p.steps} step${p.steps === 1 ? '' : 's'}` : '', p.made ? `${p.made} new` : '', p.scripts ? `${p.scripts} script${p.scripts === 1 ? '' : 's'}` : '']
    .filter(Boolean)
    .join(' · ');
  const careful = p.speed === 'careful';
  switch (phase) {
    case 'starting':
      return { phase, title: 'Sending your idea to the team…', detail: p.firstCall ? 'If claude.ai asks, choose Allow.' : '', slow: false, elapsed, agent: 'lead' };
    case 'thinking': {
      const slow = elapsed >= 45;
      const detail =
        elapsed >= 120
          ? 'This is taking longer than usual. You can stop and ask for something smaller.'
          : slow
            ? 'Still planning. Big builds can take a couple of minutes.'
            : p.firstCall && elapsed < 12
              ? 'If claude.ai asks, choose Allow. Then Claude plans the build.'
              : careful
                ? 'Careful mode: Claude works step by step and checks as it goes.'
                : 'Claude plans the whole build first, then it pops in piece by piece. Usually 10–40 s.';
      return { phase, title: `${lead} is planning your build`, detail, slow, elapsed, agent: 'lead' };
    }
    case 'writing':
      return { phase, title: `${lead} is getting the team going`, detail: quiet >= 30 ? 'Still working…' : counts || 'The first pieces are on their way.', slow: quiet >= 60, elapsed, agent: 'lead' };
    case 'building': {
      const who = agentDef(p.agent).name;
      const detail = quiet >= 90 ? 'No news for a while. You can stop and try again.' : quiet >= 25 ? `${counts ? `${counts} · ` : ''}still working on the next part…` : counts || 'Starting…';
      return { phase, title: `${who}: ${p.label || 'Building'}`, detail, slow: quiet >= 90, elapsed, agent: p.agent };
    }
    case 'done':
      return { phase, title: `Done in ${clock(elapsed)}`, detail: counts, slow: false, elapsed, agent: 'lead' };
    case 'stopped':
      return { phase, title: 'Stopped', detail: counts ? `${counts} kept` : '', slow: false, elapsed, agent: 'lead' };
    case 'failed':
      return { phase, title: 'Something went wrong', detail: counts, slow: true, elapsed, agent: 'lead' };
    default:
      return { phase, title: '', detail: '', slow: false, elapsed: 0, agent: 'lead' };
  }
}

export const isBuilding = (p: BuildPhase) => active(p);

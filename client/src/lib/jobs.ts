// Your builds, as the home screen shows them: what is building now, what paused, and what
// finished while you were away. The record lives with your games (see shared/jobs); which ones
// you have already looked at is kept in this browser.

import { isSite } from './site';
import { create } from 'zustand';
import { normalizeJobs, type Jobs } from '@shared/jobs';
import { api } from '../api';
import { ls } from './ls';

export const useJobs = create<{ jobs: Jobs; loaded: boolean; seen: Record<string, number> }>(() => ({
  jobs: {},
  loaded: false,
  seen: ls.json<Record<string, number>>('zest.seenJobs', {}),
}));

export async function refreshJobs() {
  try {
    useJobs.setState({ jobs: normalizeJobs(await api.jobs()), loaded: true });
  } catch {
    useJobs.setState({ loaded: true });
  }
}

/** You opened the game (or dismissed its card): its finished build is no longer news. */
export function markJobSeen(projectId: string) {
  const seen = { ...useJobs.getState().seen, [projectId]: Date.now() };
  for (const [id, at] of Object.entries(seen)) if (Date.now() - at > 30 * 86400_000) delete seen[id];
  ls.set('zest.seenJobs', JSON.stringify(seen));
  useJobs.setState({ seen });
}

/** A build finished in the game you're looking at: not news on the home screen later. */
export function watchedFinish(projectId: string) {
  if (document.visibilityState !== 'visible') return;
  // After the record of it is written (its end time is what counts).
  setTimeout(() => markJobSeen(projectId), 1500);
}

/** Why a build paused, for the notices. */
export function pauseWhy(why?: string): string {
  return why === 'restart'
    ? isSite()
      ? 'when the website was updated.'
      : 'when Zest restarted on your computer.'
    : why === 'offline'
      ? 'when your computer went offline.'
    : why === 'switched'
      ? 'when you opened another game.'
      : __ARTIFACT__
        ? 'when the page went to sleep.'
        : 'partway.';
}

/** Put a paused build aside (it won't pick up again), or take a finished one off the home screen. */
export async function dismissJob(projectId: string) {
  const job = useJobs.getState().jobs[projectId];
  markJobSeen(projectId);
  if (job?.state !== 'paused') return;
  if (__ARTIFACT__) {
    const { patchJob } = await import('../local/jobs');
    await patchJob(projectId, { state: 'stopped', why: undefined });
    return;
  }
  const jobs = normalizeJobs(await api.jobs().catch(() => ({})));
  if (jobs[projectId]?.state !== 'paused') return;
  jobs[projectId] = { ...jobs[projectId], state: 'stopped', why: undefined, updatedAt: Date.now() };
  await api.kvPut('jobs', jobs).catch(() => undefined);
  useJobs.setState({ jobs });
}

/** A game to continue building as soon as it opens (from the home screen's Keep building). */
let continueOnOpen = '';
export const setContinueOnOpen = (projectId: string) => (continueOnOpen = projectId);
export function takeContinueOnOpen(projectId: string): boolean {
  const yes = continueOnOpen === projectId;
  continueOnOpen = '';
  return yes;
}

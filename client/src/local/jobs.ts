// The artifact's record of each game's latest build (shared/jobs), kept with your games so a
// build cut off when the page closed can pick up again next time. Writes are queued in order.

import { JOBS_KEY, normalizeJobs, type BuildJob, type Jobs } from '@shared/jobs';
import { useJobs } from '../lib/jobs';
import { kv } from './store';

let cache: Promise<Jobs> | undefined;
let writing: Promise<void> = Promise.resolve();

export function readLocalJobs(): Promise<Jobs> {
  cache ??= kv.get<Jobs>(JOBS_KEY).then(
    (v) => {
      // Nothing runs before this page asks: a build still marked running was cut off when the
      // page closed, and picks up again when its game opens.
      const jobs = normalizeJobs(v);
      let cut = false;
      for (const j of Object.values(jobs)) {
        if (j.state !== 'running') continue;
        j.state = 'paused';
        j.why = 'away';
        cut = true;
      }
      if (cut) writing = writing.then(() => kv.put(JOBS_KEY, jobs)).catch(() => undefined);
      return jobs;
    },
    () => ({}),
  );
  return cache;
}

/** Change a game's build record. `save: false` only updates the page (for frequent step counts). */
export async function patchJob(projectId: string, change: Partial<BuildJob> | null, save = true): Promise<BuildJob | undefined> {
  const jobs = { ...(await readLocalJobs()) };
  if (change === null) delete jobs[projectId];
  else
    jobs[projectId] = {
      ...(jobs[projectId] ?? { projectId, name: 'Game', prompt: '', state: 'running', startedAt: Date.now(), steps: 0 }),
      ...change,
      projectId,
      updatedAt: Date.now(),
    } as BuildJob;
  cache = Promise.resolve(jobs);
  useJobs.setState({ jobs, loaded: true });
  if (save) writing = writing.then(() => kv.put(JOBS_KEY, jobs)).catch(() => undefined);
  return jobs[projectId];
}

/** Wait for the record to be written (before the page may go away). */
export const jobsWritten = () => writing;

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continuation, doneSteps, JOB_KEEP_MS, jobsToShow, normalizeJobs, originalPrompt, shortSummary, type BuildJob } from '../shared/jobs';
import type { ChatMessage } from '../shared/types';

const now = Date.now();
const job = (projectId: string, over: Partial<BuildJob> = {}): BuildJob => ({ projectId, name: 'Game', prompt: 'build', state: 'done', startedAt: now - 5000, updatedAt: now - 1000, endedAt: now - 1000, steps: 3, ...over });
const reply = (parts: ChatMessage['parts']): ChatMessage => ({ id: 'a', role: 'assistant', ts: now, parts });

test('normalizeJobs keeps good records and drops junk and old finished builds', () => {
  const old = now - JOB_KEEP_MS - 60_000;
  const jobs = normalizeJobs({
    a: job('a'),
    old: job('old', { updatedAt: old, endedAt: old }),
    oldPaused: job('oldPaused', { state: 'paused', updatedAt: old, endedAt: undefined }),
    bad: { prompt: 5 },
    odd: { ...job('odd'), state: 'dancing' },
    none: null,
  });
  assert.deepEqual(Object.keys(jobs).sort(), ['a', 'oldPaused']);
  assert.deepEqual(normalizeJobs(null), {});
  assert.deepEqual(normalizeJobs('nope'), {});
});

test('a build that is cut off twice keeps the original request', () => {
  const once = continuation('build a lava obby', ['Building Stage1']);
  assert.equal(once.prompt, 'Keep going: build a lava obby');
  assert.equal(continuation(once.prompt, []).prompt, once.prompt);
  assert.equal(originalPrompt(once.prompt), 'build a lava obby');
  assert.match(once.context, /Don't start over/);
  assert.match(once.context, /Done before the cut:\n- Building Stage1$/);
  assert.match(continuation('x', []).context, /Nothing was changed before the cut\.$/);
  assert.match(continuation('x', Array.from({ length: 50 }, (_, i) => `s${i}`)).context, /…and 10 more$/);
});

test('doneSteps lists only edits that went through', () => {
  const items = (name: string) => ({ items: [{ class: 'Part', name, parent: 'Workspace' }] });
  const steps = doneSteps(
    reply([
      { type: 'text', text: 'On it!' },
      { type: 'tool', id: '1', name: 'create_instances', input: items('Stage1'), result: 'ok', ok: true },
      { type: 'tool', id: '2', name: 'create_instances', input: items('Broken'), result: 'no', ok: false },
      { type: 'tool', id: '3', name: 'create_instances', input: items('CutOff') },
      { type: 'tool', id: '4', name: 'get_game_tree', input: {}, result: 'tree', ok: true },
    ]),
  );
  assert.equal(steps.length, 1);
  assert.match(steps[0], /Stage1/);
  assert.deepEqual(doneSteps(undefined), []);
});

test('shortSummary is one plain line without ideas or notes', () => {
  assert.equal(shortSummary(reply([{ type: 'text', text: 'Built **6 stages**!\n\n_(Paused: x)_\nIDEAS: a | b' }])), 'Built 6 stages !');
  assert.ok(shortSummary(reply([{ type: 'text', text: 'word '.repeat(100) }])).length <= 160);
  assert.equal(shortSummary(undefined), '');
});

test('jobsToShow: running, then paused, then finished ones not seen yet', () => {
  const jobs = {
    done: job('done'),
    seen: job('seen'),
    stopped: job('stopped', { state: 'stopped' }),
    failed: job('failed', { state: 'failed', updatedAt: now - 2000, endedAt: now - 2000 }),
    paused: job('paused', { state: 'paused', endedAt: undefined }),
    running: job('running', { state: 'running', endedAt: undefined }),
  };
  assert.deepEqual(
    jobsToShow(jobs, { seen: now, paused: now, running: now }, now).map((j) => j.projectId),
    ['running', 'paused', 'done', 'failed'],
  );
});

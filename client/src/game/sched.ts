// When things happen: task.wait, task.delay, task.defer and the runtime's own timers.

import { func, optNum } from '@shared/luau/lualib';
import { LuaError, LuaTable, typeName } from '@shared/luau/value';
import { Thread, type VM, Yield } from '@shared/luau/vm';
import type { Owner } from './signal';

interface Job {
  due: number;
  seq: number;
  /** The frame it was asked for in: it runs in a later one. */
  frame: number;
  run: (() => void) | null;
}
export interface Timer {
  cancel: () => void;
}

export class Scheduler {
  /** Seconds of game time. */
  now = 0;
  frame = 0;
  private seq = 0;
  private heap: Job[] = [];
  private later: (() => void)[] = [];
  constructor(readonly vm: VM) {}

  private less(a: Job, b: Job) {
    return a.due < b.due || (a.due === b.due && a.seq < b.seq);
  }
  private push(j: Job) {
    const h = this.heap;
    let i = h.push(j) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }
  private pop(): Job {
    const h = this.heap;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        let m = i;
        if (l < h.length && this.less(h[l], h[m])) m = l;
        if (l + 1 < h.length && this.less(h[l + 1], h[m])) m = l + 1;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }

  after(sec: number, run: () => void): Timer {
    const j: Job = { due: this.now + (sec > 0 ? sec : 0), seq: ++this.seq, frame: this.frame, run };
    this.push(j);
    return { cancel: () => void (j.run = null) };
  }
  /** At the end of what's going on right now. */
  defer(run: () => void) {
    this.later.push(run);
  }
  /** Continue a paused thread, unless its script is gone. */
  resume(th: Thread, args: unknown[]) {
    if ((th.owner as Owner | null)?.dead) return;
    this.vm.run(th, args);
  }

  /** Run everything that's due. */
  step(dt: number) {
    this.now += dt;
    this.frame++;
    const early: Job[] = [];
    while (this.heap.length && this.heap[0].due <= this.now + 1e-9) {
      const j = this.pop();
      if (!j.run) continue;
      if (j.frame >= this.frame) early.push(j);
      else {
        j.run();
        this.drain();
      }
    }
    for (const j of early) this.push(j);
  }
  drain() {
    for (let round = 0; this.later.length; round++) {
      if (round > 80) {
        this.later = [];
        throw new LuaError('Maximum event re-entrancy depth exceeded');
      }
      const l = this.later;
      this.later = [];
      for (const f of l) f();
    }
  }
}

export function installTask(vm: VM, s: Scheduler) {
  const thread = (f: unknown, args: unknown[], fn: string): Thread => {
    if (f instanceof Thread) {
      if (args.length) f.start = f.start ? { fn: f.start.fn, args } : null;
      return f;
    }
    return vm.thread(func(f, 1, fn), args);
  };
  const go = (th: Thread, args: unknown[]) => {
    if (!(th.owner as Owner | null)?.dead) vm.run(th, args);
  };
  const wait = (min: number) => (n?: unknown) => {
    const sec = Math.max(min, optNum(n, 0, 1, 'wait'));
    return new Yield((th) => {
      const from = s.now;
      const t = s.after(sec, () => s.resume(th, min ? [s.now - from, s.now] : [s.now - from]));
      th.cancelWait = t.cancel;
    });
  };
  const spawn = (f: unknown, ...a: unknown[]) => {
    const th = thread(f, a, 'spawn');
    if (f instanceof Thread && f.status === 'dead') throw new LuaError('cannot spawn dead coroutine');
    go(th, a);
    return th;
  };
  const delay = (n: unknown, f: unknown, ...a: unknown[]) => {
    const th = thread(f, a, 'delay');
    const t = s.after(optNum(n, 0, 1, 'delay'), () => go(th, a));
    th.cancelWait = t.cancel;
    return th;
  };
  const defer = (f: unknown, ...a: unknown[]) => {
    const th = thread(f, a, 'defer');
    let on = true;
    th.cancelWait = () => void (on = false);
    s.defer(() => on && go(th, a));
    return th;
  };
  const cancel = (th: unknown) => {
    if (!(th instanceof Thread)) throw new LuaError(`invalid argument #1 to 'cancel' (thread expected, got ${typeName(th)})`);
    vm.cancel(th);
    return [];
  };
  const none = () => [];
  const task = LuaTable.record({ wait: wait(0), spawn, delay, defer, cancel, synchronize: none, desynchronize: none });
  task.frozen = true;
  const g = vm.base;
  g.set('task', task);
  g.set('wait', wait(1 / 30));
  g.set('spawn', (f: unknown) => (defer(f), []));
  g.set('delay', (n: unknown, f: unknown) => (delay(n, f), []));
  g.set('Delay', g.get('delay'));
  g.set('Wait', g.get('wait'));
  g.set('Spawn', g.get('spawn'));
}

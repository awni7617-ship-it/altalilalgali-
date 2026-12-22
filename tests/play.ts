// Plays a place without a screen, for the tests: builds it, runs it and walks the player about.
import { emptyDoc, getService, Tx } from '../shared/doc';
import { ensureServices } from '../shared/rbxlx';
import { BUILTIN_SKILLS } from '../shared/skills/index';
import type { Doc, PropValue } from '../shared/types';
import { CFrame, Vector3 } from '../client/src/game/datatypes';
import { Game, type GameOptions, type Instance, type LogLine, Part } from '../client/src/game/index';

/** [class, name, properties, children] */
export type Node = [string, string, Record<string, PropValue>?, Node[]?];

/** A place with a floor (its top at y = 0), a spawn, and whatever a test adds to each service. */
export function place(tree: Record<string, Node[]>, floor = true): Doc {
  const doc = emptyDoc();
  const tx = new Tx(doc, 'Test');
  ensureServices(doc, (cls, parent) => tx.create(cls, parent, { name: cls }));
  const add = (parent: string, [cls, name, props = {}, kids = []]: Node) => {
    const i = tx.create(cls, parent, { name, props });
    for (const k of kids) add(i.id, k);
  };
  const ws = getService(doc, 'Workspace')!.id;
  if (floor) {
    add(ws, ['Part', 'Baseplate', { Size: [512, 16, 512], Position: [0, -8, 0], Anchored: true }]);
    add(ws, ['SpawnLocation', 'SpawnLocation', { Size: [1, 0.1, 1], Position: [0, 0.05, 0], Anchored: true, Duration: 0 }]);
  }
  for (const [s, list] of Object.entries(tree)) {
    const [svc, folder] = s.split('.');
    let at = getService(doc, svc)?.id ?? tx.create(svc, doc.root, { name: svc }).id;
    if (folder) at = doc.inst[at].children.find((c) => doc.inst[c].cls === folder) ?? tx.create(folder, at, { name: folder }).id;
    for (const n of list) add(at, n);
  }
  return doc;
}
export const script = (name: string, Source: string): Node => ['Script', name, { Source }];
export const local = (name: string, Source: string): Node => ['LocalScript', name, { Source }];

/** The nth example script in one of Zest's guides. */
export function snippet(id: string, n = 1): string {
  const body = BUILTIN_SKILLS.find((s) => s.id === id)?.body ?? '';
  const hit = [...body.matchAll(/```lua\n([\s\S]*?)```/g)][n - 1];
  if (!hit) throw new Error(`no example ${id}#${n}`);
  return hit[1];
}

export function play(doc: Doc, opts: Partial<GameOptions> = {}) {
  const log: LogLine[] = [];
  const g = new Game({ doc, player: { name: 'Sam', displayName: 'Sam', userId: 42 }, ...opts, log: (l) => log.push(l) });
  g.start();
  const t = {
    g,
    log,
    /** What scripts printed. */
    get out() {
      return log.filter((l) => l.kind === 'print').map((l) => l.text);
    },
    /** Warnings and errors. */
    get bad() {
      return log.filter((l) => l.kind !== 'print').map((l) => `${l.scriptName ?? ''}:${l.line ?? ''} ${l.text}`);
    },
    run(sec: number) {
      for (let i = 0; i < Math.round(sec * 60); i++) g.step(1 / 60);
      return t;
    },
    get char() {
      return g.m.local.p.Character as Instance;
    },
    get root() {
      return t.char?.child('HumanoidRootPart') as Part;
    },
    get hum() {
      return t.char?.childOf('Humanoid') as Instance;
    },
    get at(): [number, number, number] {
      const p = t.root.cf.pos;
      return [p.x, p.y, p.z];
    },
    stat: (n: string) => g.m.local.child('leaderstats')?.child(n)?.get('Value') as unknown,
    find(path: string): Instance {
      const [s, ...rest] = path.split('.');
      let i: Instance | undefined = g.service(s);
      for (const n of rest) i = i?.child(n);
      if (!i) throw new Error(`no ${path}`);
      return i;
    },
    part: (path: string) => t.find(path) as Part,
    put(x: number, y: number, z: number) {
      g.guard(() => g.m.world.pivotTo(t.char, CFrame.at(x, y, z)));
      return t;
    },
    /** Walk there with the stick. True when the player arrives. */
    walk(x: number, z: number, max = 10, jumpGaps = false): boolean {
      const [stick, jump] = [g.m.hum.stick, g.m.hum.jump];
      const to = () => new Vector3(x - t.root.cf.x, 0, z - t.root.cf.z);
      g.m.hum.stick = () => (t.root && to().mag > 0.5 ? to().unit() : Vector3.zero);
      if (jumpGaps)
        g.m.hum.jump = () => {
          if (!t.root) return false;
          const d = to().unit().scale(1.2);
          return !g.m.world.space.ray(t.root.cf.pos.add(d), new Vector3(0, -6, 0), (p) => !p.limb);
        };
      let ok = false;
      for (let i = 0; i < max * 60 && !ok; i++) {
        g.step(1 / 60);
        ok = !!t.root && to().mag < 0.6;
      }
      g.m.hum.stick = stick;
      g.m.hum.jump = jump;
      return ok;
    },
    /** Press and let go of a key. */
    key(code: string, sec = 0) {
      g.m.input.key(code, true);
      t.run(sec || 1 / 60);
      g.m.input.key(code, false);
      return t;
    },
    click(i: Instance) {
      for (const w of ['enter', 'down', 'up', 'click', 'leave'] as const) g.m.input.gui(i, w, 0, 0);
      return t;
    },
    /** Run a line of Luau in the game, as a server script. */
    do(src: string) {
      g.create('Script', { Name: 'Do' }, null);
      const s = g.make('Script');
      s.name = 'Do';
      s.x = { source: src };
      g.guard(() => s.setParent(g.service('ServerScriptService')));
      return t;
    },
  };
  return t;
}

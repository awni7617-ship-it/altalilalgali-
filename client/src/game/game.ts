// A running copy of a game: the live objects, the scripts and what happens every frame.
// It never touches the saved place: Play builds everything here from a copy.
//
// One player, one machine: the server's Scripts and the player's LocalScripts share the same
// objects, but each knows which side it's on, and remotes pass copies between them.

import { classProps } from '@shared/classes';
import { installLib, str } from '@shared/luau/lualib';
import { LuaError, LuaFunction, LuaTable, type NativeFn, typeName } from '@shared/luau/value';
import { type Thread, VM, Yield } from '@shared/luau/vm';
import type { Proto } from '@shared/luau/compiler';
import type { Doc, Inst } from '@shared/types';
import { CFrame, enumItem, Font, fromDegrees, installTypes, toEnum, Vector3 } from './datatypes';
import { Instance, inst as wantInst, makeInstance, Part } from './instance';
import { type ClassInfo, classInfo, fromDoc } from './reflect';
import { installTask, Scheduler } from './sched';
import { type Owner, Signal } from './signal';

export interface LogLine {
  kind: 'print' | 'warn' | 'error';
  text: string;
  /** The script it came from (its id in the saved place, when it has one). */
  script?: string;
  scriptName?: string;
  line?: number;
  side?: 'server' | 'client';
}

/** Where the runtime keeps what games save (DataStores). */
export interface Store {
  load(): Record<string, unknown>;
  save(all: Record<string, unknown>): void;
}

export interface GameOptions {
  doc: Doc;
  player: { name: string; displayName: string; userId: number };
  log?: (l: LogLine) => void;
  store?: Store;
  /** The screen the player has. */
  phone?: boolean;
  size?: [number, number];
  /** Game time per frame never goes above this (a slow phone runs slower, not jumpier). */
  random?: () => number;
}

/** A script (or a module) that's running. */
export class Runner implements Owner {
  dead = false;
  constructor(
    readonly script: Instance,
    readonly side: 'server' | 'client',
  ) {}
}

interface Loaded {
  state: 'run' | 'ok' | 'bad';
  value?: unknown;
  wait: Thread[];
}

/** Parts of the runtime that do something every frame (physics, humanoids, tweens …). */
export interface System {
  start?(): void;
  /** Before Heartbeat. */
  step?(dt: number): void;
  /** After the frame's scripts. */
  late?(dt: number): void;
  stop?(): void;
}

export class Game {
  readonly vm: VM;
  readonly sched: Scheduler;
  readonly root: Instance;
  readonly workspace: Instance;
  readonly players: Instance;
  readonly systems: System[] = [];
  readonly tagged = new Map<string, Set<Instance>>();
  private tagSignals = new Map<string, Signal>();
  /** For the view: what changed since it last looked. null: everything. */
  readonly touched = new Map<Instance, Set<string> | null>();
  /** Things that came, went or moved to another parent. */
  readonly shuffled = new Set<Instance>();
  /** Parts that only moved. */
  readonly slid = new Set<Part>();
  /** Things other files keep per game (gui.ts, players.ts …). */
  readonly m: Modules = {} as Modules;
  private protos = new Map<string, Proto>();
  private warned = new Set<string>();
  private services = new Map<string, Instance>();
  private loading = false;
  running = false;
  over = false;
  frames = 0;
  /** Height of the bar at the top of the screen that "screen" positions start under. */
  inset = 58;
  readonly startedAt = Date.now();
  readonly closers: unknown[] = [];
  /** To do when the game has stopped (write the saves). */
  readonly last: (() => void)[] = [];

  constructor(readonly opts: GameOptions) {
    this.vm = new VM({ timeLimit: 2500, onError: (th, e) => this.failed(th, e) });
    this.sched = new Scheduler(this.vm);
    installLib(this.vm, { print: (kind, text) => this.say(kind, text), random: opts.random, clock: () => this.clock(), time: () => this.startedAt / 1000 + this.clock() });
    installTypes(this.vm);
    installTask(this.vm, this.sched);
    this.root = makeInstance(this, 'DataModel', 'game');
    this.root.name = 'Game';
    this.root.zone = this.root;
    this.workspace = this.service('Workspace');
    this.players = this.service('Players');
    this.globals();
    for (const make of MODULES) make(this);
    this.load(opts.doc);
  }

  /** os.clock and tick: game time, moving on a little while a script is working. */
  private frameAt = 0;
  private ticked = 0;
  clock(): number {
    const busy = this.frameAt ? Math.min(5, (performance.now() - this.frameAt) / 1000) : 0;
    return (this.ticked = Math.max(this.ticked, this.sched.now + busy));
  }

  // ---- objects -------------------------------------------------------------------------------

  make(cls: string, id?: string): Instance {
    return makeInstance(this, cls, id);
  }
  /** Create something with properties, and put it somewhere. */
  create(cls: string, props: Record<string, unknown>, parent?: Instance | null, name?: string): Instance {
    const i = this.make(cls);
    if (name) i.name = name;
    for (const [k, v] of Object.entries(props)) i.set(k, v);
    if (parent) i.setParent(parent);
    return i;
  }
  isService = (name: string) => !!classInfo(name)?.service;
  service(name: string): Instance {
    let s = this.services.get(name);
    if (!s) {
      const c = classInfo(name);
      if (!c?.service) throw new LuaError(`'${name}' is not a valid Service name`);
      s = this.make(name);
      this.services.set(name, s);
      s.setParent(this.root);
    }
    return s;
  }

  /** Bring in the saved place. */
  private load(doc: Doc) {
    this.loading = true;
    const byId = new Map<string, Instance>();
    const refs: (() => void)[] = [];
    const fill = (i: Inst, n: Instance) => {
      byId.set(i.id, n);
      this.fill(i, n, refs, byId);
      for (const c of i.children) {
        const ci = doc.inst[c];
        if (!ci || ci.cls === 'Camera') continue;
        let cn: Instance;
        if (ci.cls === 'StarterPlayerScripts' || ci.cls === 'StarterCharacterScripts') {
          cn = n.childOf(ci.cls) ?? this.make(ci.cls, ci.id);
        } else if (!classInfo(ci.cls)) continue;
        else cn = this.make(ci.cls, ci.id);
        cn.name = ci.name;
        fill(ci, cn);
        if (!cn.parent) cn.setParent(n);
      }
    };
    for (const id of doc.inst[doc.root].children) {
      const s = doc.inst[id];
      if (s && classInfo(s.cls)?.service) fill(s, this.service(s.cls));
    }
    const sp = this.service('StarterPlayer');
    for (const c of ['StarterPlayerScripts', 'StarterCharacterScripts']) if (!sp.childOf(c)) this.create(c, {}, sp);
    for (const c of ['Lighting', 'ReplicatedFirst', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPack', 'Teams', 'SoundService']) this.service(c);
    for (const f of refs) f();
    this.loading = false;
  }
  private fill(i: Inst, n: Instance, refs: (() => void)[], byId: Map<string, Instance>) {
    const p = i.p;
    if ('Source' in p) n.x = { source: String(p.Source ?? '') };
    if (n instanceof Part) {
      const pos = (p.Position as number[]) ?? [0, 0, 0];
      n.cf = fromDegrees((p.Orientation as number[]) ?? [0, 0, 0]).withPos(pos[0], pos[1], pos[2]);
      const s = (p.Size as number[]) ?? [4, 1.2, 2];
      n.size = new Vector3(s[0], s[1], s[2]);
    } else if (n.isA('Attachment')) {
      const pos = (p.Position as number[]) ?? [0, 0, 0];
      n.p.CFrame = fromDegrees((p.Orientation as number[]) ?? [0, 0, 0]).withPos(pos[0], pos[1], pos[2]);
    }
    for (const d of classProps(i.cls)) {
      if (d.type === 'source' || d.type === 'position' || d.type === 'orientation') continue;
      const v = p[d.name] ?? d.def;
      if (d.name === 'FontWeight') continue;
      if (d.name === 'Font') {
        n.p.FontFace = Font.named(String(v), String(p.FontWeight ?? 'Regular'));
        continue;
      }
      const pr = n.cls.prop(d.name);
      if (!pr || (n instanceof Part && d.name === 'Size')) continue;
      if (pr.type === 'r') {
        refs.push(() => {
          const t = typeof v === 'string' ? byId.get(v) : undefined;
          if (t) n.write(pr, t);
        });
        continue;
      }
      const val = fromDoc(pr.type, v, () => undefined);
      if (val === undefined) continue;
      if (pr.set) pr.set(n, val);
      else n.p[d.name] = val;
    }
    // Zest saves every SurfaceGui this way (see shared/rbxlx.ts).
    if (i.cls === 'SurfaceGui') n.p.SizingMode = enumItem('SurfaceGuiSizingMode', 'PixelsPerStud');
    // Imported places keep what Zest has no editor for as Roblox wrote it.
    if (typeof p.__extra === 'string')
      for (const [, , key, text] of p.__extra.matchAll(/<(bool|token|int|float|double|string) name="(\w+)">([^<]*)<\/\1>/g)) {
        const pr = n.cls.prop(key);
        if (!pr || pr.type === 'r') continue;
        try {
          const v = pr.type === 'b' ? text === 'true' : pr.type === 'n' ? Number(text) : pr.type === 's' ? text : pr.type[0] === 'e' ? toEnum(pr.type.slice(1), Number(text), key) : undefined;
          if (v === undefined || Number.isNaN(v)) continue;
          if (pr.set) pr.set(n, v);
          else n.p[key] = v;
        } catch {
          /* newer than this list of Roblox's enums */
        }
      }
  }

  // ---- hooks from the objects ---------------------------------------------------------------

  entered(i: Instance, zone: Instance) {
    this.shuffled.add(i);
    if (i.tags) for (const t of i.tags) this.tagIn(i, t);
    for (const h of i.cls.hooks) h.enter?.(i, zone);
  }
  left(i: Instance, zone: Instance) {
    this.shuffled.add(i);
    if (i.tags) for (const t of i.tags) this.tagOut(i, t);
    for (const h of i.cls.hooks) h.leave?.(i, zone);
  }
  moved(i: Instance, _old: Instance | null) {
    for (const h of i.cls.hooks) h.move?.(i);
    for (const d of [...i.below()]) for (const h of d.cls.hooks) h.move?.(d);
  }
  ended(i: Instance) {
    for (const h of i.cls.hooks) h.end?.(i);
  }
  copied(from: Instance, to: Instance) {
    if (from.isA('LuaSourceContainer')) to.x = { source: from.x?.source ?? '' };
  }
  dirty(i: Instance, name: string) {
    if (!i.zone) return;
    if (i.cls.screen) this.m.gui?.touch(i, name);
    const s = this.touched.get(i);
    if (s === null) return;
    if (s) s.add(name);
    else this.touched.set(i, new Set([name]));
  }
  restructured(i: Instance, old: Instance | null) {
    if (i.zone || old?.zone) this.shuffled.add(i);
  }

  // ---- tags ----------------------------------------------------------------------------------

  tag(i: Instance, t: string, on: boolean) {
    if (on === !!i.tags?.has(t)) return;
    if (on) {
      (i.tags ??= new Set()).add(t);
      if (i.zone) this.tagIn(i, t);
    } else {
      i.tags!.delete(t);
      if (i.zone) this.tagOut(i, t);
    }
  }
  private tagIn(i: Instance, t: string) {
    let s = this.tagged.get(t);
    if (!s) this.tagged.set(t, (s = new Set()));
    s.add(i);
    this.tagSignals.get(`+${t}`)?.fire(i);
  }
  private tagOut(i: Instance, t: string) {
    this.tagged.get(t)?.delete(i);
    this.tagSignals.get(`-${t}`)?.fire(i);
  }
  tagSignal(key: string): Signal {
    let s = this.tagSignals.get(key);
    if (!s) this.tagSignals.set(key, (s = new Signal(this.vm, key)));
    return s;
  }

  // ---- scripts ---------------------------------------------------------------------------------

  get side(): 'server' | 'client' {
    return (this.vm.current?.owner as Owner | null)?.side ?? 'server';
  }
  /** Folders only the server can see. */
  secret(i: Instance): boolean {
    const n = i.cls.name;
    return (n === 'ServerStorage' || n === 'ServerScriptService') && !!this.vm.current && this.side === 'client';
  }

  /** Which side a script runs on where it is now, or null when it doesn't run there. */
  private placeOf(s: Instance): 'server' | 'client' | null {
    const zone = s.zone?.cls.name;
    if (!zone) return null;
    const ctx = s.isA('LocalScript') ? 'Local' : (s.get('RunContext') as { name: string }).name;
    if (ctx === 'Client') return zone === 'ServerStorage' || zone === 'ServerScriptService' ? null : 'client';
    if (ctx === 'Local') {
      if (zone === 'Players' || zone === 'ReplicatedFirst') return 'client';
      const ch = this.m.local?.get('Character') as Instance | undefined;
      return ch && s.isUnder(ch) ? 'client' : null;
    }
    if (zone === 'Workspace' || zone === 'ServerScriptService' || zone === 'Players') return 'server';
    return ctx === 'Server' && zone !== 'ServerStorage' && zone !== 'StarterGui' && zone !== 'StarterPack' && zone !== 'StarterPlayer' ? 'server' : null;
  }
  /** Start a script if it should be running (once), a moment later like Roblox does. */
  wake(s: Instance) {
    if (!this.running || s.x?.runner || s.destroyed) return;
    this.sched.defer(() => {
      if (s.x?.runner || s.destroyed || !s.get('Enabled')) return;
      const side = this.placeOf(s);
      if (!side) return;
      (s.x ??= { source: '' }).runner = new Runner(s, side);
      const fn = this.compile(s);
      if (fn) this.vm.run(this.vm.thread(fn, [], s.x.runner));
    });
  }
  halt(s: Instance) {
    const r = s.x?.runner as Runner | undefined;
    if (r) r.dead = true;
    if (s.x) s.x.runner = undefined;
  }
  private compile(s: Instance): LuaFunction | null {
    const src = (s.x?.source as string) ?? '';
    const chunk = s.fullName();
    const key = `${chunk}\0${src}`;
    let proto = this.protos.get(key);
    try {
      if (!proto) this.protos.set(key, (proto = this.vm.compile(src, chunk)));
    } catch (e) {
      const m = /:(\d+): /.exec((e as Error).message);
      this.write({ kind: 'error', text: (e as Error).message, script: s.id, scriptName: s.name, line: m ? Number(m[1]) : undefined });
      return null;
    }
    return new LuaFunction(proto, [], { globals: new Map<string, unknown>([['script', s]]), base: this.vm.base });
  }

  private require: NativeFn = (m: unknown) => {
    if (typeof m === 'number') throw new LuaError(`require(${m}): modules from the Roblox library don't load in Zest's Play (they do in Roblox)`);
    if (!(m instanceof Instance) || !m.isA('ModuleScript')) throw new LuaError(`Attempted to call require with invalid argument(s)${m === undefined ? ' (the module is nil)' : ` (got ${typeName(m)})`}`);
    const side = this.side;
    const all = ((m.x ??= { source: '' }).mods ??= {}) as Record<string, Loaded>;
    let e = all[side];
    if (!e) {
      const mine: Loaded = { state: 'run', wait: [] };
      all[side] = e = mine;
      const done = (ok: boolean, value?: unknown) => {
        mine.state = ok ? 'ok' : 'bad';
        mine.value = value;
        for (const th of mine.wait) this.sched.resume(th, ok ? [value] : [undefined]);
      };
      const fn = this.compile(m);
      if (!fn) done(false);
      else {
        const th = this.vm.thread(fn, [], new Runner(m, side));
        th.onDone = (ok, vals) => {
          if (ok && (vals.length !== 1 || vals[0] === undefined)) {
            this.write({ kind: 'error', text: `${m.fullName()}: Module code did not return exactly one value`, script: m.id, scriptName: m.name });
            done(false);
          } else done(ok, vals[0]);
        };
        this.vm.run(th);
      }
    }
    if (e.state === 'ok') return [e.value];
    if (e.state === 'bad') throw new LuaError('Requested module experienced an error while loading');
    const waiting = e;
    return new Yield((th) => void waiting.wait.push(th));
  };

  // ---- messages --------------------------------------------------------------------------------

  whereNow(): Partial<LogLine> {
    const th = this.vm.current;
    if (!th) return {};
    const w = this.vm.where(th, 1);
    const r = th.owner as Runner | null;
    return { script: r?.script?.id, scriptName: r?.script?.name, side: r?.side, line: w?.line };
  }
  private write(l: LogLine) {
    if (!this.over) this.opts.log?.(l);
  }
  say(kind: 'print' | 'warn', text: string) {
    this.write({ kind, text, ...this.whereNow() });
  }
  warn(text: string, from: Partial<LogLine> = this.whereNow()) {
    this.write({ kind: 'warn', text, ...from });
  }
  /** Say something once per game. */
  hint(key: string, text: string) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warn(text);
  }
  private failed(th: Thread, e: LuaError) {
    const r = th.owner as Runner | null;
    const text = typeof e.value === 'string' ? e.value : this.describe(e.value);
    const m = /^(.*?):(\d+): /.exec(text);
    // The line may be in a module this script uses: point at that one.
    let at = r?.script;
    if (m && at && m[1] !== at.fullName()) {
      const hit = this.byPath(m[1]);
      if (hit) at = hit;
    }
    this.write({ kind: 'error', text, script: at?.id, scriptName: at?.name, side: r?.side, line: m ? Number(m[2]) : undefined });
    if (e.cause) console.error('Zest Play:', e.cause);
  }
  private describe(v: unknown) {
    try {
      return this.vm.tostring(v);
    } catch {
      return typeName(v);
    }
  }
  private byPath(path: string): Instance | undefined {
    let i: Instance | undefined = this.root;
    for (const n of path.split('.')) i = i?.child(n);
    return i?.isA('LuaSourceContainer') ? i : undefined;
  }
  /** A real Roblox method that Play doesn't do: say so once and carry on. */
  missing(cls: ClassInfo, name: string): NativeFn {
    return () => {
      this.hint(`m:${cls.name}.${name}`, `${cls.name}:${name}() works in Roblox but does nothing in Zest's Play yet.`);
      return undefined;
    };
  }

  /** Functions scripts can set on an object: remote.OnServerInvoke = function … */
  callback(i: Instance, key: string, v: unknown): boolean {
    const names = CALLBACKS[i.cls.name];
    if (!names?.includes(key)) return false;
    ((i.x ??= {}).calls ??= {})[key] = v === undefined ? undefined : { fn: v, owner: this.vm.current?.owner ?? null };
    i.x.onCall?.();
    return true;
  }
  listening(i: Instance, name: string): ((s: Signal) => void) | undefined {
    if (name !== 'OnServerEvent' && name !== 'OnClientEvent') return undefined;
    return (s) => this.m.remotes?.heard(i, s, name);
  }

  // ---- running ---------------------------------------------------------------------------------

  start() {
    this.running = true;
    for (const s of this.systems) s.start?.();
    this.guard(() => {
      // Server scripts first, then the player joins.
      for (const i of [...this.root.below()]) if (i.isA('BaseScript')) this.wake(i);
      this.sched.drain();
    });
  }
  /** What an event from the outside does (a key, a click, a tap) also runs scripts. */
  guard(f: () => void) {
    if (this.over) return;
    try {
      f();
      this.sched.drain();
    } catch (e) {
      if (e instanceof LuaError) this.write({ kind: 'error', text: String(e.value) });
      else {
        console.error('Zest Play:', e);
        this.write({ kind: 'error', text: `Play had a problem: ${(e as Error).message}` });
      }
    }
  }
  step(dt: number) {
    if (this.over || !this.running) return;
    this.frames++;
    this.frameAt = performance.now();
    const run = this.m.run;
    this.guard(() => run.before(dt));
    for (const s of this.systems) if (s.step) this.guard(() => s.step!(dt));
    this.guard(() => {
      this.sched.step(dt);
      run.heartbeat(dt);
    });
    for (const s of this.systems) if (s.late) this.guard(() => s.late!(dt));
  }
  stop() {
    if (this.over) return;
    for (const c of this.closers) this.guard(() => this.vm.run(this.vm.thread(c, [], null)));
    for (const s of this.systems) s.stop?.();
    // Scripts that are saving get a few seconds (of game time) to finish.
    for (let i = 0; i < 40; i++) this.guard(() => this.sched.step(0.1));
    for (const f of this.last) f();
    this.over = true;
    this.running = false;
    this.vm.stopped = true;
  }
  /** Don't write anything more to the player's saves. */
  forget() {
    this.opts.store = undefined;
  }
  kicked = '';
  kick(message: string) {
    this.kicked = message || 'You were removed from the game.';
  }

  private globals() {
    const g = this.vm.base;
    g.set('game', this.root);
    g.set('Game', this.root);
    g.set('workspace', this.workspace);
    g.set('Workspace', this.workspace);
    g.set('require', this.require);
    g.set('time', () => this.sched.now);
    g.set('elapsedTime', () => this.sched.now);
    g.set('ElapsedTime', () => this.sched.now);
    g.set('tick', () => this.startedAt / 1000 + this.clock());
    g.set('version', () => '0.0.0.0');
    g.set('settings', () => this.make('UserSettings'));
    g.set('UserSettings', () => this.make('UserSettings'));
    const make = (cls: unknown, parent?: unknown) => {
      const name = str(cls, 1, 'new');
      const c = classInfo(name);
      if (!c || !c.creatable) throw new LuaError(`Unable to create an Instance of type "${name}"`);
      const i = this.make(name);
      if (parent !== undefined) i.setParent(wantInst(parent, 2, 'Instance.new'));
      return i;
    };
    const lib = LuaTable.record({
      new: make,
      fromExisting: (i: unknown) => {
        const from = wantInst(i, 1, 'fromExisting');
        const kids = from.children;
        from.children = [];
        const c = from.clone();
        from.children = kids;
        return c;
      },
    });
    lib.frozen = true;
    g.set('Instance', lib);
  }
}

const CALLBACKS: Record<string, string[]> = {
  RemoteFunction: ['OnServerInvoke', 'OnClientInvoke'],
  BindableFunction: ['OnInvoke'],
  MarketplaceService: ['ProcessReceipt'],
  TextChatService: ['OnIncomingMessage', 'OnBubbleAdded', 'OnChatWindowAdded'],
  TextChannel: ['OnIncomingMessage', 'ShouldDeliverCallback'],
  ProximityPromptService: [],
};

/** Filled in by the files that add each part (they register with addModule). */
export interface Modules {
  local: Instance;
  remotes: { heard: (i: Instance, s: Signal, name: string) => void };
  run: { before: (dt: number) => void; heartbeat: (dt: number) => void };
}
const MODULES: ((g: Game) => void)[] = [];
export const addModule = (f: (g: Game) => void) => void MODULES.push(f);
void CFrame;
void enumItem;

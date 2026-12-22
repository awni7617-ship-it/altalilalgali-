// Live game objects. An Instance keeps what scripts set (native Luau values), its place in the
// tree and its events. How special classes behave is added in parts.ts, humanoid.ts, gui.ts ….

import { num, optNum, str } from '@shared/luau/lualib';
import { Host, LuaError, LuaTable, typeName } from '@shared/luau/value';
import { truthy, Yield, type Thread } from '@shared/luau/vm';
import { newId } from '@shared/doc';
import { CFrame, Vector3 } from './datatypes';
import type { Game } from './game';
import { check, type ClassInfo, classInfo, events, methods, type Prop, prop, setInstanceTest } from './reflect';
import { type Owner, Signal } from './signal';

export const same = (a: unknown, b: unknown) => a === b || (a instanceof Host && b instanceof Host && !!a.luaEq?.(b));

interface Waiter {
  name: string;
  done: (child: Instance | undefined) => void;
}

export class Instance extends Host {
  name: string;
  parent: Instance | null = null;
  children: Instance[] = [];
  /** Property values that differ from the class's defaults. */
  p: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  sigs: Map<string, Signal> | null = null;
  attrs: Map<string, unknown> | null = null;
  tags: Set<string> | null = null;
  /** The service it's in (Workspace, Players …), or null while it's nowhere. */
  zone: Instance | null = null;
  destroyed = false;
  waiters: Waiter[] | null = null;
  /** For the runtime: what a class needs to remember (a Humanoid's state, a Sound's player …). */
  x: any = undefined;

  constructor(
    readonly g: Game,
    readonly cls: ClassInfo,
    readonly id: string = newId(),
  ) {
    super();
    this.name = cls.name;
  }
  get luaType() {
    return 'Instance';
  }
  toString() {
    return this.name;
  }
  isA(cls: string) {
    return this.cls.is.has(cls);
  }

  // ---- properties ----------------------------------------------------------------------------

  /** A property's value (native), by name. */
  get(name: string): any {
    const p = this.cls.prop(name);
    if (!p) throw new Error(`${this.cls.name}.${name}?`);
    return this.read(p);
  }
  read(p: Prop): unknown {
    if (p.get) return p.get(this);
    const v = this.p[p.name];
    return v === undefined ? p.def : v === null ? undefined : v;
  }
  /** Set a property from the runtime, with the same effects as a script setting it. */
  set(name: string, v: unknown) {
    const p = this.cls.prop(name);
    if (!p) throw new Error(`${this.cls.name}.${name}?`);
    this.write(p, v);
  }
  write(p: Prop, v: unknown) {
    if (p.set) {
      if (p.set(this, v) === false) return;
    } else {
      const old = this.read(p);
      if (same(old, v)) return;
      this.p[p.name] = v === undefined ? null : v;
      p.after?.(this, v, old);
    }
    this.g.dirty(this, p.name);
    this.changed(p.name);
  }
  changed(name: string) {
    const s = this.sigs;
    if (!s) return;
    const c = s.get('Changed');
    if (c?.heard) {
      if (this.cls.is.has('ValueBase')) {
        if (name === 'Value') c.fire(this.get('Value'));
      } else c.fire(name);
    }
    s.get(`~${name}`)?.fire();
  }

  // ---- events --------------------------------------------------------------------------------

  signal(name: string): Signal {
    const s = (this.sigs ??= new Map());
    let x = s.get(name);
    if (!x) {
      x = new Signal(this.g.vm, name, this.g.listening(this, name));
      s.set(name, x);
    }
    return x;
  }
  fire(name: string, ...args: unknown[]) {
    this.sigs?.get(name)?.fire(...args);
  }
  hears(name: string) {
    return !!this.sigs?.get(name)?.heard;
  }

  // ---- the tree --------------------------------------------------------------------------------

  fullName(): string {
    const out: string[] = [];
    for (let i: Instance | null = this; i && i !== this.g.root; i = i.parent) out.unshift(i.name);
    return out.join('.') || this.name;
  }
  /** Everything below, parents first. */
  *below(): Generator<Instance> {
    for (const c of this.children) {
      yield c;
      if (c.children.length) yield* c.below();
    }
  }
  isUnder(other: Instance): boolean {
    for (let i = this.parent; i; i = i.parent) if (i === other) return true;
    return false;
  }
  child(name: string): Instance | undefined {
    for (const c of this.children) if (c.name === name) return c;
    return undefined;
  }
  childOf(cls: string): Instance | undefined {
    for (const c of this.children) if (c.cls.is.has(cls)) return c;
    return undefined;
  }
  /** Children the running script may see: LocalScripts can't look into the server's own folders. */
  seen(): Instance[] {
    if (this.g.secret(this)) return [];
    return this.children;
  }

  setParent(p: Instance | null) {
    const old = this.parent;
    if (p === old) return;
    if (this.destroyed) throw new LuaError(`The Parent property of ${this.name} is locked, current parent: NULL, new parent ${p?.name ?? 'NULL'}`);
    if (this.cls.service && old) throw new LuaError(`The Parent property of ${this.name} is locked, current parent: ${old.name}, new parent ${p?.name ?? 'NULL'}`);
    if (p === this) throw new LuaError(`Attempt to set ${this.fullName()} as its own parent`);
    if (p?.isUnder(this)) throw new LuaError(`Attempt to set parent of ${this.fullName()} to ${p.fullName()} would result in circular reference`);
    const g = this.g;
    if (old) {
      for (let a: Instance | null = old; a; a = a.parent) {
        const s = a.sigs?.get('DescendantRemoving');
        if (s?.heard) {
          s.fire(this);
          for (const d of [...this.below()]) s.fire(d);
        }
      }
      const i = old.children.indexOf(this);
      if (i >= 0) old.children.splice(i, 1);
    }
    this.parent = p;
    if (p) p.children.push(this);
    const zone = p ? (p === g.root ? this : p.zone) : null;
    const was = this.zone;
    if (zone !== was) this.rezone(zone);
    else if (zone) g.moved(this, old);
    g.restructured(this, old);
    old?.fire('ChildRemoved', this);
    if (p) {
      p.met(this);
      p.fire('ChildAdded', this);
      for (let a: Instance | null = p; a; a = a.parent) {
        const s = a.sigs?.get('DescendantAdded');
        if (s?.heard) {
          s.fire(this);
          for (const d of [...this.below()]) s.fire(d);
        }
      }
    }
    if (this.sigs || this.children.length) this.ancestry(this, p);
    this.changed('Parent');
  }
  private ancestry(who: Instance, p: Instance | null) {
    this.sigs?.get('AncestryChanged')?.fire(who, p ?? undefined);
    for (const c of this.children) c.ancestry(who, p);
  }
  private rezone(zone: Instance | null) {
    const was = this.zone;
    if (was) this.g.left(this, was);
    this.zone = zone;
    if (zone) this.g.entered(this, zone);
    for (const c of [...this.children]) c.rezone(zone);
  }
  /** Someone may be waiting for a child with this name. */
  met(c: Instance) {
    if (!this.waiters) return;
    for (const w of [...this.waiters]) {
      if (w.name !== c.name) continue;
      this.waiters = this.waiters?.filter((x) => x !== w) ?? null;
      w.done(c);
    }
  }

  destroy() {
    if (this.destroyed) return;
    if (this.cls.service) throw new LuaError(`Cannot destroy the ${this.name} service`);
    this.fire('Destroying');
    if (this.destroyed) return;
    if (this.parent) this.setParent(null);
    this.end();
  }
  private end() {
    this.destroyed = true;
    for (const c of [...this.children]) {
      c.fire('Destroying');
      c.parent = null;
      c.end();
    }
    this.children = [];
    this.g.ended(this);
    if (this.sigs) for (const s of this.sigs.values()) s.clear();
  }

  clone(): Instance | undefined {
    if (this.get('Archivable') === false) return undefined;
    const map = new Map<Instance, Instance>();
    const copy = this.copy(map);
    // Things that pointed at a copied object point at the copy.
    for (const c of map.values()) for (const k in c.p) if (c.p[k] instanceof Instance) c.p[k] = map.get(c.p[k]) ?? c.p[k];
    return copy;
  }
  protected copy(map: Map<Instance, Instance>): Instance {
    const n = this.g.make(this.cls.name);
    map.set(this, n);
    n.name = this.name;
    for (const k in this.p) n.p[k] = this.p[k];
    if (this.attrs) n.attrs = new Map(this.attrs);
    if (this.tags) n.tags = new Set(this.tags);
    this.g.copied(this, n);
    for (const c of this.children) {
      if (c.p.Archivable === false) continue;
      const cc = c.copy(map);
      cc.parent = n;
      n.children.push(cc);
    }
    return n;
  }

  // ---- what scripts do -----------------------------------------------------------------------

  luaIndex(key: unknown): unknown {
    if (typeof key === 'string') {
      const m = this.cls.members.get(key);
      if (m) {
        if (m.k === 'p') return this.read(m.p);
        if (m.k === 'm') return m.fn ?? this.g.missing(this.cls, m.name);
        return this.signal(key);
      }
      for (const c of this.seen()) if (c.name === key) return c;
      if (this === this.g.root && this.g.isService(key)) return this.g.service(key); // game.Debris
    }
    throw new LuaError(`${String(key)} is not a valid member of ${this.cls.name} "${this.fullName()}"`);
  }
  luaNewIndex(key: unknown, v: unknown): void {
    const m = this.cls.members.get(key as string);
    if (m?.k === 'p') {
      if (m.p.readOnly) throw new LuaError(`Unable to assign property ${m.p.name}. Property is read only`);
      this.write(m.p, check(m.p, v));
      return;
    }
    if (this.g.callback(this, key as string, v)) return;
    throw new LuaError(m ? `${String(key)} is not a valid member of ${this.cls.name} "${this.fullName()}" (it can't be set)` : `${String(key)} is not a valid member of ${this.cls.name} "${this.fullName()}"`);
  }
}
setInstanceTest((v) => v instanceof Instance);

export function inst(v: unknown, i: number, fn: string): Instance {
  if (v instanceof Instance) return v;
  throw new LuaError(v === undefined ? `Argument ${i} missing or nil` : `Unable to cast ${typeName(v)} to Object (argument #${i} of ${fn})`);
}
export const optInst = (v: unknown, i: number, fn: string) => (v === undefined ? undefined : inst(v, i, fn));
const list = (a: Iterable<unknown>) => LuaTable.from([...a]);

// ---- every class ---------------------------------------------------------------------------------

prop('Object', 'ClassName', { get: (i) => i.cls.name });
prop('Object', 'className', { get: (i) => i.cls.name });
events('Object', 'Changed');
methods('Object', {
  IsA: (me, c) => me.cls.is.has(str(c, 1, 'IsA')),
  isA: (me, c) => me.cls.is.has(str(c, 1, 'isA')),
  GetPropertyChangedSignal: (me, n) => {
    const name = str(n, 1, 'GetPropertyChangedSignal');
    if (!me.cls.prop(name)) throw new LuaError(`${name} is not a valid property name.`);
    return me.signal(`~${name}`);
  },
});

prop('Instance', 'Name', {
  get: (i) => i.name,
  set: (i, v: string) => {
    if (i.name === v) return false;
    i.name = v;
    i.parent?.met(i);
  },
});
prop('Instance', 'Parent', {
  get: (i) => i.parent ?? undefined,
  set: (i, v) => {
    i.setParent(v ?? null);
    return false; // it says so itself
  },
});
prop('Instance', 'RobloxLocked', { set: () => false });

function attrName(v: unknown, fn: string): string {
  const n = str(v, 1, fn);
  if (!/^[\w./ -]{1,100}$/.test(n) || n.startsWith('RBX')) throw new LuaError(`Attribute name "${n}" is invalid`);
  return n;
}
const ATTR_TYPES = new Set(['string', 'boolean', 'number', 'UDim', 'UDim2', 'BrickColor', 'Color3', 'Vector2', 'Vector3', 'CFrame', 'NumberSequence', 'ColorSequence', 'NumberRange', 'Rect', 'Font', 'EnumItem']);

function findBy(me: Instance, test: (c: Instance) => boolean, deep: boolean): Instance | undefined {
  const kids = me.seen();
  if (!deep) return kids.find(test);
  // Roblox looks through the nearer ones first.
  const row = [...kids];
  for (let k = 0; k < row.length; k++) {
    if (test(row[k])) return row[k];
    row.push(...row[k].children);
  }
  return undefined;
}

methods('Instance', {
  FindFirstChild: (me, n, deep) => {
    const name = str(n, 1, 'FindFirstChild');
    return findBy(me, (c) => c.name === name, truthy(deep));
  },
  FindFirstDescendant: (me, n) => findBy(me, (c) => c.name === str(n, 1, 'FindFirstDescendant'), true),
  FindFirstChildOfClass: (me, n) => findBy(me, (c) => c.cls.name === str(n, 1, 'FindFirstChildOfClass'), false),
  FindFirstChildWhichIsA: (me, n, deep) => findBy(me, (c) => c.cls.is.has(str(n, 1, 'FindFirstChildWhichIsA')), truthy(deep)),
  FindFirstAncestor: (me, n) => up(me, (a) => a.name === str(n, 1, 'FindFirstAncestor')),
  FindFirstAncestorOfClass: (me, n) => up(me, (a) => a.cls.name === str(n, 1, 'FindFirstAncestorOfClass')),
  FindFirstAncestorWhichIsA: (me, n) => up(me, (a) => a.cls.is.has(str(n, 1, 'FindFirstAncestorWhichIsA'))),
  WaitForChild: (me, n, time) => {
    const name = str(n, 1, 'WaitForChild');
    const now = me.seen().find((c) => c.name === name);
    if (now) return now;
    const limit = time === undefined ? undefined : num(time, 2, 'WaitForChild');
    const g = me.g;
    return new Yield((th: Thread) => {
      const from = g.whereNow();
      let over = false;
      const done = (c: Instance | undefined) => {
        if (over) return;
        over = true;
        timer.cancel();
        me.waiters = me.waiters?.filter((x) => x !== w) ?? null;
        if (!(th.owner as Owner | null)?.dead) g.sched.resume(th, [c]);
      };
      const w: Waiter = { name, done };
      // A child of a hidden folder never arrives.
      if (!g.secret(me)) (me.waiters ??= []).push(w);
      const timer = g.sched.after(limit ?? 5, () => {
        if (limit !== undefined) done(undefined);
        else g.warn(`Infinite yield possible on '${me.fullName()}:WaitForChild("${name}")'${g.secret(me) ? ` (LocalScripts can't see inside ${me.name})` : ''}`, from);
      });
      th.cancelWait = () => {
        over = true;
        timer.cancel();
        me.waiters = me.waiters?.filter((x) => x !== w) ?? null;
      };
    });
  },
  GetChildren: (me) => list(me.seen()),
  GetDescendants: (me) => (me.seen().length ? list(me.below()) : new LuaTable()),
  GetFullName: (me) => me.fullName(),
  GetDebugId: (me) => me.id,
  IsDescendantOf: (me, o) => (o === undefined ? !me.parent : me.isUnder(inst(o, 1, 'IsDescendantOf'))),
  IsAncestorOf: (me, o) => inst(o, 1, 'IsAncestorOf').isUnder(me),
  Destroy: (me) => {
    if (me.isA('Player')) me.g.kick('');
    else me.destroy();
    return [];
  },
  Remove: (me) => (me.setParent(null), []),
  ClearAllChildren: (me) => {
    for (const c of [...me.children]) c.destroy();
    return [];
  },
  Clone: (me) => me.clone(),
  GetAttribute: (me, n) => me.attrs?.get(str(n, 1, 'GetAttribute')),
  SetAttribute: (me, n, v) => {
    const name = attrName(n, 'SetAttribute');
    if (v !== undefined && !ATTR_TYPES.has(typeName(v))) throw new LuaError(`${typeName(v)} is not a supported attribute type`);
    if (same(me.attrs?.get(name), v)) return [];
    if (v === undefined) me.attrs?.delete(name);
    else (me.attrs ??= new Map()).set(name, v);
    me.fire('AttributeChanged', name);
    me.sigs?.get(`@${name}`)?.fire();
    return [];
  },
  GetAttributes: (me) => LuaTable.record(Object.fromEntries(me.attrs ?? [])),
  GetAttributeChangedSignal: (me, n) => me.signal(`@${attrName(n, 'GetAttributeChangedSignal')}`),
  AddTag: (me, t) => (me.g.tag(me, str(t, 1, 'AddTag'), true), []),
  RemoveTag: (me, t) => (me.g.tag(me, str(t, 1, 'RemoveTag'), false), []),
  HasTag: (me, t) => !!me.tags?.has(str(t, 1, 'HasTag')),
  GetTags: (me) => list(me.tags ?? []),
  GetActor: () => undefined,
  IsPropertyModified: (me, n) => str(n, 1, 'IsPropertyModified') in me.p,
  ResetPropertyToDefault: (me, n) => {
    const p = me.cls.prop(str(n, 1, 'ResetPropertyToDefault'));
    if (p) me.write(p, p.def);
    return [];
  },
});
function up(me: Instance, test: (a: Instance) => boolean): Instance | undefined {
  for (let a = me.parent; a; a = a.parent) if (test(a)) return a;
  return undefined;
}

// ---- parts of the world --------------------------------------------------------------------------

/** A brick: anything with a CFrame and a size. */
export class Part extends Instance {
  cf: CFrame = CFrame.identity;
  size = new Vector3(4, 1.2, 2);
  /** Studs per second, and radians per second. */
  vel = Vector3.zero;
  spin = Vector3.zero;
  /** Its box in the world, and where it is in the grid (space.ts). */
  min = [0, 0, 0];
  max = [0, 0, 0];
  cells: number[] | null = null;
  stamp = 0;
  /** The character it's a limb of. */
  limb: Instance | null = null;
  /** The physics group it moves with (physics.ts). */
  asm: any = null;
  protected copy(map: Map<Instance, Instance>): Instance {
    const n = super.copy(map) as Part;
    n.cf = this.cf;
    n.size = this.size;
    n.vel = this.vel;
    n.spin = this.spin;
    return n;
  }
}

export function makeInstance(g: Game, cls: string, id?: string): Instance {
  const c = classInfo(cls);
  if (!c) throw new LuaError(`Unable to create an Instance of type "${cls}"`);
  return c.part ? new Part(g, c, id) : new Instance(g, c, id);
}
void optNum;

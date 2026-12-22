// The player: joining, spawning, respawning, their backpack and tools, teams, the camera that
// follows them, and leaving.

import { num, optNum, str } from '@shared/luau/lualib';
import { LuaError, LuaTable } from '@shared/luau/value';
import { CFrame, type EnumItem, enumItem, toEnum, v3, Vector3 } from './datatypes';
import { addModule, type Game, type System } from './game';
import { buildBody, dress, walker } from './humanoid';
import { inst, Instance, Part } from './instance';
import { hooks, methods, prop } from './reflect';

declare module './game' {
  interface Modules {
    folks: Folks;
  }
}

export class Folks implements System {
  readonly me: Instance;
  /** The camera: turned by dragging, zoomed by pinching. */
  yaw = 0;
  pitch = -0.35;
  dist = 16;
  private shown = 16;
  private look = Vector3.zero;
  private joined = false;
  private again = Infinity;
  /** 0 when they just spawned; counts up. */
  alive = 0;
  spawns = 0;
  constructor(readonly g: Game) {
    const p = (this.me = g.make('Player'));
    const o = g.opts.player;
    p.name = o.name;
    p.p.DisplayName = o.displayName;
    p.p.UserId = o.userId;
    p.p.AccountAge = 1000;
    g.m.local = p;
    for (const c of ['Backpack', 'PlayerGui', 'PlayerScripts', 'StarterGear']) g.create(c, {}, p);
  }

  step(dt: number) {
    if (!this.joined) {
      if (this.g.frames >= 2) this.join();
      return;
    }
    this.alive += dt;
    if (this.g.sched.now >= this.again) {
      this.again = Infinity;
      if (this.g.players.get('CharacterAutoLoads')) this.spawn();
    }
  }
  private join() {
    const { g, me } = this;
    this.joined = true;
    const teams = g.service('Teams').children.filter((t) => t.isA('Team') && t.get('AutoAssignable'));
    if (teams.length) this.setTeam(teams[Math.floor(Math.random() * teams.length)]);
    const sp = g.service('StarterPlayer');
    const mm = [sp.get('CameraMinZoomDistance') as number, sp.get('CameraMaxZoomDistance') as number];
    me.p.CameraMinZoomDistance = mm[0];
    me.p.CameraMaxZoomDistance = mm[1];
    me.p.CameraMode = sp.get('CameraMode');
    if ((sp.get('CameraMode') as EnumItem).name === 'LockFirstPerson') this.dist = this.shown = 0.5;
    me.setParent(g.players);
    const ps = me.child('PlayerScripts')!;
    this.controls(ps);
    for (const c of sp.childOf('StarterPlayerScripts')?.children ?? []) c.clone()?.setParent(ps);
    g.players.fire('PlayerAdded', me);
    // Like in Roblox, there's a moment for the game to load their save before the character comes.
    if (g.players.get('CharacterAutoLoads')) this.again = g.sched.now + 0.3;
  }
  /** PlayerModule:GetControls():Disable(), which cutscenes and menus use. */
  private controls(ps: Instance) {
    const m = this.g.create('ModuleScript', {}, ps, 'PlayerModule');
    const input = () => this.g.m.input as { locked: boolean } | undefined;
    const lock = (on: boolean) => () => {
      const i = input();
      if (i) i.locked = on;
      return [];
    };
    const controls = LuaTable.record({ Enable: (_: unknown, on?: unknown) => lock(on === false)(), Disable: lock(true), GetMoveVector: () => Vector3.zero });
    const cameras = LuaTable.record({});
    const value = LuaTable.record({ GetControls: () => controls, GetCameras: () => cameras });
    m.x = { source: '', mods: { client: { state: 'ok', value, wait: [] }, server: { state: 'ok', value, wait: [] } } };
  }

  setTeam(t: Instance | undefined) {
    const old = this.me.p.Team as Instance | null | undefined;
    if (old === t) return;
    this.me.p.Team = t ?? null;
    this.me.p.Neutral = !t;
    if (t) this.me.p.TeamColor = t.get('TeamColor');
    this.me.changed('Team');
    this.me.changed('TeamColor');
    this.g.dirty(this.me, 'Team');
    old?.fire('PlayerRemoved', this.me);
    t?.fire('PlayerAdded', this.me);
  }

  private place(): { at: CFrame; guard: number } {
    const { g, me } = this;
    const own = me.p.RespawnLocation as Part | undefined;
    const all = [...g.workspace.below()].filter((i): i is Part => i.cls.name === 'SpawnLocation' && !!i.get('Enabled'));
    const color = (me.p.TeamColor as { number: number } | undefined)?.number;
    const ok = all.filter((s) => s.get('Neutral') || (me.p.Team && (s.get('TeamColor') as { number: number }).number === color));
    const s = own instanceof Part && own.zone === g.workspace ? own : (ok.length ? ok : all)[Math.floor(Math.random() * (ok.length || all.length))];
    if (!s) {
      // No spawn: over the middle of the map, on top of whatever is there.
      const h = g.m.world.ray(new Vector3(0, 500, 0), new Vector3(0, -1000, 0));
      return { at: CFrame.at(0, (h?.y ?? 5) + 0.05, 0), guard: 0 };
    }
    const room = Math.max(0, Math.min(s.size.x, s.size.z) / 2 - 1.5);
    const [dx, dz] = [(Math.random() * 2 - 1) * Math.min(room, 4), (Math.random() * 2 - 1) * Math.min(room, 4)];
    const top = s.cf.point(new Vector3(dx, s.size.y / 2, dz));
    const l = s.cf.look;
    return { at: CFrame.lookAt(top, new Vector3(top.x + l.x, top.y, top.z + l.z)).shift(new Vector3(0, 0.05, 0)), guard: s.get('Duration') as number };
  }

  spawn(desc?: Instance) {
    const { g, me } = this;
    this.again = Infinity;
    this.clear();
    const sp = g.service('StarterPlayer');
    const custom = sp.child('StarterCharacter');
    const m = (custom?.isA('Model') && custom.clone()) || buildBody(g, me.name);
    m.name = me.name;
    const h = m.childOf('Humanoid');
    if (h) {
      (h.x ??= {}).heals = true;
      h.p.DisplayName = me.get('DisplayName');
      h.p.WalkSpeed = sp.get('CharacterWalkSpeed');
      h.p.JumpPower = sp.get('CharacterJumpPower');
      h.p.JumpHeight = sp.get('CharacterJumpHeight');
      h.p.UseJumpPower = sp.get('CharacterUseJumpPower');
    }
    if (desc && h) dress(h, desc);
    const { at, guard } = this.place();
    const w = g.m.world;
    if (m.x?.rig) w.pivotTo(m, at.mul(CFrame.at(0, 3, 0)));
    else {
      const b = w.bounds(w.partsIn(m), CFrame.identity);
      w.pivotTo(m, at.mul(CFrame.at(0, b.size.y / 2 + (w.pivot(m).y - b.cf.y), 0)));
    }
    for (const c of sp.childOf('StarterCharacterScripts')?.children ?? []) {
      m.child(c.name)?.destroy();
      c.clone()?.setParent(m);
    }
    if (!m.child('Animate')) animate(g, m);
    if (!m.child('Health')) g.create('Script', { Enabled: false }, m, 'Health');
    // Fresh tools and screens.
    const pack = me.child('Backpack') ?? g.create('Backpack', {}, me);
    for (const c of [...pack.children]) c.destroy();
    for (const c of [...g.service('StarterPack').children, ...(me.child('StarterGear')?.children ?? [])]) c.clone()?.setParent(pack);
    this.screens(this.spawns === 0);
    me.p.Character = m;
    me.changed('Character');
    m.setParent(g.workspace);
    if (guard > 0) {
      const f = g.create('ForceField', {}, m);
      g.sched.after(guard, () => f.destroy());
    }
    this.yaw = Math.atan2(at.c, at.i);
    this.spawns++;
    this.alive = 0;
    if (h) {
      g.m.camera.p.CameraSubject = h;
      h.signal('Died').on(() => {
        if (me.p.Character === m) this.again = g.sched.now + (g.players.get('RespawnTime') as number);
      });
    }
    this.look = at.pos.add(new Vector3(0, 4.5, 0));
    g.dirty(me, 'Character');
    me.fire('CharacterAdded', m);
    me.fire('CharacterAppearanceLoaded', m);
  }
  private clear() {
    const old = this.me.p.Character as Instance | null | undefined;
    if (!old) return;
    this.me.fire('CharacterRemoving', old);
    this.me.p.Character = null;
    if (!old.destroyed) old.destroy();
  }
  /** Copy StarterGui into the player's screen. */
  private screens(first: boolean) {
    const gui = this.me.child('PlayerGui')!;
    const from = this.g.service('StarterGui').children;
    if (!first) for (const c of [...gui.children]) if (c.x?.starter && c.cls.prop('ResetOnSpawn') && c.get('ResetOnSpawn')) c.destroy();
    for (const s of from) {
      if (!first && gui.children.some((c) => c.x?.starter === s)) continue;
      const c = s.clone();
      if (!c) continue;
      (c.x ??= {}).starter = s;
      c.setParent(gui);
    }
  }
  /** The Reset button. */
  reset() {
    const h = (this.me.p.Character as Instance | undefined)?.childOf('Humanoid');
    if (h) h.set('Health', 0);
    else this.spawn();
  }
  stop() {
    const me = this.me;
    if (!this.joined) return;
    this.g.guard(() => {
      this.g.players.fire('PlayerRemoving', me);
      me.fire('CharacterRemoving', me.p.Character as Instance);
    });
  }

  // ---- the camera -------------------------------------------------------------------------------

  get first() {
    return this.dist < 1;
  }
  zoom(k: number) {
    const lo = Math.max(0.5, this.me.get('CameraMinZoomDistance') as number);
    const hi = Math.min(150, (this.me.get('CameraMaxZoomDistance') as number) || 128);
    let d = Math.max(this.dist, 1.5) * k;
    if (k < 1 && d < 2 && lo < 1) d = 0.5;
    this.dist = Math.max(lo, Math.min(hi, d));
  }
  turn(dx: number, dy: number) {
    this.yaw -= dx;
    this.pitch = Math.max(-1.4, Math.min(1.3, this.pitch - dy));
  }
  private on: Part | undefined;
  private was = Vector3.zero;
  /** How far whoever the camera follows has moved since the camera was placed. */
  drift(): Vector3 {
    return this.on?.zone ? this.on.cf.pos.sub(this.was) : Vector3.zero;
  }
  camera(dt: number) {
    const cam = this.g.m.camera;
    this.on = undefined;
    const type = (cam.get('CameraType') as EnumItem).name;
    if (type === 'Scriptable') return;
    if ((this.me.p.CameraMode as EnumItem | undefined)?.name === 'LockFirstPerson') this.dist = 0.5;
    const s = cam.p.CameraSubject as Instance | undefined;
    let at: Vector3 | undefined;
    if (s?.isA('Humanoid')) {
      const m = s.parent;
      const h = m?.child('Head');
      const r = walker(s).root();
      this.on = r;
      if (r) this.was = r.cf.pos;
      if (r) at = r.cf.pos.add(new Vector3(0, h instanceof Part ? Math.max(0.5, Math.min(12, (h.cf.y - r.cf.y) * 0.95)) : 1.5, 0)).add(r.cf.dir(s.get('CameraOffset') as Vector3));
    } else if (s instanceof Part) at = s.cf.pos;
    else if (s?.isA('Model')) at = this.g.m.world.pivot(s).pos;
    if (at) {
      // Steps and landings are eased, everything else is followed exactly.
      const dy = at.y - this.look.y;
      const y = Math.abs(dy) > 8 || this.first ? at.y : this.look.y + dy * (1 - Math.exp(-dt * 18));
      this.look = new Vector3(at.x, y, at.z);
    }
    const d = this.dist;
    this.shown += (d - this.shown) * (1 - Math.exp(-dt * 12));
    const [cy, sy, cp, sp] = [Math.cos(this.yaw), Math.sin(this.yaw), Math.cos(this.pitch), Math.sin(this.pitch)];
    const dir = new Vector3(-sy * cp, sp, -cy * cp);
    let len = this.first ? 0.05 : this.shown;
    if (len > 1) {
      // Don't let walls get between the camera and the player.
      const me = this.me.p.Character as Instance | undefined;
      const back = dir.scale(-(len + 0.6));
      const h = this.g.m.world.space.ray(this.look, back, (p) => p.p.CanCollide !== false && ((p.p.Transparency as number) ?? 0) < 0.25 && !p.limb && !(me && p.isUnder(me)));
      if (h) len = Math.max(0.6, h.dist - 0.6);
    }
    const eye = this.look.sub(dir.scale(len));
    const m = CFrame.lookAt(eye, eye.add(dir));
    cam.p.CFrame = m;
    cam.p.Focus = CFrame.of(this.look);
    if (cam.sigs) cam.changed('CFrame');
  }
}
/** The Animate script Roblox puts in a character, with the ids scripts like to change. */
function animate(g: Game, m: Instance) {
  const a = g.create('LocalScript', { Enabled: false }, m, 'Animate');
  const put = (state: string, ...list: [string, number][]) => {
    const v = g.create('StringValue', {}, a, state);
    for (const [n, id] of list) g.create('Animation', { AnimationId: `http://www.roblox.com/asset/?id=${id}` }, v, n);
  };
  put('idle', ['Animation1', 507766388], ['Animation2', 507766666]);
  put('walk', ['WalkAnim', 507777826]);
  put('run', ['RunAnim', 507767714]);
  put('jump', ['JumpAnim', 507765000]);
  put('fall', ['FallAnim', 507767968]);
  put('climb', ['ClimbAnim', 507765644]);
  put('sit', ['SitAnim', 2506281703]);
  put('toolnone', ['ToolNoneAnim', 507768375]);
}
addModule((g) => {
  g.m.folks = new Folks(g);
  g.systems.push(g.m.folks);
});

/** Characters die in pieces; the player's own comes back. */
hooks('Team', {});

// ---- Players ----------------------------------------------------------------------------------------

const me = (i: Instance) => i.g.m.local;
const here = (i: Instance) => (me(i).parent ? [me(i)] : []);
prop('Players', 'LocalPlayer', { get: (i) => (i.g.vm.current && i.g.side === 'server' ? undefined : me(i)) });
prop('Players', 'NumPlayers', { get: (i) => here(i).length });
prop('Players', 'MaxPlayers', { get: () => 12 });
const model = (g: Game, d?: Instance): Instance => {
  const m = buildBody(g, 'Model', d ? Math.max(0.3, Math.min(3, (d.get('HeightScale') as number) || 1)) : 1);
  if (d) dress(m.childOf('Humanoid')!, d);
  return m;
};
const known = (i: Instance, id: unknown) => num(id, 1, 'GetNameFromUserIdAsync') === me(i).get('UserId');
const lookOf = (i: Instance) => i.g.make('HumanoidDescription');
methods('Players', {
  GetPlayers: (i) => LuaTable.from(here(i)),
  getPlayers: (i) => LuaTable.from(here(i)),
  GetPlayerFromCharacter: (i, c) => (c !== undefined && me(i).p.Character === inst(c, 1, 'GetPlayerFromCharacter') ? me(i) : undefined),
  GetPlayerByUserId: (i, id) => (num(id, 1, 'GetPlayerByUserId') === me(i).get('UserId') ? me(i) : undefined),
  CreateHumanoidModelFromDescription: (i, d) => model(i.g, inst(d, 1, 'CreateHumanoidModelFromDescription')),
  CreateHumanoidModelFromDescriptionAsync: (i, d) => model(i.g, inst(d, 1, 'CreateHumanoidModelFromDescriptionAsync')),
  CreateHumanoidModelFromUserId: (i) => model(i.g),
  CreateHumanoidModelFromUserIdAsync: (i) => model(i.g),
  GetHumanoidDescriptionFromUserId: lookOf,
  GetHumanoidDescriptionFromUserIdAsync: lookOf,
  GetHumanoidDescriptionFromOutfitId: lookOf,
  GetHumanoidDescriptionFromOutfitIdAsync: lookOf,
  GetNameFromUserIdAsync: (i, id) => (known(i, id) ? me(i).name : `Player${Number(id)}`),
  GetUserIdFromNameAsync: (i, n) => {
    if (n === me(i).name) return me(i).get('UserId');
    throw new LuaError('Players:GetUserIdFromNameAsync() failed: Unknown user');
  },
  GetUserThumbnailAsync: (i) => [`zest://avatar/${me(i).get('UserId')}`, true],
  GetFriendsAsync: (i) => i.g.m.pages([]),
});
prop('Player', 'Character', { set: (i, v?: Instance) => void ((i.p.Character = v ?? null), v?.childOf('Humanoid') && (i.g.m.camera.p.CameraSubject = v.childOf('Humanoid'))) });
prop('Player', 'Team', { get: (i) => i.p.Team || undefined, set: (i, v?: Instance) => (i.g.m.folks.setTeam(v), false) });
prop('Player', 'userId', { get: (i) => i.get('UserId') });
prop('Player', 'MembershipType', { get: () => enumItem('MembershipType', 'None') });
prop('Player', 'LocaleId', { get: () => 'en-us' });
const no = () => false;
methods('Player', {
  LoadCharacter: (p) => (p.g.m.folks.spawn(), []),
  LoadCharacterAsync: (p) => (p.g.m.folks.spawn(), []),
  LoadCharacterWithHumanoidDescription: (p, d) => (p.g.m.folks.spawn(inst(d, 1, 'LoadCharacterWithHumanoidDescription')), []),
  LoadCharacterWithHumanoidDescriptionAsync: (p, d) => (p.g.m.folks.spawn(inst(d, 1, 'LoadCharacterWithHumanoidDescription')), []),
  Kick: (p, m) => (p.g.kick(m === undefined ? '' : str(m, 1, 'Kick')), []),
  DistanceFromCharacter: (p, at) => {
    const h = (p.p.Character as Instance | undefined)?.child('Head');
    return h instanceof Part ? h.cf.pos.sub(v3(at, 1, 'DistanceFromCharacter')).mag : 0;
  },
  GetJoinData: () => new LuaTable(),
  GetNetworkPing: () => 0.02,
  HasAppearanceLoaded: () => true,
  IsInGroup: no,
  IsInGroupAsync: no,
  GetRankInGroup: () => 0,
  GetRankInGroupAsync: () => 0,
  GetRoleInGroup: () => 'Guest',
  GetRoleInGroupAsync: () => 'Guest',
  IsFriendsWith: no,
  IsFriendsWithAsync: no,
  GetFriendsOnline: () => new LuaTable(),
  GetFriendsOnlineAsync: () => new LuaTable(),
  IsVerified: no,
  RequestStreamAroundAsync: () => [],
  Move: (p, v, cam) => {
    const h = (p.p.Character as Instance | undefined)?.childOf('Humanoid');
    const m = h?.cls.members.get('Move');
    return h && m?.k === 'm' ? m.fn!(h, v, cam) : [];
  },
  GetMouse: (p) => p.g.m.input.mouse(),
  ClearCharacterAppearance: () => [],
});
methods('Team', { GetPlayers: (t) => LuaTable.from(here(t).filter((p) => p.p.Team === t)) });
methods('Teams', { GetTeams: (t) => LuaTable.from(t.children.filter((c) => c.isA('Team'))) });

// ---- tools --------------------------------------------------------------------------------------------

/** Hold a tool: its Handle goes into the right hand. */
function equip(h: Instance, t: Instance) {
  const m = h.parent;
  if (!m || t.parent === m || !t.isA('Tool') || walker(h).dead) return;
  unequip(h);
  t.setParent(m);
}
function unequip(h: Instance) {
  const m = h.parent;
  if (!m) return;
  const p = m.g.m.local;
  for (const t of m.children.filter((c) => c.isA('Tool'))) t.setParent(p.p.Character === m ? p.child('Backpack')! : null);
}
addModule((g) => {
  g.m.tools = { equip, unequip };
});
const holder = (t: Instance) => (t.parent?.childOf('Humanoid') ? t.parent : undefined);
function grab(t: Instance) {
  const m = holder(t);
  const x = (t.x ??= {}) as { held?: Instance; weld?: Instance };
  if (m === x.held) return;
  if (x.held) {
    const was = x.held;
    x.held = undefined;
    x.weld?.destroy();
    x.weld = undefined;
    raise(was, false);
    t.g.m.input?.release(t);
    t.fire('Unequipped');
  }
  if (!m || t.zone !== t.g.workspace) return;
  x.held = m;
  const hand = m.child('RightHand') ?? m.child('Right Arm');
  const handle = t.child('Handle');
  if (hand instanceof Part && handle instanceof Part) {
    for (const p of t.below()) {
      if (!(p instanceof Part)) continue;
      p.p.CanCollide = false;
      if (p.p.Anchored) t.g.hint(`tool:${t.name}`, `${p.name} in the tool ${t.name} is anchored, so whoever holds it can't move. Turn Anchored off.`);
    }
    const grip = hand.child('RightGripAttachment')?.get('CFrame') as CFrame | undefined;
    // A held thing points forward out of the fist.
    x.weld = t.g.create('Weld', { Part0: hand, Part1: handle, C0: (grip ?? CFrame.identity).mul(CFrame.angles(-Math.PI / 2, 0, 0)), C1: t.get('Grip') }, hand, 'RightGrip');
    raise(m, true);
  }
  t.fire('Equipped', t.g.m.input?.mouse());
}
/** Arm up (or down again) for holding something. */
function raise(m: Instance, up: boolean) {
  const j = m.child('RightUpperArm')?.child('RightShoulder');
  if (j && !j.destroyed) j.set('Transform', up ? CFrame.angles(Math.PI / 2, 0, 0) : CFrame.identity);
}
hooks('Tool', {
  enter: (t, z) => {
    if (z !== t.g.workspace) return grab(t);
    grab(t);
    if (holder(t)) return;
    // Lying about: whoever touches it picks it up.
    const h = t.child('Handle');
    if (!(h instanceof Part) || t.x.pick) return;
    t.x.pick = h.signal('Touched').on((o: Part) => {
      const g = t.g;
      const m = o.limb?.parent;
      if (!m || g.m.local.p.Character !== m || t.parent?.childOf('Humanoid') || t.zone !== g.workspace || (o.limb!.get('Health') as number) <= 0 || ((t.x.dropped as number) ?? -9) > g.sched.now - 1) return;
      if (m.children.some((c) => c.isA('Tool'))) t.setParent(g.m.local.child('Backpack')!);
      else equip(o.limb!, t);
    });
  },
  move: (t) => grab(t),
  leave: (t, z) => {
    if (z === t.g.workspace && t.x?.held) t.g.sched.defer(() => grab(t));
  },
});
prop('Tool', 'Grip', { after: (t, v: CFrame) => (t.x?.weld as Instance | undefined)?.set('C1', v) });
for (const [n, get, set] of [
  ['GripPos', (c: CFrame) => c.pos, (c: CFrame, v: Vector3) => c.withPos(v.x, v.y, v.z)],
  ['GripForward', (c: CFrame) => c.look, (c: CFrame, v: Vector3) => CFrame.lookAt(c.pos, c.pos.add(v), c.up)],
  ['GripUp', (c: CFrame) => c.up, (c: CFrame, v: Vector3) => CFrame.lookAt(c.pos, c.pos.add(c.look), v)],
  ['GripRight', (c: CFrame) => c.right, (c: CFrame) => c],
] as [string, (c: CFrame) => Vector3, (c: CFrame, v: Vector3) => CFrame][])
  prop('Tool', n, { get: (t) => get(t.get('Grip') as CFrame), set: (t, v: Vector3) => t.set('Grip', set(t.get('Grip') as CFrame, v)) });
methods('Tool', {
  Activate: (t) => (use(t, true), []),
  Deactivate: (t) => (use(t, false), []),
});
/** A click (or tap) with the tool out. */
export function use(t: Instance, down: boolean) {
  if (!t.x?.held || !t.get('Enabled')) return;
  t.fire(down ? 'Activated' : 'Deactivated');
}
/** Backspace: put it down in front of you. */
export function dropTool(g: Game) {
  const m = g.m.local.p.Character as Instance | undefined;
  const t = m?.children.find((c) => c.isA('Tool') && c.get('CanBeDropped'));
  const r = m?.child('HumanoidRootPart');
  if (!t || !(r instanceof Part)) return;
  t.setParent(g.workspace);
  t.x.dropped = g.sched.now;
  const h = t.child('Handle');
  if (h instanceof Part) {
    h.p.CanCollide = true;
    g.m.world.place(h, r.cf.mul(CFrame.at(0, 1, -5)));
  }
}
void optNum;
void toEnum;

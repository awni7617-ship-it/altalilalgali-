// Character animations. Roblox's animation files can't be loaded here, so its best-known ones play
// Zest's own Blender-made version, and anything else keeps its timing without moving the body.

import { num, optNum, str } from '@shared/luau/lualib';
import { LuaTable } from '@shared/luau/value';
import { truthy } from '@shared/luau/vm';
import { type EnumItem, enumItem } from './datatypes';
import { addModule, type Game, type System } from './game';
import { inst, Instance } from './instance';
import { methods, prop } from './reflect';

/** Zest's clips (see play/rig.ts) for Roblox's default R15 and R6 animations. */
const KNOWN: Record<string, string> = {
  507766388: 'Idle', 507766666: 'Idle', 507766951: 'Idle', 180435571: 'Idle', 180435792: 'Idle', 507777826: 'Walk', 507767714: 'Run', 180426354: 'Run', 913376220: 'Run', 913402848: 'Walk', 507765000: 'Jump', 125750702: 'Jump', 507767968: 'Fall', 180436148: 'Fall', 507765644: 'Run', 180436334: 'Run',
  2506281703: 'Sit', 178130996: 'Sit', 507770239: 'Wave', 128777973: 'Wave', 507770453: 'Point', 128853357: 'Point', 507770677: 'Cheer', 129423030: 'Cheer', 507770818: 'Cheer', 129423131: 'Cheer', 507771019: 'Dance', 507771955: 'Dance', 507772104: 'Dance', 507776043: 'Dance', 507776720: 'Dance', 507776879: 'Dance',
  507777268: 'Dance', 507777451: 'Dance', 507777623: 'Dance', 182435998: 'Dance', 182436842: 'Dance', 182436935: 'Dance', 522635514: 'Hammer', 522638767: 'Hammer', 129967390: 'Hammer', 129967478: 'Hammer', 507768375: '', 182393478: '',
};
const EMOTES: Record<string, string> = { wave: 'Wave', point: 'Point', cheer: 'Cheer', laugh: 'Cheer', dance: 'Dance', dance2: 'Dance', dance3: 'Dance' };
const LENGTH: Record<string, number> = { Idle: 4, Walk: 0.8, Run: 0.7, Jump: 0.6, Fall: 0.6, Sit: 1, Wave: 2.2, Point: 1.6, Cheer: 2, Dance: 4, Hammer: 0.6 };
const LOOPS = new Set(['Idle', 'Walk', 'Run', 'Fall', 'Sit', 'Dance']);

interface TrackState {
  clip: string;
  host: Instance;
  id: string;
  on: boolean;
  at: number;
  speed: number;
  weight: number;
  length: number;
}
const st = (t: Instance) => t.x as TrackState;

export class Anims implements System {
  private live = new Set<Instance>();
  constructor(private g: Game) {}
  /** The clip a character should show, besides walking about: the strongest one that's playing. */
  playing(h: Instance): { clip: string; speed: number; at: number } | undefined {
    let best: Instance | undefined;
    for (const t of this.live) {
      const s = st(t);
      if (s.host !== h || !s.clip || s.weight <= 0.01) continue;
      if (!best || pri(t) >= pri(best)) best = t;
    }
    if (!best || pri(best) < 0) return undefined;
    const s = st(best);
    return { clip: s.clip, speed: s.speed, at: s.at };
  }
  emote(h: Instance, name: string) {
    const clip = EMOTES[name.toLowerCase()];
    if (!clip) return;
    const t = this.track(h, this.g.make('Animation'), `emote:${name}`, clip);
    t.p.Priority = enumItem('AnimationPriority', 'Action');
    this.play(t);
  }
  track(h: Instance, a: Instance, id: string, clip?: string): Instance {
    const t = this.g.make('AnimationTrack');
    const n = /(\d{3,})/.exec(id)?.[1] ?? '';
    const c = clip ?? KNOWN[n] ?? '';
    if (!c && !(n in KNOWN) && !id.startsWith('emote')) this.g.hint(`anim:${n}`, `Animation ${id || '(no id)'} can't be shown in Zest's Play (it can in Roblox). Its timing still works.`);
    t.name = a.name;
    t.p.Animation = a;
    t.p.Looped = LOOPS.has(c);
    t.p.Priority = enumItem('AnimationPriority', c && LOOPS.has(c) && c !== 'Dance' ? 'Core' : 'Action');
    t.x = { clip: c, host: h, id, on: false, at: 0, speed: 1, weight: 1, length: LENGTH[c] ?? 1 } satisfies TrackState;
    return t;
  }
  play(t: Instance, weight = 1, speed = 1) {
    const s = st(t);
    s.weight = weight;
    s.speed = speed;
    s.at = 0;
    if (s.on) return;
    s.on = true;
    this.live.add(t);
    const an = s.host.isA('Humanoid') ? (s.host.childOf('Animator') ?? s.host) : s.host;
    an.fire('AnimationPlayed', t);
    if (an !== s.host) s.host.fire('AnimationPlayed', t);
  }
  halt(t: Instance) {
    const s = st(t);
    if (!s.on) return;
    s.on = false;
    this.live.delete(t);
    t.fire('Stopped');
    t.fire('Ended');
  }
  of(h: Instance): Instance[] {
    return [...this.live].filter((t) => st(t).host === h);
  }
  step(dt: number) {
    for (const t of [...this.live]) {
      const s = st(t);
      if (s.host.destroyed) {
        this.live.delete(t);
        continue;
      }
      s.at += dt * s.speed;
      if (s.at < s.length && s.at >= 0) continue;
      if (t.get('Looped')) {
        s.at = ((s.at % s.length) + s.length) % s.length;
        t.fire('DidLoop');
      } else this.halt(t);
    }
  }
}
const pri = (t: Instance) => {
  const v = (t.get('Priority') as EnumItem).value;
  return v === 1000 ? -1 : v;
};
addModule((g) => {
  const a = new Anims(g);
  g.m.anims = a;
  g.systems.push(a);
});

const anims = (i: Instance) => i.g.m.anims as Anims;
/** The Humanoid (or AnimationController) an Animator works for. */
const hostOf = (i: Instance) => (i.isA('Animator') ? (i.parent ?? i) : i);
const load = (i: Instance, a: unknown) => {
  const an = inst(a, 1, 'LoadAnimation');
  return anims(i).track(hostOf(i), an, String(an.get('AnimationId')));
};
for (const c of ['Animator', 'Humanoid', 'AnimationController'])
  methods(c, { LoadAnimation: load, GetPlayingAnimationTracks: (i) => LuaTable.from(anims(i).of(hostOf(i))) });
prop('AnimationTrack', 'IsPlaying', { get: (t) => st(t).on });
prop('AnimationTrack', 'Length', { get: (t) => st(t).length });
prop('AnimationTrack', 'Speed', { get: (t) => st(t).speed });
prop('AnimationTrack', 'TimePosition', { get: (t) => st(t).at, set: (t, v: number) => void (st(t).at = v) });
for (const n of ['WeightCurrent', 'WeightTarget']) prop('AnimationTrack', n, { get: (t) => st(t).weight });
methods('AnimationTrack', {
  Play: (t, _fade, w, s) => (anims(t).play(t, optNum(w, 1, 2, 'Play'), optNum(s, 1, 3, 'Play')), []),
  Stop: (t) => (anims(t).halt(t), []),
  AdjustSpeed: (t, s) => ((st(t).speed = optNum(s, 1, 1, 'AdjustSpeed')), []),
  AdjustWeight: (t, w) => ((st(t).weight = num(w, 1, 'AdjustWeight')), []),
  GetMarkerReachedSignal: (t, n) => t.signal(`marker:${str(n, 1, 'GetMarkerReachedSignal')}`),
  GetTimeOfKeyframe: () => 0,
});
void truthy;

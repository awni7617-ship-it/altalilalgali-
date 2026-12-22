// Sounds in a running game. Roblox's sound files can't be loaded here, so each Sound plays a small
// made-up one that fits its name (a coin, a jump, a click …), with its own volume and speed. Music
// becomes a quiet tune.

import type { Instance } from '../instance';

type Kind = 'coin' | 'click' | 'jump' | 'hit' | 'hurt' | 'win' | 'lose' | 'boom' | 'swoosh' | 'pop' | 'door' | 'spring' | 'magic' | 'laser' | 'engine' | 'step' | 'splash' | 'tick' | 'blip';
const WORDS: [RegExp, Kind][] = [
  [/coin|cash|money|collect|pick ?up|gem|star|reward|sell|buy|purchase|cha.?ching|register/i, 'coin'],
  [/click|button|select|hover|ui|tap/i, 'click'],
  [/explo|boom|blast|bomb/i, 'boom'],
  [/win|victor|complete|level.?up|success|fanfare|checkpoint|unlock|achiev|rebirth|upgrade|tada/i, 'win'],
  [/lose|fail|death|die|dead|over|wrong|error|denied/i, 'lose'],
  [/hurt|damage|ouch|oof|pain/i, 'hurt'],
  [/slash|swing|sword|swoosh|whoosh|dash|throw|wind/i, 'swoosh'],
  [/laser|gun|shoot|shot|fire|zap|pew/i, 'laser'],
  [/hit|punch|smash|break|crack|clang|metal/i, 'hit'],
  [/jump|boing|bounce|spring|trampoline/i, 'spring'],
  [/door|open|creak|gate|chest/i, 'door'],
  [/magic|spell|sparkle|power|teleport|heal|spawn|portal/i, 'magic'],
  [/engine|motor|car|drive/i, 'engine'],
  [/step|walk|run/i, 'step'],
  [/water|splash|swim/i, 'splash'],
  [/count|tick|timer|beep|clock/i, 'tick'],
  [/pop|bubble|plop/i, 'pop'],
];
const MUSIC = /music|bgm|song|theme|ambien|background|loop|soundtrack|lobby/i;

export class Sounds {
  private ctx?: AudioContext;
  private out?: GainNode;
  private tunes = new Map<Instance, { gain: GainNode; timer: ReturnType<typeof setInterval> }>();
  private recent = new Map<Instance, number>();
  muted = false;

  /** Browsers only allow sound after a tap: call this from one. */
  wake() {
    try {
      this.ctx ??= new AudioContext();
      if (!this.out) {
        this.out = this.ctx.createGain();
        const press = this.ctx.createDynamicsCompressor();
        this.out.connect(press).connect(this.ctx.destination);
      }
      this.out.gain.value = this.muted ? 0 : 0.5;
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      /* no sound here */
    }
  }
  mute(on: boolean) {
    this.muted = on;
    if (this.out) this.out.gain.value = on ? 0 : 0.5;
  }
  pause(on: boolean) {
    if (on) void this.ctx?.suspend();
    else if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }

  on(s: Instance, what: 'play' | 'pause' | 'stop' | 'resume') {
    if (!this.ctx || !this.out) return;
    if (what === 'stop' || what === 'pause') return this.hush(s);
    const vol = Math.max(0, Math.min(1.5, s.get('Volume') as number));
    const said = `${s.name} ${s.parent?.name ?? ''}`;
    if (MUSIC.test(s.name) || (s.get('Looped') && !WORDS.some(([re]) => re.test(s.name)))) return this.tune(s, vol);
    // A sound that a script sets off every frame would only buzz.
    const now = this.ctx.currentTime;
    if (now - (this.recent.get(s) ?? -1) < 0.04) return;
    this.recent.set(s, now);
    const kind = WORDS.find(([re]) => re.test(s.name))?.[1] ?? WORDS.find(([re]) => re.test(said))?.[1] ?? 'blip';
    this.play(kind, vol, Math.max(0.25, Math.min(4, s.get('PlaybackSpeed') as number)));
  }

  private note(type: OscillatorType, from: number, to: number, at: number, len: number, vol: number, into: AudioNode = this.out!) {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    const t = c.currentTime + at;
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, from), t);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(into);
    o.start(t);
    o.stop(t + len + 0.02);
  }
  private noise(from: number, to: number, at: number, len: number, vol: number, q = 1) {
    const c = this.ctx!;
    const n = Math.floor(c.sampleRate * len);
    const b = c.createBuffer(1, n, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource();
    s.buffer = b;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    const t = c.currentTime + at;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + len);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(this.out!);
    s.start(t);
  }
  play(kind: Kind, vol = 0.5, k = 1) {
    if (!this.ctx || !this.out) return;
    const v = vol * 0.5;
    const n = (type: OscillatorType, a: number, b: number, at: number, len: number, w = 1) => this.note(type, a * k, b * k, at / k, len / k, v * w);
    switch (kind) {
      case 'coin': n('square', 988, 988, 0, 0.07, 0.35); n('square', 1319, 1319, 0.07, 0.25, 0.35); break;
      case 'click': n('sine', 900, 500, 0, 0.05, 0.7); break;
      case 'jump': n('square', 260, 560, 0, 0.16, 0.3); break;
      case 'spring': n('sine', 220, 720, 0, 0.22, 0.8); break;
      case 'hit': this.noise(1800 * k, 300 * k, 0, 0.09, v * 1.4); n('triangle', 200, 70, 0, 0.12); break;
      case 'hurt': n('sawtooth', 380, 140, 0, 0.22, 0.5); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => n('triangle', f, f, i * 0.09, i === 3 ? 0.4 : 0.14, 0.8)); break;
      case 'lose': [392, 330, 262].forEach((f, i) => n('triangle', f, f * 0.97, i * 0.14, 0.24, 0.8)); break;
      case 'boom': this.noise(700 * k, 60, 0, 0.7, v * 3, 0.6); n('sine', 110, 35, 0, 0.6, 1.6); break;
      case 'swoosh': this.noise(500 * k, 2600 * k, 0, 0.18, v * 1.2, 1.6); break;
      case 'laser': n('sawtooth', 1400, 180, 0, 0.16, 0.4); break;
      case 'door': n('sawtooth', 90, 130, 0, 0.3, 0.25); this.noise(400 * k, 200 * k, 0.26, 0.1, v); break;
      case 'magic': [784, 988, 1175, 1568].forEach((f, i) => n('sine', f, f * 1.02, i * 0.05, 0.28, 0.5)); break;
      case 'engine': n('sawtooth', 70, 95, 0, 0.5, 0.35); break;
      case 'step': this.noise(500 * k, 200 * k, 0, 0.05, v * 0.7); break;
      case 'splash': this.noise(2400 * k, 500 * k, 0, 0.4, v * 1.3, 0.7); break;
      case 'tick': n('square', 1200, 1200, 0, 0.04, 0.3); break;
      case 'pop': n('sine', 420, 900, 0, 0.07); break;
      default: n('triangle', 660, 660, 0, 0.12, 0.6);
    }
  }
  /** Music: soft chords that go round. */
  private tune(s: Instance, vol: number) {
    this.hush(s);
    const c = this.ctx!;
    const gain = c.createGain();
    gain.gain.value = Math.min(0.16, vol * 0.14);
    gain.connect(this.out!);
    const chords = [[220, 277, 330], [185, 220, 277], [147, 220, 294], [165, 208, 247]];
    let n = 0;
    const step = () => {
      const ch = chords[Math.floor(n / 8) % 4];
      this.note('triangle', ch[n % 3] * (n % 8 > 4 ? 2 : 1), ch[n % 3] * (n % 8 > 4 ? 2 : 1), 0, 0.5, 0.7, gain);
      if (n % 8 === 0) this.note('sine', ch[0] / 2, ch[0] / 2, 0, 2, 0.9, gain);
      n++;
    };
    step();
    this.tunes.set(s, { gain, timer: setInterval(() => (s.destroyed ? this.hush(s) : c.state === 'running' && step()), 270) });
  }
  private hush(s: Instance) {
    const t = this.tunes.get(s);
    if (!t) return;
    clearInterval(t.timer);
    t.gain.disconnect();
    this.tunes.delete(s);
  }
  dispose() {
    for (const s of [...this.tunes.keys()]) this.hush(s);
    void this.ctx?.close().catch(() => undefined);
    this.ctx = undefined;
  }
}

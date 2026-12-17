// Tiny synthesized sound effects (no audio files needed).
let ctx = null;
let master = null;
let pump = null;

export function initAudio() {
  if (ctx) { ctx.resume?.(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  } catch (e) { ctx = null; }
}

function tone(freq, dur, type = 'sine', vol = 0.3, when = 0, slide = null) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

let lastSqueak = 0;
export const sfx = {
  beep() { tone(880, 0.08, 'square', 0.12); },
  error() { tone(240, 0.15, 'square', 0.12); tone(180, 0.2, 'square', 0.12, 0.13); },
  click() { tone(1400, 0.03, 'square', 0.18); tone(500, 0.06, 'square', 0.14, 0.03); },
  grab() { tone(320, 0.07, 'triangle', 0.2, 0, 520); },
  drop() { tone(420, 0.08, 'triangle', 0.15, 0, 260); },
  ding() { [1046, 1318, 1568, 2093].forEach((f, i) => tone(f, 0.4, 'sine', 0.2, i * 0.06)); },
  approve() { tone(1318, 0.09, 'sine', 0.22); tone(1760, 0.14, 'sine', 0.22, 0.1); },
  honk() { tone(392, 0.45, 'sawtooth', 0.12); tone(466, 0.45, 'sawtooth', 0.1); },
  bad() { tone(320, 0.35, 'sawtooth', 0.14, 0, 110); },
  sparkle() { [1568, 2093, 2637].forEach((f, i) => tone(f, 0.2, 'sine', 0.12, i * 0.07)); },
  engine(up = true) { tone(up ? 70 : 140, 1.4, 'sawtooth', 0.05, 0, up ? 150 : 60); },
  squeak() {
    if (!ctx || ctx.currentTime - lastSqueak < 0.09) return;
    lastSqueak = ctx.currentTime;
    tone(1700 + Math.random() * 900, 0.06, 'sine', 0.05);
  },
};

// Continuous pump whirr. rate: 0 (off) .. 1 (full flow)
export function setPumpSound(rate) {
  if (!ctx) return;
  if (!pump) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 600;
    f.Q.value = 1.2;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = 70;
    const og = ctx.createGain();
    og.gain.value = 0.12;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g);
    o.connect(og).connect(g);
    g.connect(master);
    src.start();
    o.start();
    pump = { g, f, o };
  }
  const t = ctx.currentTime;
  pump.g.gain.setTargetAtTime(rate > 0 ? 0.1 + 0.14 * rate : 0, t, 0.05);
  pump.o.frequency.setTargetAtTime(55 + 45 * rate, t, 0.1);
  pump.f.frequency.setTargetAtTime(400 + 700 * rate, t, 0.1);
}

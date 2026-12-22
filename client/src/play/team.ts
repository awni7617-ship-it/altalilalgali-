// The AI team in the world. Claude does the building through its tools; this acts it out:
// each change Claude makes is handed to the bot whose job it is (see shared/agents), which flies
// over, points its build beam, and the new parts pop in when it gets there. The Lead bot says
// what Claude is saying. From the moment you press Send until the build is done, bots without a
// change to deliver work on the building site (see site): they fetch blocks, put them in place and
// hammer, drill, weld and paint. Bots hover around you when there is nothing to build.

import * as THREE from 'three';
import { create } from 'zustand';
import { AGENTS, describeTool, jobsForChanges, jobSummary, splitIdeas, type AgentDef, type AgentId, type Job } from '@shared/agents';
import type { ChatMessage, Patch } from '@shared/types';
import { editor } from '../studio/editor';
import type { StudioScene } from '../studio/engine/scene';
import { BotAvatar, glowTexture, type SiteAct } from './avatar';
import type { Player } from './player';
import { BuildSite, type WorkTarget } from './site';

export type BotStatus = 'idle' | 'thinking' | 'moving' | 'working';

/** What the roster in the HUD shows (updated a few times a second). */
export const useTeam = create<{ bots: Record<AgentId, { status: BotStatus; text: string; done: number }>; running: boolean }>(() => ({
  bots: Object.fromEntries(AGENTS.map((a) => [a.id, { status: 'idle' as BotStatus, text: '', done: 0 }])) as Record<AgentId, { status: BotStatus; text: string; done: number }>,
  running: false,
}));

interface Task {
  job: Job;
  at: THREE.Vector3 | null;
  parts: string[];
  text: string;
  done: string;
  work: number;
}

/** One step of a bot in the building crew: go somewhere, then do something there. */
interface Stint {
  kind: 'fetch' | 'haul' | 'place' | 'work';
  from: THREE.Vector3;
  to: THREE.Vector3;
  face: THREE.Vector3;
  /** On its feet at the end (or up in the air at a high spot). */
  ground: boolean;
  /** It walks there; otherwise it flies, this high over the straight line. */
  walk: boolean;
  hop: number;
  /** Seconds on the way, and seconds there. */
  go: number;
  stay: number;
  t: number;
  target: WorkTarget;
}

/** What the roster says while a bot is on the building site. */
const CRAFT: Record<AgentId, string> = { lead: 'Hammering', builder: 'Hammering', artist: 'Welding', scripter: 'Drilling', ui: 'Painting' };
/** Feet to middle of a bot. */
const STAND = 2.6;
/** Claude working from its own app has no "done": this long after its last step, the crew packs up. */
const OUTSIDE_MS = 45000;

const PENDING: Record<AgentId, string> = {
  lead: 'Thinking',
  builder: 'Planning the build',
  artist: 'Mixing effects',
  scripter: 'Opening the code editor',
  ui: 'Sketching the UI',
};

/** Where each bot hangs out around you: [right, forward, up] in studs from you, along the camera. */
const SLOTS: Record<AgentId, [number, number, number]> = {
  lead: [-5, 7, 2.6],
  builder: [6, 9, 3.6],
  artist: [-10.5, 4, 3.4],
  scripter: [10.5, 4, 2.8],
  ui: [1, 12.5, 5.2],
};

function strip(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The last thing said, short enough for a bubble. */
function bubbleText(text: string, max = 110): string {
  const paras = splitIdeas(text)
    .text.split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const t = strip(paras[paras.length - 1] ?? '');
  if (t.length <= max) return t;
  // The latest sentence (or its end), on word boundaries.
  const parts = t.split(/(?<=[.!?])\s+/);
  let out = parts[parts.length - 1] || t;
  if (out.length < 25 && parts.length > 1) out = `${parts[parts.length - 2]} ${out}`;
  if (out.length > max) out = '…' + out.slice(out.length - max + 1).replace(/^\S*\s/, '');
  return out;
}

class Bot {
  readonly avatar: BotAvatar;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  heading = 0;
  queue: Task[] = [];
  task?: Task;
  phase: 'idle' | 'travel' | 'work' = 'idle';
  phaseT = 0;
  bubble = '';
  bubbleUntil = 0;
  status: BotStatus = 'idle';
  statusText = '';
  /** What Claude is making that will be this bot's to deliver. */
  coming = '';
  done = 0;
  stint?: Stint;
  /** Standing on the ground right now. */
  standing = false;
  readonly label: HTMLDivElement;
  private nameEl: HTMLDivElement;
  private bubbleEl: HTMLDivElement;
  readonly beam: THREE.Mesh;
  readonly spot: THREE.Sprite;
  readonly holo: THREE.Mesh;
  private bubbleW = -1;

  constructor(readonly def: AgentDef, scene: THREE.Scene, labels: HTMLElement) {
    this.avatar = new BotAvatar(def);
    scene.add(this.avatar.root);
    const color = new THREE.Color(def.color);
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 1, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color('#ffffff'), 0.35), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.beam.visible = false;
    scene.add(this.beam);
    this.spot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.spot.visible = false;
    scene.add(this.spot);
    this.holo = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.7), new THREE.MeshBasicMaterial({ map: holoTexture(def), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    this.holo.visible = false;
    scene.add(this.holo);

    this.label = document.createElement('div');
    this.label.className = 'bot-label';
    this.label.style.setProperty('--c', def.color);
    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = 'bot-bubble';
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'bot-name';
    this.nameEl.textContent = def.name;
    this.label.append(this.bubbleEl, this.nameEl);
    labels.appendChild(this.label);
  }

  say(text: string, seconds = 5) {
    this.bubble = text;
    this.bubbleUntil = performance.now() + seconds * 1000;
    if (this.bubbleEl.textContent !== text) {
      this.bubbleEl.textContent = text;
      this.bubbleW = -1;
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.avatar.root, this.beam, this.spot, this.holo);
    this.avatar.dispose();
    this.beam.geometry.dispose();
    (this.beam.material as THREE.Material).dispose();
    (this.spot.material as THREE.Material).dispose();
    this.holo.geometry.dispose();
    const hm = this.holo.material as THREE.MeshBasicMaterial;
    hm.map?.dispose();
    hm.dispose();
    this.label.remove();
  }

  /** Put the label over the bot (or hide it when off screen). Bubbles stay on screen and clear of the HUD. */
  place(camera: THREE.Camera, w: number, h: number, now: number, near: boolean, hud: { right: number; bottom: number }) {
    const v = this.pos.clone().add(new THREE.Vector3(0, 3.9, 0)).project(camera);
    const show = v.z < 1 && v.x > -1.3 && v.x < 1.3 && v.y > -1.3 && v.y < 1.4;
    this.label.style.display = show ? '' : 'none';
    if (!show) return;
    const x = ((v.x + 1) / 2) * w;
    const y = ((1 - v.y) / 2) * h;
    this.label.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    const talking = !!this.bubble && now < this.bubbleUntil;
    this.label.classList.toggle('talking', talking);
    this.label.classList.toggle('far', !near);
    this.label.dataset.status = this.status;
    if (talking) {
      if (this.bubbleW < 0) this.bubbleW = this.bubbleEl.offsetWidth;
      const half = this.bubbleW / 2;
      const left = (y - 30 < hud.bottom ? hud.right : 0) + 8 + half;
      const right = w - 8 - half;
      const shift = left > right ? 0 : Math.min(right, Math.max(left, x)) - x;
      this.bubbleEl.style.marginLeft = `${shift.toFixed(0)}px`;
      this.bubbleEl.style.setProperty('--tail', `${Math.max(-half + 14, Math.min(half - 14, -shift)).toFixed(0)}px`);
    }
  }
}

let holoCache = new Map<string, THREE.Texture>();
/** A little floating screen the Scripter and UI designer work on. */
function holoTexture(def: AgentDef): THREE.Texture {
  const hit = holoCache.get(def.id);
  if (hit) return hit.clone();
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 168;
  const x = c.getContext('2d')!;
  x.fillStyle = 'rgba(10,16,28,.82)';
  x.strokeStyle = def.color;
  x.lineWidth = 4;
  x.beginPath();
  x.roundRect(4, 4, 248, 160, 16);
  x.fill();
  x.stroke();
  x.fillStyle = def.color;
  if (def.id === 'ui') {
    x.globalAlpha = 0.9;
    x.beginPath();
    x.roundRect(22, 22, 212, 30, 8);
    x.fill();
    for (let i = 0; i < 3; i++) {
      x.globalAlpha = 0.55;
      x.beginPath();
      x.roundRect(22 + i * 74, 66, 62, 76, 10);
      x.fill();
    }
  } else {
    const widths = [140, 190, 100, 170, 120, 200, 80];
    widths.forEach((w, i) => {
      x.globalAlpha = i % 3 === 0 ? 1 : 0.55;
      x.fillRect(22 + (i % 2) * 18, 24 + i * 19, w - (i % 2) * 18, 8);
    });
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  holoCache.set(def.id, t);
  return t.clone();
}

// ---- sparkles ---------------------------------------------------------------------------------------

class Sparkles {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private base: Float32Array;
  private next = 0;

  /** `white`: how far each one may fade toward white. */
  constructor(scene: THREE.Scene, private n = 600, size = 1.1, private white = 0.5) {
    this.pos = new Float32Array(this.n * 3);
    this.col = new Float32Array(this.n * 3);
    this.vel = new Float32Array(this.n * 3);
    this.life = new Float32Array(this.n);
    this.base = new Float32Array(this.n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(
      g,
      new THREE.PointsMaterial({ size, map: glowTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }),
    );
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  burst(at: THREE.Vector3, color: THREE.Color, count: number, spread: number, speed = 9, up = 6) {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      this.pos[i * 3] = at.x + (Math.random() - 0.5) * spread;
      this.pos[i * 3 + 1] = at.y + (Math.random() - 0.5) * spread * 0.6;
      this.pos[i * 3 + 2] = at.z + (Math.random() - 0.5) * spread;
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.vel[i * 3] = Math.cos(a) * s;
      this.vel[i * 3 + 1] = up * (0.4 + Math.random());
      this.vel[i * 3 + 2] = Math.sin(a) * s;
      this.life[i] = 0.6 + Math.random() * 0.7;
      const c = color.clone().lerp(new THREE.Color('#ffffff'), Math.random() * this.white);
      this.base[i * 3] = c.r;
      this.base[i * 3 + 1] = c.g;
      this.base[i * 3 + 2] = c.b;
    }
  }

  update(dt: number) {
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) {
        this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
        continue;
      }
      any = true;
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= 14 * dt;
      for (let k = 0; k < 3; k++) {
        this.vel[i * 3 + k] *= 1 - dt * 1.5;
        this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
      }
      const f = Math.max(0, Math.min(1, this.life[i] * 1.6));
      for (let k = 0; k < 3; k++) this.col[i * 3 + k] = this.base[i * 3 + k] * f;
    }
    this.points.visible = any;
    if (any) {
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.color.needsUpdate = true;
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.points);
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

// ---- the team -----------------------------------------------------------------------------------------

interface Pop {
  id: string;
  start: number;
  scale?: THREE.Vector3;
  color: THREE.Color;
}

const easeOutBack = (t: number) => {
  const c = 1.7;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

export class Team {
  readonly bots = new Map<AgentId, Bot>();
  private sparkles: Sparkles;
  /** Small ones, off the crew's tools. */
  private sparks: Sparkles;
  /** New parts kept hidden until their bot gets there (id -> when hidden). */
  private hidden = new Map<string, number>();
  private pops: Pop[] = [];
  readonly site: BuildSite;
  /** A build is on in this chat, and what for. */
  private asked = false;
  private prompt = '';
  /** Claude is building from its own app: when that last showed. */
  private outside = -Infinity;
  private crew = false;
  private crewSince = 0;
  private siteCheck = 0;
  /** The newest parts, for the crew to work on. */
  private fresh: string[] = [];
  private streamText = '';
  private didWork = false;
  private lastRoster = 0;
  private clock = 0;
  /** Where the left HUD is (bubbles keep out of it). */
  hud = { right: 0, bottom: 0 };
  skillName?: (id: string) => string | undefined;

  constructor(
    private view: StudioScene,
    private labels: HTMLElement,
    private player: Player,
  ) {
    for (const def of AGENTS) {
      const bot = new Bot(def, view.scene, labels);
      this.bots.set(def.id, bot);
    }
    this.sparkles = new Sparkles(view.scene);
    this.sparks = new Sparkles(view.scene, 240, 0.42, 0.25);
    this.site = new BuildSite(view.scene);
    this.gather(true);
    useTeam.setState({ running: false });
  }

  dispose() {
    this.revealAll();
    for (const b of this.bots.values()) b.dispose(this.view.scene);
    this.sparkles.dispose(this.view.scene);
    this.sparks.dispose(this.view.scene);
    this.site.dispose();
  }

  /** Is Claude building right now? */
  private get running() {
    return this.asked || performance.now() - this.outside < OUTSIDE_MS;
  }

  /** From the chat: a build started (or is over), and what was asked for. */
  setBuilding(on: boolean, prompt = '') {
    this.asked = on;
    if (on && prompt) this.prompt = prompt;
  }

  /** Where a bot idles: around you, in front of the camera so you can see it. */
  private slot(id: AgentId, t: number): THREE.Vector3 {
    const f = this.player.forward();
    const r = new THREE.Vector3(-f.z, 0, f.x);
    const [sx, sz, sy] = SLOTS[id];
    const seed = AGENTS.findIndex((a) => a.id === id) * 1.7;
    return this.player.pos
      .clone()
      .addScaledVector(r, sx + Math.sin(t * 0.35 + seed) * 0.8)
      .addScaledVector(f, sz + Math.cos(t * 0.3 + seed) * 0.6)
      .add(new THREE.Vector3(0, sy, 0));
  }

  /** Put every bot at its spot right away (on load). */
  gather(snap = false) {
    for (const b of this.bots.values()) {
      const p = this.slot(b.def.id, this.clock);
      if (snap) b.pos.copy(p).add(new THREE.Vector3(0, 6 + Math.random() * 3, 0));
      this.leaveSite(b);
    }
    this.site.close();
  }

  // ---- events from Claude ------------------------------------------------------------------------

  onAIEvent(ev: { kind: string; [k: string]: any }) {
    const lead = this.bots.get('lead')!;
    switch (ev.kind) {
      case 'start':
        this.streamText = '';
        this.didWork = false;
        // The next one in line: a new blueprint.
        if (!this.site.planned) this.site.close();
        break;
      case 'outside':
        if (!this.running) {
          this.didWork = false;
          this.prompt = '';
          lead.say('Claude is building from the app. We’re on it!', 6);
        }
        this.outside = performance.now();
        break;
      case 'tool_pending': {
        const intent = describeTool(String(ev.name ?? ''), undefined);
        const bot = this.bots.get(intent.agent)!;
        if (!bot.task) {
          bot.status = 'thinking';
          bot.statusText = bot.coming = PENDING[intent.agent];
          bot.say(`${PENDING[intent.agent]}…`, 8);
        }
        break;
      }
      case 'tool': {
        const intent = describeTool(String(ev.name ?? ''), ev.input, editor.doc, this.skillName);
        const bot = this.bots.get(intent.agent)!;
        bot.coming = intent.text;
        if (intent.edits) {
          bot.statusText = intent.text;
          if (!bot.task) bot.status = 'thinking';
          bot.say(`${intent.text}…`, 8);
        } else {
          bot.status = 'thinking';
          bot.statusText = intent.text;
          bot.say(`${intent.text}…`, 6);
        }
        break;
      }
      case 'tool_result':
        if (ev.ok === false) {
          // Claude usually fixes it on the next step; just show it noticed.
          const anyBusy = [...this.bots.values()].find((b) => b.status === 'thinking' && b.def.id !== 'lead');
          (anyBusy ?? lead).say('Hmm, fixing that…', 3);
        }
        break;
      case 'text':
        this.streamText += String(ev.delta ?? '');
        if (this.streamText.trim()) lead.say(bubbleText(this.streamText), 9);
        break;
      case 'done': {
        this.asked = false;
        const msg = ev.message as ChatMessage | undefined;
        const text = (msg?.parts ?? [])
          .filter((p) => p.type === 'text')
          .map((p) => (p as { text: string }).text)
          .join('\n\n');
        if (text.trim()) lead.say(bubbleText(text, 140), 9);
        for (const b of this.bots.values()) if (!b.task && !b.queue.length) b.status = 'idle';
        // Finish quickly: whatever is still queued pops in within a second or two.
        if (this.didWork) setTimeout(() => this.celebrate(), 900);
        break;
      }
      case 'cleared':
        lead.say('Fresh start! What should we make?', 5);
        break;
    }
  }

  /** A change Claude just made (already in the place and drawn). */
  onPatch(patch: Patch) {
    const jobs = jobsForChanges(patch.changes, editor.doc);
    this.moveSite(jobs);
    for (const job of jobs) {
      const bot = this.bots.get(job.agent);
      if (!bot) continue;
      // New parts wait for their bot.
      for (const id of job.newParts) {
        const mesh = this.view.meshOf(id);
        if (mesh && mesh.visible) {
          mesh.visible = false;
          this.hidden.set(id, performance.now());
        }
      }
      const at = job.at ? new THREE.Vector3(job.at[0], job.at[1], job.at[2]) : null;
      bot.queue.push({
        job,
        at,
        parts: job.newParts.filter((id) => this.hidden.has(id)),
        text: bot.statusText || 'Working',
        done: jobSummary(job),
        work: 0.55 + Math.min(1.1, job.newParts.length * 0.035),
      });
      this.didWork = true;
      // A long backlog (Claude is fast): finish the oldest right away.
      while (bot.queue.length > 6) this.finish(bot, bot.queue.shift()!, true);
    }
  }

  /** Show everything now (before a screenshot, or when leaving). */
  revealAll() {
    for (const p of this.pops) this.view.refresh([p.id]);
    this.pops = [];
    if (this.hidden.size) this.view.refresh([...this.hidden.keys()]);
    this.hidden.clear();
    for (const b of this.bots.values()) {
      b.queue = [];
      b.task = undefined;
      b.phase = 'idle';
      this.leaveSite(b);
      b.beam.visible = b.spot.visible = b.holo.visible = false;
    }
  }

  /** Meshes held back for a bot right now (shown for a moment when Claude takes a picture). */
  hiddenMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const add = (id: string) => {
      const m = this.view.meshOf(id);
      if (m && !m.visible) out.push(m);
    };
    for (const id of this.hidden.keys()) add(id);
    for (const p of this.pops) if (!p.scale) add(p.id);
    return out;
  }

  private reveal(ids: string[], color: THREE.Color, over: number) {
    const now = performance.now();
    const step = ids.length > 1 ? (over * 1000) / ids.length : 0;
    ids.forEach((id, i) => {
      if (!this.hidden.delete(id)) return;
      this.pops.push({ id, start: now + i * step, color });
    });
  }

  private finish(bot: Bot, task: Task, instant = false) {
    if (instant) {
      const ids = task.parts.filter((id) => this.hidden.delete(id));
      if (ids.length) this.view.refresh(ids);
    } else this.reveal(task.parts, new THREE.Color(bot.def.color), 0);
    bot.done++;
  }

  private celebrate() {
    const at = this.player.pos.clone().add(new THREE.Vector3(0, 3, 0));
    let i = 0;
    for (const b of this.bots.values()) {
      this.sparkles.burst(b.pos.clone().add(new THREE.Vector3(0, 2, 0)), new THREE.Color(b.def.color), 14, 1.5, 7, 9);
      b.avatar.celebrate(i++ % 2 === 1);
    }
    this.sparkles.burst(at, new THREE.Color('#ffe14d'), 40, 3, 12, 14);
    this.player.wave = 1.6;
  }

  // ---- the building site ---------------------------------------------------------------------------

  private ground = (x: number, z: number, maxY: number, fallback: number) => this.player.groundAt(x, z, maxY) ?? fallback;

  /** Roll out the blueprint in front of you, somewhere with room if there is any. */
  private openSite() {
    const { pos } = this.player;
    const feet = pos.y - 2.5;
    const f = this.player.forward();
    // A little to the right, so your own character isn't standing in the picture (less on a tall phone screen).
    const side = -Math.min(0.4, this.view.camera.aspect * 0.23);
    const near = this.view.camera.aspect < 1 ? 19 : 17;
    let best: THREE.Vector3 | undefined;
    for (const dist of [near, near + 5]) {
      for (const turn of [0, 0.8, -0.35, 1.2, -0.8, 1.7, -1.3]) {
        const c = pos.clone().addScaledVector(f.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), side + turn), dist);
        const g = this.player.groundAt(c.x, c.z, feet + 4);
        c.y = g ?? feet;
        const free = g !== undefined && g > feet - 8 && !this.player.blocked(new THREE.Box3(new THREE.Vector3(c.x - 5, g + 0.6, c.z - 5), new THREE.Vector3(c.x + 5, g + 8, c.z + 5)));
        if (free) best = c;
        if (best) break;
      }
      if (best) break;
    }
    if (!best) best = pos.clone().addScaledVector(f, near).setY(this.ground(pos.x + f.x * near, pos.z + f.z * near, feet + 4, feet));
    const y = best.y;
    this.fresh = [];
    for (const b of this.bots.values()) this.leaveSite(b);
    this.site.start(this.prompt, best, pos, (x, z) => this.ground(x, z, y + 3, y));
  }

  /** The real parts are arriving: the crew works on those now. */
  private moveSite(jobs: Job[]) {
    const s = this.site;
    for (const job of jobs) {
      if (!job.at || !job.newParts.length) continue;
      const at = new THREE.Vector3(job.at[0], job.at[1], job.at[2]);
      // Pieces of the same thing make the site grow; something somewhere else moves it.
      const gap = Math.hypot(at.x - s.center.x, at.z - s.center.z);
      const near = !s.planned && this.fresh.length && gap < s.radius + job.radius + 6;
      const r = Math.min(18, near ? Math.max(s.radius, (gap + job.radius + s.radius) / 2) : job.radius);
      const c = near ? s.center.clone().lerp(at, 0.35) : at;
      this.fresh.push(...job.newParts);
      if (this.fresh.length > 60) this.fresh = this.fresh.slice(-60);
      if (!s.open) continue;
      s.finishPlan();
      const y = this.ground(c.x, c.z, this.player.pos.y + 1, at.y);
      s.move(c.setY(y), Math.max(4, r), this.player.pos, (x, z) => this.ground(x, z, y + 3, y));
    }
  }

  /** Something for a bot to work on: a block of the plan, or one of the newest parts. */
  private pickTarget(block: number): WorkTarget {
    const s = this.site;
    const planned = block >= 0 ? s.target(block) : s.anyTarget();
    if (planned) return planned;
    for (let k = 0; k < 6 && this.fresh.length; k++) {
      const mesh = this.view.meshOf(this.fresh[Math.floor(Math.random() * this.fresh.length)]);
      if (!mesh) continue;
      const box = new THREE.Box3().setFromObject(mesh);
      const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      // Not the ground everything stands on.
      if (Math.max(half.x, half.z) > 20) continue;
      return { at: box.getCenter(new THREE.Vector3()), half, block: -1 };
    }
    return { at: s.center.clone().add(new THREE.Vector3(0, 1.5, 0)), half: new THREE.Vector3(1, 1, 1).multiplyScalar(Math.min(6, s.radius * 0.7)).setY(1.5), block: -1 };
  }

  /** Where to stand (or hover) to work on something: beside it, on the outside, out of everyone's way. */
  private spotFor(bot: Bot, target: WorkTarget): { to: THREE.Vector3; ground: boolean } {
    const s = this.site;
    const up = new THREE.Vector3(0, 1, 0);
    const out = target.at.clone().sub(s.center).setY(0);
    if (out.lengthSq() < 1.5) {
      // In the middle: every bot has its own side.
      const i = AGENTS.findIndex((a) => a.id === bot.def.id);
      const you = this.player.pos.clone().sub(s.center).setY(0);
      if (you.lengthSq() < 0.01) you.set(0, 0, 1);
      out.copy(you).applyAxisAngle(up, [1.9, -1, 1, -1.9, 2.8][i] + (Math.random() - 0.5) * 0.5);
    }
    out.normalize();
    const low = target.at.y - target.half.y;
    let first: { to: THREE.Vector3; ground: boolean } | undefined;
    for (const turn of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.2]) {
      const dir = out.clone().applyAxisAngle(up, turn);
      const to = target.at.clone().addScaledVector(dir, Math.min(16, s.reach(target, dir)) + 2.4);
      const g = this.player.groundAt(to.x, to.z, low + 2.5);
      const ground = g !== undefined && low - g < 3.2;
      to.y = ground ? g + STAND : Math.max(target.at.y, low + 1) + 0.2;
      first ??= { to, ground };
      const crowded = [...this.bots.values()].some((b) => b !== bot && b.stint && Math.hypot(b.stint.to.x - to.x, b.stint.to.z - to.z) < 3);
      if (crowded || Math.hypot(this.player.pos.x - to.x, this.player.pos.z - to.z) < 3.5) continue;
      if (!this.player.blocked(new THREE.Box3(new THREE.Vector3(to.x - 1.3, to.y - 1.8, to.z - 1.3), new THREE.Vector3(to.x + 1.3, to.y + 2.2, to.z + 1.3)))) return { to, ground };
    }
    return first!;
  }

  /** Plan a bot's next step on the site, after `was`. */
  private nextStint(bot: Bot, was?: Stint): Stint {
    const s = this.site;
    const make = (kind: Stint['kind'], to: THREE.Vector3, ground: boolean, target: WorkTarget, stay: number): Stint => {
      const from = bot.pos.clone();
      const flat = Math.hypot(to.x - from.x, to.z - from.z);
      const dist = from.distanceTo(to);
      // Through the middle of the real thing it goes over the top, not through the walls.
      const mid = from.clone().lerp(to, 0.5);
      const across = !s.planned && Math.hypot(mid.x - s.center.x, mid.z - s.center.z) < s.radius * 0.6;
      const walk = bot.standing && ground && Math.abs(to.y - from.y) < 1.2 && flat < 40 && !across;
      const go = dist < 0.4 ? 0 : Math.max(0.3, dist / (walk ? (kind === 'haul' ? 9 : 13) : Math.max(20, dist * 1.1)));
      return { kind, from, to, face: kind === 'fetch' ? s.pile.clone().setY(to.y) : target.at, ground, walk, hop: walk ? 0 : Math.min(9, flat * 0.16) + (across ? 5 : 0), go, stay, t: 0, target };
    };
    if (was?.kind === 'fetch') {
      const { to, ground } = this.spotFor(bot, was.target);
      return make('haul', to, ground, was.target, 0);
    }
    if (was?.kind === 'haul') return make('place', was.to, was.ground, was.target, 0.5);
    if (was?.kind === 'place') return make('work', was.to, was.ground, was.target, 3 + Math.random() * 2);
    const block = s.claim();
    const target = this.pickTarget(block);
    // Two of them carry first, the rest start hammering at once; after that everyone does both.
    const carry = was ? block >= 0 || Math.random() < 0.5 : bot.def.id === 'scripter' || bot.def.id === 'lead';
    if (carry) {
      const to = s.pile.clone().sub(s.center).setY(0).normalize();
      to.applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 1.6).multiplyScalar(-3.2).add(s.pile);
      to.y = this.ground(to.x, to.z, s.pile.y + 2, s.pile.y) + STAND;
      return make('fetch', to, true, target, 0.4);
    }
    const { to, ground } = this.spotFor(bot, target);
    return make('work', to, ground, target, 3 + Math.random() * 2.5);
  }

  private leaveSite(bot: Bot) {
    if (bot.stint && bot.stint.target.block >= 0) this.site.release(bot.stint.target.block);
    bot.stint = undefined;
    bot.standing = false;
  }

  /** A bot in the building crew, this frame: moves it and says what it's doing. */
  private craft(bot: Bot, dt: number): { act: SiteAct; look: THREE.Vector3 } {
    let st = (bot.stint ??= this.nextStint(bot));
    st.t += dt;
    if (st.t >= st.go + st.stay) {
      bot.pos.copy(st.to);
      st = bot.stint = this.nextStint(bot, st);
    }
    const going = st.t < st.go;
    const next = st.to.clone();
    if (going) {
      const u = st.t / st.go;
      next.lerpVectors(st.from, st.to, st.walk ? u : u * u * (3 - 2 * u));
      next.y += Math.sin(Math.PI * u) * st.hop;
    }
    bot.vel.copy(next).sub(bot.pos).divideScalar(Math.max(dt, 1e-3));
    bot.pos.copy(next);
    bot.standing = going ? st.walk : st.ground;
    const busy = st.kind === 'haul' || st.kind === 'place';
    bot.avatar.setGear(busy ? 'carry' : 'site');
    bot.status = 'working';
    bot.statusText = bot.coming || (busy || st.kind === 'fetch' ? 'Fetching blocks' : CRAFT[bot.def.id]);
    if (!going && st.kind === 'work') {
      const { block } = st.target;
      if (block >= 0 && this.site.put(block)) this.sparkles.burst(st.target.at, new THREE.Color('#8fd8ff'), 12, Math.min(6, st.target.half.x * 1.6), 6, 5);
      return { act: { clip: bot.avatar.siteClip(st.ground), ground: st.ground }, look: st.face };
    }
    if (!going && st.kind === 'place') return { act: { clip: 'Place', once: true, ground: st.ground }, look: st.face };
    if (going) {
      const speed = Math.hypot(bot.vel.x, bot.vel.z);
      const look = bot.pos.clone().add(bot.vel);
      if (st.kind === 'haul') return { act: { clip: 'Carry', speed: st.walk ? speed / 5.5 : 0.35, ground: st.walk }, look };
      return { act: st.walk ? { clip: 'Run', speed: Math.min(1.4, speed / 12), ground: true } : { clip: 'Fly', speed: 1.4, ground: false }, look };
    }
    return { act: { clip: 'Place', once: true, ground: st.ground }, look: st.face };
  }

  /** Sparks and glows from the tools of a bot that's working at its spot. */
  private toolEffects(bot: Bot, dt: number) {
    const st = bot.stint;
    bot.spot.visible = false;
    const struck = bot.avatar.struck();
    if (!st || st.kind !== 'work' || st.t < st.go + 0.2) return;
    const tip = bot.avatar.hand.getWorldPosition(new THREE.Vector3());
    const often = (perSecond: number) => Math.random() < dt * perSecond;
    switch (bot.def.id) {
      case 'artist': {
        const s = 1.3 + Math.random() * 1.5;
        bot.spot.visible = true;
        bot.spot.position.copy(tip);
        bot.spot.scale.set(s, s, 1);
        (bot.spot.material as THREE.SpriteMaterial).color.set(Math.random() < 0.5 ? '#ffffff' : '#9adcff');
        if (often(30)) this.sparks.burst(tip, new THREE.Color('#ffb54a'), 2, 0.2, 6, 6);
        break;
      }
      case 'scripter':
        if (often(18)) this.sparks.burst(tip, new THREE.Color('#ffd98a'), 1, 0.2, 5, 3);
        break;
      case 'ui':
        if (often(7)) this.sparks.burst(tip, new THREE.Color(bot.def.color), 1, 0.8, 1.5, 0.5);
        break;
      default:
        if (!struck) return;
        this.sparks.burst(tip, new THREE.Color('#ffb54a'), 9, 0.3, 9, 7);
        this.site.hit(st.target.block);
    }
  }

  /** Start, keep up and close the building site. */
  private updateSite(dt: number) {
    const on = this.running;
    if (on !== this.crew) {
      this.crew = on;
      this.crewSince = this.clock;
      useTeam.setState({ running: on });
      const lead = this.bots.get('lead')!;
      if (on) {
        if (this.asked) lead.say('On it! Let’s build!', 5);
      } else {
        this.site.close();
        this.prompt = '';
        for (const b of this.bots.values()) {
          this.leaveSite(b);
          b.coming = '';
          if (!b.task && !b.queue.length) {
            b.status = 'idle';
            b.statusText = '';
          }
        }
        // Claude's own app never says it's done; here its last change was a while ago.
        if (this.didWork && Number.isFinite(this.outside) && performance.now() - this.outside < OUTSIDE_MS + 2000) this.celebrate();
      }
    }
    if (on && !this.site.open && (this.player.grounded || this.clock - this.crewSince > 1.2)) this.openSite();
    // You walked off: the crew comes along with its blueprint.
    this.siteCheck += dt;
    if (on && this.site.open && this.siteCheck > 1) {
      this.siteCheck = 0;
      const away = Math.hypot(this.player.pos.x - this.site.center.x, this.player.pos.z - this.site.center.z);
      if (away > (this.site.planned ? 45 : 90) && this.player.grounded) this.openSite();
    }
    this.site.update(dt);
  }

  // ---- every frame ---------------------------------------------------------------------------------

  update(dt: number, camera: THREE.Camera, w: number, h: number) {
    this.clock += dt;
    const now = performance.now();

    // Parts that waited too long appear anyway.
    for (const [id, since] of this.hidden) if (now - since > 6000) this.reveal([id], new THREE.Color('#ffffff'), 0);

    this.updateSite(dt);
    for (const bot of this.bots.values()) this.updateBot(bot, dt, now);
    this.updatePops(now);
    this.sparkles.update(dt);
    this.sparks.update(dt);

    for (const bot of this.bots.values()) {
      if (bot.bubble && now > bot.bubbleUntil) bot.bubble = '';
      bot.place(camera, w, h, now, bot.pos.distanceTo(camera.position) < 140, this.hud);
    }

    if (now - this.lastRoster > 180) {
      this.lastRoster = now;
      const cur = useTeam.getState().bots;
      let changed = false;
      const next = { ...cur };
      for (const b of this.bots.values()) {
        const text = b.status === 'idle' ? '' : b.statusText;
        const prev = cur[b.def.id];
        if (prev.status !== b.status || prev.text !== text || prev.done !== b.done) {
          next[b.def.id] = { status: b.status, text, done: b.done };
          changed = true;
        }
      }
      if (changed) useTeam.setState({ bots: next });
    }
  }

  private updateBot(bot: Bot, dt: number, now: number) {
    bot.phaseT += dt;
    const backlog = bot.queue.length;
    const hurry = !this.running ? 2.2 : backlog > 2 ? 2 : 1;
    if (!bot.task && bot.queue.length) {
      this.leaveSite(bot);
      bot.task = bot.queue.shift();
      bot.phase = 'travel';
      bot.phaseT = 0;
      bot.status = 'moving';
      bot.coming = '';
      bot.say(`${bot.task!.text}…`, 8);
    }
    const task = bot.task;
    const crafting = !task && this.crew && this.site.open ? this.craft(bot, dt) : null;
    let target: THREE.Vector3;
    let face: THREE.Vector3 | null = null;
    if (crafting) {
      target = bot.pos;
      face = crafting.look;
    } else if (task) {
      if (task.at) {
        // Hover off to the side of the work, toward you but not in front of your eyes, so you can see both.
        const away = this.player.pos.clone().sub(task.at).setY(0);
        if (away.lengthSq() < 1) away.set(1, 0, 0);
        away.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), bot.def.id === 'builder' || bot.def.id === 'ui' ? 0.85 : -0.85);
        const r = Math.min(40, task.job.radius);
        target = task.at
          .clone()
          .addScaledVector(away, r * 0.55 + 5)
          .add(new THREE.Vector3(0, Math.min(16, r * 0.35) + 3.5, 0));
        face = task.at;
      } else {
        // Work with no place (a script, a menu): at its spot by you, on its floating screen.
        target = this.slot(bot.def.id, this.clock);
        face = this.player.pos;
      }
    } else {
      target = this.slot(bot.def.id, this.clock);
      face = this.player.pos;
    }

    // Fly: speed grows with distance.
    const to = target.clone().sub(bot.pos);
    const dist = to.length();
    if (!crafting) {
      const maxSpeed = THREE.MathUtils.clamp(dist * 2.6, 6, 220) * (task ? hurry : 1);
      const desired = dist > 0.01 ? to.multiplyScalar(Math.min(maxSpeed, dist / Math.max(dt, 1e-3)) / dist) : to.set(0, 0, 0);
      bot.vel.lerp(desired, 1 - Math.exp(-dt * (task ? 5 : 3)));
      bot.pos.addScaledVector(bot.vel, dt);
      // Real changes are made with a bot's own tools, unless there's something to build with the site's.
      bot.avatar.setGear(task?.at && this.crew ? 'site' : 'own');
    }

    if (task && bot.phase === 'travel' && (dist < 2 || bot.phaseT > 2.6 / hurry)) {
      bot.phase = 'work';
      bot.phaseT = 0;
      bot.status = 'working';
      const color = new THREE.Color(bot.def.color);
      this.reveal(task.parts, color, Math.min(task.work * 0.8, 1.2) / hurry);
      if (task.at && !task.parts.length) this.sparkles.burst(task.at, color, 16, Math.min(12, task.job.radius), 6, 5);
    }
    if (task && bot.phase === 'work' && bot.phaseT > task.work / hurry) {
      bot.done++;
      bot.say(`${task.done}!`, 3.5);
      bot.task = undefined;
      bot.phase = 'idle';
      bot.status = bot.queue.length ? 'moving' : this.running ? 'thinking' : 'idle';
      if (!bot.queue.length) bot.statusText = this.running ? 'Waiting for the next step' : '';
    }

    // Face the work (or you), smoothly.
    const look = (bot.vel.lengthSq() > 30 && bot.phase === 'travel' ? bot.pos.clone().add(bot.vel) : face) ?? this.player.pos;
    const want = Math.atan2(-(look.x - bot.pos.x), -(look.z - bot.pos.z));
    let d = want - bot.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    bot.heading += d * (1 - Math.exp(-dt * (crafting ? 11 : 6)));
    bot.avatar.root.position.copy(bot.pos);
    bot.avatar.root.rotation.set(0, bot.heading, 0);
    const working = bot.phase === 'work' ? 1 : 0;
    bot.avatar.animate(dt, bot.vel, working, bot.status === 'thinking', crafting?.act ?? null);
    bot.avatar.root.updateMatrixWorld();
    if (crafting) {
      bot.beam.visible = bot.holo.visible = false;
      this.toolEffects(bot, dt);
      return;
    }

    // Build beam from the tool to the work, and a glow where it lands.
    const beamOn = working && task?.at;
    bot.beam.visible = !!beamOn;
    bot.spot.visible = !!beamOn;
    if (beamOn && task?.at) {
      const from = bot.avatar.hand.getWorldPosition(new THREE.Vector3());
      const wob = new THREE.Vector3(Math.sin(bot.phaseT * 9), Math.cos(bot.phaseT * 7) * 0.5, Math.cos(bot.phaseT * 11)).multiplyScalar(Math.min(6, task.job.radius * 0.4));
      const end = task.at.clone().add(wob);
      const mid = from.clone().add(end).multiplyScalar(0.5);
      const len = from.distanceTo(end);
      bot.beam.position.copy(mid);
      bot.beam.scale.set(1, len, 1);
      bot.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(from).normalize());
      (bot.beam.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(bot.phaseT * 30) * 0.25;
      bot.spot.position.copy(end);
      (bot.spot.material as THREE.SpriteMaterial).color.set(bot.def.color);
      const s = 3 + Math.sin(bot.phaseT * 20) * 0.8;
      bot.spot.scale.set(s, s, 1);
      if (Math.random() < dt * 22) this.sparkles.burst(end, new THREE.Color(bot.def.color), 2, 1.5, 5, 4);
    }
    // The floating screen for work that has no place in the world.
    const holoOn = !!(working && task && !task.at);
    bot.holo.visible = holoOn;
    if (holoOn) {
      const f = new THREE.Vector3(-Math.sin(bot.heading), 0, -Math.cos(bot.heading));
      bot.holo.position.copy(bot.pos).addScaledVector(f, 2.4).add(new THREE.Vector3(0, 0.9 + Math.sin(bot.phaseT * 3) * 0.1, 0));
      bot.holo.rotation.set(0, bot.heading, 0);
      bot.holo.scale.setScalar(Math.min(1, bot.phaseT * 5));
    }
  }

  private updatePops(now: number) {
    const DUR = 380;
    this.pops = this.pops.filter((p) => {
      const mesh = this.view.meshOf(p.id);
      if (!mesh) return false;
      const t = (now - p.start) / DUR;
      if (t < 0) return true;
      const inst = editor.doc.inst[p.id];
      if (!p.scale) {
        p.scale = mesh.scale.clone();
        if (inst && Number(inst.p.Transparency ?? 0) >= 0.999) {
          this.view.refresh([p.id]);
          return false;
        }
        mesh.visible = true;
        const at = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
        const size = Math.max(p.scale.x, p.scale.y, p.scale.z);
        this.sparkles.burst(at, p.color, size > 30 ? 10 : 5, Math.min(size, 14), 6, 6);
      }
      if (t >= 1) {
        this.view.refresh([p.id]);
        return false;
      }
      const f = Math.max(0.001, easeOutBack(t));
      mesh.scale.copy(p.scale).multiplyScalar(f);
      mesh.updateMatrix();
      mesh.updateMatrixWorld();
      return true;
    });
  }

  /** Is anything still animating that needs frames? */
  busy() {
    return this.pops.length > 0 || this.hidden.size > 0 || [...this.bots.values()].some((b) => b.task || b.queue.length);
  }
}

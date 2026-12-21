// The AI team in the world. Claude does the building through its tools; this acts it out:
// each change Claude makes is handed to the bot whose job it is (see shared/agents), which flies
// over, points its build beam, and the new parts pop in when it gets there. The Lead bot says
// what Claude is saying. Bots hover around you when they have nothing to do.

import * as THREE from 'three';
import { create } from 'zustand';
import { AGENTS, describeTool, jobsForChanges, jobSummary, splitIdeas, type AgentDef, type AgentId, type Job } from '@shared/agents';
import type { ChatMessage, Patch } from '@shared/types';
import { editor } from '../studio/editor';
import type { StudioScene } from '../studio/engine/scene';
import { BotAvatar, glowTexture } from './avatar';
import type { Player } from './player';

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
  done = 0;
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
  private n = 600;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private base: Float32Array;
  private next = 0;

  constructor(scene: THREE.Scene) {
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
      new THREE.PointsMaterial({ size: 1.1, map: glowTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }),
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
      const c = color.clone().lerp(new THREE.Color('#ffffff'), Math.random() * 0.5);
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
  /** New parts kept hidden until their bot gets there (id -> when hidden). */
  private hidden = new Map<string, number>();
  private pops: Pop[] = [];
  private running = false;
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
    this.gather(true);
    useTeam.setState({ running: false });
  }

  dispose() {
    this.revealAll();
    for (const b of this.bots.values()) b.dispose(this.view.scene);
    this.sparkles.dispose(this.view.scene);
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
    }
  }

  // ---- events from Claude ------------------------------------------------------------------------

  onAIEvent(ev: { kind: string; [k: string]: any }) {
    const lead = this.bots.get('lead')!;
    switch (ev.kind) {
      case 'start':
        this.running = true;
        this.streamText = '';
        this.didWork = false;
        lead.status = 'thinking';
        lead.statusText = 'Planning';
        lead.say('On it! Planning this with the team…', 6);
        useTeam.setState({ running: true });
        break;
      case 'tool_pending': {
        const intent = describeTool(String(ev.name ?? ''), undefined);
        const bot = this.bots.get(intent.agent)!;
        if (!bot.task) {
          bot.status = 'thinking';
          bot.statusText = PENDING[intent.agent];
          bot.say(`${PENDING[intent.agent]}…`, 8);
        }
        break;
      }
      case 'tool': {
        const intent = describeTool(String(ev.name ?? ''), ev.input, editor.doc, this.skillName);
        const bot = this.bots.get(intent.agent)!;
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
        this.running = false;
        const msg = ev.message as ChatMessage | undefined;
        const text = (msg?.parts ?? [])
          .filter((p) => p.type === 'text')
          .map((p) => (p as { text: string }).text)
          .join('\n\n');
        if (text.trim()) lead.say(bubbleText(text, 140), 9);
        for (const b of this.bots.values()) if (!b.task && !b.queue.length) b.status = 'idle';
        // Finish quickly: whatever is still queued pops in within a second or two.
        if (this.didWork) setTimeout(() => this.celebrate(), 900);
        useTeam.setState({ running: false });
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

  // ---- every frame ---------------------------------------------------------------------------------

  update(dt: number, camera: THREE.Camera, w: number, h: number) {
    this.clock += dt;
    const now = performance.now();

    // Parts that waited too long appear anyway.
    for (const [id, since] of this.hidden) if (now - since > 6000) this.reveal([id], new THREE.Color('#ffffff'), 0);

    for (const bot of this.bots.values()) this.updateBot(bot, dt, now);
    this.updatePops(now);
    this.sparkles.update(dt);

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
      bot.task = bot.queue.shift();
      bot.phase = 'travel';
      bot.phaseT = 0;
      bot.status = 'moving';
      bot.say(`${bot.task!.text}…`, 8);
    }
    const task = bot.task;
    let target: THREE.Vector3;
    let face: THREE.Vector3 | null = null;
    if (task) {
      if (task.at) {
        // Hover off to the side of the work, toward you, so you can see both.
        const away = this.player.pos.clone().sub(task.at).setY(0);
        if (away.lengthSq() < 1) away.set(1, 0, 0);
        away.normalize();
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
    const maxSpeed = THREE.MathUtils.clamp(dist * 2.6, 6, 220) * (task ? hurry : 1);
    const desired = dist > 0.01 ? to.multiplyScalar(Math.min(maxSpeed, dist / Math.max(dt, 1e-3)) / dist) : to.set(0, 0, 0);
    bot.vel.lerp(desired, 1 - Math.exp(-dt * (task ? 5 : 3)));
    bot.pos.addScaledVector(bot.vel, dt);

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
    bot.heading += d * (1 - Math.exp(-dt * 6));
    bot.avatar.root.position.copy(bot.pos);
    bot.avatar.root.rotation.set(0, bot.heading, 0);
    const working = bot.phase === 'work' ? 1 : 0;
    bot.avatar.animate(dt, bot.vel, working, !!bot.bubble && now < bot.bubbleUntil, bot.status === 'thinking');
    bot.avatar.root.updateMatrixWorld();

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

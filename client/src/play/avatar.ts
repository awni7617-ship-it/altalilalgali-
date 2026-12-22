// The characters in Play view, made in Blender (see rig.ts and blender/characters.py): you, as a
// blocky avatar that idles, walks, runs, jumps, falls and does emotes, and the AI team, each in
// their own outfit with a jetpack, flying to the work and hammering, casting, typing or painting.

import * as THREE from 'three';
import type { AgentDef, AgentId } from '@shared/agents';
import { Character, DEFAULT_LOOK, HAIRS, type BodyPart, type ClipName, type Look } from './rig';

const SKINS = ['#f5cd9b', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#f1c27d'];
const SHIRTS = ['#2f7de1', '#e5484d', '#2fbf71', '#ff9f1c', '#8e5cf7', '#14b8a6', '#f472b6'];
const PANTS = ['#2b2f3a', '#1f2a44', '#283041', '#3a5f9a', '#22333b', '#4b3621'];
const HAIR_COLORS = ['#3b2a20', '#1c1c1c', '#7a4a21', '#d9a441', '#a23b1d', '#e8e1d0'];

/** A look picked from a name, so you always look the same until you design your own. */
export function lookFor(name: string): Look {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pick = <T,>(list: readonly T[], salt: number) => list[(h >>> salt) % list.length];
  return {
    ...DEFAULT_LOOK,
    skin: pick(SKINS, 0),
    shirt: pick(SHIRTS, 3),
    pants: pick(PANTS, 7),
    hair: pick(HAIRS, 11),
    hairColor: pick(HAIR_COLORS, 13),
  };
}

/** Moves you can do from the emote menu. */
export const EMOTES: { clip: ClipName; label: string }[] = [
  { clip: 'Wave', label: 'Wave' },
  { clip: 'Cheer', label: 'Cheer' },
  { clip: 'Dance', label: 'Dance' },
  { clip: 'Point', label: 'Point' },
  { clip: 'Think', label: 'Think' },
  { clip: 'Sit', label: 'Sit' },
];

export class PlayerAvatar {
  /** At the character's middle (the player's position); the feet are 2.5 below. */
  readonly root = new THREE.Group();
  readonly char: Character;
  private emoteClip: ClipName | null = null;
  private wasGrounded = true;

  constructor(look: Look) {
    this.char = new Character({ look });
    this.char.root.position.y = -2.5;
    this.root.add(this.char.root);
  }

  setLook(look: Look) {
    this.char.setLook(look);
  }

  useAvatar(parts: Partial<Record<BodyPart, THREE.Object3D>> | null) {
    if (parts) this.char.useAvatar(parts);
    else this.char.clearAvatar();
  }

  /** Start an emote; it stops when you move or jump. */
  emote(clip: ClipName | null) {
    this.emoteClip = clip;
  }

  get emoting() {
    return this.emoteClip;
  }

  /** speed: horizontal studs/s; vy: vertical speed; wave: seconds left of a celebration wave. */
  animate(dt: number, speed: number, grounded: boolean, vy: number, wave = 0) {
    const c = this.char;
    if (speed > 0.6 || !grounded) this.emoteClip = null;
    if (!grounded) {
      if (this.wasGrounded && vy > 2) c.play('Jump', { once: true, fade: 0.1 });
      else if (vy < -6 && c.clip !== 'Fall') c.play('Fall', { fade: 0.3 });
    } else if (speed > 0.6) {
      if (speed > 21) c.play('Run', { fade: 0.2, speed: Math.min(1.6, speed / 26) });
      else c.play('Walk', { fade: 0.2, speed: THREE.MathUtils.clamp(speed / 13, 0.5, 1.6) });
      c.setSpeed(speed > 21 ? Math.min(1.6, speed / 26) : THREE.MathUtils.clamp(speed / 13, 0.5, 1.6));
    } else if (this.emoteClip) c.play(this.emoteClip, { fade: 0.25 });
    else if (wave > 0) c.play('Wave', { fade: 0.2 });
    else c.play('Idle', { fade: 0.25 });
    this.wasGrounded = grounded;
    c.update(dt);
  }

  dispose() {
    this.char.dispose();
  }
}

// ---- the AI team ----------------------------------------------------------------------------------

interface Outfit {
  look: Look;
  wear: string[];
  work: ClipName;
  /** The effect point the build beam comes from. */
  tip: string;
  /** What it wears, holds and does on the building site while Claude works. */
  site: { wear: string[]; tool: string; clip: ClipName; tip: string };
}

/** What a bot is busy with in the building crew (see team.ts), for this frame. */
export interface SiteAct {
  clip: ClipName;
  speed?: number;
  once?: boolean;
  /** Feet on the ground: no jetpack, no hovering. */
  ground: boolean;
}

/** What it has in its hands: its own things, its site tool, or a block for the build. */
export type Gear = 'own' | 'site' | 'carry';

/** Seconds into the clip that the hammer lands (blender/characters.py). */
const HIT: Partial<Record<ClipName, number>> = { Hammer: 8 / 30, Build: 6 / 30 };

const OUTFITS: Record<AgentId, Outfit> = {
  lead: {
    look: { skin: '#f1c27d', shirt: '#ffc531', pants: '#2b3a55', shoes: '#1d1f26', sleeves: 'short', face: 'grin' },
    wear: ['Cap', 'Clipboard', 'Jetpack'],
    work: 'Point',
    tip: 'Tip_Hand',
    site: { wear: ['HardHat', 'Jetpack'], tool: 'Hammer', clip: 'Hammer', tip: 'Tip_Hammer' },
  },
  builder: {
    look: { skin: '#8d5524', shirt: '#ff7a2f', pants: '#3a5f9a', shoes: '#4b3621', sleeves: 'short', face: 'focus' },
    wear: ['HardHat', 'Hammer', 'Jetpack'],
    work: 'Build',
    tip: 'Tip_Hammer',
    site: { wear: ['HardHat', 'Jetpack'], tool: 'Hammer', clip: 'Hammer', tip: 'Tip_Hammer' },
  },
  artist: {
    look: { skin: '#ffdbac', shirt: '#b46bff', pants: '#3a2a5c', shoes: '#1d1f26', sleeves: 'long', face: 'wink' },
    wear: ['WizardHat', 'Wand', 'Jetpack'],
    work: 'Cast',
    tip: 'Tip_Wand',
    site: { wear: ['HardHat', 'Mask', 'Jetpack'], tool: 'Torch', clip: 'Weld', tip: 'Tip_Torch' },
  },
  scripter: {
    look: { skin: '#c68642', shirt: '#2fcf7a', pants: '#22333b', shoes: '#1d1f26', sleeves: 'long', hairColor: '#1c1c1c', face: 'focus' },
    wear: ['HairShort', 'Headset', 'Glasses', 'Tablet', 'Jetpack'],
    work: 'Type',
    tip: 'Tip_Hand',
    site: { wear: ['HairShort', 'HardHat', 'Glasses', 'Jetpack'], tool: 'Drill', clip: 'Drill', tip: 'Tip_Drill' },
  },
  ui: {
    look: { skin: '#f5cd9b', shirt: '#3b9dff', pants: '#f2f2ee', shoes: '#3b9dff', sleeves: 'short', hairColor: '#a23b1d', face: 'happy' },
    wear: ['HairLong', 'Beret', 'Brush', 'Jetpack'],
    work: 'Paint',
    tip: 'Tip_Brush',
    site: { wear: ['HairLong', 'HardHat', 'Jetpack'], tool: 'Roller', clip: 'Roll', tip: 'Tip_Roller' },
  },
};

let glowTex: THREE.Texture | undefined;
/** A soft round dot for glows and sparkles. */
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export class BotAvatar {
  /** At the bot's middle; the feet are 2.6 below. */
  readonly root = new THREE.Group();
  /** Where the build beam starts (the tool's tip), in world space after update. */
  readonly hand = new THREE.Object3D();
  readonly char: Character;
  private pivot = new THREE.Group();
  private outfit: Outfit;
  private flames: THREE.Sprite[] = [];
  private mounted = false;
  private t = Math.random() * 10;
  private lean = new THREE.Vector2();
  private party = 0;
  private partyClip: ClipName = 'Cheer';
  private gear: Gear = 'own';
  private lastClipTime = 0;
  private bob = 0;

  constructor(def: AgentDef) {
    this.outfit = OUTFITS[def.id];
    this.char = new Character({ look: this.outfit.look, wear: this.outfit.wear, accent: def.color });
    this.char.root.position.y = -2.6;
    this.pivot.add(this.char.root);
    this.root.add(this.pivot);
    this.hand.position.set(1.4, -0.6, -0.4);
    this.root.add(this.hand);
    const color = new THREE.Color(def.color).lerp(new THREE.Color('#fff2b0'), 0.6);
    for (let i = 0; i < 2; i++) {
      const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      f.scale.set(0.7, 1.1, 1);
      this.flames.push(f);
    }
  }

  /** Swap tools (and hats): its own gear, or the building site's. */
  setGear(gear: Gear) {
    if (gear === this.gear) return;
    this.gear = gear;
    const { wear, site } = this.outfit;
    this.char.setWear(gear === 'own' ? wear : [...site.wear, gear === 'carry' ? 'Crate' : site.tool]);
    this.holdTip();
  }

  /** Its clip for working at a spot on the site: on its feet, or up in the air. */
  siteClip(ground: boolean): ClipName {
    const { clip } = this.outfit.site;
    return clip === 'Hammer' && !ground ? 'Build' : clip;
  }

  /** True once per hammer blow. */
  struck(): boolean {
    const at = HIT[this.char.clip as ClipName];
    const t = this.char.clipTime;
    const was = this.lastClipTime;
    this.lastClipTime = t;
    return at !== undefined && (was <= t ? was < at && t >= at : t >= at || was < at);
  }

  private holdTip() {
    const tip = this.char.node(this.gear === 'own' ? this.outfit.tip : this.outfit.site.tip);
    if (!tip) return;
    this.hand.position.set(0, 0, 0);
    tip.add(this.hand);
  }

  /** Once the model is in: fix the beam to the tool and the flames to the jetpack. */
  private mount() {
    if (this.mounted || !this.char.loaded) return;
    this.mounted = true;
    this.holdTip();
    ['Flame_L', 'Flame_R'].forEach((n, i) => {
      const at = this.char.node(n);
      if (!at) return;
      this.flames[i].position.set(0, -0.45, 0);
      at.add(this.flames[i]);
    });
  }

  /** Cheer (or dance) for a couple of seconds. */
  celebrate(dance = false) {
    this.party = 2.6;
    this.partyClip = dance ? 'Dance' : 'Cheer';
  }

  /** vel: world velocity; working: 0..1; thinking: waiting on Claude; act: its part in the building crew. */
  animate(dt: number, vel: THREE.Vector3, working: number, thinking = false, act: SiteAct | null = null) {
    this.mount();
    this.t += dt;
    this.party = Math.max(0, this.party - dt);
    const speed = vel.length();
    const c = this.char;
    if (act) c.play(act.clip, { fade: 0.18, speed: act.speed ?? 1, once: act.once });
    else if (working > 0) c.play(this.gear === 'own' ? this.outfit.work : this.siteClip(false), { fade: 0.2, speed: 1 });
    else if (this.party > 0) c.play(this.partyClip, { fade: 0.25 });
    else if (thinking && this.outfit.work === 'Point') c.play('Think', { fade: 0.3 });
    else c.play('Fly', { fade: 0.3, speed: 1 + Math.min(1, speed / 40) });
    // Lean into the direction of travel (in the bot's own frame), from the middle of the body.
    const inv = new THREE.Quaternion().copy(this.root.quaternion).invert();
    const local = vel.clone().applyQuaternion(inv);
    const k = 1 - Math.exp(-dt * 6);
    const air = act?.ground ? 0 : 1;
    this.lean.x += (THREE.MathUtils.clamp(local.z * 0.012, -0.5, 0.5) * air - this.lean.x) * k;
    this.lean.y += (THREE.MathUtils.clamp(-local.x * 0.012, -0.4, 0.4) * air - this.lean.y) * k;
    this.pivot.rotation.set(this.lean.x, 0, this.lean.y);
    this.bob += (air - this.bob) * (1 - Math.exp(-dt * 10));
    this.pivot.position.y = Math.sin(this.t * 2.2) * 0.18 * this.bob;
    const f = (1 + Math.min(1.5, speed / 22) + Math.sin(this.t * 40) * 0.15) * Math.max(0.001, this.bob);
    for (const fl of this.flames) fl.scale.set(0.55 * f, 1.0 * f, 1);
    c.update(dt);
  }

  dispose() {
    for (const f of this.flames) (f.material as THREE.Material).dispose();
    this.char.dispose();
  }
}

export function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

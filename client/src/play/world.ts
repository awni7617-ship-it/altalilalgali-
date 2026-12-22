// The Play view's 3D world: your game drawn by the Studio's scene, you as a character, the AI
// team flying around, live particles, and the controls (drag to look, pinch or wheel to zoom,
// WASD/joystick to walk, tap something to point Claude at it).

import * as THREE from 'three';
import { create } from 'zustand';
import { boundsOf, partsUnder } from '@shared/geometry';
import { api } from '../api';
import { editor, onAIEvent, onAIPatch, useEditorUI } from '../studio/editor';
import { StudioScene } from '../studio/engine/scene';
import { tagName } from '@shared/avatar';
import { loadAvatar, useAvatar } from '../lib/avatar';
import { lookFor } from './avatar';
import { usePlayChat } from './chat';
import { loadAvatarParts } from './avatarModel';
import { Effects } from './effects';
import { input, Player } from './player';
import { Team } from './team';

/** What you tapped in the world (Claude gets it as the selection). */
export const usePlaySel = create<{ id: string | null; name: string; cls: string }>(() => ({ id: null, name: '', cls: '' }));

export const isPhone = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

const BOX_EDGES = (() => {
  const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
  return g;
})();

export class PlayWorld {
  readonly view: StudioScene;
  readonly player: Player;
  readonly team: Team;
  private effects: Effects;
  private labels: HTMLDivElement;
  private tag: HTMLDivElement;
  private sel: THREE.LineSegments;
  private disposers: (() => void)[] = [];
  private spawned = false;
  private thumbTimer: ReturnType<typeof setInterval>;
  private lastThumb = -1;
  private host: HTMLElement;
  private alive = true;
  private frame = 0;
  private name: string;
  private modelKey = '';

  constructor(host: HTMLElement, opts: { name: string }) {
    this.host = host;
    const phone = isPhone();
    this.view = new StudioScene(host);
    this.view.setClean(true);
    this.view.setPlaying(true);
    this.view.cam.enabled = false;
    if (phone) this.view.setQuality({ pixelRatio: Math.min(window.devicePixelRatio, 1.6), shadowSize: 1024 });
    const canvas = this.view.renderer.domElement;
    canvas.classList.add('play-canvas');

    this.labels = document.createElement('div');
    this.labels.className = 'play-labels';
    host.appendChild(this.labels);
    this.tag = document.createElement('div');
    this.tag.className = 'player-tag';
    this.tag.textContent = opts.name;
    this.labels.appendChild(this.tag);

    this.name = opts.name;
    this.player = new Player(this.view, lookFor(opts.name));
    this.team = new Team(this.view, this.labels, this.player);
    // You look like your avatar (Avatar page), and change the moment it does.
    this.applyAvatar();
    void loadAvatar();
    this.disposers.push(useAvatar.subscribe((s, prev) => s.prefs !== prev.prefs || s.loaded !== prev.loaded ? this.applyAvatar() : undefined));
    this.effects = new Effects(this.view, phone);

    this.sel = new THREE.LineSegments(BOX_EDGES, new THREE.LineBasicMaterial({ color: 0xffe14d, depthTest: false, transparent: true, opacity: 0.95 }));
    this.sel.visible = false;
    this.sel.renderOrder = 20;
    this.sel.matrixAutoUpdate = false;
    this.view.scene.add(this.sel);

    // Stand on the spawn once the place has loaded (and again whenever it's replaced).
    const trySpawn = () => {
      if (!useEditorUI.getState().meta) return;
      this.player.respawn();
      this.team.gather(true);
      this.spawned = true;
    };
    this.disposers.push(
      editor.on((ids, source) => {
        if (ids === 'all' && (source === 'init' || !this.spawned)) setTimeout(trySpawn, 0);
        if (usePlaySel.getState().id) this.placeSel();
      }),
      useEditorUI.subscribe((s, prev) => {
        if (s.meta && !prev.meta && !this.spawned) setTimeout(trySpawn, 0);
      }),
      // The crew gets to work the moment you press Send, and until the build is done.
      usePlayChat.subscribe((s) => this.team.setBuilding(s.running, s.asked)),
      onAIEvent((ev) => this.team.onAIEvent(ev)),
      onAIPatch((patch) => this.team.onPatch(patch)),
      usePlaySel.subscribe(() => this.placeSel()),
    );
    trySpawn();
    this.team.setBuilding(usePlayChat.getState().running, usePlayChat.getState().asked);

    // Claude's view_game: show every part (even ones a bot hasn't "built" yet).
    editor.setScreenshotHandler(async (o) => this.capture({ ...o, maxWidth: 1280 }));

    this.view.tick = (dt) => {
      if (!this.alive) return false;
      this.player.step(dt);
      const w = this.host.clientWidth;
      const h = this.host.clientHeight;
      if (++this.frame % 30 === 0) {
        const r = this.host.parentElement?.querySelector('.play-left')?.getBoundingClientRect();
        const box = this.host.getBoundingClientRect();
        this.team.hud = r ? { right: r.right - box.left, bottom: r.bottom - box.top } : { right: 0, bottom: 0 };
      }
      this.team.update(dt, this.view.camera, w, h);
      this.effects.update(dt, this.view.camera, this.view.renderer.domElement.height);
      this.placeTag(w, h);
      return true;
    };

    this.bindInput(canvas);

    // Handy from the browser console (and for tests): window.zestPlay.player.pos
    (window as unknown as { zestPlay?: PlayWorld }).zestPlay = this;

    // Dashboard picture now and then.
    this.thumbTimer = setInterval(() => this.saveThumb(), 45000);
    const first = setTimeout(() => this.saveThumb(), 6000);
    this.disposers.push(() => clearTimeout(first));
  }

  dispose() {
    this.alive = false;
    const w = window as unknown as { zestPlay?: PlayWorld };
    if (w.zestPlay === this) delete w.zestPlay;
    this.saveThumb();
    clearInterval(this.thumbTimer);
    this.disposers.forEach((f) => f());
    editor.setScreenshotHandler(undefined);
    this.team.dispose();
    this.effects.dispose();
    this.player.dispose();
    this.view.scene.remove(this.sel);
    (this.sel.material as THREE.Material).dispose();
    this.view.tick = undefined;
    this.view.dispose();
    this.labels.remove();
    usePlaySel.setState({ id: null, name: '', cls: '' });
    input.x = input.y = 0;
    input.jump = false;
    input.keys.clear();
  }

  /** A picture of the game with everything showing. */
  capture(opts: { focus?: string[]; angle?: string; maxWidth?: number; quality?: number; gui?: boolean } = {}): string {
    const hidden = this.team.hiddenMeshes();
    hidden.forEach((m) => (m.visible = true));
    this.sel.visible = false;
    const site = this.team.site.root.visible;
    this.team.site.root.visible = false; // the crew's blueprint isn't part of the game
    try {
      return this.view.capture(opts);
    } finally {
      this.team.site.root.visible = site;
      hidden.forEach((m) => (m.visible = false));
      this.placeSel();
    }
  }

  private saveThumb() {
    const id = useEditorUI.getState().meta?.id;
    if (!id || editor.docVersion === this.lastThumb || !this.spawned) return;
    this.lastThumb = editor.docVersion;
    try {
      const data = __ARTIFACT__ ? this.capture({ maxWidth: 320, quality: 0.6, gui: false }) : this.capture({ maxWidth: 480, quality: 0.75 });
      void api.saveThumb(id, data).catch(() => undefined);
    } catch {
      /* ignore */
    }
  }

  /** Hold still while the real game runs in front of this. */
  set paused(on: boolean) {
    this.view.paused = on;
    input.x = input.y = 0;
    input.jump = false;
    input.keys.clear();
  }

  /** Where you are, for Claude ("build it right here"). */
  where(): number[] {
    const p = this.player.pos;
    return [Math.round(p.x), Math.round(p.y - 2.5), Math.round(p.z)];
  }

  respawn() {
    this.player.respawn();
    this.team.gather(true);
  }

  private applyAvatar() {
    const { prefs, loaded, saved } = useAvatar.getState();
    this.tag.textContent = tagName(prefs, this.name);
    if (!loaded) return;
    this.player.avatar.setLook(saved ? prefs.look : lookFor(this.name));
    const model = prefs.use3d ? prefs.model : null;
    const want = model ? `${model.base}${model.obj}${model.at}` : '';
    if (want === this.modelKey) return;
    this.modelKey = want;
    if (!model) {
      this.player.avatar.useAvatar(null);
      return;
    }
    loadAvatarParts(model)
      .then((parts) => {
        if (this.alive && this.modelKey === want) this.player.avatar.useAvatar(parts);
      })
      .catch((e: Error) => {
        console.warn('[avatar] 3D avatar didn’t load:', e.message);
        if (this.alive && this.modelKey === want) this.player.avatar.useAvatar(null);
      });
  }

  private placeTag(w: number, h: number) {
    const v = this.player.pos.clone().add(new THREE.Vector3(0, 3.8, 0)).project(this.view.camera);
    const show = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
    this.tag.style.display = show ? '' : 'none';
    if (show) this.tag.style.transform = `translate3d(${(((v.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - v.y) / 2) * h).toFixed(1)}px, 0)`;
  }

  private placeSel() {
    const id = usePlaySel.getState().id;
    const parts = id && editor.doc.inst[id] ? partsUnder(editor.doc, [id]) : [];
    const b = parts.length ? boundsOf(parts) : undefined;
    if (!b) {
      this.sel.visible = false;
      if (id && !editor.doc.inst[id]) usePlaySel.setState({ id: null, name: '', cls: '' });
      return;
    }
    this.sel.matrix.compose(new THREE.Vector3(...b.center), new THREE.Quaternion(), new THREE.Vector3(b.size[0] + 0.3, b.size[1] + 0.3, b.size[2] + 0.3));
    this.sel.matrixWorld.copy(this.sel.matrix);
    this.sel.visible = true;
  }

  select(id: string | null) {
    const inst = id ? editor.doc.inst[id] : undefined;
    usePlaySel.setState(inst ? { id: inst.id, name: inst.name, cls: inst.cls } : { id: null, name: '', cls: '' });
  }

  // ---- controls ----------------------------------------------------------------------------

  private bindInput(canvas: HTMLCanvasElement) {
    const pointers = new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>();
    let pinch = 0;
    let moved = 0;
    const sens = () => (isPhone() ? 0.0075 : 0.0055);

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
      try {
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        /* already gone */
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
      if (pointers.size === 1) moved = 0;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (pointers.size === 1) this.player.turn(dx * sens(), dy * sens());
      else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) this.player.zoom(pinch / d);
        pinch = d;
      }
    };
    const up = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (!p) return;
      const tap = moved < 10 && performance.now() - p.t < 350 && pointers.size === 0 && (e.pointerType !== 'mouse' || e.button === 0);
      if (tap) this.tapAt(e.clientX, e.clientY);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.player.zoom(Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0022));
    };
    const ctx = (e: Event) => e.preventDefault();
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    const keyDown = (e: KeyboardEvent) => {
      if (typing() || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        input.keys.add(k);
        e.preventDefault();
      }
      if (k === 'r' && !e.repeat) this.respawn();
      if (k === 'escape') this.select(null);
    };
    const keyUp = (e: KeyboardEvent) => input.keys.delete(e.key.toLowerCase());
    const blur = () => input.keys.clear();

    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('contextmenu', ctx);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', blur);
    this.disposers.push(() => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('contextmenu', ctx);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', blur);
    });
  }

  private tapAt(x: number, y: number) {
    const hit = this.view.raycast(x, y);
    if (!hit) return this.select(null);
    const inst = editor.doc.inst[hit.id];
    if (!inst || inst.name === 'Baseplate' || inst.cls === 'Terrain') return this.select(null);
    const id = this.view.selectableFor(hit.id, false);
    this.select(usePlaySel.getState().id === id ? null : id);
  }
}

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ls } from '../lib/ls';
import { api } from '../api';
import { setSpawnPointProvider } from './actions';
import { editor, useEditorUI } from './editor';
import { StudioScene } from './engine/scene';
import { GuiOverlay } from './GuiOverlay';
import { openContextMenu } from './ContextMenu';

const GameView = lazy(() => import('../game/view/GameView'));

let activeScene: StudioScene | undefined;
export const getScene = () => activeScene;

/** Where the camera was when the view closed (switching to the thumbnail designer and back). */
let lastPose: { projectId: string; shot: ReturnType<StudioScene['getShot']> } | null = null;

export function Viewport({ projectId, name }: { projectId: string; name: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const playing = useEditorUI((s) => s.playing);
  const tool = useEditorUI((s) => s.tool);
  const meta = useEditorUI((s) => s.meta);

  useEffect(() => {
    const el = host.current!;
    const scene = new StudioScene(el);
    activeScene = scene;
    const pid = useEditorUI.getState().meta?.id;
    if (lastPose && pid && lastPose.projectId === pid) scene.setShot(lastPose.shot);
    setSpawnPointProvider(() => scene.spawnPoint());
    editor.setScreenshotHandler(async (opts) => scene.capture({ ...opts, maxWidth: 1280 }));

    const canvas = scene.renderer.domElement;
    let down: { x: number; y: number; id?: string; shift: boolean; ctrl: boolean; alt: boolean; button: number; t: number; touch?: boolean } | null = null;
    let boxStart: { x: number; y: number } | null = null;
    let fingers = 0;
    // Fingers: a drag on empty space (or an unpicked part) turns the camera; only a part that is
    // already picked can be dragged, so a stray swipe never moves things.
    scene.cam.hitsPart = (x, y) => {
      const hit = scene.raycast(x, y);
      return !!hit && useEditorUI.getState().selection.includes(scene.selectableFor(hit.id, false));
    };
    scene.cam.busy = () => !!scene.tc.dragging || scene.resizing;

    const onDown = (e: PointerEvent) => {
      if (useEditorUI.getState().playing) return;
      const touch = e.pointerType === 'touch';
      if (touch && ++fingers > 1) {
        // A second finger means pan/zoom: drop the tap or move the first finger started.
        if (down) scene.endDrag();
        down = null;
        boxStart = null;
        setBox(null);
        return;
      }
      canvas.focus();
      if (e.button !== 0 || e.altKey) {
        down = { x: e.clientX, y: e.clientY, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, button: e.button, t: Date.now() };
        return;
      }
      if (scene.tc.dragging || scene.tc.axis) return; // gizmo grabbed it
      if (scene.pointerDownHandles(e)) return;
      const hit = scene.raycast(e.clientX, e.clientY);
      down = { x: e.clientX, y: e.clientY, id: hit?.id, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, button: 0, t: Date.now(), touch };
      if (hit) {
        const target = scene.selectableFor(hit.id, e.altKey);
        const ui = useEditorUI.getState();
        if (touch && !ui.selection.includes(target)) return; // a tap picks it (on release); a swipe turns the camera
        if (!ui.selection.includes(target) && !down.ctrl && !down.shift) ui.select([target]);
        if (!down.ctrl && !down.shift && ui.tool !== 'scale') {
          scene.beginDragMove(e, hit.point);
        }
      } else if (!touch) boxStart = { x: e.clientX, y: e.clientY };
    };

    const onMove = (e: PointerEvent) => {
      if (scene.pointerMoveHandles(e)) return;
      if (down && down.button === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 3) {
        if (scene.moveDrag(e)) return;
        if (boxStart) setBox({ a: boxStart, b: { x: e.clientX, y: e.clientY } });
        return;
      }
      if (!down && e.target === canvas && !useEditorUI.getState().playing) {
        const hit = scene.raycast(e.clientX, e.clientY);
        scene.setHover(hit ? scene.selectableFor(hit.id, e.altKey) : null);
      }
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') fingers = Math.max(0, fingers - 1);
      if (scene.pointerUpHandles()) {
        down = null;
        return;
      }
      const wasDrag = scene.endDrag();
      const d = down;
      down = null;
      const ui = useEditorUI.getState();
      if (boxStart) {
        const moved = Math.hypot(e.clientX - boxStart.x, e.clientY - boxStart.y) > 4;
        if (moved) {
          const ids = scene.boxSelect(boxStart, { x: e.clientX, y: e.clientY });
          ui.select(e.shiftKey || e.ctrlKey ? [...ui.selection, ...ids] : ids);
        } else if (d && !d.ctrl && !d.shift) ui.select([]);
        boxStart = null;
        setBox(null);
        return;
      }
      if (!d) return;
      const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4;
      if (d.button === 2 && !moved && scene.cam.wasClick()) {
        const hit = scene.raycast(e.clientX, e.clientY);
        if (hit) {
          const target = scene.selectableFor(hit.id, e.altKey);
          if (!ui.selection.includes(target)) ui.select([target]);
        }
        openContextMenu(e.clientX, e.clientY);
        return;
      }
      if (d.button !== 0 || moved || wasDrag && moved) return;
      if (d.id) {
        const target = scene.selectableFor(d.id, d.alt);
        if (d.ctrl || d.shift) ui.select(ui.selection.includes(target) ? ui.selection.filter((x) => x !== target) : [...ui.selection, target]);
        else ui.select([target]);
      } else if (d.touch) ui.select([]);
    };

    const onDbl = (e: MouseEvent) => {
      const hit = scene.raycast(e.clientX, e.clientY);
      if (hit) {
        const id = scene.selectableFor(hit.id, e.altKey);
        useEditorUI.getState().select([id]);
      }
    };
    const onLeave = () => scene.setHover(null);

    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    canvas.addEventListener('dblclick', onDbl);
    canvas.addEventListener('pointerleave', onLeave);

    // Thumbnail for the dashboard every so often, and on leave.
    let lastThumb = 0;
    const thumb = () => {
      const id = useEditorUI.getState().meta?.id;
      if (!id || editor.docVersion === lastThumb || useEditorUI.getState().playing) return;
      lastThumb = editor.docVersion;
      try {
        const data = __ARTIFACT__ ? scene.capture({ maxWidth: 320, quality: 0.6, gui: false }) : scene.capture({ maxWidth: 480, quality: 0.75 });
        void api.saveThumb(id, data).catch(() => undefined);
      } catch {
        /* ignore */
      }
    };
    const thumbTimer = setInterval(thumb, 45000);
    const first = setTimeout(thumb, 4000);

    return () => {
      const id = useEditorUI.getState().meta?.id;
      lastPose = id ? { projectId: id, shot: scene.getShot() } : null;
      thumb();
      clearInterval(thumbTimer);
      clearTimeout(first);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.removeEventListener('pointerleave', onLeave);
      editor.setScreenshotHandler(undefined);
      scene.dispose();
      activeScene = undefined;
    };
  }, []);

  useEffect(() => {
    if (activeScene) activeScene.paused = playing;
  }, [playing]);
  const stop = () => useEditorUI.getState().set({ playing: false });

  return (
    <div className={`viewport tool-${tool}`} ref={host}>
      <GuiOverlay />
      {box && (
        <div
          className="box-select"
          style={{
            left: Math.min(box.a.x, box.b.x) - (host.current?.getBoundingClientRect().left ?? 0),
            top: Math.min(box.a.y, box.b.y) - (host.current?.getBoundingClientRect().top ?? 0),
            width: Math.abs(box.a.x - box.b.x),
            height: Math.abs(box.a.y - box.b.y),
          }}
        />
      )}
      {playing && (
        <Suspense fallback={<div className="viewport-loading">Starting your game…</div>}>
          <GameView
            embedded
            projectId={projectId}
            name={name}
            building={false}
            onStop={stop}
            onFix={(text) => {
              const ui = useEditorUI.getState();
              ui.set({ playing: false, ask: text, panels: { ...ui.panels, ai: true } });
            }}
          />
        </Suspense>
      )}
      {!meta && <div className="viewport-loading">Loading game…</div>}
      <ViewHints />
    </div>
  );
}

function ViewHints() {
  const [hide, setHide] = useState(() => ls.get('zest.hints') === '0');
  if (hide) return null;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return (
    <div className="view-hints">
      {touch ? (
        <span>
          <kbd>1 finger</kbd> turn · <kbd>2 fingers</kbd> move &amp; zoom · tap a part to pick it, then drag it to move it
        </span>
      ) : (
        <span>
          <kbd>Right-drag</kbd> look · <kbd>WASD</kbd>/<kbd>QE</kbd> fly · <kbd>Wheel</kbd> zoom · <kbd>Middle-drag</kbd> pan · <kbd>Alt</kbd>+drag orbit · <kbd>F</kbd> focus
        </span>
      )}
      <button
        onClick={() => {
          ls.set('zest.hints', '0');
          setHide(true);
        }}
      >
        ✕
      </button>
    </div>
  );
}

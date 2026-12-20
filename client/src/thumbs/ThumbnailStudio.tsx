// The thumbnail designer: pose a shot of the game in 3D, grade it, put a title and stickers on
// it (or let Claude design it), and download a PNG at Roblox's sizes. Shown in the studio's
// Thumbnails view, so the open game is the one being pictured.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { askConfirm, askText } from '../components/Dialogs';
import { fileBase, saveFile, type SaveResult } from '../lib/files';
import { editor, useEditorUI } from '../studio/editor';
import { StudioScene } from '../studio/engine/scene';
import { Glyph } from '../studio/icons';
import {
  DEFAULT_LOOK,
  layerId,
  LOOK_PRESETS,
  newDesign,
  SHAPES,
  shortTitle,
  THUMB_FONTS,
  THUMB_SIZES,
  THUMB_TEMPLATES,
  type ImageLayer,
  type Layer,
  type ShapeKind,
  type ShapeLayer,
  type TextLayer,
  type ThumbDesign,
  type ThumbKind,
  type ThumbTemplate,
} from '@shared/thumbs';
import { designWithClaude, IDEAS } from './claude';
import { ColorInput, Field, MenuButton, PaintInput, Segmented, ShadowInput, Slider, StrokeInput, Toggle } from './controls';
import { anchorOffset, canvasToBlob, drawDesign, ensureFonts, layerSize, renderDesign } from './render';
import {
  addDesign,
  addLayer,
  change,
  changeLayer,
  commit,
  currentDesign,
  duplicateLayer,
  flushSave,
  loadThumbs,
  MAX_DESIGNS,
  moveLayer,
  openDesign,
  redo,
  removeDesign,
  removeLayer,
  renameDesign,
  select,
  setPreview,
  undo,
  useThumbs,
} from './store';

// ---- layer presets --------------------------------------------------------------------------------

const mkText = (o: Partial<TextLayer> & Pick<TextLayer, 'text'>): TextLayer => ({
  id: layerId(),
  type: 'text',
  x: 0.5,
  y: 0.5,
  rotation: 0,
  opacity: 1,
  font: 'luckiest',
  size: 0.14,
  fill: '#ffffff',
  ...o,
});

const mkShape = (o: Partial<ShapeLayer> & Pick<ShapeLayer, 'shape'>): ShapeLayer => ({
  id: layerId(),
  type: 'shape',
  x: 0.5,
  y: 0.5,
  rotation: 0,
  opacity: 1,
  w: 0.3,
  h: 0.3,
  fill: '#ff3b5c',
  ...o,
});

const SOFT_SHADOW = { color: 'rgba(0,0,0,0.45)', blur: 0.12, dx: 0, dy: 0.05 };

const TEXT_PRESETS: { name: string; make: (title: string) => TextLayer }[] = [
  {
    name: 'Big 3D title',
    make: (t) =>
      mkText({ name: 'Title', text: t, size: 0.16, y: 0.8, rotation: -3, uppercase: true, fill: { from: '#fff27a', to: '#ff9d00' }, stroke: { color: '#2a1600', width: 0.1 }, extrude: { color: '#7a3b00', depth: 0.08 }, shadow: { color: 'rgba(0,0,0,0.5)', blur: 0.25, dx: 0, dy: 0.1 } }),
  },
  { name: 'Outlined subtitle', make: () => mkText({ name: 'Subtitle', text: 'NEW UPDATE', font: 'lilita', size: 0.08, y: 0.62, uppercase: true, stroke: { color: '#111827', width: 0.12 } }) },
  { name: 'Bubbly simulator', make: (t) => mkText({ name: 'Title', text: t, font: 'fredoka', size: 0.14, y: 0.2, uppercase: true, fill: { from: '#7cf8ff', to: '#3b82f6' }, stroke: { color: '#ffffff', width: 0.15 }, extrude: { color: '#1e3a8a', depth: 0.07 } }) },
  { name: 'Neon glow', make: () => mkText({ name: 'Neon', text: 'NEON', font: 'bungee', size: 0.12, fill: '#e9fdff', stroke: { color: '#00d9ff', width: 0.05 }, shadow: { color: 'rgba(0,217,255,0.95)', blur: 0.7, dx: 0, dy: 0 } }) },
  { name: 'Clean caption', make: () => mkText({ name: 'Caption', text: 'Play now', font: 'montserrat', size: 0.06, y: 0.9, shadow: { color: 'rgba(0,0,0,0.6)', blur: 0.3, dx: 0, dy: 0.06 } }) },
  { name: 'Comic shout', make: () => mkText({ name: 'Shout', text: 'BOOM!', font: 'bangers', size: 0.15, rotation: -8, spacing: 0.04, fill: { from: '#ffe14d', to: '#ff3b3b' }, stroke: { color: '#1f0a00', width: 0.1 }, extrude: { color: '#5c0b0b', depth: 0.07 } }) },
  { name: 'Spooky', make: () => mkText({ name: 'Spooky', text: 'DON’T LOOK', font: 'creepster', size: 0.13, fill: { from: '#ff3b3b', to: '#7f0000' }, stroke: { color: '#000000', width: 0.06 }, shadow: { color: 'rgba(255,0,0,0.55)', blur: 0.45, dx: 0, dy: 0 } }) },
  { name: 'Pixel', make: () => mkText({ name: 'Pixel', text: 'LEVEL UP', font: 'pixel', size: 0.06, fill: '#ffffff', stroke: { color: '#000000', width: 0.14 }, extrude: { color: '#000000', depth: 0.12 } }) },
];

const STICKERS: { name: string; make: () => ShapeLayer }[] = [
  { name: 'NEW! burst', make: () => mkShape({ name: 'NEW!', shape: 'burst', w: 0.3, h: 0.3, x: 0.85, y: 0.2, rotation: 12, fill: { from: '#ff3b5c', to: '#ffb020' }, stroke: { color: '#ffffff', width: 0.05 }, shadow: SOFT_SHADOW, label: { text: 'NEW!', font: 'luckiest', color: '#ffffff', size: 0.24, stroke: { color: '#7a0019', width: 0.12 } } }) },
  { name: 'UPDATE ribbon', make: () => mkShape({ name: 'UPDATE', shape: 'ribbon', w: 0.66, h: 0.15, x: 0.22, y: 0.12, rotation: -6, fill: { from: '#22c55e', to: '#15803d' }, stroke: { color: '#052e16', width: 0.08 }, shadow: SOFT_SHADOW, label: { text: 'UPDATE', font: 'lilita', color: '#ffffff', size: 0.62, stroke: { color: '#052e16', width: 0.1 } } }) },
  { name: '2X star', make: () => mkShape({ name: '2X', shape: 'star', w: 0.28, h: 0.28, x: 0.86, y: 0.74, rotation: -10, fill: { from: '#a855f7', to: '#6d28d9' }, stroke: { color: '#ffffff', width: 0.06 }, shadow: SOFT_SHADOW, label: { text: '2X', font: 'luckiest', color: '#ffffff', size: 0.3, stroke: { color: '#3b0764', width: 0.12 } } }) },
  { name: 'FREE circle', make: () => mkShape({ name: 'FREE', shape: 'circle', w: 0.24, h: 0.24, x: 0.14, y: 0.22, rotation: -8, fill: { from: '#4ade80', to: '#16a34a' }, stroke: { color: '#ffffff', width: 0.07 }, shadow: SOFT_SHADOW, label: { text: 'FREE', font: 'luckiest', color: '#ffffff', size: 0.3, stroke: { color: '#14532d', width: 0.12 } } }) },
  { name: 'VIP shield', make: () => mkShape({ name: 'VIP', shape: 'shield', w: 0.22, h: 0.26, x: 0.88, y: 0.24, fill: { from: '#fde047', to: '#ca8a04' }, stroke: { color: '#422006', width: 0.06 }, shadow: SOFT_SHADOW, label: { text: 'VIP', font: 'titan', color: '#ffffff', size: 0.28, stroke: { color: '#422006', width: 0.12 } } }) },
  { name: 'LIMITED badge', make: () => mkShape({ name: 'LIMITED', shape: 'rect', w: 0.42, h: 0.12, x: 0.5, y: 0.1, fill: { from: '#f472b6', to: '#be185d' }, stroke: { color: '#ffffff', width: 0.08 }, shadow: SOFT_SHADOW, label: { text: 'LIMITED TIME', font: 'lilita', color: '#ffffff', size: 0.6, stroke: { color: '#500724', width: 0.1 } } }) },
  { name: 'Arrow', make: () => mkShape({ name: 'Arrow', shape: 'arrow', w: 0.34, h: 0.18, x: 0.75, y: 0.6, rotation: -25, fill: { from: '#ffffff', to: '#ffe14d' }, stroke: { color: '#1f0a00', width: 0.07 }, shadow: SOFT_SHADOW }) },
  { name: 'Soft glow', make: () => mkShape({ name: 'Glow', shape: 'circle', w: 0.7, h: 0.7, opacity: 0.35, fill: { from: '#ffffff', to: '#ffe14d' } }) },
  { name: 'Dark bar (behind text)', make: () => mkShape({ name: 'Bar', shape: 'rect', w: 1.9, h: 0.24, y: 0.82, opacity: 0.55, fill: '#000000' }) },
];

const SHAPE_LABEL: Record<ShapeKind, string> = { burst: '✸ Burst', star: '★ Star', circle: '● Circle', rect: '▬ Badge', ribbon: '🎗 Ribbon', arrow: '➜ Arrow', shield: '🛡 Shield' };

const fmtClock = (t: number) => {
  const h = Math.floor(t) % 24;
  const m = Math.round((t - Math.floor(t)) * 60) % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const pct = (v: number) => `${Math.round(v * 100)}`;

function layerTitle(l: Layer): string {
  if (l.type === 'text') return l.text.replace(/\s+/g, ' ').trim() || 'Text';
  if (l.type === 'shape') return l.label?.text ? `${l.label.text} (${l.shape})` : (l.name ?? l.shape);
  return l.name ?? 'Image';
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/** A picture file → a data URL no bigger than 1024 px (kept with the design). */
function readImage(file: File): Promise<{ src: string; aspect: number }> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return reject(new Error('Pick a PNG, JPEG or WebP picture.'));
    if (file.size > 25 * 1024 * 1024) return reject(new Error('That picture is too big (over 25 MB).'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('That picture couldn’t be read.'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That picture couldn’t be opened.'));
      img.onload = () => {
        const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * k));
        const h = Math.max(1, Math.round(img.naturalHeight * k));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d')!.drawImage(img, 0, 0, w, h);
        let src = file.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.88) : c.toDataURL('image/png');
        if (src.length > 1_200_000) {
          const webp = c.toDataURL('image/webp', 0.86);
          src = webp.startsWith('data:image/webp') && webp.length < src.length ? webp : c.toDataURL('image/jpeg', 0.82);
        }
        resolve({ src, aspect: w / h });
      };
      img.src = String(fr.result);
    };
    fr.readAsDataURL(file);
  });
}

// ---- the page ---------------------------------------------------------------------------------------

export default function ThumbnailStudio({ projectId }: { projectId: string }) {
  const meta = useEditorUI((s) => s.meta);
  const loaded = useThumbs((s) => s.loaded && s.projectId === projectId);
  const loadError = useThumbs((s) => s.loadError);
  const empty = useThumbs((s) => s.designs.length === 0);

  useEffect(() => {
    void loadThumbs(projectId);
    const onHide = () => void flushSave();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      void flushSave();
    };
  }, [projectId]);

  useEffect(() => {
    if (meta) useThumbs.setState({ projectName: meta.name });
  }, [meta?.name]);

  // A game with no designs yet starts with one, ready to pose.
  useEffect(() => {
    if (!loaded || !meta || loadError || !empty) return;
    const d = THUMB_TEMPLATES[0].apply(newDesign('thumbnail', 'Thumbnail 1'), shortTitle(meta.name));
    commit([d], { record: false });
    openDesign(d.id);
  }, [loaded, meta, loadError, empty]);

  if (loadError)
    return (
      <div className="th-loading">
        <div className="notice err">Your designs couldn’t be loaded: {loadError}</div>
        <button className="btn" onClick={() => void loadThumbs(projectId)}>
          Try again
        </button>
      </div>
    );
  if (!meta || !loaded || empty)
    return (
      <div className="th-loading">
        <div className="spinner" /> Loading the thumbnail designer…
      </div>
    );
  return <Designer gameName={meta.name} />;
}

type Note = { ok: boolean; text: string; undo?: boolean } | null;

function Designer({ gameName }: { gameName: string }) {
  const design = useThumbs((s) => currentDesign(s))!;
  const [scene, setScene] = useState<StudioScene | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState('');
  const [shotSnap, setShotSnap] = useState<HTMLCanvasElement | null>(null);
  const [safe, setSafe] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flash = useCallback((n: Note, ms = 5000) => {
    setNote(n);
    clearTimeout(noteTimer.current);
    if (n && ms) noteTimer.current = setTimeout(() => setNote(null), ms);
  }, []);

  const titleText = () => design.layers.find((l): l is TextLayer => l.type === 'text')?.text ?? shortTitle(gameName);

  const addImageFile = async (file: File | undefined) => {
    if (!file) return;
    if (design.layers.filter((l) => l.type === 'image').length >= 8) return flash({ ok: false, text: 'A design can hold up to 8 pictures.' });
    try {
      const { src, aspect } = await readImage(file);
      const w = Math.min(0.6, 0.45 * Math.max(1, aspect));
      const layer: ImageLayer = { id: layerId(), type: 'image', name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Picture', src, w, aspect, x: 0.5, y: 0.5, rotation: 0, opacity: 1, radius: 0.06 };
      addLayer(layer);
    } catch (e) {
      flash({ ok: false, text: (e as Error).message });
    }
  };

  /** The design rendered at full size (the camera must already show its shot). */
  const renderFull = useCallback(
    async (d: ThumbDesign) => {
      const [W, H] = THUMB_SIZES[d.kind];
      const shot = d.background.mode === 'scene' && scene ? scene.renderShot(W, H) : null;
      return renderDesign(d, W, H, shot);
    },
    [scene],
  );

  const reportSave = (r: SaveResult, what: string) => {
    if (r.outcome === 'saved') flash({ ok: true, text: `${what} saved as “${r.savedAs}”.` });
    else if (r.outcome !== 'declined') flash({ ok: false, text: r.message ?? 'The file couldn’t be saved.' });
  };

  const downloadPng = async () => {
    if (!scene || busy) return;
    setBusy('export');
    try {
      const c = await renderFull(design);
      const blob = await canvasToBlob(c);
      reportSave(await saveFile(`${fileBase(gameName)} - ${fileBase(design.name)}.png`, blob), 'PNG');
    } catch (e) {
      flash({ ok: false, text: (e as Error).message });
    }
    setBusy('');
  };

  const downloadAll = async () => {
    if (!scene || busy) return;
    setBusy('export');
    const { designs } = useThumbs.getState();
    const cur = design;
    try {
      const { makeZip } = await import('../local/zip');
      const files: { name: string; data: Uint8Array }[] = [];
      const used = new Set<string>();
      for (const d of designs) {
        poseDesign?.(d);
        const blob = await canvasToBlob(await renderFull(d));
        let name = `${fileBase(d.name)} (${THUMB_SIZES[d.kind].join('x')}).png`;
        for (let i = 2; used.has(name); i++) name = `${fileBase(d.name)} ${i}.png`;
        used.add(name);
        files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const zip = await makeZip(files);
      reportSave(await saveFile(`${fileBase(gameName)} thumbnails.zip`, zip), `${files.length} PNG${files.length === 1 ? '' : 's'}`);
    } catch (e) {
      flash({ ok: false, text: (e as Error).message });
    } finally {
      poseDesign?.(currentDesign() ?? cur);
      setBusy('');
    }
  };

  const newOf = (kind: ThumbKind) => {
    const n = useThumbs.getState().designs.filter((d) => d.kind === kind).length + 1;
    const base = newDesign(kind, kind === 'icon' ? `Icon ${n}` : `Thumbnail ${n}`);
    const tpl = kind === 'icon' ? THUMB_TEMPLATES.find((t) => t.id === 'icon-shot')! : THUMB_TEMPLATES[0];
    const d = tpl.apply({ ...base, shot: kind === design.kind ? design.shot : null }, shortTitle(gameName));
    addDesign(d);
  };

  const duplicateDesign = () => {
    const copy: ThumbDesign = { ...structuredClone(design), id: newDesign(design.kind, '').id, name: `${design.name} copy`.slice(0, 60), updatedAt: Date.now() };
    addDesign(copy);
  };

  const count = useThumbs((s) => s.designs.length);

  return (
    <div className="thumbs">
      <aside className="th-side">
        <ClaudeCard design={design} gameName={gameName} scene={scene} flash={flash} />
        <DesignsList onNew={newOf} onDuplicate={duplicateDesign} full={count >= MAX_DESIGNS} />
        <Templates design={design} title={titleText()} shotSnap={shotSnap} />
      </aside>
      <section className="th-center">
        <div className="th-toolbar">
          <MenuButton
            label={
              <>
                <Glyph name="text" size={15} /> Text <span className="caret">▾</span>
              </>
            }
            items={TEXT_PRESETS.map((p) => ({ label: p.name, onClick: () => addLayer(p.make(titleText())) }))}
          />
          <MenuButton
            label={
              <>
                <Glyph name="shape" size={15} /> Sticker <span className="caret">▾</span>
              </>
            }
            items={STICKERS.map((p) => ({ label: p.name, onClick: () => addLayer(p.make()) }))}
          />
          <button className="th-tool" onClick={() => fileRef.current?.click()} title="Add a picture (PNG with a transparent background works best). You can also drop one on the canvas.">
            <Glyph name="image" size={15} /> Picture
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              void addImageFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <span className="th-sep" />
          <UndoRedo />
          <span className="th-sep" />
          <button className="th-tool" onClick={() => scene && frameBuild(scene)} title="Frame the whole build">
            <Glyph name="focus" size={15} /> Frame build
          </button>
          <button className={`th-tool ${safe ? 'on' : ''}`} onClick={() => setSafe(!safe)} title="Show the safe zone (keep text inside it)">
            <Glyph name="grid" size={15} /> Guides
          </button>
          <span className="grow" />
          <button className="th-tool primary" disabled={!scene || !!busy} onClick={() => void downloadPng()}>
            <Glyph name="download" size={15} /> {busy === 'export' ? 'Rendering…' : 'Download PNG'}
          </button>
          <MenuButton
            label="▾"
            className="th-tool primary narrow"
            title="More download options"
            items={[
              { label: `Download PNG (${THUMB_SIZES[design.kind].join(' × ')})`, onClick: () => void downloadPng() },
              { label: `Download all ${count} designs (.zip)`, onClick: () => void downloadAll() },
            ]}
          />
        </div>
        <Stage design={design} onScene={setScene} onShotSnap={setShotSnap} safe={safe} onDropFile={(f) => void addImageFile(f)} />
        <div className="th-status">
          <span className="th-kind">
            {design.kind === 'icon' ? 'Icon' : 'Thumbnail'} · {THUMB_SIZES[design.kind].join(' × ')}
          </span>
          <span className="muted">Drag the picture to orbit · right-drag to look · wheel to zoom · WASD to fly · click text to edit</span>
          <span className="grow" />
          {note ? (
            <span className={`th-note ${note.ok ? 'ok' : 'err'}`} title={note.text}>
              <span className="th-note-text">{note.text}</span>
              {note.undo && (
                <button className="link" onClick={() => (undo(), setNote(null))}>
                  Undo
                </button>
              )}
            </span>
          ) : (
            <SaveState />
          )}
        </div>
      </section>
      <aside className="th-props">
        <PropsPanel design={design} scene={scene} onReplaceImage={async (id, f) => {
          try {
            const { src, aspect } = await readImage(f);
            changeLayer(id, (l) => (l.type === 'image' ? { ...l, src, aspect } : l));
          } catch (e) {
            flash({ ok: false, text: (e as Error).message });
          }
        }} />
      </aside>
    </div>
  );
}

function frameBuild(scene: StudioScene) {
  scene.frameAll();
}

function UndoRedo() {
  const canUndo = useThumbs((s) => s.past.length > 0);
  const canRedo = useThumbs((s) => s.future.length > 0);
  return (
    <>
      <button className="th-tool icon" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)">
        <Glyph name="undo" size={16} />
      </button>
      <button className="th-tool icon" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Y)">
        <Glyph name="redo" size={16} />
      </button>
    </>
  );
}

function SaveState() {
  const saving = useThumbs((s) => s.saving);
  const label = saving === 'pending' || saving === 'saving' ? 'Saving…' : saving === 'error' ? '● Not saved — retrying' : saving === 'saved' ? '✓ Saved' : '';
  return <span className={`save-state ${saving === 'error' ? 'offline' : ''}`}>{label}</span>;
}

// ---- the stage: the live 3D shot with the design drawn on top ---------------------------------------

type Mode = 'move' | 'scale' | 'w' | 'h' | 'rotate';
interface Box {
  /** Middle of the box. */
  cx: number;
  cy: number;
  /** The layer's own point (its middle, or the end left/right-aligned text grows from): it turns and scales about this. */
  ax: number;
  ay: number;
  w: number;
  h: number;
  rot: number;
}

/** Points the open stage's camera at a design's shot (set while a stage is shown). */
let poseDesign: ((d: ThumbDesign) => void) | null = null;

const measureCtx = (() => {
  let ctx: CanvasRenderingContext2D | null = null;
  return () => (ctx ??= document.createElement('canvas').getContext('2d')!);
})();

function Stage({
  design,
  onScene,
  onShotSnap,
  safe,
  onDropFile,
}: {
  design: ThumbDesign;
  onScene: (s: StudioScene | null) => void;
  onShotSnap: (c: HTMLCanvasElement) => void;
  safe: boolean;
  onDropFile: (f: File) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<StudioScene | null>(null);
  const designRef = useRef(design);
  designRef.current = design;
  const [size, setSize] = useState({ w: 640, h: 360 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const selected = useThumbs((s) => s.selected);
  const [hover, setHover] = useState<string | null>(null);
  const [guides, setGuides] = useState<{ v: boolean; h: boolean } | null>(null);
  const [fontTick, setFontTick] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [W, H] = THUMB_SIZES[design.kind];
  const aspect = W / H;

  // Fit the stage to the free space, keeping the export's shape.
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const maxW = Math.max(160, r.width - 40);
      const maxH = Math.max(90, r.height - 40);
      const w = Math.min(maxW, maxH * aspect);
      setSize({ w: Math.floor(w), h: Math.floor(w / aspect) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect]);

  // The 3D view (hidden: its frames are copied into the canvas above with the design on top).
  useEffect(() => {
    const scene = new StudioScene(glRef.current!);
    sceneRef.current = scene;
    scene.setClean(true);
    scene.cam.leftOrbit = true;
    let applying = false;
    let camTimer: ReturnType<typeof setTimeout> | undefined;
    let snapTimer: ReturnType<typeof setTimeout> | undefined;

    const snap = () => {
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => {
        const src = scene.renderer.domElement;
        const c = document.createElement('canvas');
        c.width = 320;
        c.height = Math.round(320 / (src.width / Math.max(1, src.height)));
        c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
        onShotSnap(c);
      }, 60);
    };
    const saveShot = (id: string) => {
      const d = currentDesign();
      if (!d || d.id !== id) return;
      const shot = scene.getShot();
      if (JSON.stringify(shot) !== JSON.stringify(d.shot)) change((x) => ({ ...x, shot }), { record: false });
    };
    const apply = (d: ThumbDesign) => {
      clearTimeout(camTimer);
      applying = true;
      if (d.shot) scene.setShot(d.shot);
      else {
        scene.setFov(70);
        scene.frameAll();
      }
      scene.setClockOverride(d.clock);
      applying = false;
      if (!d.shot) saveShot(d.id);
      snap();
    };
    const prevChange = scene.cam.onChange;
    scene.cam.onChange = () => {
      prevChange?.();
      if (applying) return;
      const id = designRef.current.id;
      clearTimeout(camTimer);
      camTimer = setTimeout(() => {
        saveShot(id);
        snap();
      }, 350);
    };
    scene.afterRender = () => paint();
    // The game reloaded (reconnect): its camera reset, so pose the shot again.
    const off = editor.on((_ids, source) => source === 'init' && apply(designRef.current));
    poseDesign = apply;
    apply(designRef.current);
    onScene(scene);
    return () => {
      off();
      if (poseDesign === apply) poseDesign = null;
      if (camTimer) {
        clearTimeout(camTimer);
        saveShot(designRef.current.id);
      }
      clearTimeout(snapTimer);
      onScene(null);
      scene.dispose();
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const paint = () => {
    const c = canvasRef.current;
    const scene = sceneRef.current;
    if (!c || !scene) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(sizeRef.current.w * dpr);
    const h = Math.round(sizeRef.current.h * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    drawDesign(c.getContext('2d')!, designRef.current, w, h, scene.renderer.domElement, { redraw: () => scene.requestRender() });
  };

  // Another design opened: pose its camera.
  useEffect(() => {
    poseDesign?.(designRef.current);
  }, [design.id]);

  useEffect(() => {
    sceneRef.current?.setClockOverride(design.clock);
  }, [design.clock]);

  useEffect(() => {
    sceneRef.current?.setFov(design.shot?.fov ?? 70);
  }, [design.shot?.fov]);

  // Redraw on every change (after the fonts it uses are in).
  useEffect(() => {
    sceneRef.current?.requestRender();
    let live = true;
    void ensureFonts(design).then(() => {
      if (!live) return;
      sceneRef.current?.requestRender();
      setFontTick((t) => t + 1);
    });
    return () => {
      live = false;
    };
  }, [design, size]);

  // Remember a small preview for the list and the Thumbnails page.
  useEffect(() => {
    const id = design.id;
    const kind = design.kind;
    const t = setTimeout(() => {
      const c = canvasRef.current;
      if (!c || !c.width || useThumbs.getState().current !== id) return;
      const out = document.createElement('canvas');
      out.width = kind === 'icon' ? 192 : 384;
      out.height = kind === 'icon' ? 192 : 216;
      out.getContext('2d')!.drawImage(c, 0, 0, out.width, out.height);
      setPreview(id, out.toDataURL('image/jpeg', 0.8));
    }, 1600);
    return () => clearTimeout(t);
  }, [design]);

  // ---- layer boxes & picking ----

  const boxOf = useCallback(
    (l: Layer): Box => {
      const s = layerSize(measureCtx(), l, size.h);
      const ax = l.x * size.w;
      const ay = l.y * size.h;
      const off = anchorOffset(l, s.w);
      const a = (l.rotation * Math.PI) / 180;
      return { cx: ax + off * Math.cos(a), cy: ay + off * Math.sin(a), ax, ay, w: s.w, h: s.h, rot: l.rotation };
    },
    // fontTick: text sizes change once the web fonts load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [size, fontTick],
  );

  const inside = (b: Box, x: number, y: number, pad = 4) => {
    const a = (-b.rot * Math.PI) / 180;
    const dx = x - b.cx;
    const dy = y - b.cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad;
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const hitTest = (x: number, y: number): Layer | undefined => {
    const d = designRef.current;
    const sel = d.layers.find((l) => l.id === useThumbs.getState().selected);
    if (sel && !sel.hidden && !sel.locked && inside(boxOf(sel), x, y)) return sel;
    for (let i = d.layers.length - 1; i >= 0; i--) {
      const l = d.layers[i];
      if (l.hidden || l.locked) continue;
      // Huge backdrops (a full-width bar, a glow) only catch clicks near their middle.
      if (inside(boxOf(l), x, y)) return l;
    }
    return undefined;
  };

  const startDrag = (e: { clientX: number; clientY: number }, l0: Layer, mode: Mode) => {
    const key = `drag-${Date.now()}`;
    const start = local(e);
    const b0 = boxOf(l0);
    const { w: SW, h: SH } = sizeRef.current;
    const onMove = (ev: PointerEvent) => {
      const p = local(ev);
      if (mode === 'move') {
        let dx = (p.x - start.x) / SW;
        let dy = (p.y - start.y) / SH;
        if (ev.shiftKey) {
          if (Math.abs(dx * SW) > Math.abs(dy * SH)) dy = 0;
          else dx = 0;
        }
        let x = l0.x + dx;
        let y = l0.y + dy;
        // Snap the box's middle (not the point aligned text grows from) to the center lines.
        const ox = (b0.cx - b0.ax) / SW;
        const oy = (b0.cy - b0.ay) / SH;
        const gv = Math.abs(x + ox - 0.5) * SW < 7;
        const gh = Math.abs(y + oy - 0.5) * SH < 7;
        if (gv) x = 0.5 - ox;
        if (gh) y = 0.5 - oy;
        setGuides(gv || gh ? { v: gv, h: gh } : null);
        changeLayer(l0.id, { x, y }, key);
      } else if (mode === 'rotate') {
        const a0 = Math.atan2(start.y - b0.ay, start.x - b0.ax);
        const a1 = Math.atan2(p.y - b0.ay, p.x - b0.ax);
        let r = l0.rotation + ((a1 - a0) * 180) / Math.PI;
        r = ((((r + 180) % 360) + 360) % 360) - 180;
        if (ev.shiftKey) r = Math.round(r / 15) * 15;
        else if (Math.abs(r) < 3) r = 0;
        changeLayer(l0.id, { rotation: Math.round(r * 10) / 10 }, key);
      } else if (mode === 'scale') {
        const d0 = Math.max(4, Math.hypot(start.x - b0.ax, start.y - b0.ay));
        const k = Math.max(0.05, Math.hypot(p.x - b0.ax, p.y - b0.ay) / d0);
        changeLayer(
          l0.id,
          (l) =>
            l.type === 'text'
              ? { ...l, size: Math.max(0.02, Math.min(0.6, (l0 as TextLayer).size * k)) }
              : l.type === 'shape'
                ? { ...l, w: Math.max(0.01, Math.min(3, (l0 as ShapeLayer).w * k)), h: Math.max(0.01, Math.min(3, (l0 as ShapeLayer).h * k)) }
                : { ...l, w: Math.max(0.01, Math.min(4, (l0 as ImageLayer).w * k)) },
          key,
        );
      } else {
        // One side of a sticker: stretch it.
        const a = (-b0.rot * Math.PI) / 180;
        const dx = p.x - b0.cx;
        const dy = p.y - b0.cy;
        const lx = dx * Math.cos(a) - dy * Math.sin(a);
        const ly = dx * Math.sin(a) + dy * Math.cos(a);
        const v = Math.max(0.01, Math.min(3, (Math.abs(mode === 'w' ? lx : ly) * 2) / SH));
        changeLayer(l0.id, mode === 'w' ? { w: v } : { h: v }, key);
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGuides(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onDownCapture = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.altKey) return;
    if ((e.target as HTMLElement).closest('.th-handle')) return;
    const p = local(e);
    const hit = hitTest(p.x, p.y);
    if (!hit) {
      select(null);
      return; // empty space: the camera orbits
    }
    e.stopPropagation();
    e.preventDefault();
    select(hit.id);
    startDrag(e, hit, 'move');
  };

  const onHandle = (mode: Mode) => (e: RPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const l = designRef.current.layers.find((x) => x.id === useThumbs.getState().selected);
    if (l && !l.locked) startDrag(e, l, mode);
  };

  // Keyboard: undo/redo, delete, duplicate, nudge.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || document.querySelector('.modal-back')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z' && !e.shiftKey) return e.preventDefault(), undo();
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) return e.preventDefault(), redo();
      const id = useThumbs.getState().selected;
      if (!id) return;
      if (mod && k === 'd') return e.preventDefault(), duplicateLayer(id);
      if (e.key === 'Delete' || e.key === 'Backspace') return e.preventDefault(), removeLayer(id);
      if (e.key === 'Escape') return select(null);
      const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
      if (arrows[k] && !mod) {
        e.preventDefault();
        const step = e.shiftKey ? 0.02 : 0.004;
        changeLayer(id, (l) => ({ ...l, x: l.x + arrows[k][0] * step, y: l.y + arrows[k][1] * step }), 'nudge');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sel = design.layers.find((l) => l.id === selected && !l.hidden);
  const hov = hover && hover !== selected ? design.layers.find((l) => l.id === hover && !l.hidden) : undefined;
  const sb = sel ? boxOf(sel) : null;
  const hb = hov ? boxOf(hov) : null;

  return (
    <div
      className={`th-stage-wrap ${dropping ? 'dropping' : ''}`}
      ref={wrapRef}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
        if (f) onDropFile(f);
      }}
    >
      <div
        className={`th-stage kind-${design.kind}`}
        style={{ width: size.w, height: size.h }}
        onPointerDownCapture={onDownCapture}
        onPointerMove={(e) => {
          if (e.buttons) return;
          const p = local(e);
          setHover(hitTest(p.x, p.y)?.id ?? null);
        }}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          const p = local(e);
          const hit = hitTest(p.x, p.y);
          if (hit?.type === 'text') setTimeout(() => (document.getElementById('th-text') as HTMLTextAreaElement | null)?.select(), 0);
        }}
      >
        <div className="th-gl" ref={glRef} />
        <canvas className="th-canvas" ref={canvasRef} />
        <div className={`th-overlay ${hover ? 'over-layer' : ''}`}>
          {safe && (design.kind === 'icon' ? <div className="th-safe circle" /> : <div className="th-safe" />)}
          {guides?.v && <div className="th-guide v" />}
          {guides?.h && <div className="th-guide h" />}
          {hb && <div className="th-hover" style={boxStyle(hb)} />}
          {sel && sb && (
            <div className={`th-box ${sel.locked ? 'locked' : ''}`} style={boxStyle(sb)}>
              {!sel.locked && (
                <>
                  {(['nw', 'ne', 'sw', 'se'] as const).map((c) => (
                    <span key={c} className={`th-handle corner ${c}`} onPointerDown={onHandle('scale')} title="Drag to resize" />
                  ))}
                  {sel.type === 'shape' && (
                    <>
                      <span className="th-handle side e" onPointerDown={onHandle('w')} title="Stretch" />
                      <span className="th-handle side s" onPointerDown={onHandle('h')} title="Stretch" />
                    </>
                  )}
                  <span className="th-rot-stem" />
                  <span className="th-handle rot" onPointerDown={onHandle('rotate')} title="Drag to rotate (Shift snaps)" />
                </>
              )}
            </div>
          )}
        </div>
        {dropping && <div className="th-drop">Drop the picture to add it</div>}
      </div>
    </div>
  );
}

const boxStyle = (b: Box) => ({ left: b.cx, top: b.cy, width: b.w, height: b.h, transform: `translate(-50%, -50%) rotate(${b.rot}deg)` });

// ---- left side: Claude, designs, templates -------------------------------------------------------

function ClaudeCard({ design, gameName, scene, flash }: { design: ThumbDesign; gameName: string; scene: StudioScene | null; flash: (n: Note, ms?: number) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (request: string) => {
    if (busy) return;
    setBusy(true);
    flash(null);
    try {
      // A picture of the shot (with the grade, without the text) so Claude sees the game.
      let shot: string | null = null;
      if (scene) {
        const [w, h] = design.kind === 'icon' ? [512, 512] : [768, 432];
        const raw = scene.renderShot(w, h);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        drawDesign(c.getContext('2d')!, { ...design, background: { ...design.background, mode: 'scene' }, layers: [] }, w, h, raw);
        shot = c.toDataURL('image/jpeg', 0.85).replace(/^data:image\/jpeg;base64,/, '');
      }
      const id = design.id;
      const out = await designWithClaude({ design, request, gameName, shot });
      const s = useThumbs.getState();
      if (!s.designs.some((d) => d.id === id)) return;
      commit(s.designs.map((d) => (d.id === id ? { ...out.design, shot: d.shot } : d)));
      if (s.current !== id) openDesign(id);
      select(null);
      flash({ ok: true, text: `Designed by ${out.model}. Ask for changes, or`, undo: true }, 12000);
    } catch (e) {
      flash({ ok: false, text: (e as Error).message }, 12000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="th-claude">
      <div className="th-claude-head">
        <span className="th-claude-icon">✦</span>
        <b>Design with Claude</b>
      </div>
      <textarea
        value={text}
        rows={3}
        placeholder="Describe it… e.g. “epic lava escape, huge fiery title, NEW! sticker”"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void run(text);
        }}
      />
      <div className="th-ideas">
        {IDEAS.map((i) => (
          <button key={i.label} disabled={busy} onClick={() => void run(i.prompt)} title={i.prompt}>
            {i.label}
          </button>
        ))}
      </div>
      <button className="btn primary block" disabled={busy} onClick={() => void run(text)}>
        {busy ? (
          <>
            <span className="spinner sm" /> Claude is designing…
          </>
        ) : (
          <>✦ {text.trim() ? 'Design it' : 'Design it for me'}</>
        )}
      </button>
    </div>
  );
}

function DesignsList({ onNew, onDuplicate, full }: { onNew: (k: ThumbKind) => void; onDuplicate: () => void; full: boolean }) {
  const designs = useThumbs((s) => s.designs);
  const current = useThumbs((s) => s.current);
  const previews = useThumbs((s) => s.previews);
  return (
    <div className="th-section">
      <div className="th-section-head">
        <b>Designs</b>
        <span className="muted small">{designs.length}</span>
        <span className="grow" />
        <MenuButton
          label={
            <>
              <Glyph name="plus" size={14} /> New
            </>
          }
          className="th-mini-btn"
          items={
            full
              ? [{ label: `Up to ${MAX_DESIGNS} designs per game — delete one first`, onClick: () => undefined }]
              : [
                  { label: 'Thumbnail (1920 × 1080)', onClick: () => onNew('thumbnail') },
                  { label: 'Icon (512 × 512)', onClick: () => onNew('icon') },
                  { label: 'Copy of this design', onClick: onDuplicate },
                ]
          }
        />
      </div>
      <div className="th-designs">
        {designs.map((d) => (
          <div key={d.id} className={`th-design ${d.id === current ? 'on' : ''} kind-${d.kind}`} onClick={() => openDesign(d.id)}>
            <div className="th-design-pic">{previews[d.id] ? <img src={previews[d.id]} alt="" /> : <Glyph name="image" size={20} />}</div>
            <div className="th-design-meta">
              <span className="th-design-name">{d.name}</span>
              <span className="muted small">{d.kind === 'icon' ? 'Icon' : 'Thumbnail'}</span>
            </div>
            <div className="th-design-actions" onClick={(e) => e.stopPropagation()}>
              <button
                title="Rename"
                onClick={async () => {
                  const name = await askText('Rename design', d.name, 'Rename');
                  if (name?.trim()) renameDesign(d.id, name.trim());
                }}
              >
                <Glyph name="edit" size={13} />
              </button>
              {designs.length > 1 && (
                <button
                  title="Delete"
                  onClick={async () => {
                    if (await askConfirm(`Delete “${d.name}”? You can undo this right after.`, { title: 'Delete design', ok: 'Delete', danger: true })) removeDesign(d.id);
                  }}
                >
                  <Glyph name="trash" size={13} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Templates({ design, title, shotSnap }: { design: ThumbDesign; title: string; shotSnap: HTMLCanvasElement | null }) {
  const list = THUMB_TEMPLATES.filter((t) => t.kinds.includes(design.kind));
  const apply = (t: ThumbTemplate) => {
    const images = design.layers.filter((l) => l.type === 'image');
    change((d) => {
      const next = t.apply(d, title);
      return { ...next, shot: d.shot, layers: [...images, ...next.layers] };
    });
    select(null);
  };
  return (
    <div className="th-section">
      <div className="th-section-head">
        <b>Templates</b>
        <span className="muted small">keeps your title &amp; pictures</span>
      </div>
      <div className={`th-templates kind-${design.kind}`}>
        {list.map((t) => (
          <button key={t.id} className="th-template" onClick={() => apply(t)} title={t.desc}>
            <TemplatePreview template={t} design={design} title={title} shotSnap={shotSnap} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function TemplatePreview({ template, design, title, shotSnap }: { template: ThumbTemplate; design: ThumbDesign; title: string; shotSnap: HTMLCanvasElement | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const d = useMemo(() => template.apply({ ...design, layers: [] }, title), [template, design.kind, title]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = ref.current!;
    const [W, H] = THUMB_SIZES[d.kind];
    c.width = 200;
    c.height = Math.round((200 * H) / W);
    let live = true;
    const draw = () => live && drawDesign(c.getContext('2d')!, d, c.width, c.height, shotSnap);
    draw();
    void ensureFonts(d).then(draw);
    return () => {
      live = false;
    };
  }, [d, shotSnap]);
  return <canvas ref={ref} className="th-template-pic" />;
}

// ---- right side: layers and properties -------------------------------------------------------------

function PropsPanel({ design, scene, onReplaceImage }: { design: ThumbDesign; scene: StudioScene | null; onReplaceImage: (id: string, f: File) => void }) {
  const [tab, setTab] = useState<'layers' | 'scene'>('layers');
  const selected = useThumbs((s) => s.selected);
  useEffect(() => {
    if (selected) setTab('layers');
  }, [selected]);
  return (
    <div className="th-panel">
      <div className="th-tabs">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            {
              id: 'layers',
              label: (
                <>
                  <Glyph name="layers" size={14} /> Layers
                </>
              ),
            },
            {
              id: 'scene',
              label: (
                <>
                  <Glyph name="camera" size={14} /> Shot &amp; look
                </>
              ),
            },
          ]}
        />
      </div>
      <div className="th-panel-body">{tab === 'layers' ? <LayersTab design={design} onReplaceImage={onReplaceImage} /> : <SceneTab design={design} scene={scene} />}</div>
    </div>
  );
}

function LayersTab({ design, onReplaceImage }: { design: ThumbDesign; onReplaceImage: (id: string, f: File) => void }) {
  const selected = useThumbs((s) => s.selected);
  const sel = design.layers.find((l) => l.id === selected);
  const rows = [...design.layers].reverse();
  return (
    <>
      <div className="th-layers">
        {rows.length === 0 && <div className="th-empty">No layers yet. Add text or a sticker from the toolbar, or let Claude design it.</div>}
        {rows.map((l) => (
          <div key={l.id} className={`th-layer ${l.id === selected ? 'on' : ''} ${l.hidden ? 'hidden' : ''}`} onClick={() => select(l.id)}>
            <Glyph name={l.type === 'text' ? 'text' : l.type === 'shape' ? 'shape' : 'image'} size={14} />
            <span className="th-layer-name">{layerTitle(l)}</span>
            <button
              title={l.locked ? 'Unlock' : 'Lock (stops it moving)'}
              className={l.locked ? 'on' : ''}
              onClick={(e) => {
                e.stopPropagation();
                changeLayer(l.id, { locked: l.locked ? undefined : true });
              }}
            >
              <Glyph name="lock" size={13} />
            </button>
            <button
              title={l.hidden ? 'Show' : 'Hide'}
              onClick={(e) => {
                e.stopPropagation();
                changeLayer(l.id, { hidden: l.hidden ? undefined : true });
              }}
            >
              <Glyph name={l.hidden ? 'eyeOff' : 'eye'} size={13} />
            </button>
          </div>
        ))}
      </div>
      {sel ? (
        <div className="th-props-body" key={sel.id}>
          <div className="th-layer-actions">
            <button title="Bring forward" onClick={() => moveLayer(sel.id, 1)}>
              <Glyph name="up" size={14} />
            </button>
            <button title="Send backward" onClick={() => moveLayer(sel.id, -1)}>
              <Glyph name="down" size={14} />
            </button>
            <button title="Center horizontally" onClick={() => changeLayer(sel.id, centered(sel, 'x'))}>
              ↔
            </button>
            <button title="Center vertically" onClick={() => changeLayer(sel.id, centered(sel, 'y'))}>
              ↕
            </button>
            <button title="Duplicate (Ctrl+D)" onClick={() => duplicateLayer(sel.id)}>
              <Glyph name="duplicate" size={14} />
            </button>
            <span className="grow" />
            <button title="Delete (Del)" className="danger" onClick={() => removeLayer(sel.id)}>
              <Glyph name="trash" size={14} />
            </button>
          </div>
          {sel.type === 'text' && <TextProps l={sel} />}
          {sel.type === 'shape' && <ShapeProps l={sel} />}
          {sel.type === 'image' && <ImageProps l={sel} onReplace={(f) => onReplaceImage(sel.id, f)} />}
          <div className="tf-sep" />
          <Slider label="Rotation" value={sel.rotation} min={-180} max={180} step={1} onChange={(rotation) => changeLayer(sel.id, { rotation })} format={(v) => `${Math.round(v)}°`} />
          <Slider label="Opacity" value={sel.opacity} min={0} max={1} onChange={(opacity) => changeLayer(sel.id, { opacity })} format={pct} />
        </div>
      ) : (
        rows.length > 0 && <div className="th-empty small">Click a layer on the picture or in the list to edit it.</div>
      )}
    </>
  );
}

function FontPicker({ value, onChange }: { value: string; onChange: (k: string) => void }) {
  return (
    <div className="tf-fonts">
      {Object.entries(THUMB_FONTS).map(([k, f]) => (
        <button key={k} className={k === value ? 'on' : ''} style={{ fontFamily: f.css, fontWeight: f.weight }} onClick={() => onChange(k)} title={f.label}>
          {k === 'pixel' ? 'Aa' : 'Abc'}
          <small>{f.label}</small>
        </button>
      ))}
    </div>
  );
}

/** Moves a layer so its middle (not its point, for aligned text) sits on the canvas's center line. */
function centered(l: Layer, axis: 'x' | 'y'): Partial<Layer> {
  if (l.type !== 'text' || !l.align || l.align === 'center') return { [axis]: 0.5 };
  const kind = useThumbs.getState().designs.find((d) => d.layers.some((x) => x.id === l.id))?.kind ?? 'thumbnail';
  const [W, H] = THUMB_SIZES[kind];
  const off = anchorOffset(l, layerSize(measureCtx(), l, H).w);
  const a = (l.rotation * Math.PI) / 180;
  return axis === 'x' ? { x: 0.5 - (off * Math.cos(a)) / W } : { y: 0.5 - (off * Math.sin(a)) / H };
}

/** New alignment, with the point moved so the text stays where it is on the canvas. */
function realign(l: TextLayer, align: NonNullable<TextLayer['align']>): Partial<TextLayer> {
  const kind = useThumbs.getState().designs.find((d) => d.layers.some((x) => x.id === l.id))?.kind ?? 'thumbnail';
  const [W, H] = THUMB_SIZES[kind];
  const w = layerSize(measureCtx(), l, H).w;
  const shift = anchorOffset(l, w) - anchorOffset({ ...l, align }, w);
  const a = (l.rotation * Math.PI) / 180;
  return { align, x: l.x + (shift * Math.cos(a)) / W, y: l.y + (shift * Math.sin(a)) / H };
}

function TextProps({ l }: { l: TextLayer }) {
  const set = (p: Partial<TextLayer>, key?: string) => changeLayer(l.id, p, key);
  return (
    <>
      <Field label="Text">
        <textarea id="th-text" rows={2} value={l.text} maxLength={120} onChange={(e) => set({ text: e.target.value }, `text-${l.id}`)} onKeyDown={(e) => e.stopPropagation()} />
      </Field>
      <div className="tf-label-row">Font</div>
      <FontPicker value={l.font} onChange={(font) => set({ font })} />
      <Slider label="Size" value={l.size} min={0.03} max={0.45} step={0.005} onChange={(size) => set({ size })} format={pct} />
      <div className="tf-row">
        <Toggle on={!!l.uppercase} onChange={(v) => set({ uppercase: v || undefined })} label="ALL CAPS" />
        <Segmented
          value={l.align ?? 'center'}
          onChange={(align) => set(realign(l, align))}
          options={[
            { id: 'left', label: '⇤', title: 'Align left' },
            { id: 'center', label: '↔', title: 'Center' },
            { id: 'right', label: '⇥', title: 'Align right' },
          ]}
        />
      </div>
      <Slider label="Spacing" value={l.spacing ?? 0} min={-0.05} max={0.3} step={0.005} onChange={(spacing) => set({ spacing })} format={pct} />
      <Field label="Fill">
        <PaintInput value={l.fill} onChange={(fill) => set({ fill })} />
      </Field>
      <StrokeInput value={l.stroke} onChange={(stroke) => set({ stroke })} />
      <div className="tf-group">
        <div className="tf-group-head">
          <Toggle on={!!l.extrude} onChange={(on) => set({ extrude: on ? { color: '#1f2937', depth: 0.07 } : undefined })} label="3D block letters" />
          {l.extrude && <ColorInput value={l.extrude.color} onChange={(color) => set({ extrude: { ...l.extrude!, color } })} />}
        </div>
        {l.extrude && <Slider label="Depth" value={l.extrude.depth} min={0.01} max={0.25} step={0.005} onChange={(depth) => set({ extrude: { ...l.extrude!, depth } })} format={pct} />}
      </div>
      <ShadowInput value={l.shadow} onChange={(shadow) => set({ shadow })} />
    </>
  );
}

function ShapeProps({ l }: { l: ShapeLayer }) {
  const set = (p: Partial<ShapeLayer>, key?: string) => changeLayer(l.id, p, key);
  const label = l.label;
  return (
    <>
      <div className="tf-label-row">Shape</div>
      <div className="tf-shapes">
        {SHAPES.map((s) => (
          <button key={s} className={s === l.shape ? 'on' : ''} onClick={() => set({ shape: s })}>
            {SHAPE_LABEL[s]}
          </button>
        ))}
      </div>
      <Slider label="Width" value={l.w} min={0.03} max={2} step={0.005} onChange={(w) => set({ w })} format={pct} />
      <Slider label="Height" value={l.h} min={0.03} max={2} step={0.005} onChange={(h) => set({ h })} format={pct} />
      <Field label="Fill">
        <PaintInput value={l.fill} onChange={(fill) => set({ fill })} />
      </Field>
      <StrokeInput value={l.stroke} onChange={(stroke) => set({ stroke })} max={0.2} />
      <ShadowInput value={l.shadow} onChange={(shadow) => set({ shadow })} />
      <div className="tf-group">
        <div className="tf-group-head">
          <Toggle on={!!label} onChange={(on) => set({ label: on ? { text: 'NEW!', font: 'luckiest', color: '#ffffff', size: 0.28, stroke: { color: '#111111', width: 0.1 } } : undefined })} label="Words on it" />
          {label && <ColorInput value={label.color} onChange={(color) => set({ label: { ...label, color } })} />}
        </div>
        {label && (
          <>
            <input className="tf-input" value={label.text} maxLength={40} onChange={(e) => set({ label: { ...label, text: e.target.value } }, `label-${l.id}`)} onKeyDown={(e) => e.stopPropagation()} />
            <select className="tf-input" value={label.font} onChange={(e) => set({ label: { ...label, font: e.target.value } })}>
              {Object.entries(THUMB_FONTS).map(([k, f]) => (
                <option key={k} value={k}>
                  {f.label}
                </option>
              ))}
            </select>
            <Slider label="Size" value={label.size} min={0.08} max={1} onChange={(size) => set({ label: { ...label, size } })} format={pct} />
            <StrokeInput value={label.stroke} onChange={(stroke) => set({ label: { ...label, stroke } })} max={0.3} />
          </>
        )}
      </div>
    </>
  );
}

function ImageProps({ l, onReplace }: { l: ImageLayer; onReplace: (f: File) => void }) {
  const set = (p: Partial<ImageLayer>) => changeLayer(l.id, p);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="tf-row">
        <img className="tf-image-thumb" src={l.src} alt="" />
        <button className="btn small" onClick={() => ref.current?.click()}>
          Replace picture
        </button>
        <input
          ref={ref}
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onReplace(f);
            e.target.value = '';
          }}
        />
      </div>
      <Slider label="Size" value={l.w} min={0.05} max={2} step={0.005} onChange={(w) => set({ w })} format={pct} />
      <Slider label="Rounding" value={l.radius ?? 0} min={0} max={0.5} onChange={(radius) => set({ radius })} format={pct} />
      <StrokeInput value={l.stroke} onChange={(stroke) => set({ stroke })} max={0.15} label="Border" />
      <ShadowInput value={l.shadow} onChange={(shadow) => set({ shadow })} />
    </>
  );
}

function SceneTab({ design, scene }: { design: ThumbDesign; scene: StudioScene | null }) {
  const bg = design.background;
  const look = design.look;
  const setLook = (p: Partial<typeof look>) => change((d) => ({ ...d, look: { ...d.look, ...p } }), { key: `look-${Object.keys(p)[0]}` });
  const fov = design.shot?.fov ?? 70;
  return (
    <div className="th-props-body">
      <h4 className="tf-h">Camera</h4>
      <p className="muted small">Drag on the picture to orbit, right-drag to look around, wheel to zoom, WASD / QE to fly.</p>
      <div className="tf-row">
        <button className="btn small" disabled={!scene} onClick={() => scene?.frameAll()}>
          <Glyph name="focus" size={14} /> Frame build
        </button>
        <button className="btn small" disabled={!scene} onClick={() => scene?.frameAll(Math.PI / 5, -0.9)}>
          Top-down
        </button>
        <button className="btn small" disabled={!scene} onClick={() => scene?.frameAll(-Math.PI / 4, -0.12)}>
          Low angle
        </button>
      </div>
      <Slider
        label="Lens"
        value={fov}
        min={20}
        max={100}
        step={1}
        format={(v) => `${Math.round(v)}°`}
        hint="Lower = zoomed in and flatter; higher = wide and dramatic"
        onChange={(v) => {
          scene?.setFov(v);
          if (scene) change((d) => ({ ...d, shot: { ...scene.getShot(), fov: v } }), { record: false });
        }}
      />

      <h4 className="tf-h">Time of day</h4>
      <div className="tf-row">
        <Toggle on={design.clock !== null} onChange={(on) => change((d) => ({ ...d, clock: on ? 14 : null }))} label={design.clock === null ? 'Game lighting' : 'Custom time'} />
      </div>
      {design.clock !== null && <Slider label="Time" value={design.clock} min={0} max={24} step={0.1} onChange={(clock) => change((d) => ({ ...d, clock }), { key: 'clock' })} format={fmtClock} />}

      <h4 className="tf-h">Background</h4>
      <Segmented
        value={bg.mode}
        onChange={(mode) => change((d) => ({ ...d, background: { ...d.background, mode } }))}
        options={[
          { id: 'scene', label: 'Game shot' },
          { id: 'color', label: 'Color' },
          { id: 'gradient', label: 'Gradient' },
        ]}
      />
      {bg.mode !== 'scene' && (
        <div className="tf-row">
          <ColorInput value={bg.color} onChange={(color) => change((d) => ({ ...d, background: { ...d.background, color } }), { key: 'bg' })} />
          {bg.mode === 'gradient' && (
            <>
              <span className="tf-arrow">→</span>
              <ColorInput value={bg.to} onChange={(to) => change((d) => ({ ...d, background: { ...d.background, to } }), { key: 'bg' })} />
            </>
          )}
        </div>
      )}
      {bg.mode === 'gradient' && <Slider label="Angle" value={bg.angle} min={0} max={360} step={1} onChange={(angle) => change((d) => ({ ...d, background: { ...d.background, angle } }), { key: 'bg' })} format={(v) => `${Math.round(v)}°`} />}

      <h4 className="tf-h">Look</h4>
      <div className="tf-presets">
        {LOOK_PRESETS.map((p) => (
          <button key={p.id} onClick={() => change((d) => ({ ...d, look: { ...p.look }, clock: p.clock !== undefined ? p.clock : d.clock }))}>
            {p.name}
          </button>
        ))}
      </div>
      <Slider label="Brightness" value={look.brightness} min={-1} max={1} onChange={(brightness) => setLook({ brightness })} format={pct} />
      <Slider label="Contrast" value={look.contrast} min={-1} max={1} onChange={(contrast) => setLook({ contrast })} format={pct} />
      <Slider label="Color" value={look.saturation} min={-1} max={1} onChange={(saturation) => setLook({ saturation })} format={pct} />
      <Slider label="Warmth" value={look.warmth} min={-1} max={1} onChange={(warmth) => setLook({ warmth })} format={pct} />
      <Slider label="Glow" value={look.glow} min={0} max={1} onChange={(glow) => setLook({ glow })} format={pct} />
      <Slider label="Vignette" value={look.vignette} min={0} max={1} onChange={(vignette) => setLook({ vignette })} format={pct} />
      <Slider label="Blur" value={look.blur} min={0} max={1} onChange={(blur) => setLook({ blur })} format={pct} hint="Softens the background so the text stands out" />
      <button className="link small" onClick={() => change((d) => ({ ...d, look: { ...DEFAULT_LOOK } }))}>
        Reset look
      </button>
    </div>
  );
}

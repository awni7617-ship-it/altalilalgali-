// State of the thumbnail designer: the game's designs, the open one, the selected layer, undo
// history and saving. Designs are kept as `t-<gameId>` and small previews as `tp-<gameId>` in
// the app's key-value storage (the server's data folder, or your claude.ai storage).

import { create } from 'zustand';
import { api } from '../api';
import { ls } from '../lib/ls';
import { layerId, normalizeSet, type Layer, type ThumbDesign, type ThumbPreviews } from '@shared/thumbs';

export const designsKey = (projectId: string) => `t-${projectId}`;
export const previewsKey = (projectId: string) => `tp-${projectId}`;

export const MAX_DESIGNS = 24;
const HISTORY = 80;

interface ThumbState {
  projectId: string;
  loaded: boolean;
  loadError: string;
  designs: ThumbDesign[];
  current: string;
  selected: string | null;
  past: ThumbDesign[][];
  future: ThumbDesign[][];
  lastKey: string;
  lastAt: number;
  saving: 'idle' | 'pending' | 'saving' | 'saved' | 'error';
  previews: Record<string, string>;
  projectName: string;
}

export const useThumbs = create<ThumbState>(() => ({
  projectId: '',
  loaded: false,
  loadError: '',
  designs: [],
  current: '',
  selected: null,
  past: [],
  future: [],
  lastKey: '',
  lastAt: 0,
  saving: 'idle',
  previews: {},
  projectName: '',
}));

const get = () => useThumbs.getState();
const set = (s: Partial<ThumbState>) => useThumbs.setState(s);

export const currentDesign = (s: ThumbState = get()): ThumbDesign | undefined => s.designs.find((d) => d.id === s.current) ?? s.designs[0];

// ---- loading & saving ---------------------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveChain: Promise<unknown> = Promise.resolve();

export async function loadThumbs(projectId: string): Promise<void> {
  flushSave();
  set({ projectId, loaded: false, loadError: '', designs: [], current: '', selected: null, past: [], future: [], saving: 'idle', previews: {} });
  try {
    const [raw, prev] = await Promise.all([api.kvGet(designsKey(projectId)), api.kvGet<ThumbPreviews>(previewsKey(projectId)).catch(() => null)]);
    if (get().projectId !== projectId) return;
    const { designs } = normalizeSet(raw);
    const remembered = ls.get(`zest.thumbs.current.${projectId}`) ?? '';
    const previews: Record<string, string> = {};
    for (const it of prev?.items ?? []) if (typeof it.preview === 'string') previews[it.id] = it.preview;
    set({ designs, current: designs.some((d) => d.id === remembered) ? remembered : (designs[0]?.id ?? ''), loaded: true, previews });
  } catch (e) {
    if (get().projectId === projectId) set({ loaded: true, loadError: (e as Error).message });
  }
}

function scheduleSave() {
  set({ saving: 'pending' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 700);
}

/** Write pending changes now (also called when leaving the page). */
export function flushSave() {
  if (!saveTimer) return saveChain;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const { projectId, designs } = get();
  if (!projectId) return saveChain;
  set({ saving: 'saving' });
  saveChain = saveChain
    .then(() => api.kvPut(designsKey(projectId), { designs }))
    .then(() => get().projectId === projectId && get().saving === 'saving' && set({ saving: 'saved' }))
    .catch(() => {
      if (get().projectId !== projectId) return;
      set({ saving: 'error' });
      // Try again shortly (offline, or the storage was busy).
      setTimeout(() => get().projectId === projectId && get().saving === 'error' && scheduleSave(), 4000);
    });
  return saveChain;
}

let previewTimer: ReturnType<typeof setTimeout> | undefined;
/** Remember a small picture of a design for the designs list and the Thumbnails page. */
export function setPreview(id: string, dataUrl: string) {
  set({ previews: { ...get().previews, [id]: dataUrl } });
  schedulePreviewSave();
}

function schedulePreviewSave() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    const { projectId, projectName, designs, previews } = get();
    if (!projectId) return;
    const value: ThumbPreviews = {
      projectId,
      projectName,
      updatedAt: Date.now(),
      items: designs.filter((d) => previews[d.id]).map((d) => ({ id: d.id, name: d.name, kind: d.kind, preview: previews[d.id], updatedAt: d.updatedAt })),
    };
    void api.kvPut(previewsKey(projectId), value).catch(() => undefined);
  }, 1500);
}

// ---- changes ------------------------------------------------------------------------------------

/**
 * Replace the designs. `key` merges quick successive changes (a slider drag, typing, one drag of
 * a layer) into one undo step; `record: false` skips history (camera moves).
 */
export function commit(designs: ThumbDesign[], opts: { key?: string; record?: boolean } = {}) {
  const s = get();
  const now = Date.now();
  const next: Partial<ThumbState> = { designs };
  if (opts.record !== false) {
    const merge = !!opts.key && opts.key === s.lastKey && now - s.lastAt < 1200;
    if (!merge) next.past = [...s.past.slice(-HISTORY + 1), s.designs];
    next.future = [];
    next.lastKey = opts.key ?? '';
    next.lastAt = now;
  }
  set(next);
  scheduleSave();
}

/** Change the open design. */
export function change(fn: (d: ThumbDesign) => ThumbDesign, opts: { key?: string; record?: boolean } = {}) {
  const s = get();
  const cur = currentDesign(s);
  if (!cur) return;
  const next = { ...fn(cur), updatedAt: Date.now() };
  commit(
    s.designs.map((d) => (d.id === cur.id ? next : d)),
    opts,
  );
}

export function changeLayer(id: string, patch: Partial<Layer> | ((l: Layer) => Layer), key?: string) {
  change((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? (typeof patch === 'function' ? patch(l) : ({ ...l, ...patch } as Layer)) : l)) }), { key: key ?? `layer-${id}` });
}

export function addLayer(layer: Layer) {
  change((d) => ({ ...d, layers: [...d.layers, layer] }));
  set({ selected: layer.id });
}

export function removeLayer(id: string) {
  change((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) }));
  if (get().selected === id) set({ selected: null });
}

export function duplicateLayer(id: string) {
  const d = currentDesign();
  const l = d?.layers.find((x) => x.id === id);
  if (!d || !l) return;
  const copy = { ...structuredClone(l), id: layerId(), x: Math.min(0.95, l.x + 0.03), y: Math.min(0.95, l.y + 0.03) } as Layer;
  const i = d.layers.indexOf(l);
  change((dd) => ({ ...dd, layers: [...dd.layers.slice(0, i + 1), copy, ...dd.layers.slice(i + 1)] }));
  set({ selected: copy.id });
}

/** Move a layer up (+1, toward the front) or down (-1). */
export function moveLayer(id: string, dir: 1 | -1 | 'front' | 'back') {
  change((d) => {
    const layers = [...d.layers];
    const i = layers.findIndex((l) => l.id === id);
    if (i < 0) return d;
    const [l] = layers.splice(i, 1);
    const j = dir === 'front' ? layers.length : dir === 'back' ? 0 : Math.max(0, Math.min(layers.length, i + dir));
    layers.splice(j, 0, l);
    return { ...d, layers };
  });
}

export function select(id: string | null) {
  if (get().selected !== id) set({ selected: id });
}

export function openDesign(id: string) {
  const s = get();
  if (!s.designs.some((d) => d.id === id)) return;
  ls.set(`zest.thumbs.current.${s.projectId}`, id);
  set({ current: id, selected: null });
}

export function addDesign(d: ThumbDesign) {
  const s = get();
  commit([...s.designs, d].slice(-MAX_DESIGNS));
  openDesign(d.id);
}

export function removeDesign(id: string) {
  const s = get();
  const designs = s.designs.filter((d) => d.id !== id);
  commit(designs);
  if (s.current === id) openDesign(designs[0]?.id ?? '');
  const { [id]: _gone, ...previews } = get().previews;
  set({ previews });
  schedulePreviewSave();
}

export function renameDesign(id: string, name: string) {
  const s = get();
  commit(s.designs.map((d) => (d.id === id ? { ...d, name: name.slice(0, 60), updatedAt: Date.now() } : d)));
  schedulePreviewSave();
}

export function undo() {
  const s = get();
  const prev = s.past[s.past.length - 1];
  if (!prev) return;
  set({ designs: keepShots(prev, s.designs), past: s.past.slice(0, -1), future: [s.designs, ...s.future].slice(0, HISTORY), lastKey: '' });
  fixCurrent();
  scheduleSave();
}

export function redo() {
  const s = get();
  const next = s.future[0];
  if (!next) return;
  set({ designs: keepShots(next, s.designs), future: s.future.slice(1), past: [...s.past, s.designs].slice(-HISTORY), lastKey: '' });
  fixCurrent();
  scheduleSave();
}

/** The camera isn't part of undo: keep where each design's camera is now. */
function keepShots(designs: ThumbDesign[], now: ThumbDesign[]): ThumbDesign[] {
  const shots = new Map(now.map((d) => [d.id, d.shot]));
  return designs.map((d) => (shots.has(d.id) && shots.get(d.id) !== d.shot ? { ...d, shot: shots.get(d.id)! } : d));
}

function fixCurrent() {
  const s = get();
  if (!s.designs.some((d) => d.id === s.current)) set({ current: s.designs[0]?.id ?? '' });
  const cur = currentDesign();
  if (s.selected && !cur?.layers.some((l) => l.id === s.selected)) set({ selected: null });
}

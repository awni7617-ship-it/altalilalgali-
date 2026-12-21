// Editor commands used by the ribbon, menus, keyboard shortcuts and panels.

import { CLASSES, isGui, isPart, isScript, isService } from '@shared/classes';
import { cloneInst, descendants, getService, isAncestor, pathOf, uniqueName } from '@shared/doc';
import { boundsOf, partsUnder, transformPart } from '@shared/geometry';
import { exportModel, exportPlace } from '@shared/rbxlx';
import type { Doc, Inst, PropValue } from '@shared/types';
import { fileBase, saveFile, saveTextFile } from '../lib/files';
import { ls } from '../lib/ls';
import { editor, useEditorUI } from './editor';
import type { StudioScene } from './engine/scene';

const ui = () => useEditorUI.getState();
const sel = () => ui().selection;

/** Where newly inserted things go, based on the selection (like Studio). */
function insertParent(cls: string): string {
  const doc = editor.doc;
  const first = editor.get(sel()[0]);
  const ws = getService(doc, 'Workspace')!;
  if (first) {
    const accepts = (i: Inst) =>
      isService(i.cls) || ['Model', 'Folder', 'Configuration', 'Tool', 'ScreenGui', 'BillboardGui', 'SurfaceGui'].includes(i.cls) || isGui(i.cls) || isPart(i.cls);
    // Effects/lights/scripts/GUI modifiers go inside the selected object.
    const child = !isPart(cls) && cls !== 'Model' && cls !== 'Folder';
    if (child && (isPart(first.cls) || isGui(first.cls) || accepts(first))) return first.id;
    if (accepts(first) && !isPart(first.cls)) return first.id;
    if (first.parent) return first.parent;
  }
  if (cls === 'Script') return getService(doc, 'ServerScriptService')!.id;
  if (cls === 'LocalScript') return getService(doc, 'StarterPlayer')!.children.find((c) => doc.inst[c]?.cls === 'StarterPlayerScripts') ?? getService(doc, 'StarterGui')!.id;
  if (cls === 'ModuleScript' || cls.startsWith('Remote') || cls.startsWith('Bindable') || cls === 'UnreliableRemoteEvent') return getService(doc, 'ReplicatedStorage')!.id;
  if (cls === 'ScreenGui') return getService(doc, 'StarterGui')!.id;
  if (cls === 'Sky' || cls === 'Atmosphere') return getService(doc, 'Lighting')!.id;
  if (isGui(cls)) {
    const sg = getService(doc, 'StarterGui')!;
    const gui = sg.children.map((c) => doc.inst[c]).find((c) => c?.cls === 'ScreenGui');
    return gui?.id ?? sg.id;
  }
  return ws.id;
}

/** Spot in front of the camera on the ground, provided by the viewport. */
let spawnPoint: () => number[] = () => [0, 0, 0];
export function setSpawnPointProvider(fn: () => number[]) {
  spawnPoint = fn;
}

export function insertObject(cls: string, props: Record<string, PropValue> = {}, name?: string) {
  let created: Inst | undefined;
  editor.transact(`Insert ${name ?? cls}`, (tx) => {
    let parent = insertParent(cls);
    if (cls === 'ScreenGui') parent = getService(editor.doc, 'StarterGui')!.id;
    const extra: Record<string, PropValue> = { ...props };
    if (isPart(cls) && !('Position' in extra)) {
      const p = spawnPoint();
      const size = (extra.Size as number[]) ?? (CLASSES[cls] ? ((cls === 'SpawnLocation' ? [12, 1, 12] : [4, 1, 2]) as number[]) : [4, 1, 2]);
      extra.Position = [Math.round(p[0]), Math.round((p[1] + size[1] / 2) * 100) / 100, Math.round(p[2])];
      if (cls === 'SpawnLocation') extra.Size = size;
    }
    if (cls === 'ScreenGui') extra.ResetOnSpawn = false;
    if (cls === 'Frame') Object.assign(extra, { Size: [0, 200, 0, 120], Position: [0.5, -100, 0.5, -60], BackgroundColor3: [0.16, 0.17, 0.2], ...props });
    if (['TextLabel', 'TextButton', 'TextBox'].includes(cls))
      Object.assign(extra, { Size: [0, 200, 0, 50], Position: [0.5, -100, 0.5, -25], BackgroundColor3: [1, 1, 1], ...props });
    if (['ImageLabel', 'ImageButton', 'ScrollingFrame'].includes(cls)) Object.assign(extra, { Size: [0, 100, 0, 100], Position: [0.5, -50, 0.5, -50], ...props });
    if (cls === 'Script') extra.Source = props.Source ?? 'print("Hello world!")\n';
    if (cls === 'LocalScript') extra.Source = props.Source ?? 'print("Hello from the client!")\n';
    created = tx.create(cls, parent, { name: name ?? cls, props: extra });
  });
  if (created) {
    ui().select([created.id]);
    if (isScript(cls)) ui().openScript(created.id);
  }
  return created;
}

export function deleteSelection() {
  const ids = sel().filter((id) => {
    const i = editor.get(id);
    return i && !isService(i.cls) && i.id !== editor.doc.root && i.cls !== 'Camera' && !i.p.Locked;
  });
  if (!ids.length) return;
  editor.transact(`Delete ${ids.length === 1 ? editor.get(ids[0])!.name : ids.length + ' objects'}`, (tx) => {
    for (const id of ids) tx.remove(id);
  });
  ui().select([]);
}

/** Top-most selected instances (drop ones whose ancestor is also selected). */
function roots(ids: string[]): string[] {
  return ids.filter((id) => !ids.some((o) => o !== id && isAncestor(editor.doc, o, id)));
}

export function duplicateSelection() {
  const ids = roots(sel()).filter((id) => {
    const i = editor.get(id);
    return i && !isService(i.cls) && i.cls !== 'Camera';
  });
  if (!ids.length) return;
  const made: string[] = [];
  editor.transact(`Duplicate ${ids.length === 1 ? editor.get(ids[0])!.name : ids.length + ' objects'}`, (tx) => {
    for (const id of ids) {
      const src = editor.get(id)!;
      const parent = editor.get(src.parent)!;
      const copy = tx.cloneTree(editor.doc, id, parent.id, parent.children.indexOf(id) + 1);
      made.push(copy.id);
    }
  });
  ui().select(made);
}

// Clipboard: kept in memory and localStorage (so it works across tabs/projects).
interface ClipData {
  roots: string[];
  inst: Record<string, Inst>;
}

export function copySelection() {
  const ids = roots(sel()).filter((id) => !isService(editor.get(id)?.cls ?? '') && id !== editor.doc.root);
  if (!ids.length) return;
  const data: ClipData = { roots: ids, inst: {} };
  for (const id of ids) for (const d of descendants(editor.doc, id)) data.inst[d] = cloneInst(editor.doc.inst[d]);
  ls.set('zest.clipboard', JSON.stringify(data));
  ui().log('info', `Copied ${ids.length} object(s)`);
}

export function cutSelection() {
  copySelection();
  deleteSelection();
}

export function paste(into = false) {
  let data: ClipData;
  try {
    data = JSON.parse(ls.get('zest.clipboard') || 'null');
  } catch {
    return;
  }
  if (!data?.roots?.length) return;
  const target = editor.get(sel()[0]);
  const fakeDoc: Doc = { root: '', inst: data.inst };
  const made: string[] = [];
  editor.transact('Paste', (tx) => {
    for (const r of data.roots) {
      const src = data.inst[r];
      let parent: string;
      if (into && target) parent = target.id;
      else if (target?.parent && !isService(target.cls)) parent = target.parent;
      else if (target && isService(target.cls)) parent = target.id;
      else parent = isGui(src.cls) ? insertParent('Frame') : isScript(src.cls) ? insertParent(src.cls) : getService(editor.doc, 'Workspace')!.id;
      made.push(tx.cloneTree(fakeDoc, r, parent).id);
    }
  });
  ui().select(made);
}

export function groupSelection() {
  const ids = roots(sel()).filter((id) => !isService(editor.get(id)?.cls ?? ''));
  if (!ids.length) return;
  const first = editor.get(ids[0])!;
  let model: Inst | undefined;
  editor.transact('Group', (tx) => {
    const parent = editor.get(first.parent)!;
    model = tx.create(ids.every((id) => isGui(editor.get(id)!.cls)) ? 'Frame' : 'Model', parent.id, { name: 'Model', index: parent.children.indexOf(first.id) });
    if (model.cls === 'Frame') tx.setMany(model.id, { Size: [1, 0, 1, 0], BackgroundTransparency: 1 });
    for (const id of ids) tx.reparent(id, model.id);
  });
  if (model) ui().select([model.id]);
}

export function ungroupSelection() {
  const models = sel().map((id) => editor.get(id)).filter((i): i is Inst => !!i && (i.cls === 'Model' || i.cls === 'Folder'));
  if (!models.length) return;
  const freed: string[] = [];
  editor.transact('Ungroup', (tx) => {
    for (const m of models) {
      const parent = editor.get(m.parent)!;
      let at = parent.children.indexOf(m.id);
      for (const c of m.children.slice()) {
        tx.reparent(c, parent.id, at++);
        freed.push(c);
      }
      tx.remove(m.id);
    }
  });
  ui().select(freed);
}

export function setOnSelection(prop: string, value: PropValue, label?: string) {
  const ids = sel().filter((id) => {
    const i = editor.get(id);
    return i && prop in i.p;
  });
  // Apply to parts inside selected models too, for Color/Material/Anchored.
  const targets = new Set(ids);
  if (['Color', 'Material', 'Anchored', 'Transparency', 'CanCollide'].includes(prop)) {
    for (const p of partsUnder(editor.doc, sel())) if (prop in p.p) targets.add(p.id);
  }
  if (!targets.size) return;
  editor.transact(label ?? `Set ${prop}`, (tx) => {
    for (const id of targets) tx.set(id, prop, value);
  });
}

export function toggleAnchor() {
  const parts = partsUnder(editor.doc, sel());
  if (!parts.length) return;
  const next = !parts.every((p) => p.p.Anchored);
  editor.transact(next ? 'Anchor' : 'Unanchor', (tx) => {
    for (const p of parts) tx.set(p.id, 'Anchored', next);
  });
}

export function toggleLock() {
  const parts = partsUnder(editor.doc, sel());
  if (!parts.length) return;
  const next = !parts.every((p) => p.p.Locked);
  editor.transact(next ? 'Lock' : 'Unlock', (tx) => {
    for (const p of parts) tx.set(p.id, 'Locked', next);
  });
}

export function nudgeSelection(delta: number[], rotate?: number[]) {
  const parts = partsUnder(editor.doc, sel()).filter((p) => !p.p.Locked);
  const b = boundsOf(parts);
  if (!b) return;
  editor.transact(rotate ? 'Rotate' : 'Move', (tx) => {
    for (const p of parts) tx.setMany(p.id, transformPart(p, b.center, rotate, delta));
  });
}

export function selectChildren() {
  const kids = sel().flatMap((id) => editor.get(id)?.children ?? []);
  if (kids.length) ui().select(kids);
}

export function renameSelection() {
  const id = sel()[0];
  if (id && editor.get(id) && !isService(editor.get(id)!.cls)) ui().set({ renaming: id });
}

export function exportSelectionModel() {
  const ids = roots(sel());
  if (!ids.length) return ui().log('warn', 'Select something to export as a model.');
  const name = editor.get(ids[0])!.name.replace(/[^\w-]+/g, '_') || 'model';
  void saveTextFile(`${name}.rbxmx`, exportModel(editor.doc, ids)).then((r) => {
    if (r.outcome === 'saved')
      ui().log(
        'info',
        `Exported ${pathOf(editor.doc, ids[0])}${ids.length > 1 ? ` and ${ids.length - 1} more` : ''} as ${r.savedAs}` +
          (r.savedAs.endsWith('.zip') ? ` — unzip it, then in Roblox Studio right-click a folder > Insert from File and pick ${name}.rbxmx.` : ' — in Roblox Studio right-click a folder > Insert from File.'),
      );
    else if (r.outcome !== 'declined') ui().log('warn', r.message ?? 'The model could not be saved.');
  });
}

export async function downloadPlace(): Promise<void> {
  const meta = ui().meta;
  if (!meta) return;
  if (!__ARTIFACT__) {
    const a = document.createElement('a');
    a.href = `/api/projects/${meta.id}/export.rbxlx`;
    a.click();
    ui().log('info', 'Downloading .rbxlx — open it in Roblox Studio (File > Open from File), then File > Publish to Roblox.');
    return;
  }
  const name = fileBase(meta.name);
  const r = await saveTextFile(`${name}.rbxlx`, exportPlace(editor.doc));
  if (r.outcome === 'saved') ui().log('info', `Saved ${r.savedAs} — unzip it, open ${name}.rbxlx in Roblox Studio (File > Open from File), then File > Publish to Roblox.`);
  else if (r.outcome !== 'declined') ui().log('warn', r.message ?? 'The file could not be saved.');
}

/** The game as a .glb to open in Blender (File > Import > glTF 2.0). */
export async function downloadGlb(view: StudioScene | undefined): Promise<void> {
  const meta = ui().meta;
  if (!meta || !view) return;
  try {
    const blob = await view.exportGlb();
    const name = fileBase(meta.name);
    const r = await saveFile(`${name}.glb`, blob);
    if (r.outcome === 'saved')
      ui().log('info', `Saved ${r.savedAs}${r.savedAs.endsWith('.zip') ? ' (unzip it first)' : ''}. In Blender: File > Import > glTF 2.0 (.glb). One unit is one stud.`);
    else if (r.outcome !== 'declined') ui().log('warn', r.message ?? 'The file could not be saved.');
  } catch (e) {
    ui().log('error', `Couldn’t export for Blender: ${(e as Error).message}`);
  }
}

export function selectAll() {
  const ws = getService(editor.doc, 'Workspace');
  if (ws) ui().select(ws.children.filter((c) => editor.get(c)?.cls !== 'Camera' && editor.get(c)?.cls !== 'Terrain'), { reveal: false });
}

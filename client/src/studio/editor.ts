// The editor's document + sync engine. The place lives in a plain mutable object for speed;
// components subscribe to the ids they care about. Every edit is a transaction that is
// applied locally right away, sent to the server, and pushed on the undo stack.

import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { applyPatch, cloneInst, emptyDoc, Tx } from '@shared/doc';
import type { Change, Doc, Inst, Patch, ProjectMeta } from '@shared/types';
import { ls } from '../lib/ls';
import { store } from '../local/store';
import { api } from '../api';

type Listener = (ids: Set<string> | 'all', source: 'local' | 'remote' | 'init') => void;

interface UndoEntry {
  tx: string;
  label: string;
  changes: Change[];
  ai?: boolean;
}

export type ConnStatus = 'connecting' | 'online' | 'offline';

function mergeChanges(into: Change[], more: Change[]): Change[] {
  const map = new Map(into.map((c) => [c.id, c]));
  for (const c of more) {
    const prev = map.get(c.id);
    if (prev) map.set(c.id, { id: c.id, before: prev.before, after: c.after });
    else map.set(c.id, c);
  }
  return [...map.values()];
}

class Editor {
  doc: Doc = emptyDoc();
  projectId = '';
  clientId = '';
  private ws?: WebSocket;
  private listeners = new Set<Listener>();
  private versions = new Map<string, number>();
  private globalVersion = 0;
  epoch = 0;
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private outbox: Patch[] = [];
  private unacked = new Set<string>();
  private retry = 0;
  private closed = false;
  private screenshotHandler?: (opts: { focus?: string[]; angle?: string }) => Promise<string>;
  /** Times the game arrived on this connect (more than one: we reconnected and may have missed news). */
  private inits = 0;
  private resyncTimer?: ReturnType<typeof setTimeout>;
  private meta: ProjectMeta | null = null;
  /** The game whose doc is loaded. */
  private loadedId = '';
  // Artifact: Claude builds in this page, so a game stays open while it builds, even after you
  // leave its view for the home screen ("held"), and closes once the build ends.
  private holds = 0;
  private held = false;
  private holdStop?: () => void;

  // ---- subscriptions -----------------------------------------------------------------
  on(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(ids: Set<string> | 'all', source: 'local' | 'remote' | 'init') {
    this.globalVersion++;
    if (ids === 'all') {
      this.versions.clear();
      this.epoch++;
    }
    else for (const id of ids) this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
    for (const l of this.listeners) l(ids, source);
    useEditorUI.getState().onDocChanged(ids);
  }

  version(id: string) {
    return this.versions.get(id) ?? 0;
  }
  get docVersion() {
    return this.globalVersion;
  }

  get(id: string | null | undefined): Inst | undefined {
    return id ? this.doc.inst[id] : undefined;
  }

  // ---- editing -----------------------------------------------------------------------
  /** Run a set of edits as one undoable step. */
  transact(label: string, fn: (tx: Tx) => void): Patch | null {
    const tx = new Tx(this.doc, label);
    try {
      fn(tx);
    } catch (e) {
      // Roll back partial edits.
      const partial = tx.commit(this.clientId);
      if (partial) applyPatch(this.doc, partial, 'before');
      useEditorUI.getState().log('error', (e as Error).message);
      if (partial) this.emit(new Set(partial.changes.map((c) => c.id)), 'local');
      return null;
    }
    return this.commit(tx);
  }

  /** For continuous edits (dragging): mutate through `tx`, call commit(tx) when done. */
  begin(label: string) {
    return new Tx(this.doc, label);
  }

  /** Notify listeners about in-progress edits of a live transaction (no network/undo). */
  preview(ids: Iterable<string>) {
    this.emit(new Set(ids), 'local');
  }

  commit(tx: Tx): Patch | null {
    const patch = tx.commit(this.clientId);
    if (!patch) return null;
    this.undoStack.push({ tx: patch.tx, label: patch.label, changes: patch.changes });
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.send(patch);
    this.emit(new Set(patch.changes.map((c) => c.id)), 'local');
    return patch;
  }

  private revert(entry: UndoEntry, dir: 'undo' | 'redo') {
    const changes: Change[] = entry.changes.map((c) => {
      const cur = this.doc.inst[c.id];
      return { id: c.id, before: cur ? cloneInst(cur) : null, after: dir === 'undo' ? c.before : c.after };
    });
    const patch: Patch = { tx: `${dir}-${entry.tx}-${Date.now()}`, label: `${dir === 'undo' ? 'Undo' : 'Redo'} ${entry.label}`, origin: this.clientId, changes };
    const touched = applyPatch(this.doc, patch, 'after');
    this.send(patch);
    this.emit(touched, 'local');
  }

  undo() {
    const e = this.undoStack.pop();
    if (!e) return;
    this.revert(e, 'undo');
    this.redoStack.push(e);
    useEditorUI.getState().log('info', `Undo: ${e.label}`);
  }

  redo() {
    const e = this.redoStack.pop();
    if (!e) return;
    this.revert(e, 'redo');
    this.undoStack.push(e);
    useEditorUI.getState().log('info', `Redo: ${e.label}`);
  }

  /** Undo every change made by one AI turn. */
  undoGroup(tx: string): boolean {
    const idx = this.undoStack.findIndex((e) => e.tx === tx);
    if (idx < 0) return false;
    const [entry] = this.undoStack.splice(idx, 1);
    this.revert(entry, 'undo');
    this.redoStack.push(entry);
    useEditorUI.getState().log('info', `Undid Claude's changes (${entry.changes.length} objects)`);
    return true;
  }

  hasUndoGroup(tx: string) {
    return this.undoStack.some((e) => e.tx === tx);
  }

  canUndo() {
    return this.undoStack.length > 0;
  }
  canRedo() {
    return this.redoStack.length > 0;
  }

  // ---- networking --------------------------------------------------------------------
  private openTimer?: ReturnType<typeof setTimeout>;

  connect(projectId: string) {
    if (__ARTIFACT__ && this.held) {
      this.held = false;
      if (projectId === this.projectId) {
        // Back to the game Claude is still building: carry on with it as it is now.
        this.closed = false;
        clearTimeout(this.openTimer);
        this.openTimer = setTimeout(() => this.onMessage({ t: 'init', clientId: 'me', doc: this.doc, meta: this.meta }), 0);
        return;
      }
      // Another game: the build in the background pauses (it picks up when you go back to it).
      this.holdStop?.();
      this.close();
    }
    // Switching between Play and Studio reopens the same game: keep its undo history.
    if (projectId !== this.projectId) {
      this.undoStack = [];
      this.redoStack = [];
      // Views wait for this: the last game's name and id must not stand in for the new one.
      useEditorUI.setState({ meta: null });
    }
    this.closed = false;
    this.projectId = projectId;
    this.doc = emptyDoc();
    this.dirty = false;
    this.outbox = [];
    this.inits = 0;
    this.loadedId = '';
    // Deferred so a mount/unmount/mount (React StrictMode) opens just one socket.
    clearTimeout(this.openTimer);
    this.openTimer = setTimeout(() => (__ARTIFACT__ ? void this.openLocal() : this.open()), 0);
  }

  disconnect() {
    if (__ARTIFACT__ && this.holds > 0 && this.projectId && !this.closed) {
      // Claude is building in this game: keep it open (and saving) until the build ends.
      this.held = true;
      clearTimeout(this.openTimer);
      return;
    }
    this.close();
  }

  /** Keep this game open while `work` runs, even after its view closes. `stop` pauses the work. */
  hold(work: Promise<unknown>, stop: () => void) {
    this.holds++;
    this.holdStop = stop;
    void work.finally(() => {
      this.holds = Math.max(0, this.holds - 1);
      if (this.holds) return;
      this.holdStop = undefined;
      if (this.held) {
        this.held = false;
        this.close();
      }
    });
  }

  /** Whether this game is loaded and open (in a view, or held while Claude builds). */
  isOpen(projectId: string) {
    return this.projectId === projectId && this.loadedId === projectId && !this.closed;
  }

  /** Whether the game is open only because Claude is building in it. */
  get isHeld() {
    return this.held;
  }

  private close() {
    this.closed = true;
    this.loadedId = '';
    clearTimeout(this.openTimer);
    clearTimeout(this.resyncTimer);
    if (__ARTIFACT__ && this.dirty && this.projectId) {
      // Queue one last save of exactly this doc. Saves for a game run in order and the next
      // open waits for them, so switching views never reloads an older copy.
      const id = this.projectId;
      const doc = this.doc;
      this.dirty = false;
      clearTimeout(this.saveTimer);
      void store.saveDoc(id, () => doc).catch((e) => useEditorUI.getState().log('error', `Couldn’t save: ${(e as Error)?.message ?? e}`));
    }
    this.ws?.close();
    this.ws = undefined;
  }

  // ---- artifact build: the place is loaded from and saved to the page's storage -------------
  private saveTimer?: ReturnType<typeof setTimeout>;
  private savingNow?: Promise<void>;
  private dirty = false;
  private dirtySince = 0;

  private async openLocal() {
    const ui = useEditorUI.getState();
    const id = this.projectId;
    ui.setStatus('connecting');
    try {
      const p = await store.load(id);
      if (this.closed || this.projectId !== id) return;
      if (!p) throw new Error('This game no longer exists.');
      this.onMessage({ t: 'init', clientId: 'me', doc: p.doc, meta: p.meta });
    } catch (e) {
      if (this.projectId !== id) return;
      ui.setStatus('offline');
      ui.log('error', `Couldn’t open this game: ${(e as Error).message}`);
    }
  }

  /** Save once the edits pause, but no later than a few seconds: a live build never pauses. */
  private scheduleSave(delay = 800) {
    if (!this.dirty) this.dirtySince = Date.now();
    this.dirty = true;
    useEditorUI.getState().setSaving(true);
    clearTimeout(this.saveTimer);
    const wait = delay > 800 ? delay : Math.min(delay, Math.max(0, this.dirtySince + 2500 - Date.now()));
    this.saveTimer = setTimeout(() => void this.flushSave(), wait);
  }

  /** Save now if anything changed (artifact build). */
  flushSave(): Promise<void> {
    clearTimeout(this.saveTimer);
    // Edits made since that save started go in one more, right after it.
    if (this.savingNow) return this.savingNow.then(() => (this.dirty && useEditorUI.getState().status !== 'offline' ? this.flushSave() : undefined));
    if (!this.dirty || !this.projectId) return Promise.resolve();
    this.dirty = false;
    const id = this.projectId;
    const doc = this.doc;
    const ui = useEditorUI.getState();
    this.savingNow = store
      .saveDoc(id, () => doc)
      .then(() => {
        if (ui.status === 'offline' && this.projectId === id) ui.setStatus('online');
      })
      .catch((e) => {
        this.dirty = true;
        this.dirtySince = Date.now();
        const code = (e as { code?: string })?.code;
        const why = code === 'quota_exceeded' ? 'your saved games are full; delete some old games' : (e as Error)?.message || code || 'unknown error';
        ui.log('error', `Couldn’t save (${why}). Retrying…`);
        ui.setStatus('offline');
      })
      .finally(() => {
        this.savingNow = undefined;
        if (this.dirty && this.projectId === id) this.scheduleSave(ui.status === 'offline' ? 8000 : 400);
        else useEditorUI.getState().setSaving(false);
      });
    return this.savingNow;
  }

  /** Record a change Claude just made to this.doc (artifact build: the AI runs in the page). */
  aiCommitted(patch: Patch) {
    const entry = this.undoStack.find((e) => e.tx === patch.tx);
    if (entry) entry.changes = mergeChanges(entry.changes, patch.changes);
    else {
      this.undoStack.push({ tx: patch.tx, label: `Claude: ${patch.label}`, changes: patch.changes, ai: true });
      this.redoStack = [];
    }
    useEditorUI.getState().log('ai', patch.label);
    this.send(patch);
    this.emit(new Set(patch.changes.map((c) => c.id)), 'remote');
    aiPatchListeners.forEach((l) => l(patch));
  }

  /**
   * Coming back to the page (phone unlocked, tab shown again): the build kept going on the server,
   * so ask for the game as it is now. A socket that died while the phone slept says nothing, so if
   * no answer comes, start a new one.
   */
  catchUp() {
    if (__ARTIFACT__ || this.closed || !this.projectId) return;
    const ws = this.ws;
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      // Waiting to reconnect (the socket dropped while away): don't wait for the back-off.
      clearTimeout(this.openTimer);
      this.retry = 0;
      this.open();
      return;
    }
    if (ws.readyState !== WebSocket.OPEN) return; // connecting already
    this.sendVisibility();
    ws.send(JSON.stringify({ t: 'resync' }));
    clearTimeout(this.resyncTimer);
    this.resyncTimer = setTimeout(() => {
      if (this.ws !== ws || this.closed) return;
      ws.onclose = null;
      ws.close();
      this.ws = undefined;
      this.retry = 0;
      this.open();
    }, 4000);
  }

  /** Tell the server whether the game is on screen (it only asks visible tabs for screenshots). */
  sendVisibility() {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'visibility', hidden: document.visibilityState === 'hidden' }));
  }

  /** After a reconnect: the chat may have moved on (a build finished while you were away). */
  private syncChat() {
    const id = this.projectId;
    api.chat(id).then(
      (chat) => {
        if (this.projectId === id && !this.closed) aiListeners.forEach((l) => l({ kind: 'sync', chat }));
      },
      () => undefined,
    );
  }

  private open() {
    const ui = useEditorUI.getState();
    ui.setStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?project=${encodeURIComponent(this.projectId)}`);
    this.ws = ws;
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data as string));
    // Lets the website know this page is still here (not every host can ask by itself).
    const beat = setInterval(() => (ws.readyState === WebSocket.OPEN ? ws.send('{"t":"beat"}') : ws.readyState > WebSocket.OPEN && clearInterval(beat)), 45_000);
    ws.onclose = () => {
      clearInterval(beat);
      if (this.ws !== ws) return;
      useEditorUI.getState().setStatus('offline');
      if (this.closed) return;
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      this.openTimer = setTimeout(() => !this.closed && this.open(), delay);
    };
  }

  private onMessage(msg: { t: string; [k: string]: any }) {
    const ui = useEditorUI.getState();
    switch (msg.t) {
      case 'init': {
        this.retry = 0;
        clearTimeout(this.resyncTimer);
        this.clientId = msg.clientId;
        this.meta = (msg.meta as ProjectMeta) ?? this.meta;
        this.loadedId = this.projectId;
        const pending = this.outbox.splice(0);
        this.doc = msg.doc as Doc;
        // Re-apply edits made while offline.
        for (const p of pending) {
          applyPatch(this.doc, p, 'after');
          this.send(p);
        }
        ui.setMeta(msg.meta as ProjectMeta);
        ui.setStatus('online');
        this.emit('all', 'init');
        if (!__ARTIFACT__) {
          this.sendVisibility();
          if (this.inits > 0) this.syncChat();
        }
        this.inits++;
        break;
      }
      case 'patch': {
        const patch = msg.patch as Patch;
        const touched = applyPatch(this.doc, patch, 'after');
        const undone = /^undo-(ai-[a-z0-9]+)-\d+$/.exec(patch.tx);
        if (undone && patch.origin === 'server') {
          this.undoStack = this.undoStack.filter((e) => e.tx !== undone[1]);
          ui.log('ai', patch.label);
        }
        if (patch.origin === 'ai') {
          const top = this.undoStack[this.undoStack.length - 1];
          if (top && top.tx === patch.tx) top.changes = mergeChanges(top.changes, patch.changes);
          else this.undoStack.push({ tx: patch.tx, label: `Claude: ${patch.label}`, changes: patch.changes, ai: true });
          ui.log('ai', patch.label);
        }
        this.emit(touched, 'remote');
        if (patch.origin === 'ai') aiPatchListeners.forEach((l) => l(patch));
        break;
      }
      case 'ack':
        this.unacked.delete(msg.tx);
        if (!this.unacked.size) ui.setSaving(false);
        break;
      case 'meta':
        this.meta = msg.meta;
        ui.setMeta(msg.meta);
        break;
      case 'ai':
        aiListeners.forEach((l) => l(msg.ev));
        break;
      case 'screenshot:req':
        void this.handleScreenshot(msg.reqId, { focus: msg.focus, angle: msg.angle });
        break;
    }
  }

  private async handleScreenshot(reqId: string, opts: { focus?: string[]; angle?: string }) {
    try {
      if (!this.screenshotHandler) throw new Error('Viewport not ready');
      const data = await this.screenshotHandler(opts);
      this.ws?.send(JSON.stringify({ t: 'screenshot:res', reqId, data }));
    } catch (e) {
      this.ws?.send(JSON.stringify({ t: 'screenshot:res', reqId, error: (e as Error).message }));
    }
  }

  setScreenshotHandler(fn: ((opts: { focus?: string[]; angle?: string }) => Promise<string>) | undefined) {
    this.screenshotHandler = fn;
  }

  private send(patch: Patch) {
    if (__ARTIFACT__) return this.scheduleSave();
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.unacked.add(patch.tx);
      useEditorUI.getState().setSaving(true);
      this.ws.send(JSON.stringify({ t: 'patch', patch }));
    } else this.outbox.push(patch);
  }

  sendSelection(ids: string[]) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'selection', ids }));
  }
}

export const editor = new Editor();
(window as unknown as { editor: Editor }).editor = editor;

/** Changes Claude made (both builds), after they're applied and drawn: the Play view's bots act them out. */
const aiPatchListeners = new Set<(patch: Patch) => void>();
export function onAIPatch(fn: (patch: Patch) => void) {
  aiPatchListeners.add(fn);
  return () => {
    aiPatchListeners.delete(fn);
  };
}

type AIListener = (ev: any) => void;
const aiListeners = new Set<AIListener>();
export function emitAIEvent(ev: any) {
  aiListeners.forEach((l) => l(ev));
}
export function onAIEvent(fn: AIListener) {
  aiListeners.add(fn);
  return () => {
    aiListeners.delete(fn);
  };
}

// ---- hooks ---------------------------------------------------------------------------

/** Re-render when this instance changes. Returns the live instance (do not mutate). */
export function useInst(id: string | null | undefined): Inst | undefined {
  useSyncExternalStore(
    (cb) =>
      editor.on((ids) => {
        if (ids === 'all' || (id && ids.has(id))) cb();
      }),
    () => (id ? `${editor.epoch}:${editor.version(id)}:${editor.doc.inst[id] ? 1 : 0}` : ''),
  );
  return id ? editor.doc.inst[id] : undefined;
}

/** Re-render on any document change (use sparingly). */
export function useDocVersion(): number {
  return useSyncExternalStore(
    (cb) => editor.on(() => cb()),
    () => editor.docVersion,
  );
}

// ---- UI state --------------------------------------------------------------------------

export type Tool = 'select' | 'move' | 'scale' | 'rotate';
export interface LogLine {
  id: number;
  level: 'info' | 'warn' | 'error' | 'ai';
  text: string;
  ts: number;
}

interface UIState {
  meta: ProjectMeta | null;
  status: ConnStatus;
  saving: boolean;
  selection: string[];
  tool: Tool;
  moveSnap: number;
  rotateSnap: number;
  tabs: string[];
  activeTab: string; // 'scene' or a script id
  expanded: Record<string, boolean>;
  panels: { explorer: boolean; properties: boolean; output: boolean; ai: boolean };
  showGui: boolean;
  showGrid: boolean;
  playing: boolean;
  /** Something to send to Claude as soon as its panel can (the game's script errors, after Play). */
  ask: string;
  logs: LogLine[];
  renaming: string | null;
  setMeta(m: ProjectMeta): void;
  setStatus(s: ConnStatus): void;
  setSaving(b: boolean): void;
  select(ids: string[], opts?: { reveal?: boolean }): void;
  setTool(t: Tool): void;
  set(p: Partial<UIState>): void;
  openScript(id: string): void;
  closeTab(id: string): void;
  togglePanel(k: keyof UIState['panels']): void;
  setExpanded(id: string, v: boolean): void;
  reveal(id: string): void;
  log(level: LogLine['level'], text: string): void;
  onDocChanged(ids: Set<string> | 'all'): void;
}

let logId = 0;
let selTimer: ReturnType<typeof setTimeout> | undefined;

const saved = (() => {
  try {
    return ls.json<Partial<UIState>>('zest.ui', {});
  } catch {
    return {};
  }
})();

export const useEditorUI = create<UIState>((set, get) => ({
  meta: null,
  status: 'connecting',
  saving: false,
  selection: [],
  tool: 'select',
  moveSnap: saved.moveSnap ?? 1,
  rotateSnap: saved.rotateSnap ?? 15,
  tabs: [],
  activeTab: 'scene',
  expanded: {},
  panels: saved.panels ?? { explorer: true, properties: true, output: true, ai: true },
  showGui: saved.showGui ?? true,
  showGrid: saved.showGrid ?? false,
  playing: false,
  ask: '',
  logs: [],
  renaming: null,
  setMeta: (meta) => set({ meta }),
  setStatus: (status) => set({ status }),
  setSaving: (saving) => set({ saving }),
  select: (ids, opts) => {
    const uniq = [...new Set(ids)].filter((id) => editor.doc.inst[id]);
    set({ selection: uniq });
    if (opts?.reveal !== false) for (const id of uniq.slice(0, 20)) get().reveal(id);
    clearTimeout(selTimer);
    selTimer = setTimeout(() => editor.sendSelection(get().selection), 150);
  },
  setTool: (tool) => set({ tool }),
  set: (p) => set(p),
  openScript: (id) => {
    const { tabs } = get();
    set({ tabs: tabs.includes(id) ? tabs : [...tabs, id], activeTab: id });
  },
  closeTab: (id) => {
    const { tabs, activeTab } = get();
    const i = tabs.indexOf(id);
    const next = tabs.filter((t) => t !== id);
    set({ tabs: next, activeTab: activeTab === id ? next[Math.min(i, next.length - 1)] ?? 'scene' : activeTab });
  },
  togglePanel: (k) => set({ panels: { ...get().panels, [k]: !get().panels[k] } }),
  setExpanded: (id, v) => set({ expanded: { ...get().expanded, [id]: v } }),
  reveal: (id) => {
    const exp = { ...get().expanded };
    let cur = editor.doc.inst[id]?.parent;
    let changed = false;
    while (cur) {
      if (!exp[cur]) {
        exp[cur] = true;
        changed = true;
      }
      cur = editor.doc.inst[cur]?.parent ?? null;
    }
    if (changed) set({ expanded: exp });
  },
  log: (level, text) => set({ logs: [...get().logs.slice(-499), { id: ++logId, level, text, ts: Date.now() }] }),
  onDocChanged: (ids) => {
    const { selection, tabs, activeTab } = get();
    if (ids === 'all' || selection.some((id) => ids.has(id))) {
      const sel = selection.filter((id) => editor.doc.inst[id]);
      if (sel.length !== selection.length) set({ selection: sel });
    }
    if (ids === 'all' || tabs.some((id) => ids.has(id))) {
      const t = tabs.filter((id) => editor.doc.inst[id]);
      if (t.length !== tabs.length) set({ tabs: t, activeTab: t.includes(activeTab) || activeTab === 'scene' ? activeTab : 'scene' });
    }
  },
}));

useEditorUI.subscribe((s) => {
  ls.set('zest.ui', JSON.stringify({ moveSnap: s.moveSnap, rotateSnap: s.rotateSnap, panels: s.panels, showGui: s.showGui, showGrid: s.showGrid }));
});

// Save before the page goes away (artifact build).
if (__ARTIFACT__) {
  const flush = () => void editor.flushSave();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
} else {
  // Away and back: builds run on the server, so catch up on what happened meanwhile.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      editor.sendVisibility();
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt > 4000) editor.catchUp();
    else editor.sendVisibility();
    hiddenAt = 0;
  });
  window.addEventListener('pageshow', (e) => e.persisted && editor.catchUp());
  window.addEventListener('online', () => editor.catchUp());
}

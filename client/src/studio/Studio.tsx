import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ls } from '../lib/ls';
import { canSaveFiles, fileBase } from '../lib/files';
import { exportPlace } from '@shared/rbxlx';
import { isScript } from '@shared/classes';
import { api, type AuthStatus, type SessionUser } from '../api';
import { ConnectorDialog, Modal } from '../components/Modal';
import {
  copySelection,
  cutSelection,
  deleteSelection,
  downloadPlace,
  duplicateSelection,
  groupSelection,
  nudgeSelection,
  paste,
  renameSelection,
  selectAll,
  toggleAnchor,
  ungroupSelection,
} from './actions';
import { AIPanel } from './AIPanel';
import { ContextMenu } from './ContextMenu';
import { editor, useEditorUI, useInst, type Tool } from './editor';
import { Explorer } from './Explorer';
import { ClassIcon, Glyph } from './icons';
import { Output } from './Output';
import { Properties } from './Properties';
import { InsertPalette, Ribbon } from './Ribbon';
import { ScriptEditor } from './ScriptEditor';
import { getScene, Viewport } from './Viewport';

// The thumbnail designer loads when its view is first opened.
const ThumbnailStudio = lazy(() => import('../thumbs/ThumbnailStudio'));

export type StudioView = 'build' | 'thumbs';

// ---- resizable docks --------------------------------------------------------------------------

function useSize(key: string, initial: number) {
  const [v, setV] = useState(() => Number(ls.get(`zest.size.${key}`)) || initial);
  useEffect(() => ls.set(`zest.size.${key}`, String(Math.round(v))), [key, v]);
  return [v, setV] as const;
}

function Splitter({ dir, onDrag, invert }: { dir: 'x' | 'y'; onDrag: (delta: number) => void; invert?: boolean }) {
  return (
    <div
      className={`splitter ${dir}`}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        let last = dir === 'x' ? e.clientX : e.clientY;
        const move = (ev: PointerEvent) => {
          const cur = dir === 'x' ? ev.clientX : ev.clientY;
          onDrag(invert ? last - cur : cur - last);
          last = cur;
        };
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          document.body.classList.remove('resizing');
        };
        document.body.classList.add('resizing');
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// ---- dialogs ----------------------------------------------------------------------------------

/** Artifact build: there is no server to talk to Roblox, so the game goes out as a file. */
function ExportDialog({ onClose }: { onClose: () => void }) {
  const meta = useEditorUI((s) => s.meta);
  const [canSave, setCanSave] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => void canSaveFiles().then(setCanSave), []);
  const name = fileBase(meta?.name ?? 'game');
  return (
    <Modal title="Put your game on Roblox" onClose={onClose} width={520}>
      <div className="pub-option">
        <div className="pub-num">1</div>
        <div>
          <h4>Download your game</h4>
          {canSave === false ? (
            <>
              <p>This view can’t save files. Copy the place file instead, paste it into a plain-text editor and save it as {name}.rbxlx.</p>
              <button
                className="btn primary"
                onClick={() => {
                  void navigator.clipboard?.writeText(exportPlace(editor.doc)).then(() => setCopied(true));
                }}
              >
                {copied ? 'Copied' : 'Copy place file'}
              </button>
            </>
          ) : (
            <>
              <p>You get {name}.zip with {name}.rbxlx inside. Unzip it (double-click on most computers).</p>
              <button className="btn primary" onClick={() => void downloadPlace()}>
                <Glyph name="download" size={16} /> Download {name}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="pub-option">
        <div className="pub-num">2</div>
        <div>
          <h4>Open it in Roblox Studio</h4>
          <p>In Roblox Studio choose File → Open from File and pick {name}.rbxlx. Press Play to test your scripts.</p>
        </div>
      </div>
      <div className="pub-option">
        <div className="pub-num">3</div>
        <div>
          <h4>Publish</h4>
          <p>File → Publish to Roblox. Next time, publish to the same game to update it.</p>
        </div>
      </div>
    </Modal>
  );
}

function PublishDialog({ onClose }: { onClose: () => void }) {
  const meta = useEditorUI((s) => s.meta);
  const [placeId, setPlaceId] = useState(meta?.publish?.placeId ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [canPublish, setCanPublish] = useState<boolean | null>(null);
  useEffect(() => {
    void api.settings().then((s) => setCanPublish(s.canPublish));
  }, []);
  const publish = async (versionType: 'Published' | 'Saved') => {
    if (!meta) return;
    setBusy(true);
    setMsg(null);
    try {
      const out = await api.publish(meta.id, { placeId: placeId.trim(), versionType });
      setMsg({ ok: true, text: `${versionType === 'Saved' ? 'Saved' : 'Published'}! Version ${out.versionNumber ?? '?'} of place ${out.placeId}.` });
      useEditorUI.getState().log('info', `Published to Roblox place ${out.placeId} (version ${out.versionNumber ?? '?'})`);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  return (
    <Modal title="Put your game on Roblox" onClose={onClose} width={520}>
      <div className="pub-option">
        <div className="pub-num">1</div>
        <div>
          <h4>Download &amp; open in Roblox Studio</h4>
          <p>Works always. Download the .rbxlx, open it in Roblox Studio (File → Open from File), then File → Publish to Roblox.</p>
          <button className="btn primary" onClick={() => void downloadPlace()}>
            <Glyph name="download" size={16} /> Download {meta?.name ?? 'game'}.rbxlx
          </button>
        </div>
      </div>
      <div className="pub-option">
        <div className="pub-num">2</div>
        <div>
          <h4>Publish directly</h4>
          {canPublish === false ? (
            <p className="muted">
              Direct publishing needs the <code>universe-places:write</code> scope. Set{' '}
              <code>ROBLOX_OAUTH_SCOPES=openid profile universe-places:write</code> in your .env, restart Zest, sign out and sign in again, and pick
              your experience when Roblox asks. See the README.
            </p>
          ) : (
            <>
              <p>Overwrites an existing place you own with this game. Find the Place ID in the Creator Dashboard or the game URL.</p>
              <div className="row">
                <input placeholder="Place ID, e.g. 1234567890" value={placeId} onChange={(e) => setPlaceId(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.stopPropagation()} />
                <button className="btn" disabled={!placeId || busy} onClick={() => publish('Saved')} title="Save a version without making it live">
                  Save
                </button>
                <button className="btn primary" disabled={!placeId || busy} onClick={() => publish('Published')}>
                  {busy ? 'Publishing…' : 'Publish'}
                </button>
              </div>
              {meta?.publish?.lastPublishedAt && <p className="muted small">Last published {new Date(meta.publish.lastPublishedAt).toLocaleString()} (v{meta.publish.lastVersion})</p>}
            </>
          )}
          {msg && <div className={`notice ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
        </div>
      </div>
    </Modal>
  );
}

// ---- top bar -----------------------------------------------------------------------------------

function TopBar({
  user,
  onPublish,
  onConnector,
  view,
  onView,
}: {
  user: SessionUser | null;
  onPublish: () => void;
  onConnector: () => void;
  view: StudioView;
  onView: (v: StudioView) => void;
}) {
  const meta = useEditorUI((s) => s.meta);
  const status = useEditorUI((s) => s.status);
  const saving = useEditorUI((s) => s.saving);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const h = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [menu]);

  const rename = async (name: string) => {
    setEditing(false);
    if (!meta || !name.trim() || name === meta.name) return;
    const m = await api.renameProject(meta.id, name.trim());
    useEditorUI.getState().setMeta(m);
  };

  return (
    <div className="topbar">
      <a className="brand" href="/" title="All games">
        <span className="logo">Z</span>
        <span className="brand-name">Zest</span>
      </a>
      <span className="crumb">/</span>
      {editing ? (
        <input
          className="title-input"
          autoFocus
          defaultValue={meta?.name}
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <button className="title" onClick={() => setEditing(true)} title="Rename">
          {meta?.name ?? 'Loading…'}
        </button>
      )}
      <span className={`save-state ${status}`}>
        {status === 'offline'
          ? __ARTIFACT__
            ? '● Not saved — retrying'
            : '● Offline — reconnecting'
          : status === 'connecting'
            ? __ARTIFACT__
              ? 'Loading…'
              : 'Connecting…'
            : saving
              ? 'Saving…'
              : '✓ Saved'}
      </span>
      <span className="grow" />
      <div className="view-switch" role="tablist">
        <button role="tab" aria-selected={view === 'build'} className={view === 'build' ? 'on' : ''} onClick={() => onView('build')} title="Build your game">
          <Glyph name="part" size={15} /> Build
        </button>
        <button role="tab" aria-selected={view === 'thumbs'} className={view === 'thumbs' ? 'on' : ''} onClick={() => onView('thumbs')} title="Design the thumbnail and icon">
          <Glyph name="image" size={15} /> Thumbnail
        </button>
      </div>
      <span className="grow" />
      {!__ARTIFACT__ && view === 'build' && (
        <button className="top-btn" onClick={onConnector} title="Connect other Claude apps (MCP)">
          <Glyph name="link" size={15} /> Connector
        </button>
      )}
      <button className="top-btn" onClick={() => void downloadPlace()} title="Download .rbxlx">
        <Glyph name="download" size={15} /> Download
      </button>
      <button className="top-btn primary" onClick={onPublish}>
        <Glyph name="publish" size={15} /> Publish
      </button>
      <div className="avatar-wrap" ref={menuRef}>
        <button className="avatar" onClick={() => setMenu(!menu)} title={user?.displayName}>
          {user?.avatar ? <img src={user.avatar} alt="" /> : <span>{(user?.displayName ?? '?').slice(0, 1).toUpperCase()}</span>}
        </button>
        {menu && (
          <div className="dropdown right">
            <div className="dd-head">
              <b>{user?.displayName}</b>
              <span className="muted">@{user?.username}</span>
            </div>
            <a href="/">All games</a>
            <a href="/thumbnails">All thumbnails</a>
            <a href="/settings">Settings &amp; skills</a>
            {!__ARTIFACT__ && (
              <button
                onClick={async () => {
                  await api.logout();
                  location.href = '/login';
                }}
              >
                Sign out
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---- center tabs ---------------------------------------------------------------------------------

function TabButton({ id }: { id: string }) {
  const inst = useInst(id);
  const active = useEditorUI((s) => s.activeTab === id);
  if (!inst) return null;
  return (
    <div className={`ctab ${active ? 'on' : ''}`} onClick={() => useEditorUI.getState().set({ activeTab: id })} onAuxClick={(e) => e.button === 1 && useEditorUI.getState().closeTab(id)}>
      <ClassIcon cls={inst.cls} />
      <span>{inst.name}</span>
      <button
        className="ctab-x"
        onClick={(e) => {
          e.stopPropagation();
          useEditorUI.getState().closeTab(id);
        }}
      >
        ×
      </button>
    </div>
  );
}

function CenterTabs() {
  const tabs = useEditorUI((s) => s.tabs);
  const active = useEditorUI((s) => s.activeTab);
  return (
    <div className="ctabs">
      <div className={`ctab ${active === 'scene' ? 'on' : ''}`} onClick={() => useEditorUI.getState().set({ activeTab: 'scene' })}>
        <Glyph name="part" size={14} />
        <span>Game</span>
      </div>
      {tabs.map((id) => (
        <TabButton key={id} id={id} />
      ))}
    </div>
  );
}

// ---- keyboard shortcuts ----------------------------------------------------------------------------

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || !!t.closest?.('.cm-editor');
}

function useShortcuts(openPalette: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const ui = useEditorUI.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ui.playing) {
        if (k === 'escape' || e.key === 'F5') {
          e.preventDefault();
          ui.set({ playing: false });
        }
        return;
      }
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (mod && e.shiftKey && (k === 'x' || k === 'p')) {
        return run(() => {
          const panel = k === 'x' ? 'explorer' : 'properties';
          if (!ui.panels[panel]) ui.togglePanel(panel);
          setTimeout(() => (document.getElementById(k === 'x' ? 'explorer-filter' : 'props-filter') as HTMLInputElement | null)?.focus(), 0);
        });
      }
      if (mod && k === 'z' && !e.shiftKey) return run(() => editor.undo());
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) return run(() => editor.redo());
      if (mod && k === 'd') return run(duplicateSelection);
      if (mod && k === 'c') return run(copySelection);
      if (mod && k === 'x') return run(cutSelection);
      if (mod && k === 'v') return run(() => paste(e.shiftKey));
      if (mod && k === 'g') return run(groupSelection);
      if (mod && k === 'u') return run(ungroupSelection);
      if (mod && k === 'a') return run(selectAll);
      if (mod && k === 'i') return run(openPalette);
      if (mod && k === 's') return run(() => ui.log('info', 'Zest saves automatically. Use Download to get the .rbxlx.'));
      if (mod && k === 'l') return run(toggleAnchor);
      if (mod && ['1', '2', '3', '4'].includes(k)) return run(() => ui.setTool((['select', 'move', 'scale', 'rotate'] as Tool[])[+k - 1]));
      if (mod) return;
      if (e.key === 'Delete' || e.key === 'Backspace') return run(deleteSelection);
      if (e.key === 'F2') return run(renameSelection);
      if (e.key === 'F5') return run(() => ui.set({ playing: true }));
      if (e.key === 'Escape') return run(() => ui.select([]));
      if (k === 'f' && ui.activeTab === 'scene') return run(() => getScene()?.focusOn(ui.selection));
      if (['1', '2', '3', '4'].includes(k) && !e.altKey) return run(() => ui.setTool((['select', 'move', 'scale', 'rotate'] as Tool[])[+k - 1]));
      if (e.key === 'Enter' && ui.selection.length === 1) {
        const inst = editor.get(ui.selection[0]);
        if (inst && isScript(inst.cls)) return run(() => ui.openScript(inst.id));
      }
      // Arrow keys nudge (Shift = rotate around Y).
      const arrows: Record<string, number[]> = { arrowleft: [-1, 0, 0], arrowright: [1, 0, 0], arrowup: [0, 0, -1], arrowdown: [0, 0, 1], pageup: [0, 1, 0], pagedown: [0, -1, 0] };
      if (arrows[k] && ui.selection.length && ui.activeTab === 'scene') {
        const step = ui.moveSnap || 1;
        if (e.shiftKey && (k === 'arrowleft' || k === 'arrowright')) return run(() => nudgeSelection([0, 0, 0], [0, (k === 'arrowleft' ? 1 : -1) * (ui.rotateSnap || 15), 0]));
        return run(() => nudgeSelection(arrows[k].map((v) => v * step)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openPalette, enabled]);
}

// ---- the studio -------------------------------------------------------------------------------------

export function Studio({ projectId, auth, view = 'build', navigate }: { projectId: string; auth: AuthStatus; view?: StudioView; navigate: (to: string) => void }) {
  const panels = useEditorUI((s) => s.panels);
  const active = useEditorUI((s) => s.activeTab);
  const meta = useEditorUI((s) => s.meta);
  const [aiW, setAiW] = useSize('ai', 360);
  const [rightW, setRightW] = useSize('right', 300);
  const [explorerH, setExplorerH] = useSize('explorer', 320);
  const [outputH, setOutputH] = useSize('output', 150);
  const [dialog, setDialog] = useState<'publish' | 'connector' | 'insert' | null>(null);
  const [openInsert] = useState(() => () => setDialog('insert'));

  useEffect(() => {
    editor.connect(projectId);
    useEditorUI.getState().set({ tabs: [], activeTab: 'scene', selection: [], playing: false, meta: null });
    return () => editor.disconnect();
  }, [projectId]);

  useEffect(() => {
    document.title = meta ? `${meta.name} · Zest Studio` : 'Zest Studio';
  }, [meta?.name]);

  useShortcuts(openInsert, view === 'build');

  useEffect(() => {
    if (view === 'thumbs') useEditorUI.getState().set({ playing: false });
  }, [view]);

  const right = panels.explorer || panels.properties;
  const topBar = (
    <TopBar
      user={auth.user}
      onPublish={() => setDialog('publish')}
      onConnector={() => setDialog('connector')}
      view={view}
      onView={(v) => navigate(v === 'thumbs' ? `/studio/${projectId}/thumbnails` : `/studio/${projectId}`)}
    />
  );
  const dialogs = (
    <>
      {dialog === 'publish' && (__ARTIFACT__ ? <ExportDialog onClose={() => setDialog(null)} /> : <PublishDialog onClose={() => setDialog(null)} />)}
      {dialog === 'connector' && <ConnectorDialog onClose={() => setDialog(null)} />}
    </>
  );

  if (view === 'thumbs')
    return (
      <div className="studio thumbs-view">
        {topBar}
        <Suspense
          fallback={
            <div className="th-loading">
              <div className="spinner" />
            </div>
          }
        >
          <ThumbnailStudio projectId={projectId} />
        </Suspense>
        {dialogs}
      </div>
    );

  return (
    <div className="studio">
      {topBar}
      <Ribbon onPublish={() => setDialog('publish')} />
      <div className="studio-main">
        {panels.ai && (
          <>
            <aside className="dock left" style={{ width: aiW }}>
              <AIPanel />
            </aside>
            <Splitter dir="x" onDrag={(d) => setAiW((w) => clamp(w + d, 280, 720))} />
          </>
        )}
        <section className="center">
          <CenterTabs />
          <div className="center-body">
            <div className="scene-wrap" style={{ visibility: active === 'scene' ? 'visible' : 'hidden' }}>
              <Viewport />
            </div>
            {active !== 'scene' && (
              <div className="script-wrap">
                <ScriptEditor key={active} id={active} />
              </div>
            )}
          </div>
          {panels.output && (
            <>
              <Splitter dir="y" invert onDrag={(d) => setOutputH((h) => clamp(h + d, 70, 500))} />
              <div className="dock bottom" style={{ height: outputH }}>
                <Output />
              </div>
            </>
          )}
        </section>
        {right && (
          <>
            <Splitter dir="x" invert onDrag={(d) => setRightW((w) => clamp(w + d, 220, 600))} />
            <aside className="dock right" style={{ width: rightW }}>
              {panels.explorer && (
                <div className="dock-pane" style={panels.properties ? { height: explorerH, flex: 'none' } : undefined}>
                  <Explorer />
                </div>
              )}
              {panels.explorer && panels.properties && <Splitter dir="y" onDrag={(d) => setExplorerH((h) => clamp(h + d, 120, window.innerHeight - 260))} />}
              {panels.properties && (
                <div className="dock-pane grow">
                  <Properties />
                </div>
              )}
            </aside>
          </>
        )}
      </div>
      <ContextMenu />
      {dialogs}
      {dialog === 'insert' && (
        <Modal title="Insert Object" onClose={() => setDialog(null)} width={420}>
          <InsertPalette onDone={() => setDialog(null)} />
        </Modal>
      )}
    </div>
  );
}

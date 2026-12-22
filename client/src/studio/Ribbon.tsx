import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ls } from '../lib/ls';
import { CLASSES, ENUMS, insertableGroups } from '@shared/classes';
import type { PropValue } from '@shared/types';
import {
  copySelection,
  cutSelection,
  downloadGlb,
  downloadPlace,
  duplicateSelection,
  exportSelectionModel,
  groupSelection,
  insertObject,
  paste,
  setOnSelection,
  toggleAnchor,
  toggleLock,
  ungroupSelection,
} from './actions';
import { editor, useEditorUI, type Tool } from './editor';
import { ClassIcon, Glyph, type GlyphName } from './icons';
import { getScene } from './Viewport';

type Tab = 'home' | 'model' | 'ui' | 'view';

function Btn({ glyph, label, onClick, active, disabled, title, big = true, children }: {
  glyph?: GlyphName;
  label: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  big?: boolean;
  children?: ReactNode;
}) {
  return (
    <button className={`rb-btn ${big ? 'big' : 'small'} ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled} title={title ?? label}>
      {children ?? (glyph && <Glyph name={glyph} size={big ? 22 : 16} />)}
      <span>{label}</span>
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rb-group">
      <div className="rb-items">{children}</div>
      <div className="rb-label">{label}</div>
    </div>
  );
}

/** A dropdown that closes on outside click. */
function Popover({ button, children, width = 220 }: { button: (open: () => void, isOpen: boolean) => ReactNode; children: (close: () => void) => ReactNode; width?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', h);
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('pointerdown', h);
      window.removeEventListener('keydown', k);
    };
  }, [open]);
  return (
    <div className="popover-wrap" ref={ref}>
      {button(() => setOpen(!open), open)}
      {open && (
        <div className="popover" style={{ width }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const SWATCHES = [
  '#f2f3f3', '#a3a2a5', '#635f62', '#1b2a35', '#111111', '#c4281c', '#ff0000', '#ff6600', '#e29b40', '#ffcc00', '#f5cd30',
  '#a4bd47', '#4b974b', '#00ff00', '#287f47', '#008f9c', '#00ffff', '#80bbdb', '#0d69ac', '#0000ff', '#6b327c', '#aa00aa',
  '#ff66cc', '#da8679', '#cc8e69', '#a05f35', '#7c5c46', '#694028', '#ffffff', '#fdea8d',
];

const hexToRgb = (hex: string): number[] => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((v) => Math.round(v * 1000) / 1000);
};

const MATERIAL_TINT: Record<string, string> = {
  Plastic: '#a3a2a5', SmoothPlastic: '#c8c8c8', Neon: '#4fe3ff', Wood: '#a0703f', WoodPlanks: '#b5834f', Marble: '#d9d6cf', Basalt: '#3d3d40',
  Slate: '#5d6266', CrackedLava: '#b2401c', Concrete: '#8f8f8a', Limestone: '#cfc6a8', Granite: '#8d8580', Pavement: '#7b7b78', Brick: '#a14d38',
  Pebble: '#9c968c', Cobblestone: '#7a7670', Rock: '#6f6a64', Sandstone: '#c2a273', CorrodedMetal: '#6b5a49', DiamondPlate: '#9fa4a8',
  Foil: '#c9ccd0', Metal: '#8c9095', Grass: '#4b8a3b', LeafyGrass: '#538f3c', Sand: '#dcc98f', Fabric: '#8a6f6f', Snow: '#f2f5f7', Mud: '#5c4630',
  Ground: '#6e5a3e', Asphalt: '#3e3e3e', Salt: '#e8e6e0', Ice: '#bfe3f2', Glacier: '#a9d6ea', Glass: '#9fd4e8', ForceField: '#6fb6ff', Air: '#ffffff',
  Water: '#3d7bbf', Cardboard: '#b08b5b', Carpet: '#7a4b4b', CeramicTiles: '#d8d8d2', ClayRoofTiles: '#a3533a', RoofShingles: '#4f4a46',
  Leather: '#6b4630', Plaster: '#e3ded3', Rubber: '#2f2f2f',
};

function ColorButton() {
  return (
    <Popover
      width={236}
      button={(toggle, open) => <Btn glyph="color" label="Color" onClick={toggle} active={open} />}
    >
      {(close) => (
        <div className="color-pop">
          <div className="swatch-grid">
            {SWATCHES.map((c) => (
              <button
                key={c}
                style={{ background: c }}
                title={c}
                onClick={() => {
                  applyColor(hexToRgb(c));
                  close();
                }}
              />
            ))}
          </div>
          <label className="custom-color">
            Custom
            <input type="color" defaultValue="#4fa3ff" onChange={(e) => applyColor(hexToRgb(e.target.value))} />
          </label>
        </div>
      )}
    </Popover>
  );
}

function applyColor(rgb: number[]) {
  const sel = useEditorUI.getState().selection.map((id) => editor.get(id)).filter(Boolean);
  if (!sel.length) return useEditorUI.getState().log('warn', 'Select parts or UI to color.');
  const gui = sel.some((i) => i && 'BackgroundColor3' in i.p && !('Color' in i.p));
  setOnSelection(gui ? 'BackgroundColor3' : 'Color', rgb as PropValue, 'Color');
}

function MaterialButton() {
  const mats = Object.keys(ENUMS.Material);
  return (
    <Popover width={280} button={(toggle, open) => <Btn glyph="material" label="Material" onClick={toggle} active={open} />}>
      {(close) => (
        <div className="mat-grid">
          {mats.map((m) => (
            <button
              key={m}
              onClick={() => {
                setOnSelection('Material', m, `Material ${m}`);
                close();
              }}
            >
              <span className={`mat-sw ${m === 'Neon' ? 'neon' : ''}`} style={{ background: MATERIAL_TINT[m] ?? '#999' }} />
              {m}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

const PART_SHAPES: { label: string; cls: string; props?: Record<string, PropValue>; icon: string }[] = [
  { label: 'Block', cls: 'Part', icon: 'Part' },
  { label: 'Sphere', cls: 'Part', props: { Shape: 'Ball', Size: [4, 4, 4] }, icon: 'Part' },
  { label: 'Cylinder', cls: 'Part', props: { Shape: 'Cylinder', Size: [2, 4, 4] }, icon: 'Part' },
  { label: 'Wedge', cls: 'WedgePart', props: { Size: [4, 2, 4] }, icon: 'WedgePart' },
  { label: 'Corner Wedge', cls: 'CornerWedgePart', props: { Size: [4, 2, 4] }, icon: 'CornerWedgePart' },
];

function PartButton() {
  return (
    <div className="split-btn">
      <Btn glyph="part" label="Part" onClick={() => insertObject('Part', {}, 'Part')} title="Insert a block part" />
      <Popover width={170} button={(toggle) => <button className="split-arrow" onClick={toggle}>▾</button>}>
        {(close) => (
          <div className="menu-list">
            {PART_SHAPES.map((s) => (
              <button
                key={s.label}
                onClick={() => {
                  insertObject(s.cls, s.props ?? {}, s.label === 'Block' ? 'Part' : s.label.replace(' ', ''));
                  close();
                }}
              >
                <span className="mi-icon">
                  <ShapeIcon label={s.label} />
                </span>
                {s.label}
              </button>
            ))}
          </div>
        )}
      </Popover>
    </div>
  );
}

function ShapeIcon({ label }: { label: string }) {
  const cls = label === 'Wedge' ? 'WedgePart' : label === 'Corner Wedge' ? 'CornerWedgePart' : label === 'Sphere' ? '__sphere' : label === 'Cylinder' ? '__cyl' : 'Part';
  if (cls === '__sphere')
    return (
      <svg viewBox="0 0 16 16" width="16" height="16">
        <circle cx="8" cy="8" r="6" fill="#a9b1bb" />
        <circle cx="6" cy="6" r="2.2" fill="#d8dde3" />
      </svg>
    );
  if (cls === '__cyl')
    return (
      <svg viewBox="0 0 16 16" width="16" height="16">
        <path d="M3 4v8c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V4" fill="#8d96a1" />
        <ellipse cx="8" cy="4" rx="5" ry="2.2" fill="#c6ccd4" />
      </svg>
    );
  return <ClassIcon cls={cls} />;
}

/** Searchable list of every insertable class. */
export function InsertPalette({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => insertableGroups(), []);
  const ql = q.trim().toLowerCase();
  const filtered = groups
    .map((g) => ({ ...g, classes: g.classes.filter((c) => !ql || c.name.toLowerCase().includes(ql) || c.desc?.toLowerCase().includes(ql)) }))
    .filter((g) => g.classes.length);
  const first = filtered[0]?.classes[0];
  return (
    <div className="insert-palette">
      <input
        autoFocus
        placeholder="Search objects (Part, Script, TextButton…)"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && first) {
            insertObject(first.name);
            onDone();
          }
          if (e.key === 'Escape') onDone();
        }}
      />
      <div className="ip-list">
        {filtered.map((g) => (
          <div key={g.group}>
            <div className="ip-group">{g.group}</div>
            {g.classes.map((c) => (
              <button
                key={c.name}
                title={c.desc}
                onClick={() => {
                  insertObject(c.name);
                  onDone();
                }}
              >
                <ClassIcon cls={c.name} />
                <span>{c.name}</span>
                <span className="ip-desc">{c.desc}</span>
              </button>
            ))}
          </div>
        ))}
        {!filtered.length && <div className="panel-empty">No matches</div>}
      </div>
    </div>
  );
}

function InsertObjectButton() {
  return (
    <Popover width={340} button={(toggle, open) => <Btn glyph="insert" label="Insert Object" onClick={toggle} active={open} title="Insert any object (Ctrl+I)" />}>
      {(close) => <InsertPalette onDone={close} />}
    </Popover>
  );
}

function SnapInputs() {
  const moveSnap = useEditorUI((s) => s.moveSnap);
  const rotateSnap = useEditorUI((s) => s.rotateSnap);
  const set = useEditorUI((s) => s.set);
  return (
    <div className="snap">
      <label>
        <input type="checkbox" checked={rotateSnap > 0} onChange={(e) => set({ rotateSnap: e.target.checked ? 15 : 0 })} /> Rotate
        <input type="number" min={0} max={180} value={rotateSnap} onChange={(e) => set({ rotateSnap: Math.max(0, +e.target.value || 0) })} onKeyDown={(e) => e.stopPropagation()} />°
      </label>
      <label>
        <input type="checkbox" checked={moveSnap > 0} onChange={(e) => set({ moveSnap: e.target.checked ? 1 : 0 })} /> Move
        <input type="number" min={0} step={0.25} value={moveSnap} onChange={(e) => set({ moveSnap: Math.max(0, +e.target.value || 0) })} onKeyDown={(e) => e.stopPropagation()} /> studs
      </label>
    </div>
  );
}

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: '1' },
  { id: 'move', label: 'Move', key: '2' },
  { id: 'scale', label: 'Scale', key: '3' },
  { id: 'rotate', label: 'Rotate', key: '4' },
];

export function Ribbon({ onPublish }: { onPublish: () => void }) {
  const [tab, setTab] = useState<Tab>(() => (ls.get('zest.ribbon') as Tab) || 'home');
  const tool = useEditorUI((s) => s.tool);
  const setTool = useEditorUI((s) => s.setTool);
  const playing = useEditorUI((s) => s.playing);
  const panels = useEditorUI((s) => s.panels);
  const showGrid = useEditorUI((s) => s.showGrid);
  const showGui = useEditorUI((s) => s.showGui);
  const ui = useEditorUI.getState;

  useEffect(() => ls.set('zest.ribbon', tab), [tab]);

  const toolsGroup = (
    <Group label="Tools">
      {TOOLS.map((t) => (
        <Btn key={t.id} glyph={t.id} label={t.label} active={tool === t.id} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`} />
      ))}
    </Group>
  );

  const play = (
    <Group label="Test">
      <Btn glyph={playing ? 'stop' : 'play'} label={playing ? 'Stop' : 'Play'} active={playing} onClick={() => ui().set({ playing: !playing })} title="Play your game: scripts, coins, shops and all (F5)" />
    </Group>
  );

  const file = (
    <Group label="Roblox">
      <Btn glyph="download" label="Download" onClick={downloadPlace} title="Download .rbxlx to open in Roblox Studio" />
      <Btn glyph="shape" label="Blender" onClick={() => void downloadGlb(getScene())} title="Export the parts as .glb to open in Blender" />
      <Btn glyph="publish" label="Publish" onClick={onPublish} title="Publish straight to a Roblox place" />
    </Group>
  );

  return (
    <div className="ribbon">
      <div className="rb-tabs">
        {(['home', 'model', 'ui', 'view'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'ui' ? 'UI' : t.toUpperCase()}
          </button>
        ))}
      </div>
      <div className="rb-body">
        {tab === 'home' && (
          <>
            <Group label="Clipboard">
              <div className="rb-col">
                <Btn big={false} glyph="paste" label="Paste" onClick={() => paste()} />
                <Btn big={false} glyph="copy" label="Copy" onClick={copySelection} />
              </div>
              <div className="rb-col">
                <Btn big={false} glyph="cut" label="Cut" onClick={cutSelection} />
                <Btn big={false} glyph="duplicate" label="Duplicate" onClick={duplicateSelection} />
              </div>
            </Group>
            {toolsGroup}
            <Group label="Snap">
              <SnapInputs />
            </Group>
            <Group label="Insert">
              <PartButton />
              <Btn glyph="script" label="Script" onClick={() => insertObject('Script', {}, 'Script')} />
              <Btn glyph="gui" label="UI" onClick={() => insertObject('ScreenGui', {}, 'ScreenGui')} />
              <InsertObjectButton />
            </Group>
            <Group label="Edit">
              <ColorButton />
              <MaterialButton />
              <div className="rb-col">
                <Btn big={false} glyph="group" label="Group" onClick={groupSelection} />
                <Btn big={false} glyph="ungroup" label="Ungroup" onClick={ungroupSelection} />
              </div>
              <div className="rb-col">
                <Btn big={false} glyph="anchor" label="Anchor" onClick={toggleAnchor} />
                <Btn big={false} glyph="lock" label="Lock" onClick={toggleLock} />
              </div>
            </Group>
            {play}
            {file}
          </>
        )}
        {tab === 'model' && (
          <>
            {toolsGroup}
            <Group label="Parts">
              {PART_SHAPES.map((s) => (
                <Btn key={s.label} label={s.label} onClick={() => insertObject(s.cls, s.props ?? {}, s.label === 'Block' ? 'Part' : s.label.replace(' ', ''))}>
                  <span className="rb-classicon">
                    <ShapeIcon label={s.label} />
                  </span>
                </Btn>
              ))}
              <ClassBtn cls="SpawnLocation" label="Spawn" />
              <ClassBtn cls="Seat" />
            </Group>
            <Group label="Effects">
              <ClassBtn cls="PointLight" label="Light" />
              <ClassBtn cls="SpotLight" label="Spotlight" />
              <ClassBtn cls="ParticleEmitter" label="Particles" />
              <ClassBtn cls="Fire" />
              <ClassBtn cls="Sound" />
            </Group>
            <Group label="Gameplay">
              <ClassBtn cls="Model" />
              <ClassBtn cls="Folder" />
              <ClassBtn cls="ProximityPrompt" label="Prompt" />
              <ClassBtn cls="ClickDetector" label="Click" />
              <ClassBtn cls="Tool" />
            </Group>
            <Group label="Scripts">
              <ClassBtn cls="Script" />
              <ClassBtn cls="LocalScript" label="Local" />
              <ClassBtn cls="ModuleScript" label="Module" />
              <ClassBtn cls="RemoteEvent" label="Remote" />
            </Group>
            <Group label="Advanced">
              <InsertObjectButton />
              <Btn glyph="upload" label="Export Model" onClick={exportSelectionModel} title="Save the selection as .rbxmx" />
            </Group>
          </>
        )}
        {tab === 'ui' && (
          <>
            <Group label="Containers">
              <ClassBtn cls="ScreenGui" />
              <ClassBtn cls="Frame" />
              <ClassBtn cls="ScrollingFrame" label="Scrolling" />
              <ClassBtn cls="BillboardGui" label="Billboard" />
            </Group>
            <Group label="Controls">
              <ClassBtn cls="TextLabel" label="Label" />
              <ClassBtn cls="TextButton" label="Button" />
              <ClassBtn cls="TextBox" label="TextBox" />
              <ClassBtn cls="ImageLabel" label="Image" />
              <ClassBtn cls="ImageButton" label="ImgButton" />
            </Group>
            <Group label="Style">
              <ClassBtn cls="UICorner" label="Corner" />
              <ClassBtn cls="UIStroke" label="Stroke" />
              <ClassBtn cls="UIGradient" label="Gradient" />
              <ClassBtn cls="UIPadding" label="Padding" />
            </Group>
            <Group label="Layout">
              <ClassBtn cls="UIListLayout" label="List" />
              <ClassBtn cls="UIGridLayout" label="Grid" />
              <ClassBtn cls="UIAspectRatioConstraint" label="Aspect" />
            </Group>
            <Group label="Preview">
              <Btn glyph="gui" label={showGui ? 'Hide UI' : 'Show UI'} active={showGui} onClick={() => ui().set({ showGui: !showGui })} />
            </Group>
          </>
        )}
        {tab === 'view' && (
          <>
            <Group label="Panels">
              <Btn glyph="sparkle" label="AI" active={panels.ai} onClick={() => ui().togglePanel('ai')} />
              <Btn glyph="explorer" label="Explorer" active={panels.explorer} onClick={() => ui().togglePanel('explorer')} />
              <Btn glyph="properties" label="Properties" active={panels.properties} onClick={() => ui().togglePanel('properties')} />
              <Btn glyph="output" label="Output" active={panels.output} onClick={() => ui().togglePanel('output')} />
            </Group>
            <Group label="Viewport">
              <Btn glyph="grid" label="Grid" active={showGrid} onClick={() => ui().set({ showGrid: !showGrid })} />
              <Btn glyph="gui" label="UI" active={showGui} onClick={() => ui().set({ showGui: !showGui })} />
              <Btn glyph="focus" label="Focus" onClick={() => getScene()?.focusOn(ui().selection)} title="Zoom to selection (F)" />
              <Btn glyph="home" label="Reset Cam" onClick={() => getScene()?.resetCamera()} />
            </Group>
            {play}
            {file}
          </>
        )}
      </div>
    </div>
  );
}

function ClassBtn({ cls, label }: { cls: string; label?: string }) {
  return (
    <Btn label={label ?? cls} title={CLASSES[cls]?.desc ? `${cls} — ${CLASSES[cls].desc}` : cls} onClick={() => insertObject(cls)}>
      <span className="rb-classicon">
        <ClassIcon cls={cls} />
      </span>
    </Btn>
  );
}

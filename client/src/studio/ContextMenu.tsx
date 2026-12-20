import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { insertableGroups, isScript } from '@shared/classes';
import {
  copySelection, cutSelection, deleteSelection, duplicateSelection, exportSelectionModel, groupSelection, insertObject, paste,
  renameSelection, selectChildren, ungroupSelection,
} from './actions';
import { editor, useEditorUI } from './editor';
import { ClassIcon } from './icons';
import { getScene } from './Viewport';

const useMenu = create<{ pos: { x: number; y: number } | null }>(() => ({ pos: null }));

export function openContextMenu(x: number, y: number) {
  useMenu.setState({ pos: { x, y } });
}

const close = () => useMenu.setState({ pos: null });

export function ContextMenu() {
  const pos = useMenu((s) => s.pos);
  const ref = useRef<HTMLDivElement>(null);
  const [xy, setXy] = useState({ x: 0, y: 0 });
  const [sub, setSub] = useState(false);

  useEffect(() => {
    if (!pos) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [pos]);

  useLayoutEffect(() => {
    if (!pos || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setXy({ x: Math.min(pos.x, window.innerWidth - r.width - 8), y: Math.min(pos.y, window.innerHeight - r.height - 8) });
    setSub(false);
  }, [pos]);

  if (!pos) return null;
  const sel = useEditorUI.getState().selection;
  const first = editor.get(sel[0]);
  const item = (label: string, fn: () => void, key?: string, disabled = false) => (
    <button
      className="menu-item"
      disabled={disabled}
      onClick={() => {
        close();
        fn();
      }}
    >
      <span>{label}</span>
      {key && <kbd>{key}</kbd>}
    </button>
  );

  return (
    <div className="context-menu" ref={ref} style={{ left: xy.x, top: xy.y }} onContextMenu={(e) => e.preventDefault()}>
      <div className="menu-item has-sub" onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)}>
        <span>Insert Object</span>
        <span>▸</span>
        {sub && (
          <div className="submenu">
            {insertableGroups().map((g) => (
              <div key={g.group}>
                <div className="menu-group">{g.group}</div>
                {g.classes.map((c) => (
                  <button
                    key={c.name}
                    className="menu-item"
                    title={c.desc}
                    onClick={() => {
                      close();
                      insertObject(c.name);
                    }}
                  >
                    <span className="mi-icon">
                      <ClassIcon cls={c.name} />
                    </span>
                    <span>{c.name}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="menu-sep" />
      {first && isScript(first.cls) && item('Open Script', () => useEditorUI.getState().openScript(first.id))}
      {item('Cut', cutSelection, 'Ctrl+X', !sel.length)}
      {item('Copy', copySelection, 'Ctrl+C', !sel.length)}
      {item('Paste', () => paste(false), 'Ctrl+V')}
      {item('Paste Into', () => paste(true), 'Ctrl+Shift+V', !sel.length)}
      {item('Duplicate', duplicateSelection, 'Ctrl+D', !sel.length)}
      {item('Delete', deleteSelection, 'Del', !sel.length)}
      {item('Rename', renameSelection, 'F2', !sel.length)}
      <div className="menu-sep" />
      {item('Group', groupSelection, 'Ctrl+G', !sel.length)}
      {item('Ungroup', ungroupSelection, 'Ctrl+U', !first || (first.cls !== 'Model' && first.cls !== 'Folder'))}
      {item('Select Children', selectChildren, undefined, !first?.children.length)}
      {item('Zoom To', () => getScene()?.focusOn(sel), 'F', !sel.length)}
      <div className="menu-sep" />
      {item('Export Selection (.rbxmx)', exportSelectionModel, undefined, !sel.length)}
    </div>
  );
}

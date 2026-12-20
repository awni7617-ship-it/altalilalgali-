import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { isScript, isService } from '@shared/classes';
import { isAncestor } from '@shared/doc';
import { editor, useDocVersion, useEditorUI, useInst } from './editor';
import { ClassIcon } from './icons';
import { openContextMenu } from './ContextMenu';
import { getScene } from './Viewport';

const ROW = 22;

interface Row {
  id: string;
  depth: number;
}

export function Explorer() {
  const version = useDocVersion();
  const expanded = useEditorUI((s) => s.expanded);
  const selection = useEditorUI((s) => s.selection);
  const [filter, setFilter] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 400 });
  const anchor = useRef<string | null>(null);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const doc = editor.doc;
    const root = doc.inst[doc.root];
    if (!root) return out;
    const q = filter.trim().toLowerCase();
    if (q) {
      // Show matches (and their ancestors).
      const keep = new Set<string>();
      for (const id in doc.inst) {
        const i = doc.inst[id];
        if (id === doc.root) continue;
        if (i.name.toLowerCase().includes(q) || i.cls.toLowerCase() === q) {
          let cur: string | null = id;
          while (cur && cur !== doc.root) {
            keep.add(cur);
            cur = doc.inst[cur]?.parent ?? null;
          }
        }
      }
      const walk = (id: string, depth: number) => {
        for (const c of doc.inst[id]?.children ?? []) {
          if (!keep.has(c)) continue;
          out.push({ id: c, depth });
          walk(c, depth + 1);
        }
      };
      walk(doc.root, 0);
      return out;
    }
    const walk = (id: string, depth: number) => {
      for (const c of doc.inst[id]?.children ?? []) {
        const ci = doc.inst[c];
        if (!ci || ci.cls === 'Camera') continue;
        out.push({ id: c, depth });
        if (expanded[c] && ci.children.length) walk(c, depth + 1);
      }
    };
    walk(doc.root, 0);
    return out;
  }, [version, expanded, filter]);

  useEffect(() => {
    const el = scroller.current!;
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, []);

  // Scroll the first selected row into view.
  useEffect(() => {
    const id = selection[selection.length - 1];
    if (!id) return;
    const idx = rows.findIndex((r) => r.id === id);
    const el = scroller.current;
    if (idx < 0 || !el) return;
    const y = idx * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y - el.clientHeight + ROW * 2;
  }, [selection]);

  const onClick = (e: React.MouseEvent, id: string) => {
    const ui = useEditorUI.getState();
    if (e.shiftKey && anchor.current) {
      const a = rows.findIndex((r) => r.id === anchor.current);
      const b = rows.findIndex((r) => r.id === id);
      if (a >= 0 && b >= 0) {
        const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.id);
        ui.select(e.ctrlKey ? [...ui.selection, ...range] : range, { reveal: false });
        return;
      }
    }
    anchor.current = id;
    if (e.ctrlKey || e.metaKey) ui.select(ui.selection.includes(id) ? ui.selection.filter((x) => x !== id) : [...ui.selection, id], { reveal: false });
    else ui.select([id], { reveal: false });
  };

  const start = Math.max(0, Math.floor(view.top / ROW) - 10);
  const end = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 10);
  const selSet = new Set(selection);

  return (
    <div className="panel explorer">
      <div className="panel-title">Explorer</div>
      <div className="panel-filter">
        <input placeholder="Filter workspace (Ctrl+Shift+X)" value={filter} onChange={(e) => setFilter(e.target.value)} id="explorer-filter" />
        {filter && (
          <button className="clear" onClick={() => setFilter('')}>
            ✕
          </button>
        )}
      </div>
      <div className="tree" ref={scroller} onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY);
      }}>
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {rows.slice(start, end).map((r, k) => (
            <TreeRow key={r.id} id={r.id} depth={r.depth} top={(start + k) * ROW} selected={selSet.has(r.id)} expanded={!!expanded[r.id] || !!filter} onClick={onClick} />
          ))}
        </div>
      </div>
    </div>
  );
}

let dragIds: string[] = [];

const TreeRow = memo(function TreeRow({ id, depth, top, selected, expanded, onClick }: { id: string; depth: number; top: number; selected: boolean; expanded: boolean; onClick: (e: React.MouseEvent, id: string) => void }) {
  const inst = useInst(id);
  const renaming = useEditorUI((s) => s.renaming === id);
  const [drop, setDrop] = useState<'before' | 'after' | 'into' | null>(null);
  if (!inst) return null;
  const hasKids = inst.children.some((c) => editor.doc.inst[c]?.cls !== 'Camera');
  const service = isService(inst.cls);

  const onDragOver = (e: React.DragEvent) => {
    if (!dragIds.length || dragIds.includes(id) || dragIds.some((d) => isAncestor(editor.doc, d, id))) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    setDrop(service ? 'into' : y < 0.25 ? 'before' : y > 0.75 && !expanded ? 'after' : 'into');
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const where = drop;
    setDrop(null);
    if (!where || !dragIds.length) return;
    const ids = dragIds.filter((d) => !dragIds.some((o) => o !== d && isAncestor(editor.doc, o, d)));
    editor.transact(`Move ${ids.length === 1 ? editor.get(ids[0])?.name : ids.length + ' objects'}`, (tx) => {
      for (const d of ids) {
        if (where === 'into') tx.reparent(d, id);
        else {
          const parent = editor.get(inst.parent)!;
          const siblings = parent.children.filter((c) => c !== d);
          const idx = siblings.indexOf(id) + (where === 'after' ? 1 : 0);
          tx.reparent(d, parent.id, idx);
        }
      }
    });
    if (where === 'into') useEditorUI.getState().setExpanded(id, true);
  };

  return (
    <div
      className={`tree-row${selected ? ' selected' : ''}${drop ? ' drop-' + drop : ''}`}
      style={{ top, paddingLeft: 4 + depth * 14 }}
      onMouseDown={(e) => {
        if (e.button === 2 && !selected) useEditorUI.getState().select([id], { reveal: false });
      }}
      onClick={(e) => onClick(e, id)}
      onDoubleClick={() => {
        if (isScript(inst.cls)) useEditorUI.getState().openScript(id);
        else getScene()?.focusOn([id]);
      }}
      draggable={!service && !renaming}
      onDragStart={(e) => {
        const sel = useEditorUI.getState().selection;
        dragIds = sel.includes(id) ? sel.filter((s) => !isService(editor.get(s)?.cls ?? '')) : [id];
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', id);
      }}
      onDragEnd={() => (dragIds = [])}
      onDragOver={onDragOver}
      onDragLeave={() => setDrop(null)}
      onDrop={onDrop}
    >
      <span
        className={`twisty${hasKids ? '' : ' empty'}${expanded ? ' open' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          if (hasKids) useEditorUI.getState().setExpanded(id, !expanded);
        }}
      >
        ▸
      </span>
      <span className="tree-icon">
        <ClassIcon cls={inst.cls} />
      </span>
      {renaming ? <RenameBox id={id} name={inst.name} /> : <span className="tree-name">{inst.name}</span>}
      {inst.p.Locked === true && <span className="tree-badge" title="Locked">🔒</span>}
    </div>
  );
});

function RenameBox({ id, name }: { id: string; name: string }) {
  const [v, setV] = useState(name);
  const done = (save: boolean) => {
    useEditorUI.getState().set({ renaming: null });
    const n = v.trim();
    if (save && n && n !== name) editor.transact('Rename', (tx) => tx.rename(id, n));
  };
  return (
    <input
      className="rename"
      autoFocus
      value={v}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') done(false);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { CLASSES, ENUMS, isScript, type PropDef } from '@shared/classes';
import { coerceValue, pathOf, resolveRef } from '@shared/doc';
import { effectiveProps } from '@shared/rbxlx';
import { colorSeqText, numberSeqText } from '@shared/sequences';
import type { Inst, PropValue } from '@shared/types';
import { editor, useDocVersion, useEditorUI } from './editor';
import { ClassIcon } from './icons';

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
const to255 = (c: number[]) => c.map((v) => Math.round(v * 255));
const hex = (c: number[]) => '#' + to255(c).map((v) => v.toString(16).padStart(2, '0')).join('');

function display(d: PropDef, v: PropValue): string {
  if (v === undefined || v === null) return '';
  switch (d.type) {
    case 'Vector3':
    case 'position':
    case 'orientation':
    case 'Vector2':
      return (v as number[]).map(fmt).join(', ');
    case 'Color3':
      return to255(v as number[]).join(', ');
    case 'UDim2': {
      const a = v as number[];
      return `{${fmt(a[0])}, ${fmt(a[1])}},{${fmt(a[2])}, ${fmt(a[3])}}`;
    }
    case 'UDim':
      return (v as number[]).map(fmt).join(', ');
    case 'NumberRange':
      return (v as number[]).map(fmt).join(' ');
    case 'ColorSequence':
      return colorSeqText(v, hex);
    case 'NumberSequence':
      return numberSeqText(v);
    case 'float':
    case 'double':
      return fmt(v as number);
    case 'ref':
      return v ? (editor.get(String(v)) ? pathOf(editor.doc, String(v)) : '(missing)') : '';
    default:
      return String(v);
  }
}

function parseInput(d: PropDef, cls: string, text: string): PropValue {
  if (d.type === 'UDim2') {
    const n = text.match(/-?\d*\.?\d+/g)?.map(Number);
    if (!n || n.length < 4) throw new Error('Use {xScale, xOffset},{yScale, yOffset}');
    return n.slice(0, 4);
  }
  if (d.type === 'Color3') return coerceValue(cls, d.name, text.startsWith('#') ? text : `rgb(${text})`);
  if (d.type === 'ref') {
    const t = resolveRef(editor.doc, text.trim());
    return t ? t.id : null;
  }
  return coerceValue(cls, d.name, text);
}

export function Properties() {
  const selection = useEditorUI((s) => s.selection);
  const version = useDocVersion();
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const insts = useMemo(() => selection.map((id) => editor.get(id)).filter((i): i is Inst => !!i), [selection, version]);

  const groups = useMemo(() => {
    if (!insts.length) return [];
    // Properties common to every selected instance.
    let defs = effectiveProps(insts[0]).filter((d) => !d.hidden);
    for (const i of insts.slice(1)) {
      const names = new Set(effectiveProps(i).map((d) => d.name));
      defs = defs.filter((d) => names.has(d.name));
    }
    if (insts.some((i) => !CLASSES[i.cls])) defs = defs.filter((d) => insts.every((i) => i.p[d.name] !== undefined));
    const q = filter.toLowerCase();
    if (q) defs = defs.filter((d) => d.name.toLowerCase().includes(q));
    const map = new Map<string, PropDef[]>();
    for (const d of defs) {
      if (!map.has(d.cat)) map.set(d.cat, []);
      map.get(d.cat)!.push(d);
    }
    const order = ['Data', 'Appearance', 'Text', 'Image', 'Transform', 'Layout', 'Part', 'Behavior', 'Emission', 'Scrolling', 'Character', 'Camera', 'Fog', 'Physics'];
    return [...map].sort((a, b) => (order.indexOf(a[0]) + 100) % 100 - (order.indexOf(b[0]) + 100) % 100);
  }, [insts, filter]);

  if (!insts.length) {
    return (
      <div className="panel properties">
        <div className="panel-title">Properties</div>
        <div className="panel-empty">Select something to see its properties.</div>
      </div>
    );
  }

  const first = insts[0];
  const sameClass = insts.every((i) => i.cls === first.cls);
  const commit = (d: PropDef, value: PropValue) => {
    editor.transact(`Set ${d.name}`, (tx) => {
      for (const i of insts) tx.set(i.id, d.name, value);
    });
  };

  return (
    <div className="panel properties">
      <div className="panel-title">
        Properties — {insts.length === 1 ? `${first.cls} "${first.name}"` : `${insts.length} selected`}
      </div>
      <div className="panel-filter">
        <input placeholder="Filter properties (Ctrl+Shift+P)" value={filter} onChange={(e) => setFilter(e.target.value)} id="props-filter" />
      </div>
      <div className="props-scroll">
        <div className="prop-group-title">Data</div>
        <div className="prop-row">
          <label>ClassName</label>
          <div className="prop-val ro">
            <ClassIcon cls={sameClass ? first.cls : 'Folder'} /> {sameClass ? first.cls : '(mixed)'}
          </div>
        </div>
        <div className="prop-row">
          <label>Name</label>
          <TextField
            value={insts.every((i) => i.name === first.name) ? first.name : ''}
            placeholder={insts.length > 1 ? '(mixed)' : ''}
            onCommit={(v) => v.trim() && editor.transact('Rename', (tx) => insts.forEach((i) => tx.rename(i.id, v.trim())))}
          />
        </div>
        {insts.length === 1 && isScript(first.cls) && (
          <div className="prop-row">
            <label>Source</label>
            <button className="prop-btn" onClick={() => useEditorUI.getState().openScript(first.id)}>
              Open script ({String(first.p.Source ?? '').split('\n').length} lines)
            </button>
          </div>
        )}
        {insts.length === 1 && !CLASSES[first.cls] && (
          <div className="prop-note">Imported {first.cls}: its other properties are kept as-is and exported unchanged.</div>
        )}
        {groups.map(([cat, defs]) => (
          <div key={cat}>
            <div className="prop-group-title clickable" onClick={() => setCollapsed({ ...collapsed, [cat]: !collapsed[cat] })}>
              <span className={`twisty${collapsed[cat] ? '' : ' open'}`}>▸</span> {cat}
            </div>
            {!collapsed[cat] &&
              defs.map((d) => {
                const vals = insts.map((i) => i.p[d.name]);
                const same = vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[0]));
                return <PropRow key={d.name} d={d} cls={CLASSES[first.cls] ? first.cls : 'BasePart'} value={same ? vals[0] : undefined} mixed={!same} onCommit={(v) => commit(d, v)} />;
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

function PropRow({ d, cls, value, mixed, onCommit }: { d: PropDef; cls: string; value: PropValue | undefined; mixed: boolean; onCommit: (v: PropValue) => void }) {
  const [err, setErr] = useState('');
  const tryCommit = (text: string) => {
    try {
      onCommit(parseInput(d, cls, text));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  let editorEl: ReactElement;
  if (d.type === 'bool') {
    editorEl = (
      <div className="prop-val">
        <input type="checkbox" checked={value === true} ref={(el) => {
            if (el) el.indeterminate = mixed;
          }} onChange={(e) => onCommit(e.target.checked)} />
      </div>
    );
  } else if (d.type === 'enum' || d.type === 'font') {
    editorEl = (
      <div className="prop-val">
        <select value={mixed ? '' : String(value ?? '')} onChange={(e) => onCommit(e.target.value)}>
          {mixed && <option value="">(mixed)</option>}
          {Object.keys(ENUMS[d.enum!]).map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </div>
    );
  } else if (d.type === 'Color3') {
    const c = (value as number[]) ?? [1, 1, 1];
    editorEl = (
      <div className="prop-val color">
        <label className="swatch" style={{ background: mixed ? 'repeating-linear-gradient(45deg,#666 0 4px,#444 4px 8px)' : hex(c) }}>
          <input type="color" value={hex(c)} onChange={(e) => onCommit(coerceValue(cls, d.name, e.target.value))} />
        </label>
        <TextField value={mixed ? '' : display(d, value ?? null)} placeholder={mixed ? '(mixed)' : ''} onCommit={tryCommit} />
      </div>
    );
  } else if (d.type === 'float' && d.min === 0 && d.max === 1) {
    editorEl = (
      <div className="prop-val slider">
        <input type="range" min={0} max={1} step={0.01} value={Number(value ?? 0)} onChange={(e) => onCommit(Number(e.target.value))} />
        <TextField value={mixed ? '' : display(d, value ?? null)} onCommit={tryCommit} small />
      </div>
    );
  } else {
    editorEl = <TextField value={mixed ? '' : display(d, value ?? null)} placeholder={mixed ? '(mixed)' : ''} onCommit={tryCommit} mono={d.type !== 'string' && d.type !== 'content'} />;
  }
  return (
    <div className={`prop-row${err ? ' has-err' : ''}`} title={err || d.doc || ''}>
      <label>{d.name}</label>
      {editorEl}
    </div>
  );
}

function TextField({ value, onCommit, placeholder, mono, small }: { value: string; onCommit: (v: string) => void; placeholder?: string; mono?: boolean; small?: boolean }) {
  const [v, setV] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setV(value);
  }, [value, focused]);
  return (
    <div className={`prop-val${small ? ' small' : ''}`}>
      <input
        className={mono ? 'mono' : ''}
        value={v}
        placeholder={placeholder}
        onFocus={(e) => {
          setFocused(true);
          e.target.select();
        }}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          setFocused(false);
          if (v !== value) onCommit(v);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setV(value);
            setTimeout(() => (e.target as HTMLInputElement).blur());
          }
        }}
      />
    </div>
  );
}

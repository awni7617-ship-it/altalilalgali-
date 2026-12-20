import { useEffect, useRef, useState } from 'react';
import { useEditorUI } from './editor';

export function Output() {
  const logs = useEditorUI((s) => s.logs);
  const [filter, setFilter] = useState<'all' | 'ai' | 'warn'>('all');
  const ref = useRef<HTMLDivElement>(null);
  const shown = logs.filter((l) => filter === 'all' || (filter === 'ai' ? l.level === 'ai' : l.level === 'warn' || l.level === 'error'));

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  return (
    <div className="output">
      <div className="panel-title">
        <span>Output</span>
        <span className="grow" />
        <div className="seg">
          {(['all', 'ai', 'warn'] as const).map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : f === 'ai' ? 'Claude' : 'Problems'}
            </button>
          ))}
        </div>
        <button className="mini-btn" onClick={() => useEditorUI.getState().set({ logs: [] })}>
          Clear
        </button>
      </div>
      <div className="output-lines" ref={ref}>
        {!shown.length && <div className="panel-empty">Nothing here yet. Edits, Claude's changes and problems show up here.</div>}
        {shown.map((l) => (
          <div key={l.id} className={`log ${l.level}`}>
            <span className="log-time">{new Date(l.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            <span className="log-tag">{l.level === 'ai' ? 'Claude' : l.level}</span>
            <span className="log-text">{l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

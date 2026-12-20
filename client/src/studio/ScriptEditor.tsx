import { useEffect, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection, highlightSpecialChars } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, indentOnInput, indentUnit } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { pathOf } from '@shared/doc';
import { editor, useEditorUI, useInst } from './editor';
import { luauCompletion, luauEnter, luauHighlighting, luauIndent, luauLanguage, studioTheme } from './luau';

export function ScriptEditor({ id }: { id: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | undefined>(undefined);
  const inst = useInst(id);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [flash, setFlash] = useState('');
  const lastLocal = useRef<string>('');

  useEffect(() => {
    const source = String(editor.get(id)?.p.Source ?? '');
    lastLocal.current = source;
    const flush = () => {
      clearTimeout(pending.current);
      pending.current = undefined;
      const text = view.current!.state.doc.toString();
      const cur = editor.get(id);
      if (!cur || cur.p.Source === text) return;
      lastLocal.current = text;
      editor.transact(`Edit ${cur.name}`, (tx) => tx.set(id, 'Source', text));
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: source,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          indentUnit.of('\t'),
          EditorState.tabSize.of(4),
          indentOnInput(),
          luauIndent,
          bracketMatching(),
          closeBrackets(),
          rectangularSelection(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          luauLanguage,
          luauHighlighting,
          luauCompletion,
          studioTheme,
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => (flush(), true) },
            { key: 'Enter', run: luauEnter },
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...completionKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged || u.transactions.some((tr) => tr.annotation(remoteAnnotation))) return;
            clearTimeout(pending.current);
            pending.current = setTimeout(flush, 600);
          }),
          EditorView.domEventHandlers({ blur: () => (pending.current ? flush() : undefined) }),
        ],
      }),
    });
    view.current = v;
    v.focus();
    return () => {
      if (pending.current) flush();
      v.destroy();
    };
  }, [id]);

  // Apply changes made elsewhere (Claude, undo, another tab).
  useEffect(() => {
    const v = view.current;
    if (!v || !inst) return;
    const next = String(inst.p.Source ?? '');
    const cur = v.state.doc.toString();
    if (next === cur || next === lastLocal.current && pending.current) return;
    if (pending.current) return; // user is mid-edit; their flush will win
    const sel = v.state.selection.main;
    v.dispatch({
      changes: { from: 0, to: cur.length, insert: next },
      selection: { anchor: Math.min(sel.anchor, next.length) },
      annotations: remoteAnnotation.of(true),
    });
    lastLocal.current = next;
    setFlash('Updated');
    const t = setTimeout(() => setFlash(''), 1500);
    return () => clearTimeout(t);
  }, [inst?.p.Source]);

  if (!inst) return <div className="panel-empty">This script was deleted.</div>;
  return (
    <div className="script-editor">
      <div className="script-bar">
        <span className="script-path">{pathOf(editor.doc, id)}</span>
        <span className={`script-kind k-${inst.cls}`}>{inst.cls === 'Script' ? 'Server' : inst.cls === 'LocalScript' ? 'Client' : 'Module'}</span>
        {flash && <span className="script-flash">✓ {flash}</span>}
        <span className="grow" />
        <button className="mini-btn" onClick={() => useEditorUI.getState().select([id])}>
          Select in Explorer
        </button>
      </div>
      <div className="cm-host" ref={host} />
    </div>
  );
}

import { Annotation } from '@codemirror/state';
const remoteAnnotation = Annotation.define<boolean>();

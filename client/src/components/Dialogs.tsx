// In-page replacements for confirm() and prompt(), which sandboxed frames (like claude.ai
// artifacts) refuse. Render <DialogHost /> once; call askConfirm / askText anywhere.

import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Modal } from './Modal';

type Req =
  | { kind: 'confirm'; title: string; message: string; ok: string; danger?: boolean; resolve: (v: boolean) => void }
  | { kind: 'text'; title: string; value: string; ok: string; resolve: (v: string | null) => void };

const useDialogs = create<{ req: Req | null; set(r: Req | null): void }>((set) => ({ req: null, set: (req) => set({ req }) }));

export function askConfirm(message: string, opts: { title?: string; ok?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    useDialogs.getState().req?.resolve(null as never);
    useDialogs.getState().set({ kind: 'confirm', title: opts.title ?? 'Are you sure?', message, ok: opts.ok ?? 'OK', danger: opts.danger, resolve });
  });
}

export function askText(title: string, value = '', ok = 'Save'): Promise<string | null> {
  return new Promise((resolve) => {
    useDialogs.getState().req?.resolve(null as never);
    useDialogs.getState().set({ kind: 'text', title, value, ok, resolve });
  });
}

export function DialogHost() {
  const req = useDialogs((s) => s.req);
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (req?.kind === 'text') {
      setValue(req.value);
      setTimeout(() => input.current?.select(), 0);
    }
  }, [req]);
  if (!req) return null;
  const close = (v: boolean | string | null) => {
    useDialogs.getState().set(null);
    (req.resolve as (x: unknown) => void)(v);
  };
  return (
    <Modal title={req.title} onClose={() => close(req.kind === 'confirm' ? false : null)} width={420}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          close(req.kind === 'confirm' ? true : value.trim() || null);
        }}
      >
        {req.kind === 'confirm' ? (
          <p>{req.message}</p>
        ) : (
          <input ref={input} className="text-input" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => close(req.kind === 'confirm' ? false : null)}>
            Cancel
          </button>
          <button type="submit" className={`btn ${req.kind === 'confirm' && req.danger ? 'danger' : 'primary'}`} autoFocus={req.kind === 'confirm'}>
            {req.ok}
          </button>
        </div>
      </form>
    </Modal>
  );
}

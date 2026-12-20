import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { askConfirm } from './Dialogs';
import { Glyph } from '../studio/icons';

export function Modal({ title, onClose, children, width = 480 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose}>
            <Glyph name="close" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ConnectorDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<{ url: string; claudeCode: string; desktopConfig: unknown } | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    void api.connector().then(setInfo);
  }, []);
  const copy = (k: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(k);
    setTimeout(() => setCopied(''), 1200);
  };
  return (
    <Modal title="Use Zest from other Claude apps" onClose={onClose} width={600}>
      <p>
        The AI panel already uses Claude Code on this computer with your subscription. You can <b>also</b> plug Zest into Claude Code in a terminal or Claude
        Desktop as an MCP connector — Claude then gets the same building tools for whatever game you have open.
      </p>
      {info ? (
        <>
          <h4>Claude Code (terminal)</h4>
          <div className="copy-row">
            <code>{info.claudeCode}</code>
            <button className="mini-btn" onClick={() => copy('cc', info.claudeCode)}>
              {copied === 'cc' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <h4>Claude Desktop (claude_desktop_config.json)</h4>
          <div className="copy-row">
            <pre>{JSON.stringify(info.desktopConfig, null, 2)}</pre>
            <button className="mini-btn" onClick={() => copy('cd', JSON.stringify(info.desktopConfig, null, 2))}>
              {copied === 'cd' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="muted small">
            The link contains a secret key — keep it private. Zest must be running for the connector to work.{' '}
            <button
              className="link-btn"
              onClick={async () => {
                if (!(await askConfirm('Make a new connector link? The old one stops working.', { ok: 'Make new link' }))) return;
                await api.rotateConnector();
                setInfo(await api.connector());
              }}
            >
              Make a new link
            </button>
          </p>
        </>
      ) : (
        <p className="muted">Loading…</p>
      )}
    </Modal>
  );
}


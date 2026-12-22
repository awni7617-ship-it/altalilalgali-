// "Put your game on Roblox": download the .rbxlx (both builds) or publish straight to a place
// you own (self-hosted, with the Open Cloud scope). Used by the Studio and the Play view.

import { useEffect, useState } from 'react';
import { exportPlace } from '@shared/rbxlx';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { canSaveFiles, fileBase } from '../lib/files';
import { isSite, ownLogin } from '../lib/site';
import { downloadPlace } from './actions';
import { editor, useEditorUI } from './editor';
import { Glyph } from './icons';

/** Artifact build: there is no server to talk to Roblox, so the game goes out as a file. */
export function ExportDialog({ onClose }: { onClose: () => void }) {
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

export function PublishDialog({ onClose }: { onClose: () => void }) {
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
          <h4>Download your game</h4>
          <p>{ownLogin() ? 'On a phone, choose Save to Files. The game is yours to keep.' : 'Open the file in Roblox Studio on a Mac or Windows computer: File → Open from File. Then File → Publish to Roblox.'}</p>
          <button className="btn primary" onClick={() => void downloadPlace()}>
            <Glyph name="download" size={16} /> Download {meta?.name ?? 'game'}.rbxlx
          </button>
        </div>
      </div>
      <div className="pub-option">
        <div className="pub-num">2</div>
        <div>
          <h4>{ownLogin() ? 'Open it in Roblox Studio' : 'Publish from here'}</h4>
          {ownLogin() ? (
            <p>On a Mac or Windows computer: File → Open from File. Then File → Publish to Roblox, and it’s online for everyone.</p>
          ) : canPublish === false && isSite() ? (
            <p className="muted">Not switched on for this website yet. Its owner can turn it on in the site’s settings; the setup guide explains how.</p>
          ) : canPublish === false ? (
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

/** The right dialog for this build. */
export function RobloxDialog({ onClose }: { onClose: () => void }) {
  return __ARTIFACT__ ? <ExportDialog onClose={onClose} /> : <PublishDialog onClose={onClose} />;
}

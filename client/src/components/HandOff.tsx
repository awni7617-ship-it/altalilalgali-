// For people who build from the Claude app instead of a linked computer: what they type in Zest is
// handed to Claude there, with the game it's about. Claude then works through the Zest connector.

import { useState } from 'react';
import { Glyph } from '../studio/icons';
import { Modal } from './Modal';

const openHref = (text: string) => `https://claude.ai/new?q=${encodeURIComponent(text)}`;

export function handOffText(prompt: string, game: { id: string; name: string }) {
  return `Use Zest. Open my game “${game.name}” (project_id ${game.id}), then: ${prompt.trim()}`;
}

export function HandOff({ prompt, game, onClose }: { prompt: string; game: { id: string; name: string }; onClose: () => void }) {
  const text = handOffText(prompt, game);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
  };
  return (
    <Modal title="Send it to Claude" onClose={onClose} width={440}>
      <div className="handoff">
        <p className="handoff-text">{text}</p>
        <a className="btn primary" href={openHref(text)} target="_blank" rel="noreferrer" onClick={copy}>
          <Glyph name="sparkle" size={16} /> Open Claude
        </a>
        <button className="btn" onClick={copy}>
          {copied ? 'Copied' : 'Copy the text'}
        </button>
        <p className="muted small">
          Press send in Claude, then come back here to watch. The text is copied too, in case Claude opens with an empty box. If Claude says it can’t see Zest, press + in the chat, then Connectors, and
          switch Zest on.
        </p>
      </div>
    </Modal>
  );
}

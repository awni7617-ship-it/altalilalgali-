// The website's Connect page. Two ways to build with your own Claude: from the Claude app (a phone is
// enough), or by linking a computer whose Claude Code does the building.

import { useCallback, useEffect, useRef, useState } from 'react';
import { readCode, showCode } from '@shared/connect';
import { api, timeAgo, type AuthStatus, type ConnectInfo } from '../api';
import { AppHeader } from '../components/AppHeader';
import { CopyLine } from '../components/CopyLine';
import { askConfirm } from '../components/Dialogs';
import { Glyph } from '../studio/icons';

type Way = 'app' | 'computer';
const onPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700;

export function ConnectPage({ path, navigate }: { auth: AuthStatus; path: string; navigate: (to: string) => void }) {
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [err, setErr] = useState('');
  const [linked, setLinked] = useState('');

  const load = useCallback(() => api.connectInfo().then((i) => (setInfo(i), setErr('')), (e) => setErr((e as Error).message)), []);
  useEffect(() => {
    document.title = 'Connect Claude · Zest Studio';
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  const code = useCode(setLinked, load);
  const state = info?.claude.connect;
  const ready = state === 'ready';
  // Which way to show: what was picked, or else what fits this person.
  const [picked, setPicked] = useState<Way | null>(() => (new URLSearchParams(location.search).has('code') ? 'computer' : null));
  const way: Way = picked ?? (info?.devices.length ? 'computer' : info?.claude.app || onPhone() ? 'app' : 'computer');
  return (
    <div className="dash">
      <AppHeader path={path} navigate={navigate} />
      <main className="connect">
        <h1>{ready || info?.claude.app ? 'Claude is connected' : 'Connect your Claude'}</h1>
        <p className="connect-sub">Your own Claude builds your games, on your own Claude plan. There’s nothing extra to pay and no API key.</p>
        {err && <div className="notice err">{err}</div>}
        {!info && !err && <p className="muted">Loading…</p>}

        {info && code.found && <Approve code={code} found={code.found} />}

        {info && way === 'app' && info.claude.app && <AppState connected navigate={navigate} />}

        {info && (
          <div className="ways" role="radiogroup" aria-label="How to build">
            <button className={`way ${way === 'app' ? 'on' : ''}`} role="radio" aria-checked={way === 'app'} onClick={() => setPicked('app')}>
              <Glyph name="chat" size={20} />
              <b>With the Claude app</b>
              <span>Your phone is enough. You type in Claude, and your game changes here.</span>
            </button>
            <button className={`way ${way === 'computer' ? 'on' : ''}`} role="radio" aria-checked={way === 'computer'} onClick={() => setPicked('computer')}>
              <Glyph name="screen" size={20} />
              <b>With a computer</b>
              <span>You type in Zest. Your computer does the building, so it has to be on.</span>
            </button>
          </div>
        )}

        {info && way === 'app' && <FromTheClaudeApp connected={!!info.claude.app} navigate={navigate} />}

        {info && way === 'computer' && (
          <section className={`connect-state ${ready ? 'ok' : state === 'none' ? '' : 'warn'}`} aria-live="polite">
            <span className="big-dot" />
            <div>
              <b>
                {ready
                  ? `Ready on ${info.claude.device}`
                  : state === 'none'
                    ? 'No computer linked yet'
                    : state === 'offline'
                      ? `${info.claude.device} is offline`
                      : state === 'no-claude'
                        ? `${info.claude.device} needs Claude Code`
                        : `${info.claude.device} needs you to sign in to Claude Code`}
              </b>
              <span>
                {ready
                  ? `${info.claude.version ?? 'Claude Code'}. Keep zest-connect open on that computer while games are building.`
                  : state === 'none'
                    ? linked
                      ? `${linked} is linked. Waiting for it to connect…`
                      : 'Follow the three steps below. It takes a few minutes the first time.'
                    : state === 'offline'
                      ? 'Turn it on and run the line from step 2 again. It remembers your account, so there’s no code this time.'
                      : state === 'no-claude'
                        ? 'Do step 1 on that computer. This page notices by itself when it’s there.'
                        : 'Run “claude auth login” on that computer. This page notices by itself when it’s done.'}
              </span>
            </div>
            {ready && (
              <button className="btn primary" onClick={() => navigate('/')}>
                Start building
              </button>
            )}
          </section>
        )}

        {info && way === 'computer' && !ready && <Steps command={info.command} code={code} offline={state === 'offline'} />}

        {way === 'computer' && !!info?.devices.length && (
          <section className="set-card">
            <h3>Linked computers</h3>
            {info.devices.map((d) => (
              <div className="set-row device" key={d.id}>
                <span className={`big-dot small ${d.online ? 'on' : ''}`} />
                <div className="set-label">
                  <b>{d.name}</b>
                  <small>
                    {d.platform} · {d.online ? 'online now' : d.lastSeen ? `last online ${timeAgo(d.lastSeen)}` : 'never connected yet'}
                    {d.outdated && ' · an update is ready'}
                  </small>
                </div>
                <button
                  className="btn"
                  onClick={async () => {
                    if (!(await askConfirm(`Remove ${d.name}? Zest can’t use Claude there any more until you link it again.`, { ok: 'Remove', danger: true }))) return;
                    await api.connectRemove(d.id).catch((e) => setErr((e as Error).message));
                    void load();
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          </section>
        )}
        {way === 'computer' && info?.devices.some((d) => d.outdated) && (
          <div>
            <p className="connect-update">To update zest-connect, close it on that computer and start it with this line:</p>
            <CopyLine text={info.command} />
          </div>
        )}
        {info && way === 'computer' && ready && <Steps command={info.command} code={code} another />}

        {way === 'computer' && <section className="connect-notes">
          <h2>What this lets the website do</h2>
          <ul>
            <li>It can send your messages to Claude Code on that computer, and Claude can change your Zest games. That uses your Claude limits.</li>
            <li>It can’t open files, run commands or see your Claude sign-in. Claude runs with its own tools switched off.</li>
            <li>zest-connect shows every build it runs. Close its window, or press Ctrl+C, to disconnect.</li>
          </ul>
        </section>}
      </main>
    </div>
  );
}

type Found = { code: string; name: string; platform: string };

/** The code shown on the computer: arrives in the address when the computer opened this page, or is typed in. */
function useCode(onLinked: (name: string) => void, onChanged: () => void) {
  const [typed, setTyped] = useState(() => new URLSearchParams(location.search).get('code') ?? '');
  const [found, setFound] = useState<Found | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const looked = useRef('');

  useEffect(() => {
    const code = readCode(typed);
    if (!code || looked.current === code) return;
    looked.current = code;
    setErr('');
    api.connectLook(code).then(
      (c) => looked.current === code && setFound({ code, ...c }),
      (e) => looked.current === code && setErr((e as Error).message),
    );
  }, [typed]);

  const type = (v: string) => {
    setErr('');
    looked.current = '';
    const letters = v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);
    setTyped(letters.length > 4 ? showCode(letters) : letters);
  };
  const answer = async (yes: boolean) => {
    if (!found) return;
    setBusy(true);
    try {
      if (yes) onLinked((await api.connectApprove(found.code)).name);
      else await api.connectDeny(found.code);
      setTyped('');
      looked.current = '';
      if (location.search) history.replaceState(history.state, '', '/connect');
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
    setFound(null);
    setBusy(false);
  };
  return { typed, type, found, err, busy, answer };
}
type Code = ReturnType<typeof useCode>;

function Approve({ code, found }: { code: Code; found: Found }) {
  return (
    <section className="approve" role="dialog" aria-label="Link a computer">
      <h2>Link this computer?</h2>
      <p>
        <b>{found.name}</b> ({found.platform}) is showing the code <b className="code">{showCode(found.code)}</b>
      </p>
      <p className="approve-warn">Only say yes if you started zest-connect yourself and see this code on that computer. It will build your games with the Claude account signed in there.</p>
      <div className="row-gap">
        <button className="btn primary" disabled={code.busy} onClick={() => void code.answer(true)}>
          Yes, link it
        </button>
        <button className="btn" disabled={code.busy} onClick={() => void code.answer(false)}>
          No, that’s not mine
        </button>
      </div>
    </section>
  );
}

function CodeBox({ code }: { code: Code }) {
  return (
    <div className="code-entry">
      <input
        id="zc-code"
        aria-label="Code on your computer’s screen"
        value={code.typed}
        placeholder="XXXX-XXXX"
        maxLength={12}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        onChange={(e) => code.type(e.target.value)}
      />
      {code.err && (
        <span className="code-err" role="alert">
          {code.err}
        </span>
      )}
    </div>
  );
}

function Steps({ command, code, offline, another }: { command: string; code: Code; offline?: boolean; another?: boolean }) {
  const [open, setOpen] = useState(!another);
  // (A code that came with the address, or a problem with one, is always shown.)
  if (!open && !code.typed)
    return (
      <button className="link-btn left" onClick={() => setOpen(true)}>
        Link another computer
      </button>
    );
  return (
    <ol className="connect-steps">
      <li>
        <b>Get Claude Code on your computer</b>
        <p>
          You need{' '}
          <a href="https://nodejs.org" target="_blank" rel="noreferrer">
            Node.js
          </a>{' '}
          and{' '}
          <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer">
            Claude Code
          </a>
          , signed in with your own Claude account. If Claude Code is missing or signed out, step 2 offers to set it up.
        </p>
      </li>
      <li>
        <b>{offline ? 'Start zest-connect again' : 'Run this line there'}</b>
        <p>Open Terminal (on Windows, PowerShell), paste it and press Enter. Leave the window open.</p>
        <CopyLine text={command} />
      </li>
      <li>
        <b>{offline ? 'That’s it' : 'Approve the code'}</b>
        <p>{offline ? 'It connects by itself.' : 'Your computer shows a code and opens this page. Say yes there, or type the code here if you’re on another device.'}</p>
        {!offline && <CodeBox code={code} />}
      </li>
    </ol>
  );
}

function AppState({ connected, navigate }: { connected: boolean; navigate: (to: string) => void }) {
  return (
    <section className={`connect-state ${connected ? 'ok' : ''}`} aria-live="polite">
      <span className="big-dot" />
      <div>
        <b>{connected ? 'The Claude app has Zest' : 'Not added to Claude yet'}</b>
        <span>{connected ? 'Ask Claude for a game there, or type here and Zest hands it over.' : 'Three steps, about two minutes. This page notices when it works.'}</span>
      </div>
      {connected && (
        <button className="btn primary" onClick={() => navigate('/')}>
          Start building
        </button>
      )}
    </section>
  );
}

/** The Claude app itself can use Zest's tools: no computer needed. */
function FromTheClaudeApp({ connected, navigate }: { connected: boolean; navigate: (to: string) => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => void api.connector().then((c) => setUrl(c.url), () => undefined), []);
  return (
    <>
      {!connected && <AppState connected={false} navigate={navigate} />}
      <ol className="connect-steps">
        <li>
          <b>Copy your private link</b>
          <p>It’s the key to your games, so don’t share it.</p>
          {url ? <CopyLine text={url} /> : <p className="muted">Loading…</p>}
        </li>
        <li>
          <b>Add it to Claude</b>
          <p>
            Open{' '}
            <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">
              Claude’s connectors page
            </a>{' '}
            in your browser. Press <em>Add</em>, then <em>Add custom connector</em>. Paste the link and press <em>Continue</em>, choose <em>No sign-in</em>, then press <em>Add</em>.
          </p>
        </li>
        <li>
          <b>Ask for a game</b>
          <p>
            In a Claude chat, press <em>+</em>, then <em>Connectors</em>, and switch on Zest. Then write what you want, like “Build a lava obby in Zest”. Open the game here to watch.
          </p>
        </li>
      </ol>
      <p className="connect-fine">
        Free Claude plans can have one custom connector. Did someone else see your link?{' '}
        <button
          className="link-btn"
          onClick={async () => {
            if (!(await askConfirm('Make a new link? The old one stops working, so you’ll add the new one to Claude.', { ok: 'Make new link' }))) return;
            setUrl((await api.rotateConnector()).url);
          }}
        >
          Make a new one
        </button>
      </p>
    </>
  );
}

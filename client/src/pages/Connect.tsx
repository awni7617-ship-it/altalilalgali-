// The website's Connect page: link the computer whose Claude Code builds your games, see how it is
// doing, and remove it again.

import { useCallback, useEffect, useRef, useState } from 'react';
import { readCode, showCode } from '@shared/connect';
import { api, timeAgo, type AuthStatus, type ConnectInfo } from '../api';
import { AppHeader } from '../components/AppHeader';
import { askConfirm } from '../components/Dialogs';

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
  return (
    <div className="dash">
      <AppHeader path={path} navigate={navigate} />
      <main className="connect">
        <h1>{ready ? 'Claude is connected' : 'Connect your Claude'}</h1>
        <p className="connect-sub">Your games are built by Claude Code on your own computer, on your own Claude plan. Link it once, then build from any device.</p>
        {err && <div className="notice err">{err}</div>}
        {!info && !err && <p className="muted">Loading…</p>}

        {info && code.found && <Approve code={code} found={code.found} />}

        {info && (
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

        {info && !ready && <Steps command={info.command} code={code} offline={state === 'offline'} />}

        {!!info?.devices.length && (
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
        {info?.devices.some((d) => d.outdated) && (
          <div>
            <p className="connect-update">To update zest-connect, close it on that computer and start it with this line:</p>
            <CopyLine text={info.command} />
          </div>
        )}
        {info && ready && <Steps command={info.command} code={code} another />}

        <FromTheClaudeApp />

        <section className="connect-notes">
          <h2>What this lets the website do</h2>
          <ul>
            <li>It can send your messages to Claude Code on that computer, and Claude can change your Zest games. That uses your Claude limits.</li>
            <li>It can’t open files, run commands or see your Claude sign-in. Claude runs with its own tools switched off.</li>
            <li>zest-connect shows every build it runs. Close its window, or press Ctrl+C, to disconnect.</li>
          </ul>
        </section>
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

function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-row cmd">
      <code>{text}</code>
      <button
        className="mini-btn"
        onClick={() => {
          void navigator.clipboard?.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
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

/** For people without a computer at hand: the Claude app itself can use Zest's tools. */
function FromTheClaudeApp() {
  const [url, setUrl] = useState('');
  return (
    <details className="set-card claude-app" onToggle={(e) => (e.target as HTMLDetailsElement).open && !url && void api.connector().then((c) => setUrl(c.url))}>
      <summary>No computer? Build from the Claude app instead</summary>
      <p>
        Add Zest to Claude as a custom connector, then ask Claude there: “Open my lava obby in Zest and add a boss fight”. Your game changes here as Claude works. You chat in Claude instead of in
        Zest, and Zest’s own message box stays off until a computer is linked.
      </p>
      <ol>
        <li>On claude.ai, open Settings, then Connectors, and choose to add a custom connector.</li>
        <li>Name it Zest and paste this link:</li>
      </ol>
      {url ? <CopyLine text={url} /> : <p className="muted">Loading…</p>}
      <p className="muted small">
        The link is a key to your games, so keep it to yourself.{' '}
        <button
          className="link-btn"
          onClick={async () => {
            if (!(await askConfirm('Make a new link? The old one stops working.', { ok: 'Make new link' }))) return;
            setUrl((await api.rotateConnector()).url);
          }}
        >
          Make a new link
        </button>
      </p>
    </details>
  );
}

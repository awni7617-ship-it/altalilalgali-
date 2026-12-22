import { useState } from 'react';
import { api, type AuthStatus } from '../api';
import { Mark } from '../components/Logo';

export function Login({ auth, onLocal }: { auth: AuthStatus; onLocal: () => void }) {
  const error = new URLSearchParams(location.search).get('error');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);

  return (
    <div className="login">
      <div className="login-bg" />
      <div className="login-card">
        <Mark size={64} />
        <h1>Zest Studio</h1>
        <p className="tagline">Your personal AI game studio for Roblox. Sign in with Roblox and play your games as your own avatar while Claude builds them, then download or publish to Roblox.</p>

        {(error || err) && <div className="notice err">{error || err}</div>}

        {auth.robloxConfigured ? (
          <a className="roblox-btn" href="/auth/roblox">
            <RobloxMark />
            Sign in with Roblox
          </a>
        ) : (
          <div className="setup">
            <h4>Set up Roblox sign-in (one time)</h4>
            <ol>
              <li>
                Open <b>create.roblox.com → Dashboard → Credentials → OAuth 2.0 Apps</b> and create an app.
              </li>
              <li>
                Add this redirect URL:
                <div className="copy-row">
                  <code>{auth.redirectUri}</code>
                  <button
                    className="mini-btn"
                    onClick={() => {
                      void navigator.clipboard?.writeText(auth.redirectUri);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1200);
                    }}
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </li>
              <li>
                Give it the scopes <code>openid</code> and <code>profile</code>.
              </li>
              <li>
                Put the Client ID and Secret in <code>.env</code> as <code>ROBLOX_CLIENT_ID</code> / <code>ROBLOX_CLIENT_SECRET</code> and restart Zest.
              </li>
            </ol>
          </div>
        )}

        {auth.localAllowed && (
          <button
            className="local-btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.localLogin();
                onLocal();
              } catch (e) {
                setErr((e as Error).message);
              }
              setBusy(false);
            }}
          >
            {busy ? 'Opening…' : auth.robloxConfigured ? 'Continue on this computer without Roblox' : 'Continue without Roblox (this computer only)'}
          </button>
        )}

        <p className="fine">
          {auth.ownerLocked ? 'This studio is locked to its owner’s Roblox account.' : 'The first Roblox account that signs in becomes the owner — nobody else can get in.'}
        </p>
      </div>
    </div>
  );
}

function RobloxMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c.8-4.2 4-6.5 8-6.5s7.2 2.3 8 6.5" />
    </svg>
  );
}

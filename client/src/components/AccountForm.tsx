// Signing in on a private site: a name and a password. Also the very first account (the owner's), and
// friends who come in through an invite link.

import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';

/** A page of ours to go to afterwards, never another website. */
function after(next: string | null): string {
  try {
    const u = new URL(next ?? '/', location.origin);
    return u.origin === location.origin && !/^\/(login|join)/.test(u.pathname) ? u.pathname + u.search : '/';
  } catch {
    return '/';
  }
}

export function PasswordInput({ value, set, label, fresh, autoFocus }: { value: string; set: (v: string) => void; label: string; fresh?: boolean; autoFocus?: boolean }) {
  const [seen, setSeen] = useState(false);
  return (
    <label className="acc-field">
      <span>{label}</span>
      <span className="acc-pass">
        <input type={seen ? 'text' : 'password'} name="password" value={value} required minLength={fresh ? 8 : undefined} maxLength={200} autoComplete={fresh ? 'new-password' : 'current-password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus={autoFocus} onChange={(e) => set(e.target.value)} />
        <button type="button" className="mini-btn" aria-pressed={seen} aria-label={seen ? 'Hide the password' : 'Show the password'} onClick={() => setSeen(!seen)}>
          {seen ? 'Hide' : 'Show'}
        </button>
      </span>
      {fresh && <small>At least 8 characters. Let your phone save it for you.</small>}
    </label>
  );
}

export function AccountForm({ fresh, code, next, signedInAs }: { fresh: boolean; code: string | null; next: string | null; signedInAs?: string }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [invite, setInvite] = useState<{ name: string; owner?: string; again: boolean } | null>(null);
  const [looking, setLooking] = useState(!!code);
  useEffect(() => {
    if (!code) return;
    api
      .invite(code)
      .then(setInvite, (e) => setErr((e as Error).message))
      .finally(() => setLooking(false));
  }, [code]);
  if (looking) return <p className="muted">Opening your invite…</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (invite) await api.join(code!, password);
      else if (fresh) await api.claim(name, password);
      else await api.signIn(name, password);
      location.href = after(next);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="acc-form" onSubmit={(e) => void submit(e)}>
      <h2>{invite ? `Hi ${invite.name}!` : fresh ? 'Make it yours' : 'Sign in'}</h2>
      {invite ? (
        <p>
          {invite.again ? 'Pick a new password and you’re back in.' : `${invite.owner ?? 'A friend'} invited you. Pick a password and you’re in.`}
          {signedInAs && signedInAs !== invite.name && ` This device is signed in as ${signedInAs} now; joining here switches it to ${invite.name}.`}
        </p>
      ) : (
        fresh && <p>You’re the first one here, so this Zest will be yours. Nobody else can come in unless you invite them.</p>
      )}
      {err && (
        <div className="notice err" role="alert">
          {err}
        </div>
      )}
      {invite ? (
        <input className="acc-hidden" name="username" value={invite.name} readOnly tabIndex={-1} aria-hidden="true" autoComplete="username" />
      ) : (
        <label className="acc-field">
          <span>{fresh ? 'Your name' : 'Name'}</span>
          <input name="username" value={name} required maxLength={24} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <PasswordInput value={password} set={setPassword} label="Password" fresh={fresh || !!invite} />
      <button className="acc-go" disabled={busy}>
        {busy ? 'One moment…' : invite || fresh ? 'Start building' : 'Sign in'}
      </button>
      {!invite && !fresh && <p className="acc-fine">Forgot your password? Ask the person who invited you for a new link.</p>}
    </form>
  );
}

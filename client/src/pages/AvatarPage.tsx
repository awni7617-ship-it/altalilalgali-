// The Avatar page: how you look when you join your games. Link your Roblox account (signed in with
// Roblox, the self-hosted app loads your real avatar: body colors, headshot and the 3D model), let
// Claude match your outfit from a picture, or dress the character yourself. Zest never asks for
// your Roblox password.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DEFAULT_AVATAR,
  DEFAULT_LOOK,
  FACES,
  HAIRS,
  HATS,
  LOOK_FROM_PICTURE_PROMPT,
  parseLookAnswer,
  tagName,
  type BodyColors,
  type Look,
  type RobloxAvatarInfo,
} from '@shared/avatar';
import { api, type AuthStatus } from '../api';
import { AppHeader } from '../components/AppHeader';
import { YouPic } from '../components/YouPic';
import { flushAvatar, linkRoblox, loadAvatar, saveAvatar, setLook, useAvatar } from '../lib/avatar';
import { loadSettings } from '../lib/settings';
import { EMOTES, lookFor } from '../play/avatar';
import { loadAvatarParts } from '../play/avatarModel';
import { faceTexture } from '../play/rig';
import { AvatarStage } from '../play/stage';
import { Glyph } from '../studio/icons';
import './avatar.css';

const SKINS = ['#ffdbac', '#f5cd9b', '#f1c27d', '#e0ac69', '#c68642', '#a0662f', '#8d5524', '#5c3a1e', '#f8f8f8', '#ffc531', '#7fd36b', '#6aa8ff'];
const CLOTHES = ['#e5484d', '#ff7a2f', '#ffc531', '#2fbf71', '#14b8a6', '#2f7de1', '#3b9dff', '#8e5cf7', '#f472b6', '#f2f2ee', '#8a8f9c', '#2b2f3a', '#1d1f26', '#3a5f9a', '#4b3621'];
const HAIR_COLORS = ['#1c1c1c', '#3b2a20', '#7a4a21', '#a23b1d', '#d9a441', '#f3dc8a', '#e8e1d0', '#ff6fb5', '#5aa6ff', '#7fd36b'];

const HAIR_NAMES: Record<string, string> = { HairShort: 'Short', HairSpiky: 'Spiky', HairLong: 'Long', HairBun: 'Bun' };
const HAT_NAMES: Record<string, string> = { Cap: 'Cap', HardHat: 'Hard hat', WizardHat: 'Wizard', Beret: 'Beret', Beanie: 'Beanie', Crown: 'Crown', Headset: 'Headset' };
const EMOTE_ICONS: Record<string, string> = { Wave: '👋', Cheer: '🙌', Dance: '🕺', Point: '👉', Think: '🤔', Sit: '🪑' };
const REGION_NAMES: [keyof BodyColors, string][] = [
  ['head', 'Head'],
  ['torso', 'Torso'],
  ['leftArm', 'Left arm'],
  ['rightArm', 'Right arm'],
  ['leftLeg', 'Left leg'],
  ['rightLeg', 'Right leg'],
];

/** A picture as a JPEG data URL no bigger than max px (what Claude is sent). */
function toJpeg(src: string | Blob, max = 768): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const x = c.getContext('2d')!;
      x.fillStyle = '#d9dde4'; // transparent pictures get a light backdrop, not black
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      reject(new Error('That file isn’t a picture this browser can open.'));
    };
    img.src = url;
  });
}

function randomLook(): Look {
  const pick = <T,>(l: readonly T[]) => l[Math.floor(Math.random() * l.length)];
  return {
    skin: pick(SKINS.slice(0, 8)),
    shirt: pick(CLOTHES),
    pants: pick(CLOTHES),
    shoes: pick(['#1d1f26', '#f2f2ee', '#4b3621', '#e5484d', '#2f7de1']),
    sleeves: pick(['short', 'long', 'none'] as const),
    hair: Math.random() < 0.85 ? pick(HAIRS) : null,
    hairColor: pick(HAIR_COLORS),
    hat: Math.random() < 0.45 ? pick(HATS) : null,
    hatColor: pick(CLOTHES),
    face: pick(FACES),
    glasses: Math.random() < 0.2,
  };
}

function Swatches({ value, colors, onPick, none }: { value: string | null | undefined; colors: string[]; onPick: (c: string | null) => void; none?: string }) {
  const custom = value && !colors.includes(value) ? value : null;
  return (
    <div className="swatches">
      {none && (
        <button className={`swatch none ${!value ? 'on' : ''}`} onClick={() => onPick(null)} title={none} aria-label={none} aria-pressed={!value}>
          <Glyph name="close" size={13} />
        </button>
      )}
      {colors.map((c) => (
        <button key={c} className={`swatch ${value === c ? 'on' : ''}`} style={{ background: c }} onClick={() => onPick(c)} aria-label={c} aria-pressed={value === c} />
      ))}
      <label className={`swatch pick ${custom ? 'on' : ''}`} style={custom ? { background: custom } : undefined} title="Any color">
        <input type="color" value={value ?? '#888888'} onChange={(e) => onPick(e.target.value)} aria-label="Any color" />
        {!custom && <Glyph name="plus" size={13} />}
      </label>
    </div>
  );
}

function Chips<T extends string>({ value, options, names, onPick, none }: { value: T | null | undefined; options: readonly T[]; names: Record<string, string>; onPick: (v: T | null) => void; none?: string }) {
  return (
    <div className="chips">
      {none && (
        <button className={`chip ${!value ? 'on' : ''}`} onClick={() => onPick(null)} aria-pressed={!value}>
          {none}
        </button>
      )}
      {options.map((o) => (
        <button key={o} className={`chip ${value === o ? 'on' : ''}`} onClick={() => onPick(o)} aria-pressed={value === o}>
          {names[o] ?? o}
        </button>
      ))}
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="av-field">
      <div className="av-label">
        {label}
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}

export function AvatarPage({ auth, path, navigate }: { auth: AuthStatus; path: string; navigate: (to: string) => void }) {
  const { prefs, loaded, saved, busy, error } = useAvatar();
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<AvatarStage | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState('');
  const [display, setDisplay] = useState('');
  const [matching, setMatching] = useState('');
  const [note, setNote] = useState('');
  const [info, setInfo] = useState<RobloxAvatarInfo | null>(null);
  const [modelState, setModelState] = useState<'none' | 'loading' | 'on' | 'failed'>('none');
  const me = auth.user;
  const signedInWithRoblox = !__ARTIFACT__ && !!me && !me.local && !me.own;
  const fallbackName = me?.displayName || me?.username || 'Player';
  const look = saved ? prefs.look : lookFor(fallbackName);

  useEffect(() => {
    document.title = 'Avatar · Zest Studio';
    void loadAvatar();
    void loadSettings().catch(() => undefined);
    return () => void flushAvatar();
  }, []);

  // The 3D preview.
  useEffect(() => {
    const s = new AvatarStage(host.current!, look);
    stage.current = s;
    // Handy from the browser console (and for tests).
    Object.assign(window as unknown as Record<string, unknown>, { zestAvatar: s, zestSaveAvatar: saveAvatar });
    return () => {
      s.dispose();
      stage.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => stage.current?.setLook(look), [look]);

  // Your real 3D avatar, when there is one and it's switched on.
  const model = prefs.use3d ? prefs.model : null;
  const modelKey = model ? `${model.base}${model.obj}${model.at}` : '';
  useEffect(() => {
    if (!model) {
      stage.current?.setAvatar(null);
      setModelState('none');
      return;
    }
    let live = true;
    setModelState('loading');
    loadAvatarParts(model)
      .then((parts) => {
        if (!live) return;
        stage.current?.setAvatar(parts);
        setModelState('on');
      })
      .catch(() => {
        if (!live) return;
        stage.current?.setAvatar(null);
        setModelState('failed');
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelKey]);

  const link = prefs.roblox;
  const shownName = tagName(prefs, fallbackName);

  const loadFromRoblox = async (name?: string, refresh = false) => {
    setNote('');
    try {
      const i = await linkRoblox(name, refresh);
      setInfo(i);
      setUsername('');
      const got = [Object.keys(i.body).length && 'body colors', i.picture && 'headshot', i.model && '3D avatar'].filter(Boolean);
      setNote(got.length ? `Loaded your ${got.join(', ')} from Roblox.` : 'Linked. Roblox didn’t share any avatar details.');
    } catch {
      /* shown from the store */
    }
  };

  /** Ask Claude to dress the character like a picture (a screenshot, or your Roblox avatar picture). */
  const matchPicture = async (src: string | Blob, what: string) => {
    setMatching(what);
    setNote('');
    try {
      const image = await toJpeg(src);
      const settings = await loadSettings().catch(() => null);
      const out = await api.askClaude({ prompt: LOOK_FROM_PICTURE_PROMPT, image, model: settings?.model });
      const r = parseLookAnswer(out.text, look);
      if (r.error || !r.look) throw new Error(r.error);
      // Body colors from Roblox win over guesses from a picture.
      const body = prefs.look.body && link?.source !== 'typed' ? prefs.look.body : r.look.body;
      saveAvatar({ look: { ...r.look, body } });
      setNote(`Claude matched your look (${out.model}). Fine-tune anything below.`);
    } catch (e) {
      useAvatar.setState({ error: (e as Error).message });
    } finally {
      setMatching('');
    }
  };

  const linkTyped = () => {
    const name = username.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) {
      useAvatar.setState({ error: 'Roblox usernames are 3–20 letters, numbers or underscores.' });
      return;
    }
    useAvatar.setState({ error: '' });
    saveAvatar({ roblox: { name, displayName: display.trim() || name, source: 'typed', at: Date.now() } });
    setUsername('');
    setDisplay('');
    setNote('Linked. Your display name now shows over your head in Play.');
  };

  const unlink = () => {
    saveAvatar({ roblox: null, model: prefs.model?.from === 'roblox' ? null : prefs.model, picture: undefined, look: { ...prefs.look, body: undefined } });
    setInfo(null);
    setNote('Unlinked. Your look stays as it is.');
  };

  const faces = useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of FACES) out[f] = (faceTexture(f).image as HTMLCanvasElement).toDataURL();
    return out;
  }, []);

  const L = (change: Partial<Look>) => setLook({ ...look, ...change });

  return (
    <div className="dash">
      <AppHeader path={path} navigate={navigate} />
      <main className="dash-main avatar-page">
        <section className="av-stage-card">
          <div className="av-stage" ref={host}>
            <div className="av-tag">{shownName}</div>
            {modelState === 'loading' && <div className="av-stage-note">Loading your 3D avatar…</div>}
            {modelState === 'failed' && <div className="av-stage-note warn">Your 3D avatar didn’t load; showing your look instead.</div>}
          </div>
          <div className="av-emotes" role="group" aria-label="Try an emote">
            {EMOTES.map((e) => (
              <button key={e.clip} className="av-emote" onClick={() => stage.current?.play(e.clip)}>
                <span>{EMOTE_ICONS[e.clip]}</span>
                {e.label}
              </button>
            ))}
          </div>
          <p className="muted small av-drag">Drag to spin · this is how you look when you join your games</p>
        </section>

        <section className="av-panels">
          <div className="av-card">
            <div className="av-card-head">
              <h2>Roblox account</h2>
              {link && <span className={`pill ${link.source === 'typed' ? '' : 'ok'}`}>{link.source === 'signin' ? 'Signed in' : link.source === 'lookup' ? 'Loaded from Roblox' : 'Linked by name'}</span>}
            </div>
            {link ? (
              <div className="av-account">
                <YouPic size={56} fallback={link.displayName} />
                <div className="av-account-text">
                  <b>{link.displayName}</b>
                  <span className="muted">@{link.name}</span>
                </div>
                <span className="grow" />
                {!__ARTIFACT__ && link.userId && (
                  <button className="btn" onClick={() => void loadFromRoblox(link.source === 'signin' ? undefined : link.name, true)} disabled={!!busy}>
                    {busy ? 'Loading…' : 'Refresh'}
                  </button>
                )}
                <button className="btn" onClick={unlink}>
                  Unlink
                </button>
              </div>
            ) : (
              <p className="muted">Link your account to show your Roblox name over your head{__ARTIFACT__ ? '' : ' and wear your real avatar'}.</p>
            )}

            {!__ARTIFACT__ && !link && signedInWithRoblox && (
              <button className="btn primary big" onClick={() => void loadFromRoblox()} disabled={!!busy}>
                <Glyph name="user" size={16} /> {busy ? 'Getting your avatar…' : `Use my Roblox avatar (@${me!.username})`}
              </button>
            )}
            {!__ARTIFACT__ && (
              <form
                className="av-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (username.trim()) void loadFromRoblox(username.trim());
                }}
              >
                <input className="av-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={link ? 'Load a different @username' : 'Your Roblox @username'} autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label="Roblox username" />
                <button className="btn" type="submit" disabled={!username.trim() || !!busy}>
                  Load
                </button>
              </form>
            )}
            {__ARTIFACT__ && !link && (
              <form
                className="av-link-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  linkTyped();
                }}
              >
                <input className="av-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Roblox @username" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label="Roblox username" />
                <input className="av-input" value={display} onChange={(e) => setDisplay(e.target.value)} placeholder="Display name (optional)" aria-label="Display name" />
                <button className="btn primary" type="submit" disabled={!username.trim()}>
                  Link account
                </button>
              </form>
            )}
            <p className="av-fine">
              {__ARTIFACT__ ? (
                <>
                  No password, ever: linking only uses your public name. This page runs inside claude.ai, which can’t reach roblox.com, so it can’t load your avatar by
                  itself. Have Claude match it from a screenshot below, or run the self-hosted Zest Studio and sign in with Roblox to wear your exact 3D avatar.
                </>
              ) : signedInWithRoblox ? (
                <>Zest reads your public avatar (body colors, headshot and 3D model) from Roblox. It never sees your password.</>
              ) : (
                <>Loads any account’s public avatar from Roblox. No password, ever.{me?.own ? '' : ' Sign in with Roblox (see Settings) to have yours load by itself.'}</>
              )}
            </p>
            {prefs.model && (
              <label className="av-toggle">
                <button className={`switch ${prefs.use3d ? 'on' : ''}`} role="switch" aria-checked={prefs.use3d} onClick={() => saveAvatar({ use3d: !prefs.use3d })}>
                  <span />
                </button>
                <span>
                  Wear my real 3D avatar
                  <small>{prefs.use3d ? 'Your Roblox avatar, on the animated rig' : 'Showing the blocky look below instead'}</small>
                </span>
              </label>
            )}
          </div>

          <div className="av-card">
            <div className="av-card-head">
              <h2>Match my look with Claude</h2>
            </div>
            <p className="muted">
              Upload a screenshot of your avatar (from the Roblox app’s Avatar page, or any picture of your character) and Claude picks the closest skin, clothes, hair, hat
              and face.
            </p>
            <div className="av-row wrap">
              <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={!!matching}>
                <Glyph name="image" size={16} /> {matching === 'upload' ? 'Claude is looking…' : 'Choose a picture'}
              </button>
              {!__ARTIFACT__ && link?.userId && (
                <button
                  className="btn"
                  disabled={!!matching || !!busy}
                  onClick={async () => {
                    let full = info?.full;
                    if (!full) {
                      try {
                        const i = await linkRoblox(link.source === 'signin' ? undefined : link.name);
                        setInfo(i);
                        full = i.full;
                      } catch {
                        return;
                      }
                    }
                    if (full) void matchPicture(full, 'roblox');
                    else useAvatar.setState({ error: 'Roblox didn’t send a picture of your avatar. Try uploading a screenshot.' });
                  }}
                >
                  {matching === 'roblox' ? 'Claude is looking…' : 'Match my Roblox outfit'}
                </button>
              )}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void matchPicture(f, 'upload');
                }}
              />
            </div>
          </div>

          {(busy || matching || note || error) && (
            <div className={`av-status ${error ? 'err' : ''}`} role="status">
              {(busy || matching) && <span className="spinner small" />}
              {error || busy || (matching ? 'Claude is looking at your picture…' : note)}
              {error && (
                <button className="link" onClick={() => useAvatar.setState({ error: '' })}>
                  OK
                </button>
              )}
            </div>
          )}

          <div className="av-card">
            <div className="av-card-head">
              <h2>Look</h2>
              <span className="grow" />
              <button className="btn" onClick={() => saveAvatar({ look: randomLook() })}>
                <Glyph name="sparkle" size={15} /> Surprise me
              </button>
              <button className="btn" onClick={() => saveAvatar({ look: DEFAULT_LOOK })} title="Back to the default look">
                Reset
              </button>
            </div>
            {modelState === 'on' && <p className="av-fine">You’re wearing your 3D avatar; this look is used when it’s switched off.</p>}

            <Field label="Skin">
              <Swatches value={look.skin} colors={SKINS} onPick={(c) => L({ skin: c ?? look.skin, body: look.body ? { ...look.body, head: c ?? look.skin } : undefined })} />
            </Field>
            {look.body && (
              <Field
                label="Body colors"
                hint={
                  <button className="link" onClick={() => L({ body: undefined })}>
                    Use skin everywhere
                  </button>
                }
              >
                <div className="av-body">
                  {REGION_NAMES.map(([k, name]) => (
                    <label key={k} className="av-body-part" title={name}>
                      <span className="swatch" style={{ background: look.body?.[k] ?? look.skin }}>
                        <input type="color" value={look.body?.[k] ?? look.skin} onChange={(e) => L({ body: { ...look.body, [k]: e.target.value } })} aria-label={name} />
                      </span>
                      <small>{name}</small>
                    </label>
                  ))}
                </div>
              </Field>
            )}
            <Field label="Face">
              <div className="faces">
                {FACES.map((f) => (
                  <button key={f} className={`face ${look.face === f ? 'on' : ''}`} style={{ background: look.skin }} onClick={() => L({ face: f })} aria-label={f} aria-pressed={look.face === f}>
                    <img src={faces[f]} alt="" />
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Shirt">
              <Swatches value={look.shirt} colors={CLOTHES} onPick={(c) => L({ shirt: c })} none="No shirt" />
              <div className="seg">
                {(['short', 'long', 'none'] as const).map((s) => (
                  <button key={s} className={look.sleeves === s ? 'on' : ''} onClick={() => L({ sleeves: s })} aria-pressed={look.sleeves === s}>
                    {s === 'none' ? 'No sleeves' : s === 'short' ? 'Short sleeves' : 'Long sleeves'}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Pants">
              <Swatches value={look.pants} colors={CLOTHES} onPick={(c) => L({ pants: c })} none="No pants" />
            </Field>
            <Field label="Shoes">
              <Swatches value={look.shoes} colors={CLOTHES} onPick={(c) => L({ shoes: c })} none="Match pants" />
            </Field>
            <Field label="Hair">
              <Chips value={look.hair} options={HAIRS} names={HAIR_NAMES} onPick={(h) => L({ hair: h })} none="None" />
              {look.hair && <Swatches value={look.hairColor} colors={HAIR_COLORS} onPick={(c) => L({ hairColor: c ?? undefined })} />}
            </Field>
            <Field label="Hat">
              <Chips value={look.hat} options={HATS} names={HAT_NAMES} onPick={(h) => L({ hat: h })} none="None" />
              {look.hat && look.hat !== 'Crown' && <Swatches value={look.hatColor} colors={CLOTHES} onPick={(c) => L({ hatColor: c ?? undefined })} />}
            </Field>
            <label className="av-toggle">
              <button className={`switch ${look.glasses ? 'on' : ''}`} role="switch" aria-checked={!!look.glasses} onClick={() => L({ glasses: !look.glasses })}>
                <span />
              </button>
              <span>Glasses</span>
            </label>
          </div>

          <div className="av-card">
            <div className="av-card-head">
              <h2>Name tag</h2>
            </div>
            <input className="av-input" value={prefs.tag ?? ''} onChange={(e) => saveAvatar({ tag: e.target.value.slice(0, 30) })} placeholder={link?.displayName || fallbackName} aria-label="Name over your head" />
            <p className="av-fine">Shown over your head in Play. Leave it blank to use {link ? 'your Roblox display name' : 'your name'}.</p>
            <div className="av-row wrap">
              <button
                className="btn"
                onClick={() => {
                  const pic = stage.current?.snapshot();
                  if (pic) saveAvatar({ picture: pic });
                }}
              >
                <Glyph name="camera" size={15} /> Use this as my picture
              </button>
              {prefs.picture && (
                <button className="btn" onClick={() => saveAvatar({ picture: undefined })}>
                  Remove picture
                </button>
              )}
              {saved && (
                <button className="btn danger" onClick={() => saveAvatar({ ...DEFAULT_AVATAR, look: lookFor(fallbackName) })}>
                  Start over
                </button>
              )}
            </div>
          </div>
          {!loaded && <p className="muted small">Loading your avatar…</p>}
        </section>
      </main>
    </div>
  );
}

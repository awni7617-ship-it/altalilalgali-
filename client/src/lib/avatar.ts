// Your avatar settings, loaded once and saved (debounced) as the "avatar" value. Play, the home
// screen and the Avatar page all read from here, so a change shows everywhere at once.

import { create } from 'zustand';
import { AVATAR_KEY, DEFAULT_AVATAR, lookWithBody, normalizeAvatar, type AvatarPrefs, type Look, type RobloxAvatarInfo } from '@shared/avatar';
import { api, type SessionUser } from '../api';

interface AvatarState {
  prefs: AvatarPrefs;
  /** Loaded from storage (false until then, and the defaults are showing). */
  loaded: boolean;
  /** Something was saved before (a first-timer gets a look picked from their name). */
  saved: boolean;
  /** Working on Roblox (loading the avatar) or Claude (matching a picture). */
  busy: string;
  error: string;
}

export const useAvatar = create<AvatarState>(() => ({ prefs: DEFAULT_AVATAR, loaded: false, saved: false, busy: '', error: '' }));

let loading: Promise<AvatarPrefs> | null = null;

export function loadAvatar(): Promise<AvatarPrefs> {
  if (useAvatar.getState().loaded) return Promise.resolve(useAvatar.getState().prefs);
  loading ??= api
    .kvGet(AVATAR_KEY)
    .then((v) => {
      const prefs = v ? normalizeAvatar(v) : DEFAULT_AVATAR;
      useAvatar.setState({ prefs, loaded: true, saved: !!v });
      return prefs;
    })
    .catch(() => {
      useAvatar.setState({ loaded: true });
      return DEFAULT_AVATAR;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<unknown> = Promise.resolve();

/** Change and save (in the background, half a second after the last change). */
export function saveAvatar(change: Partial<AvatarPrefs>) {
  const prefs = { ...useAvatar.getState().prefs, ...change };
  useAvatar.setState({ prefs, saved: true });
  clearTimeout(timer);
  timer = setTimeout(flushAvatar, 500);
}

export function setLook(change: Partial<Look>) {
  saveAvatar({ look: { ...useAvatar.getState().prefs.look, ...change } });
}

export function flushAvatar(): Promise<unknown> {
  clearTimeout(timer);
  timer = undefined;
  const value = useAvatar.getState().prefs;
  chain = chain
    .catch(() => undefined)
    .then(() => api.kvPut(AVATAR_KEY, value))
    .then(
      () => useAvatar.setState({ error: '' }),
      (e: Error) => useAvatar.setState({ error: `Couldn’t save your avatar: ${e.message}` }),
    );
  return chain;
}

/** Put what Roblox told us into your avatar: the account, headshot, 3D model and body colors. */
export function applyRoblox(info: RobloxAvatarInfo, look?: Look) {
  const cur = useAvatar.getState().prefs;
  const body = Object.keys(info.body).length ? info.body : cur.look.body;
  saveAvatar({
    roblox: info.link,
    picture: info.picture ?? cur.picture,
    model: info.model ?? (cur.model?.from === 'roblox' ? null : cur.model),
    look: body ? lookWithBody(look ?? cur.look, body) : (look ?? cur.look),
  });
}

/** Load a Roblox avatar (yours when signed in with Roblox, or by @username). */
export async function linkRoblox(username?: string, refresh = false): Promise<RobloxAvatarInfo> {
  useAvatar.setState({ busy: 'Getting your avatar from Roblox…', error: '' });
  try {
    const info = await api.robloxAvatar({ username: username || undefined, refresh });
    applyRoblox(info);
    return info;
  } catch (e) {
    useAvatar.setState({ error: (e as Error).message });
    throw e;
  } finally {
    useAvatar.setState({ busy: '' });
  }
}

let autoTried = false;
/**
 * Signed in with Roblox and no avatar linked yet: use the Roblox avatar right away (once a
 * session; quietly, since the Avatar page has a button for it).
 */
export async function autoLinkRoblox(user: SessionUser) {
  if (__ARTIFACT__ || user.local || user.own || autoTried) return;
  autoTried = true;
  const prefs = await loadAvatar();
  if (prefs.roblox) return;
  await linkRoblox().catch(() => undefined);
  await flushAvatar();
}

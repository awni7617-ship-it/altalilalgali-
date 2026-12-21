// Navigation. The self-hosted app uses real paths (/studio/<id>?prompt=…). A claude.ai artifact
// can only carry a plain #name, so there a page is a hash word:
//   /                          (no hash)
//   /play/<id>                 #play-<id>
//   /studio/<id>               #game-<id>
//   /studio/<id>/thumbnails    #thumbs-<id>
//   /settings, /settings/<tab> #prefs, #prefs-<tab>   (claude.ai keeps #settings for itself)
//   /thumbnails                #thumbnails
//   /avatar                    #avatar

import { setStartPrompt, takeStartPromptLocal } from './local/api';

const HASH_TO_PATH: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^#play-([\w-]+)$/, (m) => `/play/${m[1]}`],
  [/^#game-([\w-]+)$/, (m) => `/studio/${m[1]}`],
  [/^#thumbs-([\w-]+)$/, (m) => `/studio/${m[1]}/thumbnails`],
  [/^#prefs(?:-([a-z]+))?$/, (m) => (m[1] ? `/settings/${m[1]}` : '/settings')],
  [/^#thumbnails$/, () => '/thumbnails'],
  [/^#avatar$/, () => '/avatar'],
];

const PATH_TO_HASH: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^\/play\/([\w-]+)/, (m) => `play-${m[1]}`],
  [/^\/studio\/([\w-]+)\/thumbnails\/?$/, (m) => `thumbs-${m[1]}`],
  [/^\/studio\/([\w-]+)/, (m) => `game-${m[1]}`],
  [/^\/settings\/([a-z]+)/, (m) => `prefs-${m[1]}`],
  [/^\/settings\/?$/, () => 'prefs'],
  [/^\/thumbnails\/?$/, () => 'thumbnails'],
  [/^\/avatar\/?$/, () => 'avatar'],
];

export function currentPath(): string {
  if (!__ARTIFACT__) return location.pathname;
  for (const [re, f] of HASH_TO_PATH) {
    const m = re.exec(location.hash);
    if (m) return f(m);
  }
  return '/';
}

export function go(to: string) {
  if (!__ARTIFACT__) {
    if (location.pathname + location.search === to) return;
    history.pushState(null, '', to);
    // pushState fires no event: tell the app the page changed.
    window.dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  const url = new URL(to, 'https://zest.local');
  setStartPrompt(url.searchParams.get('prompt'));
  let hash = '';
  for (const [re, f] of PATH_TO_HASH) {
    const m = re.exec(url.pathname);
    if (m) {
      hash = f(m);
      break;
    }
  }
  location.hash = hash;
}

/** Replace the current entry (no new history step). */
export function replace(to: string) {
  if (!__ARTIFACT__) {
    history.replaceState(null, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  go(to);
}

export const ROUTE_EVENT = __ARTIFACT__ ? 'hashchange' : 'popstate';

/** The prompt typed on the home screen, to send once the game has loaded (read once). */
export function takeStartPrompt(): string | null {
  if (__ARTIFACT__) return takeStartPromptLocal();
  const q = new URLSearchParams(location.search).get('prompt');
  if (q) history.replaceState(history.state, '', location.pathname);
  return q;
}

// Unsent text in the prompt boxes survives a page reload (the artifact reloads on every new
// version); main.tsx hands these to the runtime's hot-reload snapshot.
const drafts: Record<string, string> = {};
export function getDraft(key: string): string {
  return drafts[key] ?? '';
}
export function setDraft(key: string, value: string) {
  drafts[key] = value;
}
export function restoreDrafts(saved: unknown) {
  if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (typeof v === 'string') drafts[k] = v;
}
export function allDrafts() {
  return { ...drafts };
}

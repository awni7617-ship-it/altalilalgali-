// Navigation. The self-hosted app uses real paths (/studio/<id>?prompt=…). A claude.ai artifact
// can only carry a plain #name, so there a game is #game-<id> and the dashboard has no hash.

import { setStartPrompt, takeStartPromptLocal } from './local/api';

export function currentPath(): string {
  if (!__ARTIFACT__) return location.pathname;
  const m = /^#game-([\w-]+)$/.exec(location.hash);
  return m ? `/studio/${m[1]}` : '/';
}

export function go(to: string) {
  if (!__ARTIFACT__) {
    history.pushState(null, '', to);
    return;
  }
  const url = new URL(to, 'https://zest.local');
  const m = /^\/studio\/([\w-]+)/.exec(url.pathname);
  setStartPrompt(url.searchParams.get('prompt'));
  location.hash = m ? `game-${m[1]}` : '';
}

export const ROUTE_EVENT = __ARTIFACT__ ? 'hashchange' : 'popstate';

/** The prompt typed on the dashboard, to send once the studio has loaded (read once). */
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

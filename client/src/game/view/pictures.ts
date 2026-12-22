// Pictures games use: rbxassetid:// images come from Roblox's public thumbnails (when Zest runs on
// a website or computer that can ask Roblox), and zest://avatar is your own picture.

import { api } from '../../api';
import type { Pictures } from './screens';

const known = new Map<string, string>();
const waiting = new Map<string, Set<() => void>>();
let timer: ReturnType<typeof setTimeout> | undefined;

function ask() {
  timer = undefined;
  const ids = [...waiting.keys()].filter((k) => !known.has(k)).slice(0, 50);
  if (!ids.length) return;
  for (const id of ids) known.set(id, '');
  api
    .robloxPictures(ids)
    .then((all) => {
      for (const id of ids) {
        known.set(id, all[id] ?? '');
        for (const f of waiting.get(id) ?? []) f();
        waiting.delete(id);
      }
    })
    .catch(() => {
      for (const id of ids) waiting.delete(id);
    });
}

export const assetId = (s: string) => /(?:rbxassetid:\/\/|[?&]id=|^)(\d{3,20})/.exec(s)?.[1];

/** `mine` is your avatar's picture. */
export function pictures(mine: string | undefined): Pictures {
  return (asset, ready) => {
    if (asset.startsWith('zest://avatar')) return mine;
    if (asset.startsWith('data:image/')) return asset;
    const id = assetId(asset);
    if (!id || __ARTIFACT__) return undefined;
    const url = known.get(id);
    if (url) return url;
    if (url === undefined || waiting.has(id)) {
      const w = waiting.get(id) ?? new Set();
      w.add(ready);
      waiting.set(id, w);
      timer ??= setTimeout(ask, 60);
    }
    return undefined;
  };
}

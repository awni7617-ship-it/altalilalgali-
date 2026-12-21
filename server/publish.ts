// Optional: publish straight to a Roblox place with Open Cloud, using your Roblox sign-in
// (needs the "universe-places:write" scope on your OAuth app — see README).

import { exportPlace } from '../shared/rbxlx';
import { robloxAccessToken } from './auth';
import type { Store } from './storage';

export async function lookupUniverse(placeId: string): Promise<string> {
  const res = await fetch(`https://apis.roblox.com/universes/v1/places/${encodeURIComponent(placeId)}/universe`);
  if (!res.ok) throw new Error(`Could not find the experience for place ${placeId} (${res.status}). Enter the Universe ID manually.`);
  const data = (await res.json()) as { universeId?: number };
  if (!data.universeId) throw new Error('Place has no universe.');
  return String(data.universeId);
}

export async function publishProject(store: Store, projectId: string, opts: { placeId: string; universeId?: string; versionType?: 'Published' | 'Saved' }) {
  const project = store.getProject(projectId);
  if (!project) throw new Error('Project not found');
  const placeId = opts.placeId.replace(/\D/g, '');
  if (!placeId) throw new Error('Enter the Place ID (the number in your game\'s URL).');
  const universeId = (opts.universeId || '').replace(/\D/g, '') || (await lookupUniverse(placeId));
  const token = await robloxAccessToken(store);
  const xml = exportPlace(project.doc);
  const versionType = opts.versionType ?? 'Published';
  const res = await fetch(`https://apis.roblox.com/universes/v1/${universeId}/places/${placeId}/versions?versionType=${versionType}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/xml' },
    body: xml,
  });
  const body = await res.text();
  if (!res.ok) {
    let msg = body.slice(0, 300);
    try {
      const j = JSON.parse(body) as { message?: string; errors?: { message: string }[] };
      msg = j.message || j.errors?.[0]?.message || msg;
    } catch {
      /* not json */
    }
    if (res.status === 401 || res.status === 403)
      msg += ' — make sure your Roblox OAuth app has the universe-places:write scope, you granted it when signing in, and you own this experience.';
    throw new Error(`Roblox rejected the upload (${res.status}): ${msg}`);
  }
  const data = JSON.parse(body) as { versionNumber?: number };
  store.updateMeta(projectId, { publish: { universeId, placeId, lastVersion: data.versionNumber, lastPublishedAt: Date.now() } });
  return { universeId, placeId, versionNumber: data.versionNumber };
}

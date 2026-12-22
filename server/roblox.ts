// Your Roblox avatar, from Roblox's public web APIs (the same ones the Roblox website uses to show
// a profile): who you are, your body colors, a headshot, a full-body picture and the 3D avatar's
// mesh and textures. Nothing here needs a password or a key; the files are cached on disk and served
// to the page so Play can dress your character in your real avatar.

import fs from 'node:fs';
import path from 'node:path';
import { bodyFromBrickIds, bodyFromColor3s, type AvatarModel, type RobloxAvatarInfo, type RobloxLink } from '../shared/avatar';

type Fetch = typeof fetch;

export interface RobloxAvatarOptions {
  /** Where files are kept: <dir>/<userId>/... */
  dir: string;
  /** URL the page loads files from: <fileBase><userId>/<name>. */
  fileBase: string;
  fetch?: Fetch;
  /** Keep at most this many accounts' files (the oldest go first). */
  keep?: number;
  /** Wait between checks while Roblox renders the 3D avatar. */
  pollMs?: number;
}

const UA = { 'User-Agent': 'ZestStudio/1.0', Accept: 'application/json' };
const SAFE_FILE = /^[A-Za-z0-9._-]{1,120}$/;
export const isUserId = (v: string) => /^\d{1,20}$/.test(v);

/** Roblox's CDN host for a content hash (the rule its own pages use). */
export function cdnUrl(hash: string): string {
  if (/^https?:\/\//.test(hash)) return hash;
  let st = 31;
  for (let i = 0; i < hash.length; i++) st ^= hash.charCodeAt(i);
  return `https://t${st % 8}.rbxcdn.com/${hash}`;
}

export class RobloxAvatars {
  private f: Fetch;
  private busy = new Map<string, Promise<RobloxAvatarInfo>>();

  constructor(private o: RobloxAvatarOptions) {
    this.f = o.fetch ?? fetch;
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await this.f(url, { ...init, headers: { ...UA, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
    if (res.status === 429) throw new Error('Roblox is busy (too many requests). Try again in a minute.');
    if (!res.ok) throw new Error(`Roblox answered ${res.status} for ${new URL(url).hostname}`);
    return (await res.json()) as T;
  }

  private async bytes(url: string): Promise<Buffer> {
    const res = await this.f(url, { headers: { 'User-Agent': UA['User-Agent'] }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Couldn’t download ${new URL(url).hostname} (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  private shown = new Map<string, string>();
  /** Pictures of images on Roblox (rbxassetid://…), for games running in Play: id → picture URL. */
  async images(ids: string[]): Promise<Record<string, string>> {
    const want = ids.filter((id) => !this.shown.has(id));
    if (want.length) {
      const got = await this.json<{ data?: { targetId: number; state: string; imageUrl?: string }[] }>(`https://thumbnails.roblox.com/v1/assets?assetIds=${want.join(',')}&size=420x420&format=Png&isCircular=false`);
      for (const d of got.data ?? []) if (d.imageUrl && /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//.test(d.imageUrl)) this.shown.set(String(d.targetId), d.imageUrl);
      while (this.shown.size > 2000) this.shown.delete(this.shown.keys().next().value!);
    }
    return Object.fromEntries(ids.flatMap((id) => (this.shown.has(id) ? [[id, this.shown.get(id)!]] : [])));
  }

  /** @username → the account (public profile only). */
  async lookup(username: string): Promise<RobloxLink> {
    const name = username.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) throw new Error('Roblox usernames are 3–20 letters, numbers or underscores.');
    const r = await this.json<{ data?: { id: number; name: string; displayName: string }[] }>('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames: [name], excludeBannedUsers: true }),
    });
    const u = r.data?.[0];
    if (!u) throw new Error(`No Roblox account is called “${name}”.`);
    return { userId: String(u.id), name: u.name, displayName: u.displayName || u.name, source: 'lookup', at: Date.now() };
  }

  async user(userId: string, source: RobloxLink['source']): Promise<RobloxLink> {
    const u = await this.json<{ id: number; name: string; displayName: string }>(`https://users.roblox.com/v1/users/${userId}`);
    return { userId: String(u.id), name: u.name, displayName: u.displayName || u.name, source, at: Date.now() };
  }

  /** Everything about an account's avatar. One fetch per account at a time. */
  avatar(link: RobloxLink, refresh = false): Promise<RobloxAvatarInfo> {
    const id = link.userId ?? '';
    if (!isUserId(id)) return Promise.reject(new Error('That Roblox account has no id.'));
    const running = this.busy.get(id);
    if (running) return running;
    const p = this.load(link, refresh).finally(() => this.busy.delete(id));
    this.busy.set(id, p);
    return p;
  }

  private async load(link: RobloxLink, refresh: boolean): Promise<RobloxAvatarInfo> {
    const id = link.userId!;
    const notes: string[] = [];
    const info: RobloxAvatarInfo = { link, body: {}, notes };
    const tasks: Promise<void>[] = [];

    tasks.push(
      this.json<{ bodyColor3s?: Record<string, string>; playerAvatarType?: string }>(`https://avatar.roblox.com/v2/avatar/users/${id}/avatar`)
        .then((a) => {
          info.body = bodyFromColor3s(a.bodyColor3s ?? {});
          info.avatarType = a.playerAvatarType;
        })
        .catch(async () => {
          const a = await this.json<{ bodyColors?: Record<string, number>; playerAvatarType?: string }>(`https://avatar.roblox.com/v1/users/${id}/avatar`);
          info.body = bodyFromBrickIds(a.bodyColors ?? {});
          info.avatarType = a.playerAvatarType;
        })
        .catch((e: Error) => void notes.push(`Body colors: ${e.message}`)),
    );
    tasks.push(
      this.picture(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png&isCircular=false`)
        .then((d) => void (info.picture = d))
        .catch((e: Error) => void notes.push(`Headshot: ${e.message}`)),
    );
    tasks.push(
      this.picture(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${id}&size=420x420&format=Png&isCircular=false`)
        .then((d) => void (info.full = d))
        .catch((e: Error) => void notes.push(`Full-body picture: ${e.message}`)),
    );
    tasks.push(
      this.model(id, refresh)
        .then((m) => void (info.model = m))
        .catch((e: Error) => void notes.push(`3D avatar: ${e.message}`)),
    );
    await Promise.all(tasks);
    return info;
  }

  private async picture(url: string): Promise<string> {
    const r = await this.json<{ data?: { state: string; imageUrl?: string }[] }>(url);
    const img = r.data?.[0];
    if (!img?.imageUrl || img.state !== 'Completed') throw new Error(img?.state === 'Blocked' ? 'hidden by Roblox' : 'not ready yet');
    const buf = await this.bytes(img.imageUrl);
    return `data:${sniff(buf) ?? 'image/png'};base64,${buf.toString('base64')}`;
  }

  /** The 3D avatar: Roblox renders it to an .obj, an .mtl and textures. Cached until it changes. */
  private async model(id: string, refresh: boolean): Promise<AvatarModel> {
    const folder = path.join(this.o.dir, id);
    const metaFile = path.join(folder, 'model.json');
    let thumb: { state?: string; imageUrl?: string } = {};
    for (let i = 0; i < 8; i++) {
      thumb = await this.json<{ state?: string; imageUrl?: string }>(`https://thumbnails.roblox.com/v1/users/avatar-3d?userId=${id}`);
      if (thumb.state === 'Completed' && thumb.imageUrl) break;
      if (thumb.state && thumb.state !== 'Pending') throw new Error(thumb.state === 'Blocked' ? 'hidden by Roblox' : `Roblox says “${thumb.state}”`);
      await new Promise((r) => setTimeout(r, this.o.pollMs ?? 1500));
    }
    if (!thumb.imageUrl) throw new Error('Roblox is still rendering it. Try again in a minute.');
    const cached = readJson<AvatarModel & { source?: string }>(metaFile);
    if (cached && cached.source === thumb.imageUrl && !refresh && fs.existsSync(path.join(folder, cached.obj))) return strip(cached);

    type V3 = { x: number; y: number; z: number };
    const desc = await this.json<{ obj?: string; mtl?: string; textures?: string[]; camera?: { position?: V3 }; aabb?: { min?: V3; max?: V3 } }>(thumb.imageUrl);
    if (!desc.obj) throw new Error('Roblox sent no mesh.');
    fs.mkdirSync(folder, { recursive: true });
    const save = async (hash: string, ext: string) => {
      const name = fileName(hash, ext);
      const buf = await this.bytes(cdnUrl(hash));
      fs.writeFileSync(path.join(folder, name), buf);
      return name;
    };
    const textures = desc.textures ?? [];
    const [obj, mtl] = await Promise.all([save(desc.obj, '.obj'), desc.mtl ? save(desc.mtl, '.mtl') : Promise.resolve(undefined)]);
    // The .mtl names textures by their hash; keep them under that name so they resolve as written.
    await Promise.all(textures.map((t) => save(t, '').catch((e: Error) => console.warn(`[avatar] texture ${t}: ${e.message}`))));
    const model: AvatarModel & { source: string } = { base: `${this.o.fileBase}${id}/`, obj, mtl, from: 'roblox', at: Date.now(), source: thumb.imageUrl };
    // The thumbnail camera stands in front of the avatar: that's the way it faces.
    const cam = desc.camera?.position;
    const { min, max } = desc.aabb ?? {};
    if (cam && min && max) {
      const fx = cam.x - (min.x + max.x) / 2;
      const fz = cam.z - (min.z + max.z) / 2;
      const len = Math.hypot(fx, fz);
      if (len > 0.01) model.front = [fx / len, fz / len];
    }
    fs.writeFileSync(metaFile, JSON.stringify(model));
    this.prune();
    return strip(model);
  }

  private prune() {
    if (!this.o.keep) return;
    const all = fs.readdirSync(this.o.dir).filter(isUserId);
    if (all.length <= this.o.keep) return;
    const at = (id: string) => fs.statSync(path.join(this.o.dir, id, 'model.json'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    for (const id of all.sort((a, b) => at(a) - at(b)).slice(0, all.length - this.o.keep)) fs.rmSync(path.join(this.o.dir, id), { recursive: true, force: true });
  }

  /** A cached file, for the page to load. */
  file(userId: string, name: string): { path: string; type: string } | undefined {
    if (!isUserId(userId) || !SAFE_FILE.test(name) || name === 'model.json') return undefined;
    const p = path.join(this.o.dir, userId, name);
    if (!fs.existsSync(p)) return undefined;
    const type = name.endsWith('.obj') || name.endsWith('.mtl') ? 'text/plain; charset=utf-8' : (sniff(fs.readFileSync(p).subarray(0, 12)) ?? 'application/octet-stream');
    return { path: p, type };
  }
}

function strip(m: AvatarModel & { source?: string }): AvatarModel {
  const { source: _source, ...rest } = m;
  return rest;
}

function fileName(hash: string, ext: string): string {
  const base = /^https?:\/\//.test(hash) ? (new URL(hash).pathname.split('/').filter(Boolean).pop() ?? 'file') : hash;
  const clean = base.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 100) || 'file';
  return ext && !clean.endsWith(ext) ? clean + ext : clean;
}

function sniff(b: Buffer): string | undefined {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(0, 4).toString() === 'RIFF') return 'image/webp';
  return undefined;
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

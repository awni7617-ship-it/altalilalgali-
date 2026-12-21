// Your real Roblox avatar on the animated rig. Roblox gives the 3D avatar as one .obj (with an .mtl
// and textures): this stands it on the ground facing -Z, cuts it into the 15 body parts by where each
// triangle sits (head and hats above the neck, arms out to the sides, legs below the hips), and hands
// the parts to the Character, which fixes each one to its bone so it walks, jumps and dances.

import * as THREE from 'three';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import type { AvatarModel } from '@shared/avatar';
import { splitIntoParts, type AvatarParts } from './fit';

export type { AvatarParts };

const cache = new Map<string, Promise<AvatarParts>>();

const key = (m: AvatarModel) => `${m.base}|${m.obj}|${m.at}`;
const urlFor = (m: AvatarModel, name: string) => m.files?.[name] ?? (/^(https?:|data:|blob:|\/)/.test(name) ? name : m.base + name);

/** Load once per model; every caller gets its own copy of the parts (meshes share geometry). */
export function loadAvatarParts(m: AvatarModel): Promise<AvatarParts> {
  let p = cache.get(key(m));
  if (!p) {
    p = build(m);
    cache.set(key(m), p);
    p.catch(() => cache.delete(key(m)));
  }
  return p.then((parts) => {
    const out: AvatarParts = {};
    for (const [k, o] of Object.entries(parts)) out[k as keyof AvatarParts] = o.clone(true);
    return out;
  });
}

async function text(url: string): Promise<string> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Couldn’t load ${url.split('/').pop()} (${res.status})`);
  return res.text();
}

async function build(m: AvatarModel): Promise<AvatarParts> {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => {
    const name = u.split('/').pop() ?? u;
    return m.files?.[name] ?? u;
  });
  let materials: MTLLoader.MaterialCreator | undefined;
  if (m.mtl) {
    try {
      const mtl = new MTLLoader(manager).setResourcePath(m.base || '').parse(await text(urlFor(m, m.mtl)), '');
      mtl.preload();
      materials = mtl;
    } catch {
      /* no textures: the mesh still shows in its colors */
    }
  }
  const loader = new OBJLoader(manager);
  if (materials) loader.setMaterials(materials);
  const group = loader.parse(await text(urlFor(m, m.obj)));
  return splitIntoParts(group, m.front);
}

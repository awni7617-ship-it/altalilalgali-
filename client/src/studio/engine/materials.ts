// Roblox-style materials: procedural detail textures mapped in each part's local stud space
// (so textures keep a constant scale however big the part is), plus PBR settings.

import * as THREE from 'three';

interface MatInfo {
  rough: number;
  metal: number;
  detail?: (ctx: CanvasRenderingContext2D, n: number) => void;
  studs: number; // studs per texture tile
  strength: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function noise(ctx: CanvasRenderingContext2D, n: number, amount: number, blob = 1, seed = 1) {
  const r = rng(seed);
  const img = ctx.getImageData(0, 0, n, n);
  for (let i = 0; i < n * n; i++) {
    const v = 128 + (r() - 0.5) * 255 * amount;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  if (blob > 1) {
    ctx.globalAlpha = 0.5;
    for (let k = 0; k < 3; k++) ctx.drawImage(ctx.canvas, (r() - 0.5) * blob, (r() - 0.5) * blob);
    ctx.globalAlpha = 1;
  }
}

function speckles(ctx: CanvasRenderingContext2D, n: number, count: number, size: number, dark: number, light: number, seed: number) {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    const v = r() < 0.5 ? dark : light;
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    const s = size * (0.4 + r());
    const x = r() * n, y = r() * n;
    ctx.beginPath();
    ctx.ellipse(x, y, s, s * (0.6 + r() * 0.6), r() * 3, 0, 7);
    ctx.fill();
    // wrap
    if (x < s) ctx.fillRect(x + n - s, y - s / 2, s, s);
    if (y < s) ctx.fillRect(x - s / 2, y + n - s, s, s);
  }
}

const base = (ctx: CanvasRenderingContext2D, n: number, v = 128) => {
  ctx.fillStyle = `rgb(${v},${v},${v})`;
  ctx.fillRect(0, 0, n, n);
};

const MATS: Record<string, MatInfo> = {
  Plastic: { rough: 0.62, metal: 0, studs: 8, strength: 0.06, detail: (c, n) => noise(c, n, 0.25, 1, 2) },
  SmoothPlastic: { rough: 0.45, metal: 0, studs: 8, strength: 0 },
  Neon: { rough: 1, metal: 0, studs: 8, strength: 0 },
  Wood: {
    rough: 0.7, metal: 0, studs: 6, strength: 0.42,
    detail: (c, n) => {
      base(c, n, 140);
      const r = rng(7);
      for (let y = 0; y < n; y++) {
        const w = Math.sin(y * 0.11 + Math.sin(y * 0.031) * 3) * 0.5 + 0.5;
        const v = 110 + w * 60 + (r() - 0.5) * 20;
        c.fillStyle = `rgb(${v},${v},${v})`;
        c.fillRect(0, y, n, 1);
      }
      speckles(c, n, 40, 2, 90, 170, 3);
    },
  },
  WoodPlanks: {
    rough: 0.72, metal: 0, studs: 8, strength: 0.45,
    detail: (c, n) => {
      MATS.Wood.detail!(c, n);
      c.fillStyle = 'rgb(55,55,55)';
      for (let k = 0; k < 4; k++) c.fillRect(0, (k * n) / 4, n, 3);
      for (let k = 0; k < 4; k++) c.fillRect(((k % 2) * n) / 2 + n / 4, (k * n) / 4, 3, n / 4);
    },
  },
  Slate: { rough: 0.85, metal: 0, studs: 10, strength: 0.4, detail: (c, n) => { noise(c, n, 0.5, 6, 11); speckles(c, n, 60, 6, 90, 165, 4); } },
  Concrete: { rough: 0.9, metal: 0, studs: 8, strength: 0.3, detail: (c, n) => { noise(c, n, 0.45, 3, 12); speckles(c, n, 120, 1.2, 80, 175, 5); } },
  Granite: { rough: 0.7, metal: 0, studs: 6, strength: 0.4, detail: (c, n) => { noise(c, n, 0.4, 1, 13); speckles(c, n, 500, 1.4, 60, 200, 6); } },
  Marble: {
    rough: 0.25, metal: 0, studs: 12, strength: 0.35,
    detail: (c, n) => {
      base(c, n, 170);
      c.strokeStyle = 'rgba(70,70,70,.5)';
      const r = rng(9);
      for (let k = 0; k < 9; k++) {
        c.lineWidth = 0.6 + r() * 2;
        c.beginPath();
        let x = r() * n, y = 0;
        c.moveTo(x, y);
        while (y < n) {
          y += 8;
          x += (r() - 0.5) * 18;
          c.lineTo(x, y);
        }
        c.stroke();
      }
    },
  },
  Brick: {
    rough: 0.85, metal: 0, studs: 4, strength: 0.55,
    detail: (c, n) => {
      noise(c, n, 0.25, 2, 14);
      c.fillStyle = 'rgb(40,40,40)';
      const rows = 4;
      for (let k = 0; k < rows; k++) {
        c.fillRect(0, (k * n) / rows, n, 4);
        const off = k % 2 ? n / 4 : 0;
        for (let j = 0; j < 2; j++) c.fillRect(off + (j * n) / 2, (k * n) / rows, 4, n / rows);
      }
    },
  },
  Cobblestone: {
    rough: 0.85, metal: 0, studs: 6, strength: 0.55,
    detail: (c, n) => {
      base(c, n, 45);
      const r = rng(15);
      for (let k = 0; k < 26; k++) {
        const v = 120 + r() * 70;
        c.fillStyle = `rgb(${v},${v},${v})`;
        c.beginPath();
        c.ellipse(r() * n, r() * n, 18 + r() * 14, 14 + r() * 10, r() * 3, 0, 7);
        c.fill();
      }
    },
  },
  Pebble: { rough: 0.8, metal: 0, studs: 4, strength: 0.45, detail: (c, n) => { base(c, n, 110); speckles(c, n, 160, 7, 85, 175, 16); } },
  Rock: { rough: 0.95, metal: 0, studs: 10, strength: 0.45, detail: (c, n) => { noise(c, n, 0.55, 8, 17); speckles(c, n, 40, 10, 80, 160, 7); } },
  Basalt: { rough: 0.9, metal: 0, studs: 8, strength: 0.4, detail: (c, n) => { noise(c, n, 0.5, 5, 18); } },
  CrackedLava: {
    rough: 0.8, metal: 0, studs: 8, strength: 0.6,
    detail: (c, n) => {
      base(c, n, 70);
      c.strokeStyle = 'rgb(230,230,230)';
      c.lineWidth = 2;
      const r = rng(19);
      for (let k = 0; k < 14; k++) {
        c.beginPath();
        let x = r() * n, y = r() * n;
        c.moveTo(x, y);
        for (let j = 0; j < 6; j++) {
          x += (r() - 0.5) * 50;
          y += (r() - 0.5) * 50;
          c.lineTo(x, y);
        }
        c.stroke();
      }
    },
  },
  Limestone: { rough: 0.85, metal: 0, studs: 10, strength: 0.25, detail: (c, n) => noise(c, n, 0.35, 6, 20) },
  Sandstone: { rough: 0.9, metal: 0, studs: 8, strength: 0.3, detail: (c, n) => { noise(c, n, 0.3, 2, 21); for (let y = 0; y < n; y += 16) { c.fillStyle = 'rgba(90,90,90,.25)'; c.fillRect(0, y, n, 3); } } },
  Pavement: { rough: 0.9, metal: 0, studs: 8, strength: 0.35, detail: (c, n) => { noise(c, n, 0.35, 2, 22); c.fillStyle = 'rgb(60,60,60)'; c.fillRect(0, 0, n, 3); c.fillRect(0, 0, 3, n); } },
  CorrodedMetal: { rough: 0.75, metal: 0.6, studs: 8, strength: 0.5, detail: (c, n) => { noise(c, n, 0.5, 6, 23); speckles(c, n, 90, 6, 70, 180, 8); } },
  DiamondPlate: {
    rough: 0.35, metal: 0.85, studs: 4, strength: 0.4,
    detail: (c, n) => {
      base(c, n, 120);
      c.fillStyle = 'rgb(200,200,200)';
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        c.save();
        c.translate((x + (y % 2) * 0.5) * (n / 8), y * (n / 8) + n / 16);
        c.rotate(((x + y) % 2 ? 1 : -1) * 0.7);
        c.fillRect(-9, -2, 18, 4);
        c.restore();
      }
    },
  },
  Foil: { rough: 0.2, metal: 1, studs: 4, strength: 0.25, detail: (c, n) => noise(c, n, 0.5, 4, 24) },
  Metal: {
    rough: 0.38, metal: 0.85, studs: 8, strength: 0.18,
    detail: (c, n) => {
      base(c, n, 128);
      const r = rng(25);
      for (let y = 0; y < n; y++) {
        const v = 128 + (r() - 0.5) * 50;
        c.fillStyle = `rgb(${v},${v},${v})`;
        c.fillRect(0, y, n, 1);
      }
    },
  },
  Grass: { rough: 0.95, metal: 0, studs: 6, strength: 0.38, detail: (c, n) => { noise(c, n, 0.6, 2, 26); speckles(c, n, 300, 1.5, 80, 180, 9); } },
  LeafyGrass: { rough: 0.95, metal: 0, studs: 6, strength: 0.45, detail: (c, n) => { noise(c, n, 0.6, 3, 27); speckles(c, n, 220, 3, 70, 180, 10); } },
  Sand: { rough: 1, metal: 0, studs: 4, strength: 0.25, detail: (c, n) => noise(c, n, 0.55, 1, 28) },
  Fabric: {
    rough: 1, metal: 0, studs: 2, strength: 0.35,
    detail: (c, n) => {
      base(c, n, 128);
      for (let k = 0; k < n; k += 4) {
        c.fillStyle = 'rgba(0,0,0,.25)';
        c.fillRect(k, 0, 2, n);
        c.fillStyle = 'rgba(255,255,255,.18)';
        c.fillRect(0, k, n, 2);
      }
    },
  },
  Snow: { rough: 0.9, metal: 0, studs: 6, strength: 0.15, detail: (c, n) => noise(c, n, 0.35, 4, 29) },
  Mud: { rough: 0.9, metal: 0, studs: 8, strength: 0.4, detail: (c, n) => noise(c, n, 0.6, 8, 30) },
  Ground: { rough: 1, metal: 0, studs: 8, strength: 0.4, detail: (c, n) => { noise(c, n, 0.55, 4, 31); speckles(c, n, 80, 2, 70, 170, 11); } },
  Asphalt: { rough: 0.95, metal: 0, studs: 6, strength: 0.35, detail: (c, n) => { noise(c, n, 0.5, 1, 32); speckles(c, n, 300, 1, 60, 200, 12); } },
  Salt: { rough: 0.8, metal: 0, studs: 6, strength: 0.3, detail: (c, n) => noise(c, n, 0.5, 2, 33) },
  Ice: { rough: 0.12, metal: 0, studs: 10, strength: 0.18, detail: (c, n) => { base(c, n, 150); c.strokeStyle = 'rgba(255,255,255,.6)'; const r = rng(34); for (let k = 0; k < 10; k++) { c.beginPath(); c.moveTo(r() * n, r() * n); c.lineTo(r() * n, r() * n); c.stroke(); } } },
  Glacier: { rough: 0.2, metal: 0, studs: 10, strength: 0.2, detail: (c, n) => noise(c, n, 0.3, 8, 35) },
  Glass: { rough: 0.05, metal: 0.1, studs: 8, strength: 0 },
  ForceField: { rough: 1, metal: 0, studs: 8, strength: 0 },
};

const detailTextures = new Map<string, THREE.Texture | null>();

function detailTexture(material: string): THREE.Texture | null {
  if (detailTextures.has(material)) return detailTextures.get(material)!;
  const info = MATS[material];
  let tex: THREE.Texture | null = null;
  if (info?.detail && info.strength > 0) {
    const n = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    info.detail(ctx, n);
    tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
  }
  detailTextures.set(material, tex);
  return tex;
}

const cache = new Map<string, { mat: THREE.MeshStandardMaterial; refs: number }>();

/** A small painted sky and ground. Shiny things reflect it; with nothing to reflect, metal is black. */
let skyMap: THREE.Texture | undefined;
let shine = 1;
function reflections(): THREE.Texture {
  if (skyMap) return skyMap;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const c = canvas.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 0, 64);
  for (const [at, col] of [[0, '#8fb8ea'], [0.4, '#dfeefb'], [0.5, '#ffffff'], [0.52, '#a9a49c'], [1, '#6f6a64']] as const) g.addColorStop(at, col);
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 64);
  skyMap = new THREE.CanvasTexture(canvas);
  skyMap.mapping = THREE.EquirectangularReflectionMapping;
  skyMap.colorSpace = THREE.SRGBColorSpace;
  return skyMap;
}
/** How bright the reflections are: 1 at noon, close to 0 at night. */
export function setShine(v: number) {
  if (Math.abs(v - shine) < 0.02) return;
  shine = v;
  for (const { mat } of cache.values()) mat.envMapIntensity = v;
}

export function materialKey(color: number[], material: string, transparency: number, reflectance: number) {
  const c = color.map((v) => Math.round(v * 255)).join(',');
  return `${material}|${c}|${Math.round(transparency * 100)}|${Math.round(reflectance * 100)}`;
}

export function acquireMaterial(color: number[], material: string, transparency: number, reflectance: number): THREE.MeshStandardMaterial {
  const key = materialKey(color, material, transparency, reflectance);
  const hit = cache.get(key);
  if (hit) {
    hit.refs++;
    return hit.mat;
  }
  const info = MATS[material] ?? MATS.Plastic;
  const col = new THREE.Color().setRGB(color[0], color[1], color[2], THREE.SRGBColorSpace);
  const mat = new THREE.MeshStandardMaterial({
    color: col,
    roughness: Math.max(0.04, info.rough - reflectance * 0.6),
    metalness: Math.min(1, info.metal + reflectance * 0.5),
  });
  if (mat.metalness > 0 && material !== 'Neon' && material !== 'ForceField') {
    mat.envMap = reflections();
    mat.envMapIntensity = shine;
  }
  let opacity = 1 - transparency;
  if (material === 'Neon') {
    mat.emissive = col.clone();
    mat.emissiveIntensity = 1.6;
    mat.color.multiplyScalar(0.5);
  }
  if (material === 'Glass') opacity = Math.min(opacity, Math.max(0.2, 1 - transparency) * 0.6 + 0.1);
  if (material === 'ForceField') {
    opacity = Math.min(opacity, 0.35);
    mat.emissive = col.clone();
    mat.emissiveIntensity = 0.8;
    mat.depthWrite = false;
  }
  if (opacity < 0.999) {
    mat.transparent = true;
    mat.opacity = Math.max(0, opacity);
    mat.depthWrite = opacity > 0.6;
  }
  const tex = detailTexture(material);
  if (tex) {
    const uniforms = { uTriMap: { value: tex }, uTriScale: { value: info.studs }, uTriStrength: { value: info.strength } };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTriPos;\nvarying vec3 vTriNormal;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvec3 triScale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));\nvTriPos = position * triScale;\nvTriNormal = normal;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTriPos;\nvarying vec3 vTriNormal;\nuniform sampler2D uTriMap;\nuniform float uTriScale;\nuniform float uTriStrength;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 triW = pow(abs(normalize(vTriNormal)), vec3(4.0));
          triW /= (triW.x + triW.y + triW.z);
          float triD = texture2D(uTriMap, vTriPos.zy / uTriScale).r * triW.x
                     + texture2D(uTriMap, vTriPos.xz / uTriScale).r * triW.y
                     + texture2D(uTriMap, vTriPos.xy / uTriScale).r * triW.z;
          diffuseColor.rgb *= mix(1.0, triD * 2.0, uTriStrength);`,
        );
    };
    mat.customProgramCacheKey = () => 'tri';
  }
  cache.set(key, { mat, refs: 1 });
  return mat;
}

export function releaseMaterial(mat: THREE.Material) {
  for (const [key, entry] of cache) {
    if (entry.mat === mat) {
      if (--entry.refs <= 0) {
        entry.mat.dispose();
        cache.delete(key);
      }
      return;
    }
  }
}

// ---- Overlays for Texture/Decal instances --------------------------------------------------

let gridTex: THREE.Texture | undefined;
export function overlayTexture(kind: 'Texture' | 'Decal'): THREE.Texture {
  if (kind === 'Texture') {
    if (gridTex) return gridTex;
    const n = 128;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, n, n);
    ctx.strokeStyle = 'rgba(255,255,255,1)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, n - 3, n - 3);
    ctx.fillStyle = 'rgba(255,255,255,.18)';
    ctx.fillRect(0, 0, n, n);
    gridTex = new THREE.CanvasTexture(c);
    gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping;
    gridTex.anisotropy = 8;
    return gridTex;
  }
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  ctx.fillRect(0, 0, n, n);
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, n - 8, n - 8);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,.6)';
  ctx.beginPath();
  ctx.moveTo(30, 92);
  ctx.lineTo(56, 60);
  ctx.lineTo(74, 80);
  ctx.lineTo(86, 68);
  ctx.lineTo(100, 92);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(80, 42, 9, 0, 7);
  ctx.fill();
  return new THREE.CanvasTexture(c);
}

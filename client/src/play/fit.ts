// Fitting a whole-body avatar mesh to the rig: stand it on the ground facing -Z, then cut it into
// the 15 body parts by where each triangle sits (head and hats above the neck, arms out to the sides,
// legs below the hips). Each part keeps its vertices in character space; the Character hangs it on
// its bone. Plain three.js, so it runs (and is tested) outside the browser too.

import * as THREE from 'three';
import { BODY_PARTS, type BodyPart } from '@shared/avatar';

export type AvatarParts = Partial<Record<BodyPart, THREE.Object3D>>;

/** Turn a material from the .mtl into one that lights like everything else. */
function standard(src: THREE.Material): THREE.Material {
  const s = src as THREE.MeshPhongMaterial;
  const map = s.map ?? null;
  if (map) map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({
    name: s.name,
    map,
    color: s.color?.clone() ?? new THREE.Color(1, 1, 1),
    alphaMap: s.alphaMap ?? null,
    transparent: s.transparent || (s.opacity ?? 1) < 1 || !!s.alphaMap,
    opacity: s.opacity ?? 1,
    alphaTest: s.alphaMap || s.transparent ? 0.05 : 0,
    roughness: 0.7,
    metalness: 0,
    side: THREE.FrontSide,
  });
}

/** Which body part a point (feet at 0, facing -Z, in studs) belongs to. */
export function partAt(x: number, y: number, z: number, neck = 4.0, hip = 2.0, half = 1.0): BodyPart {
  if (y >= neck) return 'Head';
  const side = x < 0 ? 'Left' : 'Right';
  if (Math.abs(x) > half && y > hip - 0.1 && Math.abs(z) < 0.9) {
    if (y > neck - 1.0) return `${side}UpperArm`;
    if (y > neck - 1.7) return `${side}LowerArm`;
    return `${side}Hand`;
  }
  if (y < hip) {
    if (y > hip - 0.9) return `${side}UpperLeg`;
    if (y > hip - 1.7) return `${side}LowerLeg`;
    return `${side}Foot`;
  }
  return y >= hip + 0.4 ? 'UpperTorso' : 'LowerTorso';
}

/** Stand the model on the ground facing -Z, then cut it into body parts. */
export function splitIntoParts(group: THREE.Object3D, front?: [number, number]): AvatarParts {
  group.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  if (!meshes.length) throw new Error('The avatar file has no mesh in it.');

  // Face -Z: Roblox files already do; a thumbnail says which way its camera looked.
  const fx = front?.[0] ?? 0;
  const fz = front?.[1] ?? -1;
  const snapped = Math.abs(fx) > Math.abs(fz) ? [Math.sign(fx), 0] : [0, Math.sign(fz) || -1];
  const turn = Math.atan2(snapped[0], snapped[1]) - Math.atan2(0, -1);
  const rot = new THREE.Matrix4().makeRotationY(-turn);

  // Size and place: feet on the ground, centered on the legs and body (not on a big back accessory).
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const all: THREE.Vector3[] = [];
  for (const mesh of meshes) {
    const pos = mesh.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i += 3) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(rot);
      box.expandByPoint(v);
      all.push(v.clone());
    }
  }
  const height = box.max.y - box.min.y;
  // Roblox files are in studs (an average avatar is about 5 tall); anything far off gets sized to fit.
  const scale = height > 3.5 && height < 9 ? 1 : 5.2 / Math.max(0.01, height);
  const low = all.filter((p) => p.y < box.min.y + height * 0.35);
  const cx = low.reduce((s, p) => s + p.x, 0) / Math.max(1, low.length);
  const cz = low.reduce((s, p) => s + p.z, 0) / Math.max(1, low.length);
  const fit = new THREE.Matrix4().makeScale(scale, scale, scale).multiply(new THREE.Matrix4().makeTranslation(-cx, -box.min.y, -cz)).multiply(rot);

  // Bucket every triangle by part and material.
  type Bucket = { pos: number[]; nor: number[]; uv: number[] };
  const buckets = new Map<string, { part: BodyPart; mat: THREE.Material; b: Bucket }>();
  const matCache = new Map<THREE.Material, THREE.Material>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();
  for (const mesh of meshes) {
    const world = new THREE.Matrix4().multiplyMatrices(fit, mesh.matrixWorld);
    normalMat.getNormalMatrix(world);
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
    for (const grp of groups) {
      const src = mats[grp.materialIndex ?? 0] ?? mats[0];
      let mat = matCache.get(src);
      if (!mat) {
        mat = standard(src);
        matCache.set(src, mat);
      }
      for (let i = grp.start; i + 2 < grp.start + grp.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(world);
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(world);
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(world);
        const part = partAt((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3);
        const id = `${part}|${mat.uuid}`;
        let bk = buckets.get(id);
        if (!bk) {
          bk = { part, mat, b: { pos: [], nor: [], uv: [] } };
          buckets.set(id, bk);
        }
        bk.b.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        for (let k = 0; k < 3; k++) {
          if (nor) {
            n.fromBufferAttribute(nor, i + k).applyMatrix3(normalMat).normalize();
            bk.b.nor.push(n.x, n.y, n.z);
          }
          if (uv) bk.b.uv.push(uv.getX(i + k), uv.getY(i + k));
        }
      }
    }
  }

  const parts: AvatarParts = {};
  for (const { part, mat, b: bk } of buckets.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
    if (bk.nor.length === bk.pos.length) geo.setAttribute('normal', new THREE.Float32BufferAttribute(bk.nor, 3));
    else geo.computeVertexNormals();
    if (bk.uv.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.name = `Avatar_${part}`;
    let holder = parts[part];
    if (!holder) {
      holder = new THREE.Group();
      holder.name = `Avatar_${part}`;
      parts[part] = holder;
    }
    holder.add(mesh);
  }
  if (!BODY_PARTS.some((p) => parts[p])) throw new Error('Couldn’t find a body in the avatar file.');
  return parts;
}

// Geometry helpers for parts: corners, bounds, group transforms.

import { isPart } from './classes';
import { matrixToOrientation, mulMat3Vec, orientationToMatrix } from './cframe';
import { descendants } from './doc';
import { FOREIGN_PART_CLASSES } from './rbxlx';
import type { Doc, Inst } from './types';

export function mat3Mul(a: number[], b: number[]): number[] {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}

export const isPartLike = (i: Inst) => isPart(i.cls) || (FOREIGN_PART_CLASSES.has(i.cls) && Array.isArray(i.p.Position) && Array.isArray(i.p.Size));

export function partCorners(i: Inst): number[][] {
  const pos = i.p.Position as number[];
  const size = i.p.Size as number[];
  const m = orientationToMatrix((i.p.Orientation as number[]) ?? [0, 0, 0]);
  const out: number[][] = [];
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
    const v = mulMat3Vec(m, [size[0] * sx, size[1] * sy, size[2] * sz]);
    out.push([pos[0] + v[0], pos[1] + v[1], pos[2] + v[2]]);
  }
  return out;
}

/** All part-like instances in and under the given ids. */
export function partsUnder(doc: Doc, ids: string[]): Inst[] {
  const seen = new Set<string>();
  const out: Inst[] = [];
  for (const id of ids) {
    for (const d of descendants(doc, id)) {
      if (seen.has(d)) continue;
      seen.add(d);
      const inst = doc.inst[d];
      if (inst && isPartLike(inst)) out.push(inst);
    }
  }
  return out;
}

export interface Bounds {
  min: number[];
  max: number[];
  center: number[];
  size: number[];
}

export function boundsOf(parts: Inst[]): Bounds | undefined {
  if (!parts.length) return undefined;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const c of partCorners(p)) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], c[k]);
    max[k] = Math.max(max[k], c[k]);
  }
  return { min, max, center: min.map((v, k) => (v + max[k]) / 2), size: min.map((v, k) => max[k] - v) };
}

/** New Position/Orientation for a part after rotating the group by `rot` (degrees) around `pivot` and translating. */
export function transformPart(i: Inst, pivot: number[], rot: number[] | undefined, translate: number[] | undefined) {
  let pos = (i.p.Position as number[]).slice();
  let ori = ((i.p.Orientation as number[]) ?? [0, 0, 0]).slice();
  if (rot && rot.some((v) => v !== 0)) {
    const R = orientationToMatrix(rot);
    const rel = [pos[0] - pivot[0], pos[1] - pivot[1], pos[2] - pivot[2]];
    const v = mulMat3Vec(R, rel);
    pos = [pivot[0] + v[0], pivot[1] + v[1], pivot[2] + v[2]];
    ori = matrixToOrientation(mat3Mul(R, orientationToMatrix(ori)));
  }
  if (translate) pos = pos.map((v, k) => v + translate[k]);
  return { Position: pos.map((v) => Math.round(v * 1e4) / 1e4), Orientation: ori };
}

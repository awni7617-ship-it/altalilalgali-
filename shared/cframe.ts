// Rotation helpers matching Roblox conventions: Orientation is in degrees and applied in
// YXZ order (R = Ry * Rx * Rz), the same as three.js Euler order 'YXZ'.

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** Row-major 3x3 rotation matrix [m00,m01,m02,m10,m11,m12,m20,m21,m22]. */
export function orientationToMatrix(o: number[]): number[] {
  const x = o[0] * D2R, y = o[1] * D2R, z = o[2] * D2R;
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}

export function matrixToOrientation(m: number[]): number[] {
  const m12 = Math.max(-1, Math.min(1, m[5]));
  const x = Math.asin(-m12);
  let y: number, z: number;
  if (Math.abs(m12) < 0.9999999) {
    y = Math.atan2(m[2], m[8]);
    z = Math.atan2(m[3], m[4]);
  } else {
    y = Math.atan2(-m[6], m[0]);
    z = 0;
  }
  return [x, y, z].map((a) => cleanAngle(a * R2D));
}

function cleanAngle(a: number): number {
  let r = Math.round(a * 1000) / 1000;
  if (Object.is(r, -0)) r = 0;
  if (r <= -180) r += 360;
  if (r > 180) r -= 360;
  return r;
}

export function mulMat3Vec(m: number[], v: number[]): number[] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/** Round to a sane number of decimals for display/serialization. */
export function tidy(n: number, digits = 4): number {
  const f = 10 ** digits;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

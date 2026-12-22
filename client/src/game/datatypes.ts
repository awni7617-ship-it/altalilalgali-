// Roblox's value types: Vector3, CFrame, Color3, UDim2, Enum and the rest, as Luau objects.

import { argError, func, num, optNum, tab } from '@shared/luau/lualib';
import { Host, LuaError, LuaTable, type NativeFn, numToString, typeName } from '@shared/luau/value';
import type { VM } from '@shared/luau/vm';
import API from './api.json';

const D2R = Math.PI / 180;
/** Numbers the way Roblox prints them inside vectors: short, without rounding noise. */
const show = (n: number) => numToString(Number.isFinite(n) ? Number(n.toPrecision(7)) + 0 : n);

type Methods = Record<string, NativeFn>;
const bad = (key: unknown, type: string) => new LuaError(`${String(key)} is not a valid member of ${type}`);
const readOnly = (key: unknown, type: string) => new LuaError(`${type}.${String(key)} cannot be assigned to`);

// ---- vectors ------------------------------------------------------------------------------------

export class Vector3 extends Host {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
  ) {
    super();
  }
  static zero = new Vector3(0, 0, 0);
  get luaType() {
    return 'Vector3';
  }
  toString() {
    return `${show(this.x)}, ${show(this.y)}, ${show(this.z)}`;
  }
  luaKey() {
    return `v${this.x},${this.y},${this.z}`;
  }
  luaEq(o: Host) {
    return o instanceof Vector3 && o.x === this.x && o.y === this.y && o.z === this.z;
  }
  get mag() {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
  }
  unit() {
    const m = this.mag;
    return new Vector3(this.x / m, this.y / m, this.z / m);
  }
  add(o: Vector3) {
    return new Vector3(this.x + o.x, this.y + o.y, this.z + o.z);
  }
  sub(o: Vector3) {
    return new Vector3(this.x - o.x, this.y - o.y, this.z - o.z);
  }
  scale(k: number) {
    return new Vector3(this.x * k, this.y * k, this.z * k);
  }
  dot(o: Vector3) {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }
  cross(o: Vector3) {
    return new Vector3(this.y * o.z - this.z * o.y, this.z * o.x - this.x * o.z, this.x * o.y - this.y * o.x);
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'X': case 'x': return this.x;
      case 'Y': case 'y': return this.y;
      case 'Z': case 'z': return this.z;
      case 'Magnitude': case 'magnitude': return this.mag;
      case 'Unit': case 'unit': return this.unit();
    }
    const m = V3M[key as string];
    if (m) return m;
    throw bad(key, 'Vector3');
  }
  luaNewIndex(key: unknown): void {
    throw readOnly(key, 'Vector3');
  }
  luaArith(op: string, a: unknown, b: unknown): unknown {
    if (op === 'unm') return this.scale(-1);
    if (a instanceof Vector3 && b instanceof Vector3) {
      switch (op) {
        case 'add': return a.add(b);
        case 'sub': return a.sub(b);
        case 'mul': return new Vector3(a.x * b.x, a.y * b.y, a.z * b.z);
        case 'div': return new Vector3(a.x / b.x, a.y / b.y, a.z / b.z);
        case 'idiv': return new Vector3(Math.floor(a.x / b.x), Math.floor(a.y / b.y), Math.floor(a.z / b.z));
      }
    }
    if (op === 'mul' && typeof a === 'number' && b instanceof Vector3) return b.scale(a);
    if (a instanceof Vector3 && typeof b === 'number') {
      if (op === 'mul') return a.scale(b);
      if (op === 'div') return new Vector3(a.x / b, a.y / b, a.z / b);
      if (op === 'idiv') return new Vector3(Math.floor(a.x / b), Math.floor(a.y / b), Math.floor(a.z / b));
    }
    if (op === 'div' && typeof a === 'number' && b instanceof Vector3) return new Vector3(a / b.x, a / b.y, a / b.z);
    return undefined;
  }
}
export function v3(v: unknown, i: number, fn: string): Vector3 {
  if (v instanceof Vector3) return v;
  throw argError(i, fn, 'Vector3', v);
}
const map3 = (v: Vector3, f: (n: number) => number) => new Vector3(f(v.x), f(v.y), f(v.z));
const V3M: Methods = {
  Dot: (a, b) => v3(a, 1, 'Dot').dot(v3(b, 2, 'Dot')),
  Cross: (a, b) => v3(a, 1, 'Cross').cross(v3(b, 2, 'Cross')),
  Lerp: (a: Vector3, b, t) => {
    const o = v3(b, 1, 'Lerp');
    const k = num(t, 2, 'Lerp');
    return new Vector3(a.x + (o.x - a.x) * k, a.y + (o.y - a.y) * k, a.z + (o.z - a.z) * k);
  },
  Abs: (a: Vector3) => map3(a, Math.abs),
  Floor: (a: Vector3) => map3(a, Math.floor),
  Ceil: (a: Vector3) => map3(a, Math.ceil),
  Sign: (a: Vector3) => map3(a, Math.sign),
  Max: (a: Vector3, ...r: Vector3[]) => r.reduce((m, v) => new Vector3(Math.max(m.x, v.x), Math.max(m.y, v.y), Math.max(m.z, v.z)), a),
  Min: (a: Vector3, ...r: Vector3[]) => r.reduce((m, v) => new Vector3(Math.min(m.x, v.x), Math.min(m.y, v.y), Math.min(m.z, v.z)), a),
  Angle: (a: Vector3, b, axis) => {
    const o = v3(b, 1, 'Angle');
    const c = a.cross(o);
    const ang = Math.atan2(c.mag, a.dot(o));
    return axis instanceof Vector3 && axis.dot(c) < 0 ? -ang : ang;
  },
  FuzzyEq: (a: Vector3, b, e) => a.sub(v3(b, 1, 'FuzzyEq')).mag <= optNum(e, 1e-5, 2, 'FuzzyEq') * (1 + a.mag),
};
V3M.lerp = V3M.Lerp;

export class Vector2 extends Host {
  constructor(
    readonly x: number,
    readonly y: number,
  ) {
    super();
  }
  static zero = new Vector2(0, 0);
  get luaType() {
    return 'Vector2';
  }
  toString() {
    return `${show(this.x)}, ${show(this.y)}`;
  }
  luaKey() {
    return `w${this.x},${this.y}`;
  }
  luaEq(o: Host) {
    return o instanceof Vector2 && o.x === this.x && o.y === this.y;
  }
  get mag() {
    return Math.hypot(this.x, this.y);
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'X': case 'x': return this.x;
      case 'Y': case 'y': return this.y;
      case 'Magnitude': case 'magnitude': return this.mag;
      case 'Unit': case 'unit': return new Vector2(this.x / this.mag, this.y / this.mag);
    }
    const m = V2M[key as string];
    if (m) return m;
    throw bad(key, 'Vector2');
  }
  luaNewIndex(key: unknown): void {
    throw readOnly(key, 'Vector2');
  }
  luaArith(op: string, a: unknown, b: unknown): unknown {
    if (op === 'unm') return new Vector2(-this.x, -this.y);
    const p = a instanceof Vector2 ? a : typeof a === 'number' ? new Vector2(a, a) : undefined;
    const q = b instanceof Vector2 ? b : typeof b === 'number' ? new Vector2(b, b) : undefined;
    if (!p || !q) return undefined;
    const both = a instanceof Vector2 && b instanceof Vector2;
    switch (op) {
      case 'add': return both ? new Vector2(p.x + q.x, p.y + q.y) : undefined;
      case 'sub': return both ? new Vector2(p.x - q.x, p.y - q.y) : undefined;
      case 'mul': return new Vector2(p.x * q.x, p.y * q.y);
      case 'div': return new Vector2(p.x / q.x, p.y / q.y);
      case 'idiv': return new Vector2(Math.floor(p.x / q.x), Math.floor(p.y / q.y));
    }
    return undefined;
  }
}
export function v2(v: unknown, i: number, fn: string): Vector2 {
  if (v instanceof Vector2) return v;
  throw argError(i, fn, 'Vector2', v);
}
const V2M: Methods = {
  Dot: (a: Vector2, b) => a.x * v2(b, 1, 'Dot').x + a.y * b.y,
  Cross: (a: Vector2, b) => a.x * v2(b, 1, 'Cross').y - a.y * b.x,
  Lerp: (a: Vector2, b, t) => new Vector2(a.x + (v2(b, 1, 'Lerp').x - a.x) * num(t, 2, 'Lerp'), a.y + (b.y - a.y) * t),
  Abs: (a: Vector2) => new Vector2(Math.abs(a.x), Math.abs(a.y)),
  Floor: (a: Vector2) => new Vector2(Math.floor(a.x), Math.floor(a.y)),
  Ceil: (a: Vector2) => new Vector2(Math.ceil(a.x), Math.ceil(a.y)),
  Sign: (a: Vector2) => new Vector2(Math.sign(a.x), Math.sign(a.y)),
  Max: (a: Vector2, b) => new Vector2(Math.max(a.x, v2(b, 1, 'Max').x), Math.max(a.y, b.y)),
  Min: (a: Vector2, b) => new Vector2(Math.min(a.x, v2(b, 1, 'Min').x), Math.min(a.y, b.y)),
  Angle: (a: Vector2, b) => Math.acos(Math.max(-1, Math.min(1, (a.x * v2(b, 1, 'Angle').x + a.y * b.y) / (a.mag * b.mag)))),
  FuzzyEq: (a: Vector2, b, e) => Math.hypot(a.x - v2(b, 1, 'FuzzyEq').x, a.y - b.y) <= optNum(e, 1e-5, 2, 'FuzzyEq') * (1 + a.mag),
};
V2M.lerp = V2M.Lerp;

// ---- CFrame --------------------------------------------------------------------------------------

/** A position and a rotation. The matrix is by rows: right, up and back are its columns. */
export class CFrame extends Host {
  constructor(
    readonly x: number, readonly y: number, readonly z: number,
    readonly a: number, readonly b: number, readonly c: number,
    readonly d: number, readonly e: number, readonly f: number,
    readonly g: number, readonly h: number, readonly i: number,
  ) {
    super();
  }
  static identity = new CFrame(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1);
  static at(x: number, y: number, z: number) {
    return new CFrame(x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1);
  }
  static of(p: Vector3) {
    return CFrame.at(p.x, p.y, p.z);
  }
  static angles(rx: number, ry: number, rz: number) {
    const [sx, cx, sy, cy, sz, cz] = [Math.sin(rx), Math.cos(rx), Math.sin(ry), Math.cos(ry), Math.sin(rz), Math.cos(rz)];
    return new CFrame(0, 0, 0, cy * cz, -cy * sz, sy, sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy, -cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy);
  }
  /** Y, then X, then Z (what Orientation uses), in radians. */
  static yxz(rx: number, ry: number, rz: number) {
    const [sx, cx, sy, cy, sz, cz] = [Math.sin(rx), Math.cos(rx), Math.sin(ry), Math.cos(ry), Math.sin(rz), Math.cos(rz)];
    return new CFrame(0, 0, 0, cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx, cx * sz, cx * cz, -sx, -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx);
  }
  static lookAt(at: Vector3, target: Vector3, up = new Vector3(0, 1, 0)) {
    const back = at.sub(target);
    if (back.mag < 1e-9) return CFrame.of(at);
    return CFrame.back(at, back.unit(), up);
  }
  private static back(at: Vector3, z: Vector3, up: Vector3) {
    let x = up.cross(z);
    if (x.mag < 1e-6) x = Math.abs(z.y) > 0.9 ? new Vector3(z.y > 0 ? 1 : 1, 0, 0).cross(z).cross(z).scale(-1) : new Vector3(0, 1, 0).cross(z);
    if (x.mag < 1e-6) x = new Vector3(1, 0, 0);
    x = x.unit();
    const y = z.cross(x);
    return new CFrame(at.x, at.y, at.z, x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z);
  }
  static quat(px: number, py: number, pz: number, x: number, y: number, z: number, w: number) {
    const m = Math.hypot(x, y, z, w) || 1;
    x /= m; y /= m; z /= m; w /= m;
    return new CFrame(px, py, pz, 1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y));
  }
  static axisAngle(v: Vector3, r: number) {
    const u = v.mag > 1e-9 ? v.unit() : new Vector3(1, 0, 0);
    const s = Math.sin(r / 2);
    return CFrame.quat(0, 0, 0, u.x * s, u.y * s, u.z * s, Math.cos(r / 2));
  }
  get luaType() {
    return 'CFrame';
  }
  comps(): number[] {
    return [this.x, this.y, this.z, this.a, this.b, this.c, this.d, this.e, this.f, this.g, this.h, this.i];
  }
  toString() {
    return this.comps().map(show).join(', ');
  }
  luaEq(o: Host) {
    if (!(o instanceof CFrame)) return false;
    const p = this.comps();
    return o.comps().every((v, k) => v === p[k]);
  }
  luaKey() {
    return `c${this.comps().join()}`;
  }
  get pos() {
    return new Vector3(this.x, this.y, this.z);
  }
  get right() {
    return new Vector3(this.a, this.d, this.g);
  }
  get up() {
    return new Vector3(this.b, this.e, this.h);
  }
  get look() {
    return new Vector3(-this.c, -this.f, -this.i);
  }
  rot() {
    return new CFrame(0, 0, 0, this.a, this.b, this.c, this.d, this.e, this.f, this.g, this.h, this.i);
  }
  withPos(x: number, y: number, z: number) {
    return new CFrame(x, y, z, this.a, this.b, this.c, this.d, this.e, this.f, this.g, this.h, this.i);
  }
  mul(o: CFrame) {
    const { a, b, c, d, e, f, g, h, i } = this;
    return new CFrame(
      this.x + a * o.x + b * o.y + c * o.z, this.y + d * o.x + e * o.y + f * o.z, this.z + g * o.x + h * o.y + i * o.z,
      a * o.a + b * o.d + c * o.g, a * o.b + b * o.e + c * o.h, a * o.c + b * o.f + c * o.i,
      d * o.a + e * o.d + f * o.g, d * o.b + e * o.e + f * o.h, d * o.c + e * o.f + f * o.i,
      g * o.a + h * o.d + i * o.g, g * o.b + h * o.e + i * o.h, g * o.c + h * o.f + i * o.i,
    );
  }
  point(p: Vector3) {
    return new Vector3(this.x + this.a * p.x + this.b * p.y + this.c * p.z, this.y + this.d * p.x + this.e * p.y + this.f * p.z, this.z + this.g * p.x + this.h * p.y + this.i * p.z);
  }
  dir(p: Vector3) {
    return new Vector3(this.a * p.x + this.b * p.y + this.c * p.z, this.d * p.x + this.e * p.y + this.f * p.z, this.g * p.x + this.h * p.y + this.i * p.z);
  }
  pointToObject(p: Vector3) {
    return this.dirToObject(new Vector3(p.x - this.x, p.y - this.y, p.z - this.z));
  }
  dirToObject(p: Vector3) {
    return new Vector3(this.a * p.x + this.d * p.y + this.g * p.z, this.b * p.x + this.e * p.y + this.h * p.z, this.c * p.x + this.f * p.y + this.i * p.z);
  }
  inverse() {
    const p = this.dirToObject(this.pos);
    return new CFrame(-p.x, -p.y, -p.z, this.a, this.d, this.g, this.b, this.e, this.h, this.c, this.f, this.i);
  }
  toObject(o: CFrame) {
    return this.inverse().mul(o);
  }
  shift(v: Vector3) {
    return this.withPos(this.x + v.x, this.y + v.y, this.z + v.z);
  }
  /** x, y, z, w */
  quaternion(): [number, number, number, number] {
    const { a, b, c, d, e, f, g, h, i } = this;
    const t = a + e + i;
    if (t > 0) {
      const s = Math.sqrt(t + 1) * 2;
      return [(h - f) / s, (c - g) / s, (d - b) / s, s / 4];
    }
    if (a > e && a > i) {
      const s = Math.sqrt(1 + a - e - i) * 2;
      return [s / 4, (b + d) / s, (c + g) / s, (h - f) / s];
    }
    if (e > i) {
      const s = Math.sqrt(1 + e - a - i) * 2;
      return [(b + d) / s, s / 4, (f + h) / s, (c - g) / s];
    }
    const s = Math.sqrt(1 + i - a - e) * 2;
    return [(c + g) / s, (f + h) / s, s / 4, (d - b) / s];
  }
  lerp(o: CFrame, t: number): CFrame {
    if (t === 0) return this;
    if (t === 1) return o;
    const p = this.quaternion();
    let q = o.quaternion();
    let dot = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3];
    if (dot < 0) {
      dot = -dot;
      q = [-q[0], -q[1], -q[2], -q[3]];
    }
    let k0 = 1 - t;
    let k1 = t;
    if (dot < 0.9995) {
      const th = Math.acos(dot);
      const s = Math.sin(th);
      k0 = Math.sin((1 - t) * th) / s;
      k1 = Math.sin(t * th) / s;
    }
    return CFrame.quat(
      this.x + (o.x - this.x) * t, this.y + (o.y - this.y) * t, this.z + (o.z - this.z) * t,
      p[0] * k0 + q[0] * k1, p[1] * k0 + q[1] * k1, p[2] * k0 + q[2] * k1, p[3] * k0 + q[3] * k1,
    );
  }
  /** Angles in the order Orientation uses, in radians. */
  orientation(): [number, number, number] {
    const sx = Math.max(-1, Math.min(1, -this.f));
    const rx = Math.asin(sx);
    if (Math.abs(sx) < 0.999999) return [rx, Math.atan2(this.c, this.i), Math.atan2(this.d, this.e)];
    return [rx, Math.atan2(-this.g, this.a), 0];
  }
  /** Make the matrix a clean rotation again (many small turns add up to drift). */
  clean() {
    const z = new Vector3(this.c, this.f, this.i).unit();
    const x0 = new Vector3(this.b, this.e, this.h).cross(z);
    const x = x0.mag > 1e-9 ? x0.unit() : new Vector3(1, 0, 0);
    const y = z.cross(x);
    return new CFrame(this.x, this.y, this.z, x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z);
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'Position': case 'p': return this.pos;
      case 'X': case 'x': return this.x;
      case 'Y': case 'y': return this.y;
      case 'Z': case 'z': return this.z;
      case 'LookVector': case 'lookVector': return this.look;
      case 'RightVector': case 'rightVector': case 'XVector': return this.right;
      case 'UpVector': case 'upVector': case 'YVector': return this.up;
      case 'ZVector': return new Vector3(this.c, this.f, this.i);
      case 'Rotation': return this.rot();
    }
    const m = CFM[key as string];
    if (m) return m;
    throw bad(key, 'CFrame');
  }
  luaNewIndex(key: unknown): void {
    throw readOnly(key, 'CFrame');
  }
  luaArith(op: string, a: unknown, b: unknown): unknown {
    if (!(a instanceof CFrame)) return undefined;
    if (op === 'mul') return b instanceof CFrame ? a.mul(b) : b instanceof Vector3 ? a.point(b) : undefined;
    if (op === 'add' && b instanceof Vector3) return a.shift(b);
    if (op === 'sub' && b instanceof Vector3) return a.shift(b.scale(-1));
    return undefined;
  }
}
export function cf(v: unknown, i: number, fn: string): CFrame {
  if (v instanceof CFrame) return v;
  throw argError(i, fn, 'CFrame', v);
}
const eulerXYZ = (m: CFrame): [number, number, number] => {
  const sy = Math.max(-1, Math.min(1, m.c));
  if (Math.abs(sy) < 0.999999) return [Math.atan2(-m.f, m.i), Math.asin(sy), Math.atan2(-m.b, m.a)];
  return [Math.atan2(m.h, m.e), Math.asin(sy), 0];
};
const CFM: Methods = {
  Inverse: (m) => cf(m, 1, 'Inverse').inverse(),
  Lerp: (m: CFrame, o, t) => m.lerp(cf(o, 1, 'Lerp'), num(t, 2, 'Lerp')),
  ToWorldSpace: (m: CFrame, ...o) => o.map((x, i) => m.mul(cf(x, i + 1, 'ToWorldSpace'))),
  ToObjectSpace: (m: CFrame, ...o) => o.map((x, i) => m.toObject(cf(x, i + 1, 'ToObjectSpace'))),
  PointToWorldSpace: (m: CFrame, ...o) => o.map((x, i) => m.point(v3(x, i + 1, 'PointToWorldSpace'))),
  PointToObjectSpace: (m: CFrame, ...o) => o.map((x, i) => m.pointToObject(v3(x, i + 1, 'PointToObjectSpace'))),
  VectorToWorldSpace: (m: CFrame, ...o) => o.map((x, i) => m.dir(v3(x, i + 1, 'VectorToWorldSpace'))),
  VectorToObjectSpace: (m: CFrame, ...o) => o.map((x, i) => m.dirToObject(v3(x, i + 1, 'VectorToObjectSpace'))),
  GetComponents: (m: CFrame) => m.comps(),
  ToEulerAnglesXYZ: (m: CFrame) => eulerXYZ(m),
  ToEulerAnglesYXZ: (m: CFrame) => m.orientation(),
  ToEulerAngles: (m: CFrame) => eulerXYZ(m),
  ToOrientation: (m: CFrame) => m.orientation(),
  ToAxisAngle: (m: CFrame) => {
    const [x, y, z, w] = m.quaternion();
    const s = Math.hypot(x, y, z);
    if (s < 1e-9) return [new Vector3(1, 0, 0), 0];
    return [new Vector3(x / s, y / s, z / s), 2 * Math.atan2(s, w)];
  },
  Orthonormalize: (m: CFrame) => m.clean(),
  AngleBetween: (m: CFrame, o) => {
    const q = m.toObject(cf(o, 1, 'AngleBetween')).quaternion();
    return 2 * Math.atan2(Math.hypot(q[0], q[1], q[2]), Math.abs(q[3]));
  },
  FuzzyEq: (m: CFrame, o, e) => {
    const p = m.comps();
    return cf(o, 1, 'FuzzyEq').comps().every((v, k) => Math.abs(v - p[k]) <= optNum(e, 1e-5, 2, 'FuzzyEq') * (1 + Math.abs(p[k])));
  },
};
CFM.inverse = CFM.Inverse;
CFM.lerp = CFM.Lerp;
CFM.components = CFM.GetComponents;
CFM.toWorldSpace = CFM.ToWorldSpace;
CFM.toObjectSpace = CFM.ToObjectSpace;

function newCFrame(...a: unknown[]): CFrame {
  if (!a.length) return CFrame.identity;
  if (a[0] instanceof Vector3) {
    if (a[1] instanceof Vector3) return CFrame.lookAt(a[0], a[1]);
    return CFrame.of(a[0]);
  }
  const n = a.map((v, i) => num(v, i + 1, 'new'));
  if (n.length === 3) return CFrame.at(n[0], n[1], n[2]);
  if (n.length === 7) return CFrame.quat(n[0], n[1], n[2], n[3], n[4], n[5], n[6]);
  if (n.length === 12) return new CFrame(n[0], n[1], n[2], n[3], n[4], n[5], n[6], n[7], n[8], n[9], n[10], n[11]);
  throw new LuaError(`Invalid number of arguments: ${n.length}`);
}

// ---- colors --------------------------------------------------------------------------------------

export class Color3 extends Host {
  constructor(
    readonly r: number,
    readonly g: number,
    readonly b: number,
  ) {
    super();
  }
  get luaType() {
    return 'Color3';
  }
  toString() {
    return `${show(this.r)}, ${show(this.g)}, ${show(this.b)}`;
  }
  luaKey() {
    return `k${this.r},${this.g},${this.b}`;
  }
  luaEq(o: Host) {
    return o instanceof Color3 && o.r === this.r && o.g === this.g && o.b === this.b;
  }
  lerp(o: Color3, t: number) {
    return new Color3(this.r + (o.r - this.r) * t, this.g + (o.g - this.g) * t, this.b + (o.b - this.b) * t);
  }
  static hsv(h: number, s: number, v: number) {
    h = ((h % 1) + 1) % 1;
    const i = Math.floor(h * 6);
    const f = h * 6 - i;
    const [p, q, t] = [v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)];
    const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
    return new Color3(r, g, b);
  }
  toHsv(): [number, number, number] {
    const mx = Math.max(this.r, this.g, this.b);
    const d = mx - Math.min(this.r, this.g, this.b);
    let h = 0;
    if (d) h = mx === this.r ? ((this.g - this.b) / d + 6) % 6 : mx === this.g ? (this.b - this.r) / d + 2 : (this.r - this.g) / d + 4;
    return [h / 6, mx ? d / mx : 0, mx];
  }
  hex() {
    return [this.r, this.g, this.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'R': case 'r': return this.r;
      case 'G': case 'g': return this.g;
      case 'B': case 'b': return this.b;
      case 'Lerp': case 'lerp': return C3Lerp;
      case 'ToHSV': case 'toHSV': return C3ToHSV;
      case 'ToHex': return C3ToHex;
    }
    throw bad(key, 'Color3');
  }
  luaNewIndex(key: unknown): void {
    throw readOnly(key, 'Color3');
  }
}
export function c3(v: unknown, i: number, fn: string): Color3 {
  if (v instanceof Color3) return v;
  throw argError(i, fn, 'Color3', v);
}
const C3Lerp: NativeFn = (a: Color3, b, t) => a.lerp(c3(b, 1, 'Lerp'), num(t, 2, 'Lerp'));
const C3ToHSV: NativeFn = (a: Color3) => a.toHsv();
const C3ToHex: NativeFn = (a: Color3) => a.hex();

/** Name, number and color (0-255) of the BrickColors people use. */
const BRICKS: [string, number, number, number, number][] = [
  ['White', 1, 242, 243, 243], ['Grey', 2, 161, 165, 162], ['Light yellow', 3, 249, 233, 153], ['Brick yellow', 5, 215, 197, 154], ['Light green (Mint)', 6, 194, 218, 184],
  ['Light reddish violet', 9, 232, 186, 200], ['Pastel Blue', 11, 128, 187, 219], ['Light orange brown', 12, 203, 132, 66], ['Nougat', 18, 204, 142, 105], ['Bright red', 21, 196, 40, 28],
  ['Med. reddish violet', 22, 196, 112, 160], ['Bright blue', 23, 13, 105, 172], ['Bright yellow', 24, 245, 205, 48], ['Earth orange', 25, 98, 71, 50], ['Black', 26, 27, 42, 53],
  ['Dark grey', 27, 109, 110, 108], ['Dark green', 28, 40, 127, 71], ['Medium green', 29, 161, 196, 140], ['Lig. Yellowich orange', 36, 243, 207, 155], ['Bright green', 37, 75, 151, 75],
  ['Dark orange', 38, 160, 95, 53], ['Light bluish violet', 39, 193, 202, 222], ['Transparent', 40, 236, 236, 236], ['Tr. Red', 41, 205, 84, 75], ['Tr. Lg blue', 42, 193, 223, 240],
  ['Tr. Blue', 43, 123, 182, 232], ['Tr. Yellow', 44, 247, 241, 141], ['Light blue', 45, 180, 210, 228], ['Tr. Flu. Reddish orange', 47, 217, 133, 108], ['Tr. Green', 48, 132, 182, 141],
  ['Light red', 100, 238, 196, 182], ['Medium red', 101, 218, 134, 122], ['Medium blue', 102, 110, 153, 202], ['Light grey', 103, 199, 193, 183], ['Bright violet', 104, 107, 50, 124],
  ['Br. yellowish orange', 105, 226, 155, 64], ['Bright orange', 106, 218, 133, 65], ['Bright bluish green', 107, 0, 143, 156], ['Earth yellow', 108, 104, 92, 67], ['Bright bluish violet', 110, 67, 84, 147],
  ['Medium bluish violet', 112, 104, 116, 172], ['Med. yellowish green', 115, 199, 210, 60], ['Med. bluish green', 116, 85, 165, 175], ['Light bluish green', 118, 183, 215, 213], ['Br. yellowish green', 119, 164, 189, 71],
  ['Bright yellowish orange', 124, 231, 172, 88], ['Light orange', 125, 234, 184, 146], ['Gold', 127, 220, 188, 129], ['Neon orange', 133, 213, 115, 61], ['Sand blue', 135, 116, 134, 157],
  ['Sand violet', 136, 135, 124, 144], ['Medium orange', 137, 224, 152, 100], ['Sand yellow', 138, 149, 138, 115], ['Earth blue', 140, 32, 58, 86], ['Earth green', 141, 39, 70, 45],
  ['Sand blue metallic', 145, 121, 136, 161], ['Dark grey metallic', 148, 87, 88, 87], ['Black metallic', 149, 22, 29, 50], ['Sand green', 151, 120, 144, 130], ['Sand red', 153, 149, 121, 119],
  ['Dark red', 154, 123, 46, 47], ['Gun metallic', 168, 117, 108, 98], ['Red flip/flop', 176, 151, 105, 91], ['Curry', 180, 215, 169, 75], ['Fire Yellow', 190, 249, 214, 46],
  ['Flame yellowish orange', 191, 232, 171, 45], ['Reddish brown', 192, 105, 64, 40], ['Flame reddish orange', 193, 207, 96, 36], ['Medium stone grey', 194, 163, 162, 165], ['Royal blue', 195, 70, 103, 164],
  ['Dark Royal blue', 196, 35, 71, 139], ['Bright reddish lilac', 198, 142, 66, 133], ['Dark stone grey', 199, 99, 95, 98], ['Light stone grey', 208, 229, 228, 223], ['Dark Curry', 209, 176, 142, 68],
  ['Faded green', 210, 112, 149, 120], ['Turquoise', 211, 121, 181, 181], ['Light Royal blue', 212, 159, 195, 233], ['Medium Royal blue', 213, 108, 129, 183], ['Rust', 216, 144, 76, 42],
  ['Brown', 217, 124, 92, 70], ['Reddish lilac', 218, 150, 112, 159], ['Lilac', 219, 107, 98, 155], ['Light lilac', 220, 167, 169, 206], ['Bright purple', 221, 205, 98, 152],
  ['Light purple', 222, 228, 173, 200], ['Light pink', 223, 220, 144, 149], ['Light brick yellow', 224, 240, 213, 160], ['Warm yellowish orange', 225, 235, 184, 127], ['Cool yellow', 226, 253, 234, 141],
  ['Dove blue', 232, 125, 187, 221], ['Medium lilac', 268, 52, 43, 117], ['Slime green', 301, 80, 109, 84], ['Smoky grey', 302, 91, 93, 105], ['Dark blue', 303, 0, 16, 176],
  ['Parsley green', 304, 44, 101, 29], ['Steel blue', 305, 82, 124, 174], ['Storm blue', 306, 51, 88, 130], ['Lapis', 307, 16, 42, 220], ['Dark indigo', 308, 61, 21, 133],
  ['Sea green', 309, 52, 142, 64], ['Shamrock', 310, 91, 154, 76], ['Fossil', 311, 159, 161, 172], ['Mulberry', 312, 89, 34, 89], ['Forest green', 313, 31, 128, 29],
  ['Cadet blue', 314, 159, 173, 192], ['Electric blue', 315, 9, 137, 207], ['Eggplant', 316, 123, 0, 123], ['Moss', 317, 124, 156, 107], ['Artichoke', 318, 138, 171, 133],
  ['Sage green', 319, 185, 196, 177], ['Ghost grey', 320, 202, 203, 209], ['Plum', 322, 123, 47, 123], ['Olivine', 323, 148, 190, 129], ['Laurel green', 324, 168, 189, 153],
  ['Quill grey', 325, 223, 223, 222], ['Crimson', 327, 151, 0, 0], ['Mint', 328, 177, 229, 166], ['Baby blue', 329, 152, 194, 219], ['Carnation pink', 330, 255, 152, 220],
  ['Persimmon', 331, 255, 89, 89], ['Maroon', 332, 117, 0, 0], ['Gold', 333, 239, 184, 56], ['Daisy orange', 334, 248, 217, 109], ['Pearl', 335, 231, 231, 236],
  ['Fog', 336, 199, 212, 228], ['Salmon', 337, 255, 148, 148], ['Terra Cotta', 338, 190, 104, 98], ['Cocoa', 339, 86, 36, 36], ['Wheat', 340, 241, 231, 199],
  ['Buttermilk', 341, 254, 243, 187], ['Mauve', 342, 224, 178, 208], ['Sunrise', 343, 212, 144, 189], ['Tawny', 344, 150, 85, 85], ['Rust', 345, 143, 76, 42],
  ['Cashmere', 346, 211, 190, 150], ['Khaki', 347, 226, 220, 188], ['Lily white', 348, 237, 234, 234], ['Seashell', 349, 233, 218, 218], ['Burgundy', 350, 136, 62, 62],
  ['Cork', 351, 188, 155, 93], ['Burlap', 352, 199, 172, 120], ['Beige', 353, 202, 191, 163], ['Oyster', 354, 187, 179, 178], ['Pine Cone', 355, 108, 88, 75],
  ['Fawn brown', 356, 160, 132, 79], ['Hurricane grey', 357, 149, 137, 136], ['Cloudy grey', 358, 171, 168, 158], ['Linen', 359, 175, 148, 131], ['Copper', 360, 150, 103, 102],
  ['Dirt brown', 361, 86, 66, 54], ['Bronze', 362, 126, 104, 63], ['Flint', 363, 105, 102, 92], ['Dark taupe', 364, 90, 76, 66], ['Burnt Sienna', 365, 106, 57, 9],
  ['Institutional white', 1001, 248, 248, 248], ['Mid gray', 1002, 205, 205, 205], ['Really black', 1003, 17, 17, 17], ['Really red', 1004, 255, 0, 0], ['Deep orange', 1005, 255, 176, 0],
  ['Alder', 1006, 180, 128, 255], ['Dusty Rose', 1007, 163, 75, 75], ['Olive', 1008, 193, 190, 66], ['New Yeller', 1009, 255, 255, 0], ['Really blue', 1010, 0, 0, 255],
  ['Navy blue', 1011, 0, 32, 96], ['Deep blue', 1012, 33, 84, 185], ['Cyan', 1013, 4, 175, 236], ['CGA brown', 1014, 170, 85, 0], ['Magenta', 1015, 170, 0, 170],
  ['Pink', 1016, 255, 102, 204], ['Deep orange', 1017, 255, 175, 0], ['Teal', 1018, 18, 238, 212], ['Toothpaste', 1019, 0, 255, 255], ['Lime green', 1020, 0, 255, 0],
  ['Camo', 1021, 58, 125, 21], ['Grime', 1022, 127, 142, 100], ['Lavender', 1023, 140, 91, 159], ['Pastel light blue', 1024, 175, 221, 255], ['Pastel orange', 1025, 255, 201, 201],
  ['Pastel violet', 1026, 177, 167, 255], ['Pastel blue-green', 1027, 159, 243, 233], ['Pastel green', 1028, 204, 255, 204], ['Pastel yellow', 1029, 255, 255, 204], ['Pastel brown', 1030, 255, 204, 153],
  ['Royal purple', 1031, 98, 37, 209], ['Hot pink', 1032, 255, 0, 191],
];

export class BrickColor extends Host {
  constructor(
    readonly name: string,
    readonly number: number,
    readonly color: Color3,
  ) {
    super();
  }
  static all = BRICKS.map(([n, k, r, g, b]) => new BrickColor(n, k, new Color3(r / 255, g / 255, b / 255)));
  static byName(n: string) {
    return BrickColor.all.find((b) => b.name === n) ?? BrickColor.byNumber(194);
  }
  static byNumber(n: number) {
    return BrickColor.all.find((b) => b.number === n) ?? BrickColor.all.find((b) => b.number === 194)!;
  }
  static nearest(c: Color3) {
    let best = BrickColor.all[0];
    let bd = Infinity;
    for (const b of BrickColor.all) {
      const d = (b.color.r - c.r) ** 2 + (b.color.g - c.g) ** 2 + (b.color.b - c.b) ** 2;
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  }
  get luaType() {
    return 'BrickColor';
  }
  toString() {
    return this.name;
  }
  luaKey() {
    return `b${this.number}`;
  }
  luaEq(o: Host) {
    return o instanceof BrickColor && o.number === this.number;
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'Name': return this.name;
      case 'Number': return this.number;
      case 'Color': return this.color;
      case 'r': return this.color.r;
      case 'g': return this.color.g;
      case 'b': return this.color.b;
    }
    throw bad(key, 'BrickColor');
  }
}

// ---- UI sizes ------------------------------------------------------------------------------------

export class UDim extends Host {
  constructor(
    readonly s: number,
    readonly o: number,
  ) {
    super();
  }
  get luaType() {
    return 'UDim';
  }
  toString() {
    return `${show(this.s)}, ${show(this.o)}`;
  }
  luaEq(x: Host) {
    return x instanceof UDim && x.s === this.s && x.o === this.o;
  }
  luaIndex(key: unknown): unknown {
    if (key === 'Scale') return this.s;
    if (key === 'Offset') return this.o;
    throw bad(key, 'UDim');
  }
  luaArith(op: string, a: unknown, b: unknown): unknown {
    if (op === 'unm') return new UDim(-this.s, -this.o);
    if (!(a instanceof UDim) || !(b instanceof UDim)) return undefined;
    if (op === 'add') return new UDim(a.s + b.s, a.o + b.o);
    if (op === 'sub') return new UDim(a.s - b.s, a.o - b.o);
    return undefined;
  }
}

export class UDim2 extends Host {
  constructor(
    readonly xs: number,
    readonly xo: number,
    readonly ys: number,
    readonly yo: number,
  ) {
    super();
  }
  get luaType() {
    return 'UDim2';
  }
  toString() {
    return `{${show(this.xs)}, ${show(this.xo)}}, {${show(this.ys)}, ${show(this.yo)}}`;
  }
  luaEq(x: Host) {
    return x instanceof UDim2 && x.xs === this.xs && x.xo === this.xo && x.ys === this.ys && x.yo === this.yo;
  }
  lerp(o: UDim2, t: number) {
    return new UDim2(this.xs + (o.xs - this.xs) * t, this.xo + (o.xo - this.xo) * t, this.ys + (o.ys - this.ys) * t, this.yo + (o.yo - this.yo) * t);
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'X': case 'Width': return new UDim(this.xs, this.xo);
      case 'Y': case 'Height': return new UDim(this.ys, this.yo);
      case 'Lerp': return UD2Lerp;
    }
    throw bad(key, 'UDim2');
  }
  luaArith(op: string, a: unknown, b: unknown): unknown {
    if (op === 'unm') return new UDim2(-this.xs, -this.xo, -this.ys, -this.yo);
    if (!(a instanceof UDim2) || !(b instanceof UDim2)) return undefined;
    if (op === 'add') return new UDim2(a.xs + b.xs, a.xo + b.xo, a.ys + b.ys, a.yo + b.yo);
    if (op === 'sub') return new UDim2(a.xs - b.xs, a.xo - b.xo, a.ys - b.ys, a.yo - b.yo);
    return undefined;
  }
}
const UD2Lerp: NativeFn = (a: UDim2, b, t) => {
  if (!(b instanceof UDim2)) throw argError(1, 'Lerp', 'UDim2', b);
  return a.lerp(b, num(t, 2, 'Lerp'));
};

// ---- small read-only records ------------------------------------------------------------------

/** A value type that's just some named fields (Ray, Rect, TweenInfo, RaycastResult …). */
export class Rec extends Host {
  constructor(
    private type: string,
    readonly f: Record<string, unknown>,
    private text: (f: Record<string, unknown>) => string = () => type,
    private methods: Methods = {},
    private writable = false,
  ) {
    super();
  }
  get luaType() {
    return this.type;
  }
  toString() {
    return this.text(this.f);
  }
  luaEq(o: Host) {
    return o instanceof Rec && !this.writable && o.type === this.type && Object.keys(this.f).every((k) => sameValue(this.f[k], o.f[k]));
  }
  luaIndex(key: unknown): unknown {
    if (typeof key === 'string') {
      if (key in this.f) return this.f[key];
      if (key in this.methods) return this.methods[key];
    }
    throw bad(key, this.type);
  }
  luaNewIndex(key: unknown, v: unknown): void {
    if (!this.writable || typeof key !== 'string' || !(key in this.f)) throw this.writable ? bad(key, this.type) : readOnly(key, this.type);
    // Enum fields take names and numbers too.
    const old = this.f[key];
    this.f[key] = old instanceof EnumItem ? toEnum(old.enumName, v, key) : v;
  }
}
const sameValue = (a: unknown, b: unknown) => a === b || (a instanceof Host && b instanceof Host && !!a.luaEq?.(b));

export class NumberRange extends Host {
  constructor(
    readonly min: number,
    readonly max: number,
  ) {
    super();
  }
  get luaType() {
    return 'NumberRange';
  }
  toString() {
    return `${show(this.min)} ${show(this.max)}`;
  }
  luaEq(o: Host) {
    return o instanceof NumberRange && o.min === this.min && o.max === this.max;
  }
  luaIndex(key: unknown): unknown {
    if (key === 'Min') return this.min;
    if (key === 'Max') return this.max;
    throw bad(key, 'NumberRange');
  }
}

/** NumberSequence: flat [time, value, …], like the place stores it. */
export class NumberSequence extends Host {
  constructor(readonly keys: number[]) {
    super();
  }
  get luaType() {
    return 'NumberSequence';
  }
  toString() {
    return this.keys.map(show).join(' ');
  }
  luaIndex(key: unknown): unknown {
    if (key === 'Keypoints') {
      const out: unknown[] = [];
      for (let i = 0; i < this.keys.length; i += 2) out.push(numberKey(this.keys[i], this.keys[i + 1], 0));
      return LuaTable.from(out);
    }
    throw bad(key, 'NumberSequence');
  }
}
const numberKey = (t: number, v: number, e: number) => new Rec('NumberSequenceKeypoint', { Time: t, Value: v, Envelope: e });

/** ColorSequence: flat [time, r, g, b, …]. */
export class ColorSequence extends Host {
  constructor(readonly keys: number[]) {
    super();
  }
  get luaType() {
    return 'ColorSequence';
  }
  toString() {
    return this.keys.map(show).join(' ');
  }
  luaIndex(key: unknown): unknown {
    if (key === 'Keypoints') {
      const out: unknown[] = [];
      for (let i = 0; i < this.keys.length; i += 4) out.push(new Rec('ColorSequenceKeypoint', { Time: this.keys[i], Value: new Color3(this.keys[i + 1], this.keys[i + 2], this.keys[i + 3]) }));
      return LuaTable.from(out);
    }
    throw bad(key, 'ColorSequence');
  }
}

const FONT_NAMES: Record<string, string> = {
  Gotham: 'GothamSSm', GothamMedium: 'GothamSSm', GothamBold: 'GothamSSm', GothamBlack: 'GothamSSm', SourceSans: 'SourceSansPro', SourceSansBold: 'SourceSansPro', SourceSansLight: 'SourceSansPro',
  SourceSansSemibold: 'SourceSansPro', SourceSansItalic: 'SourceSansPro', BuilderSansMedium: 'BuilderSans', BuilderSansBold: 'BuilderSans', BuilderSansExtraBold: 'BuilderSans', Arcade: 'PressStart2P', Cartoon: 'ComicNeueAngular',
  Code: 'Inconsolata', Fantasy: 'Balthazar', SciFi: 'Zekton', Antique: 'RomanAntique', Garamond: 'Guru', Highway: 'HighwayGothic',
};
const FONT_WEIGHTS: Record<string, string> = { GothamMedium: 'Medium', GothamBold: 'Bold', GothamBlack: 'Heavy', SourceSansBold: 'Bold', SourceSansLight: 'Light', SourceSansSemibold: 'SemiBold', ArialBold: 'Bold', BuilderSansMedium: 'Medium', BuilderSansBold: 'Bold', BuilderSansExtraBold: 'ExtraBold' };

export class Font extends Host {
  constructor(
    readonly family: string,
    readonly weight: EnumItem,
    readonly style: EnumItem,
  ) {
    super();
  }
  get luaType() {
    return 'Font';
  }
  toString() {
    return `Font { Family = ${this.family}, Weight = ${this.weight.name}, Style = ${this.style.name} }`;
  }
  luaEq(o: Host) {
    return o instanceof Font && o.family === this.family && o.weight === this.weight && o.style === this.style;
  }
  /** "FredokaOne", from the family's address. */
  get short() {
    return this.family.split('/').pop()!.replace('.json', '');
  }
  /** The old Enum.Font item that looks like this. */
  get item(): EnumItem {
    const short = this.short;
    for (const it of ENUMS.get('Font')!.items.values()) if ((FONT_NAMES[it.name] ?? it.name) === short && (FONT_WEIGHTS[it.name] ?? 'Regular') === this.weight.name) return it;
    return enumItem('Font', 'Unknown');
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'Family': return this.family;
      case 'Weight': return this.weight;
      case 'Style': return this.style;
      case 'Bold': return this.weight.value >= 600;
    }
    throw bad(key, 'Font');
  }
  static named(name: string, weight = 'Regular') {
    return new Font(`rbxasset://fonts/families/${name}.json`, enumItem('FontWeight', weight), enumItem('FontStyle', 'Normal'));
  }
  static fromEnum(item: EnumItem) {
    return Font.named(FONT_NAMES[item.name] ?? item.name, FONT_WEIGHTS[item.name] ?? 'Regular');
  }
}

// ---- Enum ----------------------------------------------------------------------------------------

export class EnumItem extends Host {
  constructor(
    readonly enumName: string,
    readonly name: string,
    readonly value: number,
  ) {
    super();
  }
  get luaType() {
    return 'EnumItem';
  }
  toString() {
    return `Enum.${this.enumName}.${this.name}`;
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'Name': return this.name;
      case 'Value': return this.value;
      case 'EnumType': return ENUMS.get(this.enumName);
      case 'IsA': return (me: EnumItem, n: unknown) => me.enumName === n;
    }
    throw bad(key, `"${this.toString()}"`);
  }
}

export class EnumType extends Host {
  readonly items = new Map<string, EnumItem>();
  constructor(
    readonly name: string,
    list: string,
  ) {
    super();
    list.split(' ').forEach((s, i) => {
      const [n, v] = s.split('=');
      this.items.set(n, new EnumItem(name, n, v === undefined ? i : Number(v)));
    });
  }
  get luaType() {
    return 'Enum';
  }
  toString() {
    return this.name;
  }
  luaIndex(key: unknown): unknown {
    const it = this.items.get(key as string);
    if (it) return it;
    switch (key) {
      case 'GetEnumItems': return () => LuaTable.from([...this.items.values()]);
      case 'FromName': return (_: unknown, n: string) => this.items.get(n);
      case 'FromValue': return (_: unknown, n: number) => [...this.items.values()].find((x) => x.value === n);
    }
    throw new LuaError(`${String(key)} is not a valid member of "Enum.${this.name}"`);
  }
}

const ENUMS = new Map<string, EnumType>();
for (const [n, list] of Object.entries(API.enums as Record<string, string>)) ENUMS.set(n, new EnumType(n, list));

/** Enum.Material.Plastic → the item; the first item when there's no such name. */
export function enumItem(type: string, name: string): EnumItem {
  const e = ENUMS.get(type)!;
  return e.items.get(name) ?? e.items.values().next().value!;
}
/** An enum value as scripts may write it: the item, its name or its number. */
export function toEnum(type: string, v: unknown, what: string): EnumItem {
  const e = ENUMS.get(type);
  if (v instanceof EnumItem && (v.enumName === type || !e)) return v;
  if (e) {
    const it = typeof v === 'string' ? e.items.get(v) : typeof v === 'number' ? [...e.items.values()].find((x) => x.value === v) : undefined;
    if (it) return it;
  }
  throw new LuaError(`Invalid value for enum ${type}${what ? ` (${what})` : ''}: ${typeof v === 'string' ? `"${v}"` : typeName(v)}`);
}

class EnumRoot extends Host {
  get luaType() {
    return 'Enums';
  }
  toString() {
    return 'Enums';
  }
  luaIndex(key: unknown): unknown {
    const e = ENUMS.get(key as string);
    if (e) return e;
    if (key === 'GetEnums') return () => LuaTable.from([...ENUMS.values()]);
    throw new LuaError(`${String(key)} is not a valid member of "Enum"`);
  }
}

// ---- Random --------------------------------------------------------------------------------------

class RandomGen extends Host {
  constructor(private s: number) {
    super();
  }
  get luaType() {
    return 'Random';
  }
  toString() {
    return 'Random';
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  luaIndex(key: unknown): unknown {
    switch (key) {
      case 'NextNumber': return (r: RandomGen, a?: unknown, b?: unknown) => (a === undefined ? r.next() : num(a, 1, 'NextNumber') + r.next() * (num(b, 2, 'NextNumber') - (a as number)));
      case 'NextInteger':
        return (r: RandomGen, a: unknown, b: unknown) => {
          const lo = Math.trunc(num(a, 1, 'NextInteger'));
          const hi = Math.trunc(num(b, 2, 'NextInteger'));
          if (lo > hi) throw new LuaError("invalid argument #2 to 'NextInteger' (interval is empty)");
          return lo + Math.floor(r.next() * (hi - lo + 1));
        };
      case 'NextUnitVector':
        return (r: RandomGen) => {
          const z = r.next() * 2 - 1;
          const t = r.next() * Math.PI * 2;
          const k = Math.sqrt(1 - z * z);
          return new Vector3(k * Math.cos(t), k * Math.sin(t), z);
        };
      case 'Shuffle':
        return (r: RandomGen, t: unknown) => {
          const a = tab(t, 1, 'Shuffle').arr;
          for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(r.next() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
          }
          return [];
        };
      case 'Clone': return (r: RandomGen) => new RandomGen(r.s);
    }
    throw bad(key, 'Random');
  }
}

// ---- DateTime ------------------------------------------------------------------------------------

class DateTime extends Host {
  constructor(readonly ms: number) {
    super();
  }
  get luaType() {
    return 'DateTime';
  }
  toString() {
    return numToString(Math.floor(this.ms / 1000));
  }
  luaEq(o: Host) {
    return o instanceof DateTime && o.ms === this.ms;
  }
  luaIndex(key: unknown): unknown {
    const parts = (utc: boolean) => {
      const d = new Date(this.ms);
      const g = (n: 'FullYear' | 'Month' | 'Date' | 'Hours' | 'Minutes' | 'Seconds' | 'Milliseconds') => (utc ? d[`getUTC${n}`]() : d[`get${n}`]());
      return LuaTable.record({ Year: g('FullYear'), Month: g('Month') + 1, Day: g('Date'), Hour: g('Hours'), Minute: g('Minutes'), Second: g('Seconds'), Millisecond: g('Milliseconds') });
    };
    const format = (utc: boolean) => (_: unknown, f: unknown) => {
      const p = parts(utc);
      const n = (k: string, w = 2) => String(p.get(k)).padStart(w, '0');
      const h = p.get('Hour') as number;
      const month = new Date(this.ms).toLocaleString('en', { month: 'long', timeZone: utc ? 'UTC' : undefined });
      const words: Record<string, string> = { YYYY: n('Year', 4), YY: n('Year', 4).slice(2), MMMM: month, MMM: month.slice(0, 3), MM: n('Month'), M: String(p.get('Month')), DD: n('Day'), D: String(p.get('Day')), HH: n('Hour'), H: String(h), hh: String(h % 12 || 12).padStart(2, '0'), h: String(h % 12 || 12), mm: n('Minute'), m: String(p.get('Minute')), ss: n('Second'), s: String(p.get('Second')), SSS: n('Millisecond', 3), A: h < 12 ? 'AM' : 'PM', a: h < 12 ? 'am' : 'pm' };
      const long: Record<string, string> = { L: 'MM/DD/YYYY', LL: 'MMMM D, YYYY', LT: 'h:mm A', LTS: 'h:mm:ss A', LLL: 'MMMM D, YYYY h:mm A', l: 'M/D/YYYY', ll: 'MMM D, YYYY' };
      return (long[String(f)] ?? String(f)).replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|HH|H|hh|h|mm|m|ss|s|SSS|A|a/g, (w, lit) => lit ?? words[w] ?? w);
    };
    switch (key) {
      case 'UnixTimestamp': return Math.floor(this.ms / 1000);
      case 'UnixTimestampMillis': return Math.floor(this.ms);
      case 'ToUniversalTime': return () => parts(true);
      case 'ToLocalTime': return () => parts(false);
      case 'ToIsoDate': return () => new Date(this.ms).toISOString().replace(/\.\d+Z/, 'Z');
      case 'FormatUniversalTime': return format(true);
      case 'FormatLocalTime': return format(false);
    }
    throw bad(key, 'DateTime');
  }
}

// ---- constructors --------------------------------------------------------------------------------

const lib = (o: Record<string, unknown>) => {
  const t = LuaTable.record(o);
  t.frozen = true;
  return t;
};

/** NumberSequence.new / ColorSequence.new share this: a number, two, or a list of keypoints. */
function sequence(a: unknown[], fn: string, width: number, value: (v: unknown, i: number) => number[], key: string): number[] {
  if (a[0] instanceof LuaTable) {
    const out: number[] = [];
    for (const k of a[0].arr) {
      if (!(k instanceof Rec) || k.luaType !== key) throw new LuaError(`${fn}: table must be an array of ${key}s`);
      out.push(k.f.Time as number, ...value(k.f.Value, 1));
    }
    if (out.length < width * 2) throw new LuaError(`${fn}: must have at least 2 keypoints`);
    if (out[0] !== 0 || out[out.length - width] !== 1) throw new LuaError(`${fn}: the first keypoint must be at time 0 and the last at time 1`);
    return out;
  }
  const x = value(a[0], 1);
  return [0, ...x, 1, ...(a[1] === undefined ? x : value(a[1], 2))];
}

export function raycastParams(kind: 'RaycastParams' | 'OverlapParams') {
  const f: Record<string, unknown> = { FilterDescendantsInstances: new LuaTable(), FilterType: enumItem('RaycastFilterType', 'Exclude'), CollisionGroup: 'Default', RespectCanCollide: false, BruteForceAllSlow: false };
  if (kind === 'RaycastParams') f.IgnoreWater = false;
  else {
    f.MaxParts = 0;
    f.Tolerance = 0;
  }
  return new Rec(kind, f, () => `${kind}{…}`, {
    AddToFilter: (me: Rec, x: unknown) => {
      const t = me.f.FilterDescendantsInstances as LuaTable;
      const add = LuaTable.from(t.arr.slice());
      for (const v of x instanceof LuaTable ? x.arr : [x]) add.arr.push(v);
      me.f.FilterDescendantsInstances = add;
      return [];
    },
  }, true);
}

export function ray(origin: Vector3, direction: Vector3): Rec {
  return new Rec('Ray', { Origin: origin, Direction: direction, get Unit() { return ray(origin, direction.unit()); } }, () => `{${origin}}, {${direction}}`, {
    ClosestPoint: (_r, p: Vector3) => {
      const u = direction.unit();
      return origin.add(u.scale(Math.max(0, p.sub(origin).dot(u))));
    },
    Distance: (_r, p: Vector3) => {
      const u = direction.unit();
      return p.sub(origin.add(u.scale(Math.max(0, p.sub(origin).dot(u))))).mag;
    },
  });
}

const NORMALS: Record<string, [number, number, number]> = { Right: [1, 0, 0], Top: [0, 1, 0], Back: [0, 0, 1], Left: [-1, 0, 0], Bottom: [0, -1, 0], Front: [0, 0, -1] };
export const normalOf = (id: string) => new Vector3(...(NORMALS[id] ?? NORMALS.Top));

export function installTypes(vm: VM) {
  const g = vm.base;
  const vec3 = (x?: unknown, y?: unknown, z?: unknown) => new Vector3(optNum(x, 0, 1, 'new'), optNum(y, 0, 2, 'new'), optNum(z, 0, 3, 'new'));
  g.set('Vector3', lib({
    new: vec3, zero: Vector3.zero, one: new Vector3(1, 1, 1), xAxis: new Vector3(1, 0, 0), yAxis: new Vector3(0, 1, 0), zAxis: new Vector3(0, 0, 1),
    fromNormalId: (n: unknown) => normalOf(toEnum('NormalId', n, 'fromNormalId').name),
    FromNormalId: (n: unknown) => normalOf(toEnum('NormalId', n, 'fromNormalId').name),
    fromAxis: (n: unknown) => ({ X: new Vector3(1, 0, 0), Y: new Vector3(0, 1, 0), Z: new Vector3(0, 0, 1) })[toEnum('Axis', n, 'fromAxis').name as 'X'],
  }));
  g.set('vector', lib({
    create: vec3, zero: Vector3.zero, one: new Vector3(1, 1, 1),
    magnitude: (v: Vector3) => v.mag, normalize: (v: Vector3) => v.unit(), dot: V3M.Dot, cross: V3M.Cross, angle: V3M.Angle, floor: V3M.Floor, ceil: V3M.Ceil, abs: V3M.Abs, sign: V3M.Sign, min: V3M.Min, max: V3M.Max, lerp: V3M.Lerp,
    clamp: (v: Vector3, a: Vector3, b: Vector3) => V3M.Min(V3M.Max(v, a), b),
  }));
  g.set('Vector2', lib({ new: (x?: unknown, y?: unknown) => new Vector2(optNum(x, 0, 1, 'new'), optNum(y, 0, 2, 'new')), zero: Vector2.zero, one: new Vector2(1, 1), xAxis: new Vector2(1, 0), yAxis: new Vector2(0, 1) }));
  g.set('Vector3int16', lib({ new: vec3 }));
  g.set('Vector2int16', lib({ new: (x?: unknown, y?: unknown) => new Vector2(optNum(x, 0, 1, 'new'), optNum(y, 0, 2, 'new')) }));
  const xyz = (rx: unknown, ry: unknown, rz: unknown) => CFrame.angles(optNum(rx, 0, 1, 'Angles'), optNum(ry, 0, 2, 'Angles'), optNum(rz, 0, 3, 'Angles'));
  const yxz = (rx: unknown, ry: unknown, rz: unknown) => CFrame.yxz(optNum(rx, 0, 1, 'fromOrientation'), optNum(ry, 0, 2, 'fromOrientation'), optNum(rz, 0, 3, 'fromOrientation'));
  g.set('CFrame', lib({
    new: newCFrame, identity: CFrame.identity, Angles: xyz, fromEulerAnglesXYZ: xyz, fromEulerAnglesYXZ: yxz, fromOrientation: yxz,
    fromEulerAngles: (x: unknown, y: unknown, z: unknown, order?: unknown) => (order instanceof EnumItem && order.name === 'YXZ' ? yxz(x, y, z) : xyz(x, y, z)),
    lookAt: (a: unknown, b: unknown, up?: unknown) => CFrame.lookAt(v3(a, 1, 'lookAt'), v3(b, 2, 'lookAt'), up instanceof Vector3 ? up : undefined),
    lookAlong: (a: unknown, d: unknown, up?: unknown) => CFrame.lookAt(v3(a, 1, 'lookAlong'), v3(a, 1, 'lookAlong').add(v3(d, 2, 'lookAlong')), up instanceof Vector3 ? up : undefined),
    fromAxisAngle: (v: unknown, r: unknown) => CFrame.axisAngle(v3(v, 1, 'fromAxisAngle'), num(r, 2, 'fromAxisAngle')),
    fromMatrix: (p: unknown, x: unknown, y: unknown, z?: unknown) => {
      const [P, X, Y] = [v3(p, 1, 'fromMatrix'), v3(x, 2, 'fromMatrix'), v3(y, 3, 'fromMatrix')];
      const Z = z instanceof Vector3 ? z : X.cross(Y).unit();
      return new CFrame(P.x, P.y, P.z, X.x, Y.x, Z.x, X.y, Y.y, Z.y, X.z, Y.z, Z.z);
    },
    fromRotationBetweenVectors: (a: unknown, b: unknown) => {
      const [A, B] = [v3(a, 1, 'fromRotationBetweenVectors').unit(), v3(b, 2, 'fromRotationBetweenVectors').unit()];
      const axis = A.cross(B);
      return axis.mag < 1e-9 ? (A.dot(B) > 0 ? CFrame.identity : CFrame.axisAngle(Math.abs(A.x) < 0.9 ? new Vector3(1, 0, 0).cross(A) : new Vector3(0, 1, 0).cross(A), Math.PI)) : CFrame.axisAngle(axis, Math.atan2(axis.mag, A.dot(B)));
    },
  }));
  g.set('Color3', lib({
    new: (r?: unknown, gr?: unknown, b?: unknown) => new Color3(optNum(r, 0, 1, 'new'), optNum(gr, 0, 2, 'new'), optNum(b, 0, 3, 'new')),
    fromRGB: (r?: unknown, gr?: unknown, b?: unknown) => new Color3(optNum(r, 0, 1, 'fromRGB') / 255, optNum(gr, 0, 2, 'fromRGB') / 255, optNum(b, 0, 3, 'fromRGB') / 255),
    fromHSV: (h: unknown, s: unknown, v: unknown) => Color3.hsv(num(h, 1, 'fromHSV'), num(s, 2, 'fromHSV'), num(v, 3, 'fromHSV')),
    toHSV: (c: unknown) => c3(c, 1, 'toHSV').toHsv(),
    fromHex: (h: unknown) => {
      let s = String(h).replace(/^#/, '');
      if (s.length === 3) s = [...s].map((c) => c + c).join('');
      if (!/^[0-9a-f]{6}$/i.test(s)) throw new LuaError('Unable to convert characters to hex value');
      return new Color3(parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4), 16) / 255);
    },
  }));
  const brick = (a: unknown, b?: unknown, c?: unknown) => (typeof a === 'string' ? BrickColor.byName(a) : a instanceof Color3 ? BrickColor.nearest(a) : b === undefined ? BrickColor.byNumber(num(a, 1, 'new')) : BrickColor.nearest(new Color3(num(a, 1, 'new'), num(b, 2, 'new'), num(c, 3, 'new'))));
  const bricks: Record<string, unknown> = { new: brick, random: () => BrickColor.all[Math.floor(Math.random() * BrickColor.all.length)], palette: (n: unknown) => BrickColor.all[Math.trunc(num(n, 1, 'palette')) % BrickColor.all.length] };
  for (const [k, n] of Object.entries({ White: 'White', Gray: 'Medium stone grey', DarkGray: 'Dark stone grey', Black: 'Black', Red: 'Bright red', Yellow: 'Bright yellow', Green: 'Dark green', Blue: 'Bright blue' })) bricks[k] = () => BrickColor.byName(n);
  g.set('BrickColor', lib(bricks));
  g.set('UDim', lib({ new: (s?: unknown, o?: unknown) => new UDim(optNum(s, 0, 1, 'new'), optNum(o, 0, 2, 'new')) }));
  g.set('UDim2', lib({
    new: (a?: unknown, b?: unknown, c?: unknown, d?: unknown) => (a instanceof UDim ? new UDim2(a.s, a.o, b instanceof UDim ? b.s : 0, b instanceof UDim ? b.o : 0) : new UDim2(optNum(a, 0, 1, 'new'), optNum(b, 0, 2, 'new'), optNum(c, 0, 3, 'new'), optNum(d, 0, 4, 'new'))),
    fromScale: (x?: unknown, y?: unknown) => new UDim2(optNum(x, 0, 1, 'fromScale'), 0, optNum(y, 0, 2, 'fromScale'), 0),
    fromOffset: (x?: unknown, y?: unknown) => new UDim2(0, optNum(x, 0, 1, 'fromOffset'), 0, optNum(y, 0, 2, 'fromOffset')),
  }));
  g.set('NumberRange', lib({ new: (a: unknown, b?: unknown) => new NumberRange(num(a, 1, 'new'), optNum(b, a as number, 2, 'new')) }));
  g.set('NumberSequenceKeypoint', lib({ new: (t: unknown, v: unknown, e?: unknown) => numberKey(num(t, 1, 'new'), num(v, 2, 'new'), optNum(e, 0, 3, 'new')) }));
  g.set('NumberSequence', lib({ new: (...a: unknown[]) => new NumberSequence(sequence(a, 'NumberSequence.new()', 2, (v, i) => [num(v, i, 'new')], 'NumberSequenceKeypoint')) }));
  g.set('ColorSequenceKeypoint', lib({ new: (t: unknown, c: unknown) => new Rec('ColorSequenceKeypoint', { Time: num(t, 1, 'new'), Value: c3(c, 2, 'new') }) }));
  g.set('ColorSequence', lib({
    new: (...a: unknown[]) => new ColorSequence(sequence(a, 'ColorSequence.new()', 4, (v, i) => {
      const c = c3(v, i, 'new');
      return [c.r, c.g, c.b];
    }, 'ColorSequenceKeypoint')),
  }));
  g.set('Ray', lib({ new: (o: unknown, d: unknown) => ray(v3(o, 1, 'new'), v3(d, 2, 'new')) }));
  g.set('Rect', lib({
    new: (...a: unknown[]) => {
      const n = a[0] instanceof Vector2 && a[1] instanceof Vector2 ? [a[0].x, a[0].y, a[1].x, a[1].y] : [0, 1, 2, 3].map((i) => optNum(a[i], 0, i + 1, 'new'));
      return new Rec('Rect', { Min: new Vector2(n[0], n[1]), Max: new Vector2(n[2], n[3]), Width: n[2] - n[0], Height: n[3] - n[1] }, () => n.map(show).join(', '));
    },
  }));
  g.set('Region3', lib({
    new: (a: unknown, b: unknown) => {
      const [p, q] = [v3(a, 1, 'new'), v3(b, 2, 'new')];
      return new Rec('Region3', { CFrame: CFrame.of(p.add(q).scale(0.5)), Size: q.sub(p) }, () => `${p.add(q).scale(0.5)}; ${q.sub(p)}`, { ExpandToGrid: (r) => r });
    },
  }));
  g.set('TweenInfo', lib({
    new: (t?: unknown, style?: unknown, dir?: unknown, repeat?: unknown, rev?: unknown, delay?: unknown) =>
      new Rec('TweenInfo', {
        Time: optNum(t, 1, 1, 'new'),
        EasingStyle: style === undefined ? enumItem('EasingStyle', 'Quad') : toEnum('EasingStyle', style, 'TweenInfo'),
        EasingDirection: dir === undefined ? enumItem('EasingDirection', 'Out') : toEnum('EasingDirection', dir, 'TweenInfo'),
        RepeatCount: optNum(repeat, 0, 4, 'new'),
        Reverses: rev === true,
        DelayTime: optNum(delay, 0, 6, 'new'),
      }),
  }));
  g.set('RaycastParams', lib({ new: () => raycastParams('RaycastParams') }));
  g.set('OverlapParams', lib({ new: () => raycastParams('OverlapParams') }));
  g.set('PhysicalProperties', lib({
    new: (...a: unknown[]) => {
      if (a[0] instanceof EnumItem || typeof a[0] === 'string') return new Rec('PhysicalProperties', { Density: 0.7, Friction: 0.3, Elasticity: 0.5, FrictionWeight: 1, ElasticityWeight: 1 });
      return new Rec('PhysicalProperties', { Density: num(a[0], 1, 'new'), Friction: optNum(a[1], 0.3, 2, 'new'), Elasticity: optNum(a[2], 0.5, 3, 'new'), FrictionWeight: optNum(a[3], 1, 4, 'new'), ElasticityWeight: optNum(a[4], 1, 5, 'new') });
    },
  }));
  g.set('PathWaypoint', lib({ new: (p: unknown, a?: unknown, l?: unknown) => waypoint(v3(p, 1, 'new'), a === undefined ? 'Walk' : toEnum('PathWaypointAction', a, 'new').name, l === undefined ? '' : String(l)) }));
  const sides = (type: string) => lib({ new: (...a: unknown[]) => new Rec(type, Object.fromEntries((type === 'Axes' ? ['X', 'Y', 'Z', 'Top', 'Bottom', 'Left', 'Right', 'Back', 'Front'] : ['Top', 'Bottom', 'Left', 'Right', 'Back', 'Front']).map((k) => [k, a.some((x) => x instanceof EnumItem && x.name === k)]))) });
  g.set('Faces', sides('Faces'));
  g.set('Axes', sides('Axes'));
  g.set('Random', lib({ new: (s?: unknown) => new RandomGen(s === undefined ? (Math.random() * 2 ** 32) | 0 : Math.trunc(num(s, 1, 'new')) | 0) }));
  g.set('DateTime', lib({
    now: () => new DateTime(Date.now()),
    fromUnixTimestamp: (t: unknown) => new DateTime(num(t, 1, 'fromUnixTimestamp') * 1000),
    fromUnixTimestampMillis: (t: unknown) => new DateTime(num(t, 1, 'fromUnixTimestampMillis')),
    fromIsoDate: (s: unknown) => {
      const t = Date.parse(String(s));
      return Number.isNaN(t) ? undefined : new DateTime(t);
    },
    fromUniversalTime: (...a: unknown[]) => new DateTime(Date.UTC(optNum(a[0], 1970, 1, 'new'), optNum(a[1], 1, 2, 'new') - 1, optNum(a[2], 1, 3, 'new'), optNum(a[3], 0, 4, 'new'), optNum(a[4], 0, 5, 'new'), optNum(a[5], 0, 6, 'new'))),
    fromLocalTime: (...a: unknown[]) => new DateTime(new Date(optNum(a[0], 1970, 1, 'new'), optNum(a[1], 1, 2, 'new') - 1, optNum(a[2], 1, 3, 'new'), optNum(a[3], 0, 4, 'new'), optNum(a[4], 0, 5, 'new'), optNum(a[5], 0, 6, 'new')).getTime()),
  }));
  g.set('Font', lib({
    new: (f: unknown, w?: unknown, s?: unknown) => new Font(String(f), w === undefined ? enumItem('FontWeight', 'Regular') : toEnum('FontWeight', w, 'Font.new'), s === undefined ? enumItem('FontStyle', 'Normal') : toEnum('FontStyle', s, 'Font.new')),
    fromEnum: (e: unknown) => Font.fromEnum(toEnum('Font', e, 'Font.fromEnum')),
    fromName: (n: unknown, w?: unknown) => Font.named(String(n), w === undefined ? 'Regular' : toEnum('FontWeight', w, 'Font.fromName').name),
    fromId: (n: unknown, w?: unknown) => new Font(`rbxassetid://${n}`, w === undefined ? enumItem('FontWeight', 'Regular') : toEnum('FontWeight', w, 'Font.fromId'), enumItem('FontStyle', 'Normal')),
  }));
  g.set('Enum', new EnumRoot());
  void func;
}

export const waypoint = (p: Vector3, action: string, label = '') => new Rec('PathWaypoint', { Position: p, Action: enumItem('PathWaypointAction', action), Label: label });

/** Degrees [x, y, z] (as the place stores Orientation) → a rotation. */
export const fromDegrees = (o: readonly number[]) => CFrame.yxz(o[0] * D2R, o[1] * D2R, o[2] * D2R);
export const toDegrees = (m: CFrame): [number, number, number] => {
  const [x, y, z] = m.orientation();
  return [x / D2R, y / D2R, z / D2R];
};

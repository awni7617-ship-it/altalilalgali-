// Minimal vector-tile encoder, shared by the phone (trimming live tiles) and
// the world-pack build. Input: { layerName: [{ type, geom, tags, id }] }
// geom is an array of flat [x0,y0,x1,y1,...] rings/lines/points in tile units.
import { PbfWriter as Writer } from 'pbf';

const zz = n => (n << 1) ^ (n >> 31);

function geometry(type, parts) {
  const out = [];
  let px = 0, py = 0;
  if (type === 1) {
    let n = 0;
    for (const p of parts) n += p.length / 2;
    if (!n) return out;
    out.push((n << 3) | 1);
    for (const p of parts) for (let i = 0; i < p.length; i += 2) {
      out.push(zz(p[i] - px), zz(p[i + 1] - py)); px = p[i]; py = p[i + 1];
    }
    return out;
  }
  for (const p of parts) {
    let len = p.length;
    if (type === 3 && p[0] === p[len - 2] && p[1] === p[len - 1]) len -= 2;
    // drop repeated points
    const q = [];
    for (let i = 0; i < len; i += 2) {
      const k = q.length;
      if (k && q[k - 2] === p[i] && q[k - 1] === p[i + 1]) continue;
      q.push(p[i], p[i + 1]);
    }
    if (q.length < (type === 3 ? 6 : 4)) continue;
    out.push((1 << 3) | 1, zz(q[0] - px), zz(q[1] - py));
    px = q[0]; py = q[1];
    out.push(((q.length / 2 - 1) << 3) | 2);
    for (let i = 2; i < q.length; i += 2) {
      out.push(zz(q[i] - px), zz(q[i + 1] - py)); px = q[i]; py = q[i + 1];
    }
    if (type === 3) out.push((1 << 3) | 7);
  }
  return out;
}

export function encodeTile(layers, extent = 4096) {
  const pbf = new Writer();
  for (const name in layers) {
    const feats = layers[name];
    if (!feats || !feats.length) continue;
    pbf.writeMessage(3, (_, w) => writeLayer(name, feats, extent, w), null);
  }
  return pbf.finish().slice();
}

function writeLayer(name, feats, extent, w) {
  w.writeVarintField(15, 2);
  w.writeStringField(1, name);
  const keys = [], kIdx = new Map(), vals = [], vIdx = new Map();
  for (const f of feats) {
    const g = geometry(f.type, f.geom);
    if (!g.length) continue;
    const tags = [];
    for (const k in f.tags) {
      const v = f.tags[k];
      if (v === undefined || v === null || v === '') continue;
      let ki = kIdx.get(k);
      if (ki === undefined) { ki = keys.length; keys.push(k); kIdx.set(k, ki); }
      const vk = typeof v + v;
      let vi = vIdx.get(vk);
      if (vi === undefined) { vi = vals.length; vals.push(v); vIdx.set(vk, vi); }
      tags.push(ki, vi);
    }
    w.writeMessage(2, (_, m) => {
      if (tags.length) m.writePackedVarint(2, tags);
      m.writeVarintField(3, f.type);
      m.writePackedVarint(4, g);
    }, null);
  }
  for (const k of keys) w.writeStringField(3, k);
  for (const v of vals) w.writeMessage(4, (_, m) => {
    if (typeof v === 'string') m.writeStringField(1, v);
    else if (typeof v === 'boolean') m.writeBooleanField(7, v);
    else if (Number.isInteger(v)) (v < 0 ? m.writeSVarintField(6, v) : m.writeVarintField(5, v));
    else m.writeDoubleField(3, v);
  }, null);
  w.writeVarintField(5, extent);
}

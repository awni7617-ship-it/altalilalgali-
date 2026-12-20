// Roblox XML place (.rbxlx) and model (.rbxmx) export and import.

import { CLASSES, classProps, ENUMS, propDef, type PropDef } from './classes';
import { matrixToOrientation, mulMat3Vec, orientationToMatrix, tidy } from './cframe';
import { emptyDoc, newId, repairAll, sortServices } from './doc';
import { colorKeys, numberKeys, packColorKeys, packNumberKeys, type ColorKey, type NumKey } from './sequences';
import type { Doc, Inst, PropValue } from './types';
import { child, childText, escapeXml, parseXml, type XmlNode } from './xml';

const HEADER =
  '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">';

/** Part-like classes we don't model but can still draw as boxes when imported. */
export const FOREIGN_PART_CLASSES = new Set([
  'MeshPart', 'UnionOperation', 'IntersectOperation', 'NegateOperation', 'TrussPart', 'VehicleSeat',
  'PartOperation', 'SkateboardPlatform',
]);

const num = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  const r = tidy(n, 6);
  return String(r);
};

function cdata(s: string): string {
  return '<![CDATA[' + s.split(']]>').join(']]]]><![CDATA[>') + ']]>';
}

function cframeXml(name: string, pos: number[], ori: number[]): string {
  const m = orientationToMatrix(ori);
  const r = m.map((v) => num(Math.abs(v) < 1e-12 ? 0 : v));
  return (
    `<CoordinateFrame name="${name}"><X>${num(pos[0])}</X><Y>${num(pos[1])}</Y><Z>${num(pos[2])}</Z>` +
    `<R00>${r[0]}</R00><R01>${r[1]}</R01><R02>${r[2]}</R02>` +
    `<R10>${r[3]}</R10><R11>${r[4]}</R11><R12>${r[5]}</R12>` +
    `<R20>${r[6]}</R20><R21>${r[7]}</R21><R22>${r[8]}</R22></CoordinateFrame>`
  );
}

function color3Xml(name: string, c: number[]): string {
  return `<Color3 name="${name}"><R>${num(c[0])}</R><G>${num(c[1])}</G><B>${num(c[2])}</B></Color3>`;
}

function clockToString(t: number): string {
  const total = Math.round((((t % 24) + 24) % 24) * 3600);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

function propXml(d: PropDef, v: PropValue, inst: Inst, refs: Map<string, string>): string {
  const name = d.xml ?? d.name;
  switch (d.type) {
    case 'string':
      if (name === 'TimeOfDay') return '';
      return `<string name="${name}">${escapeXml(String(v ?? ''))}</string>`;
    case 'bool':
      return `<bool name="${name}">${v ? 'true' : 'false'}</bool>`;
    case 'float':
      if (name === 'TimeOfDay') return `<string name="TimeOfDay">${clockToString(Number(v))}</string>`;
      return `<float name="${name}">${num(Number(v))}</float>`;
    case 'double':
      return `<double name="${name}">${num(Number(v))}</double>`;
    case 'int':
      return `<int name="${name}">${Math.round(Number(v))}</int>`;
    case 'int64':
      return `<int64 name="${name}">${Math.round(Number(v))}</int64>`;
    case 'Vector3': {
      const a = v as number[];
      return `<Vector3 name="${name}"><X>${num(a[0])}</X><Y>${num(a[1])}</Y><Z>${num(a[2])}</Z></Vector3>`;
    }
    case 'Vector2': {
      const a = v as number[];
      return `<Vector2 name="${name}"><X>${num(a[0])}</X><Y>${num(a[1])}</Y></Vector2>`;
    }
    case 'Color3': {
      const c = v as number[];
      if (name === 'Color3uint8') {
        const [r, g, b] = c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255));
        return `<Color3uint8 name="Color3uint8">${(((0xff << 24) | (r << 16) | (g << 8) | b) >>> 0).toString()}</Color3uint8>`;
      }
      return color3Xml(name, c);
    }
    case 'UDim2': {
      const a = v as number[];
      return `<UDim2 name="${name}"><XS>${num(a[0])}</XS><XO>${Math.round(a[1])}</XO><YS>${num(a[2])}</YS><YO>${Math.round(a[3])}</YO></UDim2>`;
    }
    case 'UDim': {
      const a = v as number[];
      return `<UDim name="${name}"><S>${num(a[0])}</S><O>${Math.round(a[1])}</O></UDim>`;
    }
    case 'enum': {
      if (d.name === 'FontWeight') return '';
      const val = ENUMS[d.enum!]?.[String(v)];
      return val === undefined ? '' : `<token name="${name}">${val}</token>`;
    }
    case 'font': {
      const fam = String(v || 'BuilderSans');
      const weight = ENUMS.FontWeight[String(inst.p.FontWeight ?? 'Regular')] ?? 400;
      return `<Font name="${name}"><Family><url>rbxasset://fonts/families/${escapeXml(fam)}.json</url></Family><Weight>${weight}</Weight><Style>Normal</Style></Font>`;
    }
    case 'content':
      return v ? `<Content name="${name}"><url>${escapeXml(String(v))}</url></Content>` : `<Content name="${name}"><null></null></Content>`;
    case 'source':
      return `<ProtectedString name="${name}">${cdata(String(v ?? ''))}</ProtectedString>`;
    case 'NumberRange': {
      const a = v as number[];
      return `<NumberRange name="${name}">${num(a[0])} ${num(a[1])} </NumberRange>`;
    }
    case 'NumberSequence': {
      const keys = numberKeys(v).map(([t, x]) => `${num(t)} ${num(x)} 0 `).join('');
      return `<NumberSequence name="${name}">${keys}</NumberSequence>`;
    }
    case 'ColorSequence': {
      const keys = colorKeys(v).map((c) => `${num(c[0])} ${num(c[1])} ${num(c[2])} ${num(c[3])} 0 `).join('');
      return `<ColorSequence name="${name}">${keys}</ColorSequence>`;
    }
    case 'ref': {
      const target = v ? refs.get(String(v)) : undefined;
      return `<Ref name="${name}">${target ?? 'null'}</Ref>`;
    }
    case 'position':
    case 'orientation':
      return '';
  }
}

/** Props of an instance that the exporter/editor knows about (class props, or part-like props for foreign classes). */
export function effectiveProps(inst: Inst): PropDef[] {
  if (CLASSES[inst.cls]) return classProps(inst.cls);
  if (inst.p.Position !== undefined) {
    return classProps('BasePart').filter((d) => inst.p[d.name] !== undefined);
  }
  return [];
}

function itemXml(doc: Doc, inst: Inst, refs: Map<string, string>, out: string[], depth: number) {
  const pad = '\t'.repeat(depth);
  out.push(`${pad}<Item class="${escapeXml(inst.cls)}" referent="${refs.get(inst.id)}">`);
  out.push(`${pad}\t<Properties>`);
  const props: string[] = [`<string name="Name">${escapeXml(inst.name)}</string>`];
  const defs = effectiveProps(inst);
  const known = !!CLASSES[inst.cls];
  for (const d of defs) {
    const v = inst.p[d.name];
    if (v === undefined) continue;
    const x = propXml(d, v, inst, refs);
    if (x) props.push(x);
  }
  if (inst.p.Position !== undefined && inst.p.Orientation !== undefined) {
    const pos = inst.p.Position as number[];
    const ori = inst.p.Orientation as number[];
    props.push(cframeXml('CFrame', pos, ori));
    if (inst.cls === 'Camera') {
      const look = mulMat3Vec(orientationToMatrix(ori), [0, 0, -1]);
      props.push(cframeXml('Focus', [pos[0] + look[0] * 20, pos[1] + look[1] * 20, pos[2] + look[2] * 20], ori));
    }
  }
  if (known && classProps(inst.cls).some((d) => d.name === 'Material') && inst.cls !== 'ParticleEmitter') {
    for (const s of ['TopSurface', 'BottomSurface', 'FrontSurface', 'BackSurface', 'LeftSurface', 'RightSurface']) {
      props.push(`<token name="${s}">0</token>`);
    }
  }
  if (inst.cls === 'SurfaceGui') props.push('<token name="SizingMode">1</token>');
  if (inst.cls === 'Workspace') {
    const cam = inst.children.map((c) => doc.inst[c]).find((c) => c?.cls === 'Camera');
    if (cam) props.push(`<Ref name="CurrentCamera">${refs.get(cam.id)}</Ref>`);
  }
  if (typeof inst.p.__extra === 'string' && inst.p.__extra) props.push(inst.p.__extra);
  for (const x of props) out.push(`${pad}\t\t${x}`);
  out.push(`${pad}\t</Properties>`);
  for (const c of inst.children) {
    const ci = doc.inst[c];
    if (ci) itemXml(doc, ci, refs, out, depth + 1);
  }
  out.push(`${pad}</Item>`);
}

function buildRefs(doc: Doc, roots: string[]): Map<string, string> {
  const refs = new Map<string, string>();
  let k = 0;
  const walk = (id: string) => {
    const inst = doc.inst[id];
    if (!inst) return;
    refs.set(id, 'RBX' + (k++).toString(16).toUpperCase().padStart(8, '0'));
    inst.children.forEach(walk);
  };
  roots.forEach(walk);
  return refs;
}

/** Export the whole place as .rbxlx text. */
export function exportPlace(doc: Doc): string {
  const root = doc.inst[doc.root];
  const roots = root.children.filter((c) => doc.inst[c]);
  return exportItems(doc, roots, typeof root.p.__meta === 'string' ? root.p.__meta : '', typeof root.p.__shared === 'string' ? root.p.__shared : '');
}

/** Export some instances (with descendants) as an .rbxmx model. */
export function exportModel(doc: Doc, ids: string[]): string {
  return exportItems(doc, ids.filter((id) => doc.inst[id]), '', '');
}

function exportItems(doc: Doc, roots: string[], meta: string, shared: string): string {
  const refs = buildRefs(doc, roots);
  const out: string[] = [HEADER];
  out.push(meta || '\t<Meta name="ExplicitAutoJoints">true</Meta>');
  out.push('\t<External>null</External>', '\t<External>nil</External>');
  for (const id of roots) itemXml(doc, doc.inst[id], refs, out, 1);
  if (shared) out.push(shared);
  out.push('</roblox>');
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------
// Import

function numText(n: XmlNode | undefined): number {
  const v = Number(n?.text.trim());
  return Number.isFinite(v) ? v : 0;
}

function parseCFrame(node: XmlNode): { pos: number[]; ori: number[] } {
  const g = (t: string) => numText(child(node, t));
  const pos = [g('X'), g('Y'), g('Z')];
  const m = ['R00', 'R01', 'R02', 'R10', 'R11', 'R12', 'R20', 'R21', 'R22'].map((t) => (child(node, t) ? g(t) : t[1] === t[2] ? 1 : 0));
  return { pos: pos.map((v) => tidy(v, 6)), ori: matrixToOrientation(m) };
}

function seqNumbers(text: string): number[] {
  return text.trim().split(/\s+/).map(Number).filter((v) => Number.isFinite(v));
}

/** Parse one property element for a known prop def. Returns undefined if it can't be read. */
function readProp(d: PropDef, node: XmlNode, refMap: Map<string, string>, pendingRefs: [Inst, string, string][], inst: Inst): PropValue | undefined {
  const t = node.text.trim();
  switch (d.type) {
    case 'string':
      return node.text;
    case 'source':
      return node.text;
    case 'bool':
      return t === 'true';
    case 'float':
    case 'double':
      if (node.tag === 'string' && d.xml === 'TimeOfDay') {
        const [h, m, s] = t.split(':').map(Number);
        return tidy((h || 0) + (m || 0) / 60 + (s || 0) / 3600, 3);
      }
      return Number.isFinite(Number(t)) ? Number(t) : undefined;
    case 'int':
    case 'int64':
      return Number.isFinite(Number(t)) ? Math.round(Number(t)) : undefined;
    case 'Vector3':
      return ["X", "Y", "Z"].map((k) => tidy(numText(child(node, k)), 6));
    case 'Vector2':
      return ["X", "Y"].map((k) => tidy(numText(child(node, k)), 6));
    case 'Color3':
      if (node.tag === 'Color3uint8') {
        const v = Number(t) >>> 0;
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => x / 255);
      }
      return ['R', 'G', 'B'].map((k) => numText(child(node, k)));
    case 'UDim2':
      return ['XS', 'XO', 'YS', 'YO'].map((k) => numText(child(node, k)));
    case 'UDim':
      return ['S', 'O'].map((k) => numText(child(node, k)));
    case 'enum': {
      const items = ENUMS[d.enum!];
      const name = Object.keys(items).find((k) => items[k] === Number(t));
      return name;
    }
    case 'font': {
      const url = childText(child(node, 'Family') ?? node, 'url');
      const fam = url.match(/families\/([^/.]+)\.json/)?.[1];
      const weight = numText(child(node, 'Weight')) || 400;
      const wName = Object.keys(ENUMS.FontWeight).find((k) => ENUMS.FontWeight[k] === weight);
      if (wName) inst.p.FontWeight = wName;
      return fam && ENUMS.FontFamily[fam] !== undefined ? fam : undefined;
    }
    case 'content': {
      const url = child(node, 'url');
      return url ? url.text.trim() : '';
    }
    case 'NumberRange': {
      const a = seqNumbers(t);
      return a.length >= 2 ? [a[0], a[1]] : undefined;
    }
    case 'NumberSequence': {
      const a = seqNumbers(t);
      if (a.length < 3) return a.length === 1 ? a[0] : undefined;
      const keys: NumKey[] = [];
      for (let i = 0; i + 1 < a.length; i += 3) keys.push([a[i], a[i + 1]]);
      return packNumberKeys(keys);
    }
    case 'ColorSequence': {
      const a = seqNumbers(t);
      if (a.length < 5) return undefined;
      const keys: ColorKey[] = [];
      for (let i = 0; i + 3 < a.length; i += 5) keys.push([a[i], a[i + 1], a[i + 2], a[i + 3]]);
      return packColorKeys(keys);
    }
    case 'ref':
      if (t && t !== 'null') pendingRefs.push([inst, d.name, t]);
      return null;
    default:
      return undefined;
  }
}

export interface ImportResult {
  doc: Doc;
  warnings: string[];
  stats: { instances: number; scripts: number; foreign: number };
}

/** Parse .rbxlx/.rbxmx text. For models, instances are returned under a Folder root. */
export function importXml(text: string): ImportResult {
  if (text.startsWith('<roblox!')) {
    throw new Error('This is a binary .rbxl/.rbxm file. In Roblox Studio use File > Save to File As… and pick the XML format (.rbxlx), then import that.');
  }
  const xml = parseXml(text);
  const robloxNode = xml.children.find((c) => c.tag === 'roblox');
  if (!robloxNode) throw new Error('Not a Roblox XML file (missing <roblox> root).');

  const doc = emptyDoc();
  const root = doc.inst[doc.root];
  const warnings: string[] = [];
  const refMap = new Map<string, string>();
  const pendingRefs: [Inst, string, string][] = [];
  const foreignClasses = new Set<string>();
  let foreign = 0;
  let scripts = 0;

  const metas = robloxNode.children.filter((c) => c.tag === 'Meta').map((c) => '\t' + text.slice(c.start, c.end));
  if (metas.length) root.p.__meta = metas.join('\n');
  const sharedNode = child(robloxNode, 'SharedStrings');
  if (sharedNode) root.p.__shared = '\t' + text.slice(sharedNode.start, sharedNode.end);

  const readItem = (node: XmlNode, parent: Inst) => {
    const cls = node.attrs.class || 'Folder';
    const known = !!CLASSES[cls] && !CLASSES[cls].abstract;
    const inst: Inst = { id: newId(), cls, name: cls, parent: parent.id, children: [], p: {} };
    if (node.attrs.referent) refMap.set(node.attrs.referent, inst.id);
    doc.inst[inst.id] = inst;
    parent.children.push(inst.id);
    if (!known) {
      foreign++;
      foreignClasses.add(cls);
    }
    if (cls === 'Script' || cls === 'LocalScript' || cls === 'ModuleScript') scripts++;

    const defs = known ? classProps(cls) : FOREIGN_PART_CLASSES.has(cls) ? classProps('BasePart') : [];
    const extra: string[] = [];
    const propsNode = child(node, 'Properties');
    for (const pn of propsNode?.children ?? []) {
      const pname = pn.attrs.name;
      if (pname === 'Name' && pn.tag === 'string') {
        inst.name = pn.text;
        continue;
      }
      if (pname === 'CFrame' && pn.tag === 'CoordinateFrame' && defs.some((d) => d.type === 'position')) {
        const { pos, ori } = parseCFrame(pn);
        inst.p.Position = pos;
        inst.p.Orientation = ori;
        continue;
      }
      // Regenerated on export.
      if (known && /^(Top|Bottom|Front|Back|Left|Right)Surface$/.test(pname) && defs.some((d) => d.name === 'Material')) continue;
      if ((cls === 'Workspace' && pname === 'CurrentCamera') || (cls === 'Camera' && pname === 'Focus')) continue;
      if (cls === 'SurfaceGui' && pname === 'SizingMode') continue;
      const d = defs.find((x) => (x.xml ?? x.name) === pname || (x.name === pname && !x.xml));
      let handled = false;
      if (d && d.type !== 'position' && d.type !== 'orientation') {
        const v = readProp(d, pn, refMap, pendingRefs, inst);
        if (v !== undefined) {
          inst.p[d.name] = v;
          handled = true;
        }
      }
      if (!handled) extra.push(text.slice(pn.start, pn.end));
    }
    if (known) {
      for (const d of classProps(cls)) if (!(d.name in inst.p)) inst.p[d.name] = Array.isArray(d.def) ? d.def.slice() : d.def;
    }
    if (extra.length) inst.p.__extra = extra.join('');
    for (const cn of node.children) if (cn.tag === 'Item') readItem(cn, inst);
  };

  for (const item of robloxNode.children) if (item.tag === 'Item') readItem(item, root);

  for (const [inst, prop, referent] of pendingRefs) {
    const target = refMap.get(referent);
    if (target) inst.p[prop] = target;
  }

  if (foreignClasses.size) {
    warnings.push(
      `Kept ${foreign} object(s) of classes this editor doesn't edit (${[...foreignClasses].slice(0, 8).join(', ')}${foreignClasses.size > 8 ? '…' : ''}). They are preserved and exported unchanged.`,
    );
  }
  repairAll(doc);
  sortServices(doc);
  return { doc, warnings, stats: { instances: Object.keys(doc.inst).length - 1, scripts, foreign } };
}

/** Make sure a place doc contains the core services (adds missing ones). */
export function ensureServices(doc: Doc, make: (cls: string, parent: string) => Inst) {
  const root = doc.inst[doc.root];
  const have = new Set(root.children.map((c) => doc.inst[c]?.cls));
  for (const cls of ['Workspace', 'Players', 'Lighting', 'ReplicatedFirst', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPack', 'StarterPlayer', 'Teams', 'SoundService']) {
    if (!have.has(cls)) make(cls, root.id);
  }
  const sp = root.children.map((c) => doc.inst[c]).find((c) => c?.cls === 'StarterPlayer');
  if (sp) {
    const kids = new Set(sp.children.map((c) => doc.inst[c]?.cls));
    if (!kids.has('StarterPlayerScripts')) make('StarterPlayerScripts', sp.id);
    if (!kids.has('StarterCharacterScripts')) make('StarterCharacterScripts', sp.id);
  }
  sortServices(doc);
}

export { propDef };

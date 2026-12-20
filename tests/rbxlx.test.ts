import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTemplate, TEMPLATES } from '../shared/templates';
import { exportPlace, importXml, exportModel } from '../shared/rbxlx';
import { orientationToMatrix, matrixToOrientation } from '../shared/cframe';
import { parseXml } from '../shared/xml';
import { coerceValue, resolveRef, Tx, applyPatch, pathOf } from '../shared/doc';

test('orientation round-trips through rotation matrix', () => {
  for (const o of [[0, 0, 0], [30, 45, 60], [-89, 10, 170], [12.5, -135, -45]]) {
    const back = matrixToOrientation(orientationToMatrix(o));
    back.forEach((v, i) => assert.ok(Math.abs(v - o[i]) < 1e-3, `${o} -> ${back}`));
  }
});

test('every template exports valid XML and re-imports losslessly', () => {
  for (const t of TEMPLATES) {
    const doc = buildTemplate(t.id);
    const xml = exportPlace(doc);
    const tree = parseXml(xml);
    assert.equal(tree.children[0].tag, 'roblox');
    const { doc: back, warnings } = importXml(xml);
    assert.deepEqual(warnings, []);
    const count = (d: typeof doc) => Object.keys(d.inst).length;
    assert.equal(count(back), count(doc), t.id);
    const xml2 = exportPlace(back);
    assert.equal(xml2, xml, `${t.id} second export identical`);
  }
});

test('script source with ]]> survives', () => {
  const doc = buildTemplate('empty');
  const tx = new Tx(doc);
  const sss = resolveRef(doc, 'ServerScriptService')!;
  const src = 'local s = "a]]>b"\nprint(s) -- <tag> & stuff';
  tx.create('Script', sss.id, { name: 'Weird', props: { Source: src } });
  const back = importXml(exportPlace(doc)).doc;
  const s = resolveRef(back, 'ServerScriptService.Weird')!;
  assert.equal(s.p.Source, src);
});

test('foreign classes and unknown props are preserved', () => {
  const xml = `<roblox version="4"><Item class="Workspace" referent="A"><Properties><string name="Name">Workspace</string><float name="FallenPartsDestroyHeight">-500</float></Properties>
  <Item class="MeshPart" referent="B"><Properties><string name="Name">Rock</string><CoordinateFrame name="CFrame"><X>1</X><Y>2</Y><Z>3</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame><Content name="MeshId"><url>rbxassetid://123</url></Content><Vector3 name="size"><X>4</X><Y>5</Y><Z>6</Z></Vector3></Properties></Item></Item></roblox>`;
  const { doc, warnings } = importXml(xml);
  assert.equal(warnings.length, 1);
  const rock = resolveRef(doc, 'Workspace.Rock')!;
  assert.equal(rock.cls, 'MeshPart');
  assert.deepEqual(rock.p.Position, [1, 2, 3]);
  assert.deepEqual(rock.p.Size, [4, 5, 6]);
  const out = exportPlace(doc);
  assert.ok(out.includes('<Content name="MeshId"><url>rbxassetid://123</url></Content>'));
  assert.ok(out.includes('FallenPartsDestroyHeight'));
  assert.ok(out.includes('<Vector3 name="size"><X>4</X><Y>5</Y><Z>6</Z></Vector3>'));
});

test('coercion accepts friendly values', () => {
  assert.deepEqual(coerceValue('Part', 'Color', '#ff0000'), [1, 0, 0]);
  assert.deepEqual((coerceValue('Part', 'Color', [255, 128, 0]) as number[]).map((v) => Math.round(v * 255)), [255, 128, 0]);
  assert.deepEqual(coerceValue('Part', 'Position', { x: 1, y: 2, z: 3 }), [1, 2, 3]);
  assert.equal(coerceValue('Part', 'Material', 'Enum.Material.neon'), 'Neon');
  assert.equal(coerceValue('TextLabel', 'Font', 'Gotham'), 'GothamSSm');
  assert.throws(() => coerceValue('Part', 'Nope', 1), /no supported property/);
});

test('transactions undo and redo', () => {
  const doc = buildTemplate('empty');
  const ws = resolveRef(doc, 'Workspace')!;
  const before = JSON.stringify(doc);
  const tx = new Tx(doc, 'x');
  const m = tx.create('Model', ws.id, { name: 'House' });
  tx.create('Part', m.id, { name: 'Wall' });
  const patch = tx.commit('test')!;
  assert.equal(pathOf(doc, resolveRef(doc, 'Workspace.House.Wall')!.id), 'Workspace.House.Wall');
  applyPatch(doc, patch, 'before');
  assert.equal(JSON.stringify(doc), before);
  applyPatch(doc, patch, 'after');
  assert.ok(resolveRef(doc, 'Workspace.House.Wall'));
  const model = exportModel(doc, [m.id]);
  assert.ok(model.includes('class="Model"') && model.includes('class="Part"'));
});

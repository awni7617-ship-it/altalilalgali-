import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTemplate } from '../shared/templates';
import { exportPlace, importXml } from '../shared/rbxlx';
import { coerceValue, getService, Tx } from '../shared/doc';
import { colorAt, numberAt } from '../shared/sequences';

test('NumberSequence accepts numbers, lists and keypoints', () => {
  assert.equal(coerceValue('ParticleEmitter', 'Size', 2), 2);
  assert.equal(coerceValue('ParticleEmitter', 'Size', '3'), 3);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Size', [1, 0]), [0, 1, 1, 0]);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Size', [[0, 1], [0.5, 3], [1, 0]]), [0, 1, 0.5, 3, 1, 0]);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Size', [{ time: 0, value: 2 }, { time: 1, value: 2 }]), 2);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Transparency', '0:0, 0.8:0.2, 1:1'), [0, 0, 0.8, 0.2, 1, 1]);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Transparency', '0 → 1'), [0, 0, 1, 1]);
  // Flat [t, v, t, v] keypoints.
  assert.deepEqual(coerceValue('Beam', 'Transparency', [0, 0, 0.5, 0.5, 1, 1]), [0, 0, 0.5, 0.5, 1, 1]);
  assert.throws(() => coerceValue('ParticleEmitter', 'Size', 'big'));
  assert.equal(numberAt([0, 1, 1, 0], 0.25), 0.75);
});

test('ColorSequence accepts one color, two colors and keypoints', () => {
  assert.deepEqual(coerceValue('ParticleEmitter', 'Color', '#ff0000'), [1, 0, 0]);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Color', ['#ff0000', '#0000ff']), [1, 0, 0, 0, 0, 1]);
  assert.deepEqual(coerceValue('ParticleEmitter', 'Color', [255, 0, 0, 0, 0, 255]), [1, 0, 0, 0, 0, 1]);
  const three = coerceValue('ParticleEmitter', 'Color', ['#ffffff', '#ffaa00', '#ff0000']) as number[];
  assert.equal(three.length, 12);
  assert.deepEqual(colorAt(three, 0.5).map((c) => Math.round(c * 255)), [255, 170, 0]);
  const keyed = coerceValue('UIGradient', 'Color', [[0, '#000'], [0.3, '#fff'], [1, '#000']]) as number[];
  assert.deepEqual(keyed.slice(4, 8), [0.3, 1, 1, 1]);
  assert.deepEqual(coerceValue('UIGradient', 'Color', '#000 → #fff'), [0, 0, 0, 1, 1, 1]);
});

test('effects, attachments and characters export and re-import', () => {
  const doc = buildTemplate('baseplate');
  const ws = getService(doc, 'Workspace')!;
  const lighting = getService(doc, 'Lighting')!;
  const tx = new Tx(doc);
  const part = tx.create('Part', ws.id, { name: 'Torch', props: { Position: [0, 3, 0], Size: [1, 4, 1] } });
  const a0 = tx.create('Attachment', part.id, { name: 'A0', props: { Position: [0, 2, 0] } });
  const a1 = tx.create('Attachment', part.id, { name: 'A1', props: { Position: [0, 10, 0], Orientation: [0, 90, 0] } });
  tx.create('Beam', part.id, {
    props: {
      Attachment0: a0.id,
      Attachment1: a1.id,
      Color: coerceValue('Beam', 'Color', ['#ffffff', '#ffcc00', '#ff3300']),
      Transparency: coerceValue('Beam', 'Transparency', [0, 1]),
      Width0: 2,
    },
  });
  tx.create('ParticleEmitter', a0.id, {
    props: { Size: [0, 1, 0.5, 2, 1, 0], Acceleration: [0, 8, 0], Shape: 'Sphere', LightEmission: 1, RotSpeed: [-90, 90] },
  });
  tx.create('Smoke', part.id, { props: { Opacity: 0.3, RiseVelocity: 4 } });
  tx.create('Highlight', part.id, { props: { FillColor: [1, 0.5, 0], DepthMode: 'Occluded' } });
  tx.create('BloomEffect', lighting.id, { props: { Intensity: 0.6, Threshold: 1.2 } });
  tx.create('ColorCorrectionEffect', lighting.id, { props: { Saturation: 0.2, TintColor: [1, 0.95, 0.9] } });
  const npc = tx.create('Model', ws.id, { name: 'Npc' });
  const hum = tx.create('Humanoid', npc.id, { props: { WalkSpeed: 10, DisplayName: 'Guide' } });
  const animator = tx.create('Animator', hum.id);
  tx.create('Animation', animator.id, { name: 'Wave', props: { AnimationId: 'rbxassetid://507770239' } });
  tx.commit('test');

  const xml = exportPlace(doc);
  assert.match(xml, /<NumberSequence name="Size">0 1 0 0.5 2 0 1 0 0 <\/NumberSequence>/);
  assert.match(xml, /<ColorSequence name="Color">0 1 1 1 0 0.5 1 0.8 0 0 1 1 0.2 0 0 <\/ColorSequence>/);
  assert.match(xml, /<float name="opacity_xml">0.3<\/float>/);
  assert.match(xml, /<Ref name="Attachment0">RBX[0-9A-F]+<\/Ref>/);
  assert.match(xml, /<Item class="Attachment"[^>]*>\s*<Properties>\s*<string name="Name">A1<\/string>[\s\S]*?<CoordinateFrame name="CFrame"><X>0<\/X><Y>10<\/Y>/);

  const { doc: back, warnings } = importXml(xml);
  assert.deepEqual(warnings, []);
  const find = (cls: string) => Object.values(back.inst).find((i) => i.cls === cls)!;
  assert.deepEqual(find('ParticleEmitter').p.Size, [0, 1, 0.5, 2, 1, 0]);
  assert.equal((find('Beam').p.Color as number[]).length, 12);
  assert.deepEqual(find('Beam').p.Transparency, [0, 0, 1, 1]);
  assert.equal(back.inst[find('Beam').p.Attachment0 as string].name, 'A0');
  assert.deepEqual(find('Attachment').p.Position, [0, 2, 0]);
  assert.equal(find('Humanoid').p.DisplayName, 'Guide');
  assert.equal(find('Highlight').p.DepthMode, 'Occluded');
  assert.equal(exportPlace(back), xml, 'second export identical');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyClaudeDesign,
  fitTitle,
  newDesign,
  normalizeDesign,
  normalizeLayer,
  normalizeSet,
  parseDesignReply,
  shortTitle,
  THUMB_FONTS,
  THUMB_TEMPLATES,
  thumbDesignGuide,
  type ImageLayer,
} from '../shared/thumbs';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));

test('every template gives a design that normalizes cleanly and stably', () => {
  for (const t of THUMB_TEMPLATES) {
    for (const kind of t.kinds) {
      const d = t.apply(newDesign(kind, 'Test'), 'Lava Tower');
      assert.ok(d.layers.length > 0, `${t.id} has layers`);
      for (const l of d.layers) if (l.type === 'text') assert.ok(THUMB_FONTS[l.font], `${t.id}: font ${l.font} exists`);
      const once = json(normalizeDesign(json(d)));
      const twice = json(normalizeDesign(once));
      assert.deepEqual(twice, once, `${t.id} is stable`);
      assert.equal(once.layers.length, d.layers.length, `${t.id} keeps every layer`);
      assert.deepEqual(once.look, d.look, `${t.id} keeps its look`);
      assert.deepEqual(
        once.layers.map((l) => [l.type, l.x, l.y, l.rotation]),
        d.layers.map((l) => [l.type, l.x, l.y, l.rotation]),
      );
    }
  }
});

test('normalizing cleans bad input', () => {
  const d = normalizeDesign({
    kind: 'icon',
    clock: 99,
    look: { brightness: 5, vignette: -2 },
    background: { mode: 'weird', color: 'javascript:alert(1)' },
    layers: [
      { type: 'text', text: 'HI', font: 'Luckiest Guy', size: 9, fill: { top: '#fff', bottom: 'red' }, x: '0.3' },
      { type: 'text', text: '   ' },
      { shape: 'heart', w: 0.2, label: 'NEW' },
      { type: 'image', src: 'https://example.com/a.png' },
      null,
    ],
  });
  assert.equal(d.kind, 'icon');
  assert.equal(d.clock, 24);
  assert.equal(d.look.brightness, 1);
  assert.equal(d.look.vignette, 0);
  assert.equal(d.background.mode, 'scene');
  assert.equal(d.background.color, '#3b82f6');
  assert.equal(d.layers.length, 2, 'empty text, remote image and null are dropped');
  const [t, s] = d.layers;
  assert.ok(t.type === 'text' && t.font === 'luckiest' && t.size === 0.6 && t.x === 0.3);
  assert.ok(t.type === 'text' && typeof t.fill === 'object' && t.fill.from === '#fff');
  assert.ok(s.type === 'shape' && s.shape === 'burst' && s.h === 0.2 && s.label?.text === 'NEW');
});

test('layer ids stay unique', () => {
  const d = normalizeDesign({ layers: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] });
  assert.notEqual(d.layers[0].id, d.layers[1].id);
  assert.deepEqual(normalizeSet({ designs: 'nope' }), { designs: [] });
  assert.equal(normalizeLayer({ type: 'text', text: 'ok', opacity: 3 })?.opacity, 1);
});

test('Claude replies are parsed from prose and code fences', () => {
  assert.deepEqual(parseDesignReply('Here you go:\n```json\n{"layers": []}\n```\nEnjoy!'), { layers: [] });
  assert.deepEqual(parseDesignReply('{"name": "A {b}"}'), { name: 'A {b}' });
  assert.throws(() => parseDesignReply('Sorry, I cannot.'), /didn’t send a design/);
  assert.throws(() => parseDesignReply('{oops}'), /couldn’t be read/);
});

test('applying a Claude design keeps the camera, id and the user’s pictures', () => {
  const cur = newDesign('thumbnail', 'Mine');
  cur.shot = { pos: [1, 2, 3], yaw: 0.5, pitch: -0.2, fov: 60 };
  const pic: ImageLayer = { id: 'pic', type: 'image', src: 'data:image/png;base64,AAAA', w: 0.3, aspect: 1, x: 0.2, y: 0.3, rotation: 0, opacity: 1 };
  cur.layers = [pic];
  const out = applyClaudeDesign(cur, {
    id: 'evil',
    kind: 'icon',
    name: 'Lava!',
    clock: 18,
    look: { warmth: 0.5 },
    layers: [{ type: 'image', x: 0.1 }, { type: 'text', text: 'LAVA', font: 'titan' }],
  });
  assert.equal(out.id, cur.id);
  assert.equal(out.kind, 'thumbnail');
  assert.deepEqual(out.shot, cur.shot);
  assert.equal(out.name, 'Lava!');
  assert.equal(out.clock, 18);
  assert.equal(out.look.warmth, 0.5);
  assert.deepEqual(
    out.layers.map((l) => l.type),
    ['image', 'text'],
  );
  assert.equal(out.layers[0].id, 'pic');
  // No layers in the reply: the design's layers stay.
  assert.equal(applyClaudeDesign(cur, { look: {} }).layers.length, 1);
});

test('titles and the guide', () => {
  assert.equal(shortTitle('  Super  Mega Lava Tower Escape Deluxe!!'), 'Super Mega Lava Tower');
  assert.equal(shortTitle('***'), 'My Game');
  const g = thumbDesignGuide('icon');
  assert.match(g, /512×512/);
  for (const f of Object.keys(THUMB_FONTS)) assert.ok(g.includes(f));
});

test('long template titles go on two lines and shrink to fit', () => {
  const short = fitTitle('OBBY', 0.19, 0.88, 'thumbnail');
  assert.deepEqual(short, { text: 'OBBY', size: 0.19, lines: 1 });
  const long = fitTitle('My Obby Starter Pack Deluxe', 0.19, 0.88, 'thumbnail');
  assert.equal(long.lines, 2);
  const parts = long.text.split('\n');
  assert.equal(parts.join(' '), 'My Obby Starter Pack Deluxe');
  assert.ok(Math.abs(parts[0].length - parts[1].length) <= 6);
  // The longest line fits the width it was given.
  const longest = Math.max(...parts.map((p) => p.length));
  assert.ok(longest * 0.62 * long.size * 1080 <= 0.88 * 1920 + 1);
  // Every template keeps a long title on the canvas.
  for (const t of THUMB_TEMPLATES) {
    const d = t.apply(newDesign('thumbnail', 'x'), 'Super Mega Lava Tower');
    for (const l of d.layers) if (l.type === 'text' && l.name === 'Title') assert.ok(l.size <= 0.2 && l.text.includes('\n'), t.name);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_SPECS } from '../shared/aitools';
import { LIVE_TOOLS, liveRules, normalizeSpeed, ObjectStream, parseStep } from '../shared/livebuild';

/** Feed text to a stream in small random-ish pieces, like a network stream. */
function feed(text: string, sizes = [1, 7, 3, 20, 2, 11]): string[] {
  const s = new ObjectStream();
  const out: string[] = [];
  let i = 0;
  let k = 0;
  while (i < text.length) {
    const n = sizes[k++ % sizes.length];
    out.push(...s.push(text.slice(i, i + n)));
    i += n;
  }
  return out;
}

test('objects come out whole however the text is split', () => {
  const text = [
    '{"say":"Building a lava obby!"}',
    '{"do":"create_instances","args":{"items":[{"class":"Part","name":"A {weird} name","parent":"Workspace","props":{"Size":[4,1,4]}}]}}',
    '{"done":"Built it.","ideas":["Add a timer","Make it night","Add coins"]}',
  ].join('\n');
  const objs = feed(text);
  assert.equal(objs.length, 3);
  const steps = objs.map(parseStep);
  assert.deepEqual(steps[0], { kind: 'say', text: 'Building a lava obby!' });
  assert.equal(steps[1].kind, 'do');
  assert.equal(steps[1].kind === 'do' && (steps[1].args.items as { name: string }[])[0].name, 'A {weird} name');
  assert.deepEqual(steps[2], { kind: 'done', text: 'Built it.', ideas: ['Add a timer', 'Make it night', 'Add coins'] });
});

test('raw line breaks and quotes inside a script survive', () => {
  const src = 'local Players = game:GetService("Players")\nprint("hi \\"there\\" {ok}")\n\tend';
  // Properly escaped JSON, except the line breaks and tabs are left raw (as models often write them).
  const encoded = JSON.stringify(src).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  const line = `{"do":"write_script","args":{"parent":"ServerScriptService","name":"Hello","source":${encoded}}}`;
  assert.ok(line.includes('\n'));
  const [obj] = feed(line);
  const step = parseStep(obj);
  assert.equal(step.kind, 'do');
  assert.equal(step.kind === 'do' && step.args.source, src);
});

test('text and code fences around the objects are skipped, pretty-printed objects still work', () => {
  const s = new ObjectStream();
  const out = s.push('Sure! Here you go:\n```json\n{\n  "say": "Hi"\n}\n```\n');
  assert.equal(out.length, 1);
  assert.deepEqual(parseStep(out[0]), { kind: 'say', text: 'Hi' });
  assert.match(s.stray, /Sure! Here you go/);
  assert.equal(s.unfinished, '');
});

test('an object cut off at the end is reported, not run', () => {
  const s = new ObjectStream();
  const out = s.push('{"say":"ok"}\n{"do":"create_instances","args":{"items":[');
  assert.equal(out.length, 1);
  assert.ok(s.unfinished.startsWith('{"do"'));
});

test('bad steps are explained', () => {
  assert.equal(parseStep('{"do":"get_game_tree"}').kind, 'bad');
  assert.equal(parseStep('{"hello":1}').kind, 'bad');
  assert.equal(parseStep('{"say": }').kind, 'bad');
  assert.equal(parseStep('[1,2]').kind, 'bad');
  // "tool" is accepted for "do", and args default to {}.
  assert.deepEqual(parseStep('{"tool":"delete_instances"}'), { kind: 'do', tool: 'delete_instances', args: {} });
});

test('the live rules list only the editing actions, and ideas only when asked', () => {
  const withIdeas = liveRules(TOOL_SPECS, { ideas: true });
  const without = liveRules(TOOL_SPECS, { ideas: false });
  for (const t of LIVE_TOOLS) assert.match(withIdeas, new RegExp(`- ${t}:`));
  assert.doesNotMatch(withIdeas, /- read_script:/);
  assert.match(withIdeas, /"ideas"/);
  assert.doesNotMatch(without, /"ideas"/);
  assert.equal(normalizeSpeed('careful'), 'careful');
  assert.equal(normalizeSpeed('warp'), 'fast');
  assert.equal(normalizeSpeed(undefined), 'fast');
});

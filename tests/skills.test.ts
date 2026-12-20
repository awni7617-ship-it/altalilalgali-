import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_SKILLS,
  DEFAULT_SKILL_PREFS,
  attachedSkillsText,
  normalizeSkillPrefs,
  parseSkillMarkdown,
  pickSkills,
  readSkill,
  skillCatalog,
  skillToMarkdown,
} from '../shared/skills';
import { runTool, type ToolHost } from '../shared/aitools';
import { buildTemplate } from '../shared/templates';
import type { Tx } from '../shared/doc';

test('built-in skills are well formed', () => {
  assert.ok(BUILTIN_SKILLS.length >= 45, `only ${BUILTIN_SKILLS.length} skills`);
  const ids = new Set<string>();
  for (const s of BUILTIN_SKILLS) {
    assert.match(s.id, /^[a-z0-9-]+$/, s.id);
    assert.ok(!ids.has(s.id), `duplicate ${s.id}`);
    ids.add(s.id);
    assert.ok(s.summary.length > 20 && s.summary.length <= 200, `${s.id} summary`);
    assert.ok(s.body.length > 400, `${s.id} body too short`);
    assert.ok(!s.body.includes('~~~'), `${s.id} has unconverted fences`);
    assert.ok(s.keywords.length >= 4, `${s.id} keywords`);
    for (const k of s.keywords) assert.equal(k, k.toLowerCase().trim(), `${s.id} keyword "${k}"`);
    // Every skill a guide mentions by id must exist.
  }
  for (const s of BUILTIN_SKILLS) {
    for (const m of s.body.matchAll(/\(([a-z]+(?:-[a-z]+)+)\)/g)) {
      if (/^(rbx|left|right)/.test(m[1])) continue;
      assert.ok(ids.has(m[1]), `${s.id} refers to unknown skill "${m[1]}"`);
    }
  }
});

test('requests pick the right skills', () => {
  const top = (text: string) => pickSkills(text, DEFAULT_SKILL_PREFS).skills.map((s) => s.id);
  assert.ok(top('make a campfire with fire particles and smoke').includes('particle-vfx'));
  assert.ok(top('build me an obby with checkpoints and kill bricks').includes('obby-design'));
  assert.ok(top('add a shop ui where I can buy swords').includes('shop-inventory-ui'));
  assert.ok(top('make the lighting a golden hour sunset with bloom').includes('lighting-atmosphere'));
  assert.ok(top('make a pet that follows me and eggs to hatch').includes('pets-follow'));
  assert.ok(top('make a door that opens when I walk up to it').includes('doors-platforms'));
  assert.ok(top('model a low poly tree in blender').some((id) => id === 'blender-meshes' || id === 'nature-environment'));
  assert.ok(top('save the players coins with datastore').includes('data-saving'));
  assert.equal(top('hello').length, 0);
  assert.ok(top('make a pet simulator with eggs, a shop and rebirths').length <= DEFAULT_SKILL_PREFS.auto);

  // Picks and always-on come first; switched-off skills never match.
  const prefs = normalizeSkillPrefs({ always: ['modern-ui-style'], disabled: ['particle-vfx'], auto: 2 });
  const picked = pickSkills('fire particles', prefs, ['tycoon']);
  assert.deepEqual(picked.skills.slice(0, 2).map((s) => s.id), ['tycoon', 'modern-ui-style']);
  assert.equal(picked.why.tycoon, 'chosen');
  assert.ok(!picked.skills.some((s) => s.id === 'particle-vfx'));
  assert.ok(!skillCatalog(prefs).includes('particle-vfx:'));
  assert.throws(() => readSkill(prefs, { id: 'particle-vfx' }), /switched/);
  assert.match(readSkill(prefs, { id: 'beams-trails' }), /Beam/);
  assert.match(attachedSkillsText(picked.skills), /Skill guides/);
});

test('custom skills: SKILL.md round trip and cleanup', () => {
  const md = `---\nname: "Pirate theme"\ndescription: "Make everything pirate themed"\nkeywords: "pirate, ship, treasure"\n---\n\n# Pirate theme\nUse wood, rope and gold.`;
  const s = parseSkillMarkdown(md)!;
  assert.equal(s.id, 'custom-pirate-theme');
  assert.equal(s.summary, 'Make everything pirate themed');
  assert.deepEqual(s.keywords, ['pirate', 'ship', 'treasure']);
  const again = parseSkillMarkdown(skillToMarkdown(s))!;
  assert.equal(again.name, s.name);
  assert.equal(again.body, s.body);
  // Plain Markdown works too.
  assert.equal(parseSkillMarkdown('# Neon city\nLots of neon.', 'x.md')!.name, 'Neon city');
  assert.equal(parseSkillMarkdown('', 'x.md'), undefined);

  const prefs = normalizeSkillPrefs({ custom: [s, s, { name: '' }], auto: 99, always: 'nope' });
  assert.equal(prefs.custom.length, 1);
  assert.equal(prefs.auto, 5);
  assert.deepEqual(prefs.always, []);
  assert.ok(pickSkills('a pirate ship', prefs).skills.some((x) => x.id === s.id));
});

test('every JSON example in the guides builds cleanly', () => {
  const doc = buildTemplate('baseplate');
  const host: ToolHost = { doc, name: 'Test', commit: (tx: Tx) => tx.commit('test'), selection: () => [] };
  let checked = 0;
  for (const s of BUILTIN_SKILLS) {
    for (const m of s.body.matchAll(/```json\n([\s\S]*?)```/g)) {
      const item = JSON.parse(m[1]);
      if (!item || typeof item !== 'object' || !('class' in item)) continue;
      const parent = item.parent ?? (/Gui|Button|Label|Frame/.test(item.class) ? 'StarterGui' : 'Workspace');
      let target = parent;
      if (parent === 'StarterGui' && !/ScreenGui/.test(item.class)) {
        runTool(host, 'create_instances', { items: [{ class: 'ScreenGui', name: 'G', parent: 'StarterGui' }] });
        target = 'StarterGui.G';
      }
      const out = runTool(host, 'create_instances', { items: [{ ...item, parent: target }] });
      assert.ok(!out.includes('Problems'), `${s.id}: ${out}`);
      checked++;
    }
  }
  assert.ok(checked >= 2);
});

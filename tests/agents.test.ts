import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTemplate } from '../shared/templates';
import { getService, Tx } from '../shared/doc';
import { agentForClass, AGENTS, describeTool, jobsForChanges, jobSummary, PLAY_REPLY_STYLE, playContext, splitIdeas } from '../shared/agents';

test('every class has a bot', () => {
  assert.equal(agentForClass('Part'), 'builder');
  assert.equal(agentForClass('Model'), 'builder');
  assert.equal(agentForClass('ParticleEmitter'), 'artist');
  assert.equal(agentForClass('PointLight'), 'artist');
  assert.equal(agentForClass('BloomEffect'), 'artist');
  assert.equal(agentForClass('Lighting'), 'artist');
  assert.equal(agentForClass('Script'), 'scripter');
  assert.equal(agentForClass('RemoteEvent'), 'scripter');
  assert.equal(agentForClass('ScreenGui'), 'ui');
  assert.equal(agentForClass('UICorner'), 'ui');
  assert.equal(agentForClass('NotARealClass'), 'builder');
  assert.equal(new Set(AGENTS.map((a) => a.id)).size, 5);
});

test('tool calls say what the bot is doing', () => {
  const doc = buildTemplate('baseplate');
  const t = describeTool('create_instances', { items: [{ class: 'Model', name: 'Lava Tower', children: [{ class: 'Part' }, { class: 'Part' }] }] });
  assert.deepEqual(t, { agent: 'builder', text: 'Building Lava Tower', edits: true });
  const fx = describeTool('create_instances', { items: [{ class: 'ParticleEmitter' }, { class: 'Fire' }, { class: 'Part' }] });
  assert.equal(fx.agent, 'artist');
  assert.match(fx.text, /3 objects/);
  const ui = describeTool('create_instances', { items: [{ class: 'ScreenGui', name: 'Shop', children: [{ class: 'Frame', children: [{ class: 'UICorner' }] }] }] });
  assert.equal(ui.agent, 'ui');
  assert.equal(describeTool('write_script', { name: 'CoinScript' }).text, 'Writing CoinScript');
  assert.equal(describeTool('write_script', {}).agent, 'scripter');
  assert.deepEqual(describeTool('view_game', {}), { agent: 'lead', text: 'Checking how it looks', edits: false });
  assert.equal(describeTool('update_instances', { updates: [{ ref: 'Lighting', props: { ClockTime: 20 } }] }, doc).agent, 'artist');
  assert.equal(describeTool('update_instances', { updates: [{ ref: 'Workspace.Baseplate' }] }, doc).text, 'Tweaking Baseplate');
  assert.equal(describeTool('duplicate_instances', { ref: 'Workspace.Baseplate', count: 4 }, doc).text, 'Copying Baseplate ×4');
  assert.equal(describeTool('read_skill', { id: 'vfx' }, doc, () => 'Particle VFX').text, 'Reading the Particle VFX guide');
  // Junk input never throws.
  for (const name of ['create_instances', 'update_instances', 'delete_instances', 'transform_instances', 'edit_script', 'mystery']) {
    assert.ok(describeTool(name, null).text);
    assert.ok(describeTool(name, 'nonsense').text);
  }
});

test('changes become jobs at the right place', () => {
  const doc = buildTemplate('baseplate');
  const ws = getService(doc, 'Workspace')!;
  const sss = getService(doc, 'ServerScriptService')!;
  const tx = new Tx(doc, 'build');
  const model = tx.create('Model', ws.id, { name: 'Tower' });
  const a = tx.create('Part', model.id, { name: 'A', props: { Position: [10, 2, 0], Size: [4, 4, 4] } });
  tx.create('Part', model.id, { name: 'B', props: { Position: [30, 2, 0], Size: [4, 4, 4] } });
  tx.create('PointLight', a.id, { name: 'Glow' });
  tx.create('Fire', a.id, { name: 'Fire' });
  tx.create('Script', sss.id, { name: 'Game' });
  const patch = tx.commit('ai')!;
  const jobs = jobsForChanges(patch.changes, doc);
  const builder = jobs.find((j) => j.agent === 'builder')!;
  assert.equal(jobs[0].agent, 'builder', 'the biggest job goes first');
  assert.deepEqual(builder.at, [20, 2, 0]);
  assert.equal(builder.newParts.length, 2);
  assert.equal(builder.added, 3);
  const artist = jobs.find((j) => j.agent === 'artist')!;
  assert.deepEqual(artist.at, [10, 2, 0], 'effects happen at their part');
  assert.equal(artist.added, 2);
  const scripter = jobs.find((j) => j.agent === 'scripter')!;
  assert.equal(scripter.at, null, 'a server script has no place in the world');
  assert.equal(jobSummary(builder), 'Built 3 parts');
  assert.equal(jobSummary(artist), 'Added 2 effects');

  // Deleting uses where things were.
  const del = new Tx(doc, 'del');
  del.remove(model.id);
  const gone = del.commit('ai')!;
  const dj = jobsForChanges(gone.changes, doc);
  assert.equal(dj.find((j) => j.agent === 'builder')!.removed, 3);
  assert.deepEqual(dj.find((j) => j.agent === 'builder')!.at, [20, 2, 0]);
});

test('ideas at the end of a reply become buttons', () => {
  const a = splitIdeas('Built a lava obby with 12 stages!\n\nIDEAS: Add a timer | Make it night | Add coins');
  assert.equal(a.text, 'Built a lava obby with 12 stages!');
  assert.deepEqual(a.ideas, ['Add a timer', 'Make it night', 'Add coins']);
  const b = splitIdeas('Done.\n**Ideas:** Add a shop | More stages.');
  assert.deepEqual(b.ideas, ['Add a shop', 'More stages']);
  assert.equal(b.text, 'Done.');
  const none = splitIdeas('No ideas here. Just text | with a pipe in the middle\nand more');
  assert.deepEqual(none.ideas, []);
  assert.match(playContext([1.4, 2, 3.6]), /\[1, 2, 4\]/);
  assert.doesNotMatch(playContext(null), /IDEAS:/);
  assert.match(PLAY_REPLY_STYLE, /IDEAS:/);
});

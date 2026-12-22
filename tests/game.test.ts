import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTemplate, TEMPLATES } from '../shared/templates';
import { local, type Node, place, play, script, snippet } from './play';

const P = (name: string, at: number[], size = [4, 1, 4], more: Record<string, any> = {}, kids: Node[] = []): Node => ['Part', name, { Position: at, Size: size, Anchored: true, ...more }, kids];
const SPS = 'StarterPlayer.StarterPlayerScripts';
const near = (a: number, b: number, e = 0.6, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} should be about ${b}`);

test('every starter game runs without a script error, with you standing in it', () => {
  for (const tpl of TEMPLATES) {
    const t = play(buildTemplate(tpl.id)).run(3);
    assert.deepEqual(t.bad, [], tpl.id);
    assert.ok(t.hum.x.walker.grounded, `${tpl.id}: standing`);
    t.g.stop();
  }
});

test('the coin simulator: coins count, the screen shows them, and they are saved', () => {
  let saved: Record<string, unknown> = {};
  const store = { load: () => saved, save: (a: Record<string, unknown>) => void (saved = a) };
  const doc = buildTemplate('simulator');
  let t = play(doc, { store }).run(2);
  assert.equal(t.stat('Coins'), 0);
  const coin = [...t.g.workspace.below()].find((i) => i.name === 'Coin' && i.isA('BasePart')) as any;
  t.put(coin.cf.x, coin.cf.y + 1, coin.cf.z).run(0.5);
  const n = t.stat('Coins') as number;
  assert.ok(n >= 1, 'picked one up');
  t.g.stop();
  t = play(doc, { store }).run(2);
  assert.equal(t.stat('Coins'), n, 'still there next time');
  t.g.stop();
});

test('the obby: lava kills, you come back at your checkpoint', () => {
  const t = play(buildTemplate('obby')).run(2);
  const kill = [...t.g.workspace.below()].find((i) => /kill|lava/i.test(i.name) && i.isA('BasePart')) as any;
  t.put(kill.cf.x, kill.cf.y + kill.size.y / 2 + 3, kill.cf.z).run(0.5);
  assert.equal(t.hum.get('Health'), 0);
  t.run(7);
  assert.equal(t.hum.get('Health'), 100, 'back again');
  assert.deepEqual(t.bad, []);
  t.g.stop();
});

test('walking: walls stop you, steps and ramps do not, pads throw you up, loose boxes slide', () => {
  let t = play(place({ Workspace: [P('Wall', [0, 5, -10], [20, 10, 1])] })).run(1);
  assert.equal(t.walk(0, -20, 2), false);
  near(t.at[2], -8.5, 0.3, 'at the wall');
  t = play(place({ Workspace: [P('S1', [0, 0.5, -10], [6, 1, 2]), P('S2', [0, 1.5, -12], [6, 1, 2]), P('S3', [0, 2.5, -14], [6, 1, 2]), P('S4', [0, 3.5, -20], [6, 1, 10])] })).run(1);
  assert.ok(t.walk(0, -20, 4), 'up the steps');
  near(t.at[1], 7);
  t = play(place({ Workspace: [P('Ramp', [0, 2.5, -15], [6, 1, 20], { Orientation: [20, 0, 0] })] })).run(1);
  assert.ok(t.walk(0, -20, 4), 'up the ramp');
  t = play(place({ Workspace: [P('Box', [0, 2, -6], [4, 4, 4], { Anchored: false })] })).run(1);
  t.walk(0, -12, 4);
  assert.ok(t.part('Workspace.Box').cf.z < -9, 'the box moved');
});

test('climbing, sitting, clicking and swinging', () => {
  let t = play(place({ Workspace: [P('Top', [0, 19.5, -14], [8, 1, 6])], ServerScriptService: [script('T', 'local t = Instance.new("TrussPart") t.Anchored = true t.Size = Vector3.new(2,20,2) t.Position = Vector3.new(0,10,-10) t.Parent = workspace')] })).run(1);
  assert.ok(t.walk(0, -14, 5));
  near(t.at[1], 23);
  t = play(place({ Workspace: [['Seat', 'Seat', { Position: [0, 1, -8], Size: [2, 1, 2], Anchored: true }]] })).run(1);
  t.walk(0, -8, 2);
  t.run(0.3);
  assert.equal(t.hum.get('Sit'), true);
  t.key('Space').run(1);
  assert.equal(t.hum.get('Sit'), false);
  t = play(place({ Workspace: [P('Btn', [0, 3, -8], [2, 2, 2], {}, [['ClickDetector', 'ClickDetector', {}]])], ServerScriptService: [script('S', 'workspace.Btn.ClickDetector.MouseClick:Connect(function(p) print("click", p.Name) end)')] })).run(1);
  t.g.m.input.point(640, 330);
  t.g.m.input.button(1, true);
  t.g.m.input.button(1, false);
  t.run(0.1);
  assert.deepEqual(t.out, ['click Sam']);
  t = play(place({ Workspace: [P('A', [0, 20, -20], [2, 2, 2]), P('B', [5, 20, -20], [2, 2, 2], { Anchored: false })], ServerScriptService: [script('S', 'local a, b = Instance.new("Attachment", workspace.A), Instance.new("Attachment", workspace.B) local r = Instance.new("RopeConstraint") r.Length = 6 r.Attachment0 = a r.Attachment1 = b r.Parent = workspace.A')] })).run(3);
  assert.ok(t.part('Workspace.B').cf.y > 13, 'the rope holds');
});

test('the door from the guide opens with its prompt and lets you through', () => {
  const t = play(
    place({
      Workspace: [
        ['Model', 'FrontDoor', {}, [P('Door', [0, 3.5, 6], [4, 7, 0.4], {}, [['ProximityPrompt', 'ProximityPrompt', { ActionText: 'Open' }]]), P('Hinge', [-2, 3.5, 6], [0.4, 7, 0.4], { Transparency: 1, CanCollide: false }), script('S', snippet('doors-platforms'))]],
        P('W1', [-52, 5, 6], [100, 10, 1]),
        P('W2', [52, 5, 6], [100, 10, 1]),
      ],
    }),
  ).run(1);
  assert.equal(t.g.m.input.offers.length, 1);
  assert.equal(t.walk(0, 14, 2), false, 'shut');
  t.key('KeyE').run(1);
  assert.ok(t.walk(0, 14, 4), 'open');
  assert.deepEqual(t.bad, []);
});

test('a moving platform carries you with the guide’s script, and slides out from under you without it (as in Roblox)', () => {
  const moving = script('T', 'local part = workspace.MovingPlatforms.M\ntask.wait(1)\ngame:GetService("TweenService"):Create(part, TweenInfo.new(3), {Position = part.Position + Vector3.new(30, 5, 0)}):Play()');
  const spot: Node = ['Folder', 'MovingPlatforms', {}, [P('M', [0, 1, 0], [10, 1, 10])]];
  for (const own of [false, true]) {
    const t = play(place({ Workspace: [spot], ServerScriptService: [moving], ...(own && { 'StarterPlayer.StarterCharacterScripts': [local('A', snippet('doors-platforms', 2))] }) })).run(1);
    t.put(0, 4.5, 0).run(4.5);
    near(t.at[0], own ? 30 : 0, 2, own ? 'with the script' : 'alone');
  }
});

test('a tycoon’s droppers and conveyor reach the collector', () => {
  const t = play(
    place({
      Workspace: [['Folder', 'Drops', {}], ['Model', 'Dropper', {}, [P('Spout', [0, 10, -20], [1, 1, 1]), script('D', snippet('tycoon'))]], P('Conveyor', [0, 1, -10], [4, 1, 24]), P('Collector', [0, 2, 4], [6, 4, 2], { CanCollide: false })],
      ServerScriptService: [script('C', 'workspace.Conveyor.AssemblyLinearVelocity = Vector3.new(0, 0, 8)\nworkspace.Collector.Touched:Connect(function(p) if p:GetAttribute("Value") then print("got", p:GetAttribute("Value")) p:Destroy() end end)')],
    }),
  ).run(12);
  assert.ok(t.out.length >= 3 && t.out.every((x) => x === 'got 5'), t.out.join());
});

const GUIDE = snippet('characters-npcs');
const MARK = (x: number, z: number) => P('NPCSpawn', [x, 0.5, z], [1, 1, 1], { Transparency: 1, CanCollide: false });

test('enemies find their way round a wall and hurt you; you can hit them back', () => {
  let t = play(place({ Workspace: [MARK(40, 0), P('Wall', [20, 5, 0], [2, 10, 30])], ServerScriptService: [script('N', `${GUIDE}\n${snippet('npc-ai')}\nrun(npc)`)] })).run(8);
  assert.ok((t.hum.get('Health') as number) < 80, 'it reached you');
  assert.deepEqual(t.bad, []);
  t = play(
    place({
      Workspace: [MARK(0, -5)],
      ReplicatedStorage: [['Folder', 'Remotes', {}, [['RemoteEvent', 'Attack'], ['RemoteEvent', 'Effects']]]],
      ServerScriptService: [script('N', GUIDE), script('C', 'local Remotes = game.ReplicatedStorage.Remotes\n' + snippet('combat-system'))],
      [SPS]: [local('A', 'local R = game.ReplicatedStorage.Remotes\nR.Effects.OnClientEvent:Connect(function(k) print(k) end)\ntask.wait(1.5)\nR.Attack:FireServer()\nR.Attack:FireServer()')],
    }),
  ).run(1.2);
  t.put(0, 3, 0).run(1.5);
  assert.equal(t.find('Workspace.Guide').childOf('Humanoid')!.get('Health'), 85, 'one hit: the second was too soon');
  assert.deepEqual(t.out, ['Hit']);
});

test('tools: take one out, use it, put it back', () => {
  const t = play(place({ StarterPack: [['Tool', 'Sword', {}, [['Part', 'Handle', { Size: [0.4, 0.4, 4], Anchored: false }], ['RemoteEvent', 'Use'], local('C', snippet('tools-weapons')), script('S', snippet('tools-weapons', 2).replace('-- do the real effect: damage, heal, mine, etc.', 'print("swing by", player.Name)'))]]] })).run(1);
  assert.deepEqual(t.g.m.input.tools().map((x) => x.name), ['Sword']);
  t.key('Digit1').run(0.2);
  const h = t.char.child('Sword')!.child('Handle') as any;
  assert.ok(h.cf.pos.sub(t.root.cf.pos).mag < 4, 'in your hand');
  t.g.m.input.button(1, true);
  t.g.m.input.button(1, false);
  t.run(0.5).walk(10, 0);
  assert.ok(h.cf.pos.sub(t.root.cf.pos).mag < 4, 'comes along');
  t.key('Digit1').run(0.2);
  assert.equal(t.char.child('Sword'), undefined);
  assert.deepEqual(t.out, ['swing by Sam']);
});

test('menus: buttons grow under the pointer, clicks count, text and sizes come out right', () => {
  const t = play(
    place({
      StarterGui: [
        ['ScreenGui', 'Menu', {}, [
          ['Frame', 'Panel', { Size: [0, 300, 0, 200] }, [['TextButton', 'Buy', { Size: [0.5, 0, 0, 40] }]]],
          local('J', snippet('ui-animation')),
          local('K', `local TweenService = game:GetService("TweenService")\n${snippet('ui-animation', 2)}\nscript.Parent.Panel.Buy.Activated:Connect(function() countTo(script.Parent.Panel.Buy, 0, 250, 0.5) end)`),
        ]],
        ['ScreenGui', 'HUD', {}, [['Frame', 'Health', { Size: [0, 200, 0, 20] }, [['Frame', 'Fill', { Size: [1, 0, 1, 0] }], ['TextLabel', 'Label', { Size: [1, 0, 1, 0] }]]], local('H', snippet('hud-elements'))]],
      ],
    }),
  ).run(1);
  const b = t.find('Players.Sam.PlayerGui.Menu.Panel.Buy');
  assert.equal(String(b.get('AbsoluteSize')), '150, 40');
  t.g.m.input.gui(b, 'enter', 5, 5);
  t.run(0.5);
  assert.equal(String(b.get('AbsoluteSize')), '159, 42.4');
  t.click(b).run(1);
  assert.equal(b.get('Text'), '250');
  t.do('game.Players.Sam.Character.Humanoid:TakeDamage(40)').run(0.5);
  assert.match(String(t.find('Players.Sam.PlayerGui.HUD.Health.Fill').get('Size')), /^\{0\.6/);
  assert.deepEqual(t.bad, []);
});

test('the shop, data and quest modules from the guides work together and save', () => {
  let saved: Record<string, unknown> = {};
  const store = { load: () => saved, save: (a: Record<string, unknown>) => void (saved = a) };
  const d = place({
    ReplicatedStorage: [
      ['Folder', 'Shared', {}, [['ModuleScript', 'Items', { Source: 'return { sword = { price = 50 } }' }], ['ModuleScript', 'Quests', { Source: snippet('quests-progression') }]]],
      ['Folder', 'Remotes', {}, [['RemoteFunction', 'BuyItem']]],
    ],
    ServerScriptService: [
      ['Folder', 'Services', {}, [['ModuleScript', 'ShopService', { Source: snippet('luau-architecture') }], ['ModuleScript', 'DataService', { Source: snippet('data-saving') }]]],
      script('Main', 'local S = script.Parent.Services\nlocal D = require(S.DataService) D.start()\nrequire(S.ShopService).start()\ngame.Players.PlayerAdded:Connect(function(p) repeat task.wait() until D.get(p) print("coins", D.get(p).Coins, D.get(p).Owned.sword) D.get(p).Coins += 75 end)'),
    ],
    [SPS]: [local('B', 'local r = game.ReplicatedStorage.Remotes.BuyItem\ntask.wait(1)\nprint(r:InvokeServer("sword"))\nprint(r:InvokeServer("sword"))\nprint(#require(game.ReplicatedStorage.Shared.Quests))')],
  });
  let t = play(d, { store }).run(2);
  assert.deepEqual(t.out, ['coins 0 nil', 'true', 'false Not enough coins', '3']);
  assert.deepEqual(t.bad, []);
  t.g.stop();
  t = play(d, { store }).run(1);
  assert.deepEqual(t.out, ['coins 25 true']);
  t.g.stop();
});

test('running, game time and test purchases', () => {
  let t = play(place({ [SPS]: [local('M', snippet('movement-abilities'))] })).run(1);
  t.g.m.input.key('ShiftLeft', true);
  t.g.m.input.key('KeyW', true);
  const z = t.at[2];
  t.run(1);
  const z1 = t.at[2];
  t.g.m.input.key('ShiftLeft', false);
  t.run(1);
  assert.ok(z - z1 > 22 && z1 - t.at[2] < 18, 'faster with Shift');
  t = play(place({ ServerScriptService: [script('L', snippet('lighting-atmosphere'))] })).run(10);
  near(t.g.service('Lighting').get('ClockTime') as number, 14.85, 0.1);
  t = play(place({ ServerScriptService: [script('M', `local MarketplaceService = game:GetService("MarketplaceService")\n${snippet('monetization', 2)}\nhandlers[77] = function(p) print("coins for", p.Name) end\ngame.Players.PlayerAdded:Connect(function(p) MarketplaceService:PromptProductPurchase(p, 77) end)`)] })).run(1);
  assert.deepEqual(t.out, ['coins for Sam']);
});

test('small things real scripts lean on: game.Debris, welds that start on, signs and lists that size themselves', () => {
  const sign: Node = ['SurfaceGui', 'Sign', { PixelsPerStud: 40 }, [['TextLabel', 'T', { Text: 'Hi', Size: [1, 0, 1, 0] }]]];
  const t = play(place({
    Workspace: [P('Board', [0, 5, -12], [8, 4, 1], {}, [sign]), P('Base', [20, 1, 0]), P('Loose', [20, 3, 0], [1, 1, 1], { Anchored: false })],
    StarterGui: [['ScreenGui', 'Shop', {}, [['ScrollingFrame', 'List', { AutomaticCanvasSize: 'Y', Size: [0, 200, 0, 100], CanvasSize: [0, 0, 0, 0] }, [['UIListLayout', 'L', {}], ...[1, 2, 3, 4].map((n): Node => ['Frame', 'F' + n, { Size: [1, 0, 0, 60] }])]]]]],
    ServerScriptService: [script('S', `
local p = Instance.new("Part") p.Name = "Gone" p.Anchored = true p.Parent = workspace
game.Debris:AddItem(p, 0.5)
local w = Instance.new("WeldConstraint") w.Part0 = workspace.Base w.Part1 = workspace.Loose w.Parent = workspace.Base
print(w.Enabled, workspace.Board.Sign.SizingMode.Name, game.TweenService.ClassName)
print(pcall(function() return game.NotAThing end))`)],
  })).run(1.5);
  assert.deepEqual(t.out, ['true PixelsPerStud TweenService', 'false ServerScriptService.S:6: NotAThing is not a valid member of DataModel "Game"']);
  assert.equal(t.g.workspace.child('Gone'), undefined);
  near(t.part('Workspace.Loose').cf.y, 3, 0.05, 'the welded part stays up:');
  const list = t.g.m.local.child('PlayerGui')!.child('Shop')!.child('List')!;
  near((list.get('AbsoluteCanvasSize') as { y: number }).y, 264, 1, 'the list is as tall as what is in it (4 rows, 3 gaps of 8):');
});

test('a script that breaks says which script and line, and the rest of the game goes on', () => {
  const t = play(place({ ServerScriptService: [script('Broken', 'local x = workspace.Nothing\nprint(x)'), script('Typo', 'local a = = 1'), script('Fine', 'task.wait(0.5) print("still here")')] })).run(1);
  assert.deepEqual(t.out, ['still here']);
  const e = t.log.filter((l) => l.kind === 'error');
  assert.deepEqual(e.map((l) => [l.scriptName, l.line]).sort(), [['Broken', 1], ['Typo', 1]]);
  assert.ok(e.every((l) => l.script), 'and which one it was in your game');
});

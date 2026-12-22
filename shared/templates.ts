// Starter places for "New game".

import { ensureServices } from './rbxlx';
import { emptyDoc, getService, Tx } from './doc';
import type { Doc, PropValue } from './types';

const rgb = (r: number, g: number, b: number) => [r / 255, g / 255, b / 255];

export const TEMPLATES: { id: string; name: string; desc: string }[] = [
  { id: 'baseplate', name: 'Baseplate', desc: 'A big flat baseplate and a spawn. The classic start.' },
  { id: 'obby', name: 'Obby Starter', desc: 'Platforms, kill bricks, checkpoints and a working stage leaderboard.' },
  { id: 'simulator', name: 'Simulator Starter', desc: 'Clickable coins, leaderstats with saving, and a shop-ready UI.' },
  { id: 'empty', name: 'Empty', desc: 'Just the services. Build everything yourself (or ask Claude).' },
];

function base(tx: Tx, withBaseplate: boolean) {
  const doc = tx.doc;
  ensureServices(doc, (cls, parent) => tx.create(cls, parent, { name: cls }));
  const ws = getService(doc, 'Workspace')!;
  const lighting = getService(doc, 'Lighting')!;
  tx.create('Camera', ws.id, { name: 'Camera', props: { Position: [0, 22, 38], Orientation: [-25, 0, 0] } });
  tx.create('Sky', lighting.id, { name: 'Sky' });
  tx.create('Atmosphere', lighting.id, { name: 'Atmosphere', props: { Density: 0.25, Offset: 0.2 } });
  if (withBaseplate) {
    const bp = tx.create('Part', ws.id, {
      name: 'Baseplate',
      props: { Size: [512, 16, 512], Position: [0, -8, 0], Color: rgb(91, 93, 105), Locked: true, Anchored: true },
    });
    tx.create('Texture', bp.id, {
      name: 'Texture',
      props: { Texture: 'rbxassetid://6372755229', Face: 'Top', StudsPerTileU: 8, StudsPerTileV: 8, Transparency: 0.8, Color3: [0, 0, 0] },
    });
  }
  return { ws, lighting };
}

function spawn(tx: Tx, parent: string, pos: number[]) {
  return tx.create('SpawnLocation', parent, {
    name: 'SpawnLocation',
    props: { Size: [12, 1, 12], Position: pos, Color: rgb(163, 162, 165), Anchored: true, Duration: 0 },
  });
}

function part(tx: Tx, parent: string, name: string, props: Record<string, PropValue>) {
  return tx.create('Part', parent, { name, props: { Anchored: true, ...props } });
}

export function buildTemplate(id: string): Doc {
  const doc = emptyDoc();
  const tx = new Tx(doc, 'Template');

  if (id === 'empty') {
    const { ws } = base(tx, false);
    spawn(tx, ws.id, [0, 0.5, 0]);
    return doc;
  }

  if (id === 'obby') {
    const { ws } = base(tx, false);
    const sss = getService(doc, 'ServerScriptService')!;
    const map = tx.create('Folder', ws.id, { name: 'Obby' });
    part(tx, map.id, 'StartPlatform', { Size: [24, 2, 24], Position: [0, -1, 0], Color: rgb(75, 151, 75), Material: 'Grass' });
    spawn(tx, map.id, [0, 0.5, 0]);
    const stages = tx.create('Folder', map.id, { name: 'Checkpoints' });
    const kill = tx.create('Folder', map.id, { name: 'KillBricks' });
    const colors = [rgb(0, 162, 255), rgb(255, 176, 0), rgb(170, 85, 255), rgb(255, 89, 89), rgb(0, 200, 140)];
    let z = -20;
    let y = 0;
    for (let k = 0; k < 14; k++) {
      y += k % 3 === 2 ? 0 : 1.5;
      const x = Math.round(Math.sin(k * 0.9) * 80) / 10;
      part(tx, map.id, `Jump${k + 1}`, { Size: [6, 1, 6], Position: [x, y, z], Color: colors[k % colors.length], Material: 'SmoothPlastic' });
      if (k % 4 === 3) {
        part(tx, kill.id, 'KillBrick', { Size: [6, 1, 4], Position: [x, y - 0.2, z - 7], Color: rgb(255, 0, 0), Material: 'Neon' });
        z -= 14;
      } else z -= 10;
      if (k % 5 === 4) {
        const cp = tx.create('SpawnLocation', stages.id, {
          name: `Stage${Math.floor(k / 5) + 1}`,
          // Not a place to start from: the Checkpoints script moves you there.
          props: { Size: [8, 1, 8], Position: [x, y + 1, z], Color: rgb(255, 255, 255), Material: 'Neon', Transparency: 0.2, Anchored: true, Duration: 0, Enabled: false },
        });
        z -= 10;
        void cp;
      }
    }
    part(tx, map.id, 'FinishPlatform', { Size: [20, 2, 20], Position: [0, y, z - 8], Color: rgb(255, 215, 0), Material: 'Neon' });
    tx.create('Script', sss.id, {
      name: 'KillBricks',
      props: {
        Source: `-- Any part inside Workspace.Obby.KillBricks kills players who touch it.
local killFolder = workspace:WaitForChild("Obby"):WaitForChild("KillBricks")

local function hook(part)
\tif not part:IsA("BasePart") then return end
\tpart.Touched:Connect(function(hit)
\t\tlocal humanoid = hit.Parent and hit.Parent:FindFirstChildOfClass("Humanoid")
\t\tif humanoid and humanoid.Health > 0 then
\t\t\thumanoid.Health = 0
\t\tend
\tend)
end

for _, part in killFolder:GetChildren() do
\thook(part)
end
killFolder.ChildAdded:Connect(hook)
`,
      },
    });
    tx.create('Script', sss.id, {
      name: 'Checkpoints',
      props: {
        Source: `-- Touching a checkpoint saves your stage; you respawn at the last one you reached.
local Players = game:GetService("Players")
local checkpoints = workspace:WaitForChild("Obby"):WaitForChild("Checkpoints")

Players.PlayerAdded:Connect(function(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal stage = Instance.new("IntValue")
\tstage.Name = "Stage"
\tstage.Value = 0
\tstage.Parent = leaderstats

\tplayer.CharacterAdded:Connect(function(character)
\t\tif stage.Value == 0 then return end
\t\tlocal cp = checkpoints:FindFirstChild("Stage" .. stage.Value)
\t\tif cp then
\t\t\tlocal root = character:WaitForChild("HumanoidRootPart")
\t\t\ttask.defer(function()
\t\t\t\troot.CFrame = cp.CFrame + Vector3.new(0, 4, 0)
\t\t\tend)
\t\tend
\tend)
end)

for _, cp in checkpoints:GetChildren() do
\tlocal number = tonumber(string.match(cp.Name, "%d+"))
\tif cp:IsA("BasePart") and number then
\t\tcp.Touched:Connect(function(hit)
\t\t\tlocal player = Players:GetPlayerFromCharacter(hit.Parent)
\t\t\tif not player then return end
\t\t\tlocal stage = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Stage")
\t\t\tif stage and number > stage.Value then
\t\t\t\tstage.Value = number
\t\t\tend
\t\tend)
\tend
end
`,
      },
    });
    return doc;
  }

  if (id === 'simulator') {
    const { ws } = base(tx, true);
    const sss = getService(doc, 'ServerScriptService')!;
    const rs = getService(doc, 'ReplicatedStorage')!;
    const sg = getService(doc, 'StarterGui')!;
    spawn(tx, ws.id, [0, 0.5, 0]);
    const coins = tx.create('Folder', ws.id, { name: 'Coins' });
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      part(tx, coins.id, 'Coin', {
        Shape: 'Cylinder', Size: [0.6, 3, 3], Position: [Math.cos(a) * 22, 2, Math.sin(a) * 22],
        Orientation: [0, (a * 180) / Math.PI, 0], Color: rgb(255, 200, 0), Material: 'Neon', CanCollide: false,
      });
    }
    tx.create('RemoteEvent', rs.id, { name: 'CoinCollected' });
    tx.create('Script', sss.id, {
      name: 'Leaderstats',
      props: {
        Source: `-- Creates leaderstats and saves Coins with DataStoreService.
-- (Enable "Studio Access to API Services" in Game Settings to test saving in Studio.)
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData_v1")

local function load(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal coins = Instance.new("IntValue")
\tcoins.Name = "Coins"
\tcoins.Parent = leaderstats

\tlocal ok, data = pcall(function()
\t\treturn store:GetAsync("u_" .. player.UserId)
\tend)
\tif ok and type(data) == "table" then
\t\tcoins.Value = data.Coins or 0
\tend
end

local function save(player)
\tlocal coins = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Coins")
\tif not coins then return end
\tpcall(function()
\t\tstore:SetAsync("u_" .. player.UserId, { Coins = coins.Value })
\tend)
end

Players.PlayerAdded:Connect(load)
Players.PlayerRemoving:Connect(save)
game:BindToClose(function()
\tfor _, player in Players:GetPlayers() do
\t\tsave(player)
\tend
end)
`,
      },
    });
    tx.create('Script', sss.id, {
      name: 'Coins',
      props: {
        Source: `-- Coins spin, give +1 when touched, then respawn after a few seconds.
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local collected = ReplicatedStorage:WaitForChild("CoinCollected")
local coins = workspace:WaitForChild("Coins")
local RESPAWN = 5

local function setup(coin)
\tif not coin:IsA("BasePart") then return end
\tlocal busy = false
\tcoin.Touched:Connect(function(hit)
\t\tif busy then return end
\t\tlocal player = Players:GetPlayerFromCharacter(hit.Parent)
\t\tif not player then return end
\t\tbusy = true
\t\tlocal stat = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Coins")
\t\tif stat then stat.Value += 1 end
\t\tcollected:FireClient(player, coin.Position)
\t\tcoin.Transparency = 1
\t\ttask.wait(RESPAWN)
\t\tcoin.Transparency = 0
\t\tbusy = false
\tend)
end

for _, coin in coins:GetChildren() do setup(coin) end

RunService.Heartbeat:Connect(function(dt)
\tfor _, coin in coins:GetChildren() do
\t\tif coin:IsA("BasePart") then
\t\t\tcoin.CFrame = coin.CFrame * CFrame.Angles(0, dt * 2, 0)
\t\tend
\tend
end)
`,
      },
    });
    const gui = tx.create('ScreenGui', sg.id, { name: 'HUD' });
    const panel = tx.create('Frame', gui.id, {
      name: 'CoinPanel',
      props: { Position: [0, 16, 0, 16], Size: [0, 200, 0, 56], BackgroundColor3: rgb(30, 30, 40), BackgroundTransparency: 0.15 },
    });
    tx.create('UICorner', panel.id, { props: { CornerRadius: [0, 12] } });
    tx.create('UIStroke', panel.id, { props: { Color: rgb(255, 200, 0), Thickness: 2 } });
    tx.create('TextLabel', panel.id, {
      name: 'CoinText',
      props: {
        Size: [1, 0, 1, 0], BackgroundTransparency: 1, Text: '🪙 0', TextColor3: rgb(255, 220, 80),
        TextScaled: true, Font: 'FredokaOne',
      },
    });
    tx.create('LocalScript', gui.id, {
      name: 'CoinDisplay',
      props: {
        Source: `local Players = game:GetService("Players")
local player = Players.LocalPlayer
local label = script.Parent:WaitForChild("CoinPanel"):WaitForChild("CoinText")

local coins = player:WaitForChild("leaderstats"):WaitForChild("Coins")
local function refresh()
\tlabel.Text = "🪙 " .. coins.Value
end
coins.Changed:Connect(refresh)
refresh()
`,
      },
    });
    return doc;
  }

  // baseplate (default)
  const { ws } = base(tx, true);
  spawn(tx, ws.id, [0, 0.5, 0]);
  return doc;
}

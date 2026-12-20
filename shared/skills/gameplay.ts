import type { Skill } from './index';

export const GAMEPLAY_SKILLS: Skill[] = [
  {
    id: 'obby-design',
    name: 'Obby design',
    cat: 'gameplay',
    summary: 'Obstacle courses that are fun: stage pacing, jump distances, checkpoints that save, kill bricks, moving/spinning hazards, stage counter, skip stage.',
    keywords: ['obby', 'obbies', 'obstacle', 'obstacle course', 'parkour', 'checkpoint', 'checkpoints', 'kill brick', 'killbrick', 'lava', 'stages', 'stage', 'tower', 'jump', 'jumps', 'difficulty chart', 'escape'],
    body: `
## Jump math (default character: WalkSpeed 16, JumpPower 50 / JumpHeight 7.2)
- Comfortable gap: 6–8 studs edge-to-edge on the same height. Hard: 10–11. Max ≈ 12–13.
- Max climb: ~6.5 studs up. Use ≤ 4 for normal steps.
- Platform sizes: easy 6×1×6, medium 4×1×4, hard 2×1×2, "truss" 1-wide beams.
- Leave 20+ studs of vertical space above jumps so heads don't hit ceilings.

## Pacing
Each stage teaches one idea, then tests it: intro (safe) → practice → twist. Alternate hard and easy stages, put a checkpoint every stage, and raise difficulty slowly. 10–30 stages; color-code sections (stage 1–10 green, 11–20 blue, …).

## Structure
Workspace.Obby.Stages.Stage1..N (Models). Each stage has a Checkpoint part (SpawnLocation is easiest: Neutral true… or plain parts with a script), its obstacles, and a label. Number the checkpoints by name or an attribute.

## Checkpoints + saving (server Script)
~~~lua
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("ObbyStage_v1")
local checkpoints = workspace:WaitForChild("Obby"):WaitForChild("Checkpoints") -- parts named "1", "2", ...

Players.PlayerAdded:Connect(function(player)
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	local stage = Instance.new("IntValue")
	stage.Name = "Stage"
	stage.Value = 1
	stage.Parent = stats
	stats.Parent = player
	local ok, saved = pcall(function() return store:GetAsync(player.UserId) end)
	if ok and typeof(saved) == "number" then stage.Value = saved end
	player.CharacterAdded:Connect(function(character)
		local cp = checkpoints:FindFirstChild(tostring(stage.Value))
		if cp then
			task.wait() -- let the character finish spawning
			character:PivotTo(cp.CFrame + Vector3.new(0, 4, 0))
		end
	end)
end)

for _, cp in checkpoints:GetChildren() do
	cp.Touched:Connect(function(hit)
		local player = Players:GetPlayerFromCharacter(hit.Parent)
		local n = tonumber(cp.Name)
		if player and n and player.leaderstats.Stage.Value == n - 1 then
			player.leaderstats.Stage.Value = n
		end
	end)
end

local function save(player)
	local stats = player:FindFirstChild("leaderstats")
	if stats then pcall(function() store:SetAsync(player.UserId, stats.Stage.Value) end) end
end
Players.PlayerRemoving:Connect(save)
game:BindToClose(function() for _, p in Players:GetPlayers() do save(p) end end)
~~~
(For bigger games use the data-saving skill's profile pattern.)

## Hazards
- Kill bricks: Neon red/orange (CrackedLava for lava), \`humanoid.Health = 0\` on Touched. Put them in a folder and connect them all in one script.
- Movers, spinners, disappearing platforms, conveyors (AssemblyLinearVelocity on an anchored part), bounce pads (set the root's velocity up), wind zones — see tween-animations / procedural-animation.
- Fair hazards: always visible, with clear color language (red = death, green = safe, yellow = moving).

## Polish
Stage counter UI "Stage 12 / 30", a progress bar, confetti + sound on new checkpoint, "Skip stage" (developer product, see monetization), a finish room with a badge (leaderboards-badges) and a winners' pad.
`,
  },
  {
    id: 'simulator-loop',
    name: 'Simulator game loop',
    cat: 'gameplay',
    summary: 'Collect → sell → upgrade → rebirth loops with zones, multipliers, backpacks, number scaling and offline-friendly saving.',
    keywords: ['simulator', 'sim', 'clicker', 'collect', 'collecting', 'sell', 'backpack', 'capacity', 'upgrade', 'upgrades', 'rebirth', 'rebirths', 'multiplier', 'zones', 'area', 'grind', 'mining', 'farming', 'idle'],
    body: `
## The loop
1. **Collect** (click / swing tool / walk over things) → fills the backpack (capacity limit).
2. **Sell** at a sell pad → currency.
3. **Upgrade** (more per click, bigger backpack, speed) → collect faster.
4. **New zones** gated by currency or rebirths (a barrier part that unlocks) → better collectibles.
5. **Rebirth**: reset currency/upgrades for a permanent multiplier.
Every 30–60 s the player should unlock or buy something.

## Numbers
- Costs grow geometrically: \`cost = base * growth^level\` (growth 1.15–1.5). Rewards grow slower than costs.
- Zone n value ≈ 5–10× zone n−1. Rebirth k needs ≈ 2–3× the previous and gives +25–50% multiplier.
- Store big numbers as numbers (doubles go to 1e308) and display with abbreviations (simulator-ui).

## Server-authoritative structure
- ModuleScript \`Config\` (ReplicatedStorage): zones, upgrades, rebirth costs — shared by UI and server.
- Server Script owns PlayerData (see data-saving): Coins, Gems, Backpack, Capacity, Upgrades, Rebirths.
- Remotes: \`Collect\` (rate-limited, distance-checked to the collectible), \`Sell\` (only when standing in the sell zone — check on the server), \`BuyUpgrade(id)\`, \`Rebirth()\`.
- Never let the client say how much it collected; the server computes rewards from config × multipliers.

## Collectibles
Spawned by the server in zone folders, respawn after N seconds, with a click/touch to collect. Show a "+12" pop and a sparkle (hit-effects). Use CollectionService tags or a folder per zone.

## Feel
Satisfying sounds, coin flying to the counter, backpack-full warning with an arrow to the sell pad, auto-sell gamepass, "2x coins" boost timers, a daily reward chest, and leaderboards by rebirths.
`,
  },
  {
    id: 'tycoon',
    name: 'Tycoon',
    cat: 'gameplay',
    summary: 'Tycoon plots: claim door, droppers and conveyors to a collector, buy buttons that build the base piece by piece, cash collection and saving.',
    keywords: ['tycoon', 'dropper', 'droppers', 'conveyor', 'collector', 'buy button', 'plot', 'plots', 'factory', 'base building', 'cash', 'restaurant tycoon'],
    body: `
## Map
Workspace.Tycoons.Tycoon1..N (one per player, 4–8 plots). Each tycoon model:
- \`ClaimDoor\` (Neon, shows "Touch to claim") — first player to touch owns it (attribute Owner = UserId).
- \`Purchased\` folder (empty at start) and \`Items\` folder in ServerStorage holding all buildable pieces with the same names.
- \`Buttons\` folder: each button part has attributes Item (name), Price, Requires (name of a prior item or ""), shown only when Requires is owned.
- \`Droppers\` drop parts onto a \`Conveyor\` that pushes them to a \`Collector\`.

## Buttons (server)
On Touched by the owner: if Coins ≥ Price → subtract, move/clone the Item from ServerStorage into Purchased, hide the button, show buttons whose Requires is this item, save the purchase list. Button label: BillboardGui with name and price; red when not affordable.

## Droppers & conveyor
~~~lua
-- inside each Dropper model (server Script)
local dropper = script.Parent
local value = dropper:GetAttribute("Value") or 5
while true do
	task.wait(dropper:GetAttribute("Interval") or 2)
	local ore = Instance.new("Part")
	ore.Size = Vector3.new(1, 1, 1)
	ore.Material = Enum.Material.Neon
	ore.Color = Color3.fromRGB(255, 205, 60)
	ore.CFrame = dropper.Spout.CFrame - Vector3.new(0, 1, 0)
	ore:SetAttribute("Value", value)
	ore.Parent = workspace.Drops
	game:GetService("Debris"):AddItem(ore, 20)
end
~~~
Conveyor: anchored part with \`AssemblyLinearVelocity = part.CFrame.LookVector * 8\` (set in a script; arrows texture). Collector: on Touched by a drop → add its Value to the tycoon's cash pile, destroy the drop.

## Cash flow
Collected money piles up in the tycoon ("$1,250" on a giver pad); the owner steps on the pad to bank it into leaderstats. Upgraders on the conveyor multiply a drop's Value once (mark with an attribute).

## Saving & leaving
Save owned item names + coins. On rejoin, rebuild by moving saved items into Purchased. On leave: reset the plot (clear Purchased, show the first button, Owner = 0).

## Feel
Buildings appear with a pop (tween Size/Transparency from small), dust puff + "cha-ching" sound. Rebirth resets the tycoon for a multiplier. Gamepasses: 2x cash, auto-collect (monetization).
`,
  },
  {
    id: 'combat-system',
    name: 'Combat (melee & ranged)',
    cat: 'gameplay',
    summary: 'Server-validated combat: melee hitboxes, raycast guns, cooldowns, damage, knockback, blocking, stun, and hit feedback.',
    keywords: ['combat', 'fight', 'fighting', 'pvp', 'pve', 'sword', 'swords', 'melee', 'punch', 'gun', 'guns', 'shoot', 'shooting', 'shooter', 'fps', 'weapon', 'weapons', 'damage', 'hitbox', 'knockback', 'block', 'parry', 'combo', 'battlegrounds', 'abilities', 'ability', 'skill moves'],
    body: `
## Golden rule
The client plays animations/effects and asks; the server decides hits and damage. Every remote is validated: cooldown per player, distance, line of sight, is-alive, team.

## Melee (server)
Client: on click → play the swing animation locally, \`Remotes.Attack:FireServer()\`.
Server:
~~~lua
local Players = game:GetService("Players")
local lastAttack = {}
local COOLDOWN, DAMAGE, RANGE = 0.45, 15, 6

Remotes.Attack.OnServerEvent:Connect(function(player)
	local now = os.clock()
	if (lastAttack[player] or 0) + COOLDOWN > now then return end
	lastAttack[player] = now
	local char = player.Character
	local root = char and char:FindFirstChild("HumanoidRootPart")
	local hum = char and char:FindFirstChildOfClass("Humanoid")
	if not root or not hum or hum.Health <= 0 then return end

	local boxCFrame = root.CFrame * CFrame.new(0, 0, -RANGE / 2)
	local params = OverlapParams.new()
	params.FilterDescendantsInstances = { char }
	params.FilterType = Enum.RaycastFilterType.Exclude
	local hitHumanoids = {}
	for _, part in workspace:GetPartBoundsInBox(boxCFrame, Vector3.new(5, 5, RANGE), params) do
		local h = part.Parent and part.Parent:FindFirstChildOfClass("Humanoid")
		if h and h.Health > 0 and not hitHumanoids[h] then
			hitHumanoids[h] = true
			h:TakeDamage(DAMAGE)
			local targetRoot = h.Parent:FindFirstChild("HumanoidRootPart")
			if targetRoot then
				targetRoot.AssemblyLinearVelocity = root.CFrame.LookVector * 40 + Vector3.new(0, 15, 0)
			end
			Remotes.Effects:FireAllClients("Hit", part.Position)
		end
	end
end)
Players.PlayerRemoving:Connect(function(p) lastAttack[p] = nil end)
~~~
Delay the hit query ~0.15 s to match the animation's swing moment. Combos: track a combo index per player that resets after 1 s; the last hit knocks back harder.

## Ranged (raycast)
Client sends the aim direction (or target position); server raycasts from the character's head/gun muzzle (NOT from a client-given origin), max range 300, checks ammo and fire rate, applies damage, and tells clients to draw a tracer (Beam or a stretched Neon part for 0.05 s) and impact (hit-effects). Projectiles that travel slowly: simulate on the server with stepped raycasts, render on clients.

## Defense & status
Block: a held state (attribute Blocking=true set via remote, server checks it) that reduces damage 70% from the front (dot product of facing vs. attacker direction). Stun: set an attribute and WalkSpeed 4 for 0.5 s. I-frames after dodge.

## Feedback
Hit flash, damage numbers, sound, short camera shake for the attacker and target, hit-stop (hit-effects). Health bars over enemies (hud-elements). Ragdoll on death is optional (needs BallSocketConstraints built at runtime).

## Abilities
Data in a module: { name, cooldown, damage, range, animation, vfx }. One server handler validates any ability by name; UI shows cooldown overlays; key binds via ContextActionService (mobile-responsive).
`,
  },
  {
    id: 'round-system',
    name: 'Rounds, lobbies & teams',
    cat: 'gameplay',
    summary: 'Intermission → map vote → teleport → round timer → win check → rewards, with teams, spectating and late joiners.',
    keywords: ['round', 'rounds', 'round system', 'lobby', 'intermission', 'match', 'matches', 'teams', 'team', 'minigame', 'minigames', 'map vote', 'voting', 'last man standing', 'survive', 'game mode', 'murder', 'hide and seek', 'tag game'],
    body: `
## State machine (one server Script)
States: Waiting (need ≥ 2 players) → Intermission (20 s) → Vote (10 s, optional) → Playing (120 s) → Results (6 s) → back to Intermission. Publish the state for UI in ReplicatedStorage attributes: \`State\`, \`StatusText\`, \`EndsAt\` (server time).

~~~lua
local Players = game:GetService("Players")
local RS = game:GetService("ReplicatedStorage")
local function setStatus(state, text, seconds)
	RS:SetAttribute("State", state)
	RS:SetAttribute("StatusText", text)
	RS:SetAttribute("EndsAt", workspace:GetServerTimeNow() + (seconds or 0))
end

while true do
	while #Players:GetPlayers() < 2 do
		setStatus("Waiting", "Waiting for players...")
		task.wait(1)
	end
	setStatus("Intermission", "Intermission", 20)
	task.wait(20)

	local alive = {}
	for _, p in Players:GetPlayers() do
		if p.Character then alive[p] = true end
	end
	-- teleport alive players to the map spawns, give tools, etc.
	setStatus("Playing", "Survive!", 120)
	local endsAt = os.clock() + 120
	while os.clock() < endsAt do
		local count = 0
		for p in alive do
			local hum = p.Character and p.Character:FindFirstChildOfClass("Humanoid")
			if p.Parent and hum and hum.Health > 0 then count += 1 else alive[p] = nil end
		end
		if count <= 1 then break end
		task.wait(0.5)
	end
	-- reward survivors in alive, clean up the map
	setStatus("Results", "Round over!", 6)
	task.wait(6)
end
~~~

## Maps
Store maps in ServerStorage.Maps; clone the chosen one into Workspace.CurrentMap at round start and Destroy it after. Each map has a Spawns folder. Vote: 3 random maps shown on pads or UI, count votes via a validated remote.

## Teams
Create Teams (Teams service) in Studio or via script; set \`player.Team\` and \`player.Neutral = false\`. Balance teams by count when the round starts. Team-colored SpawnLocations in the lobby/map.

## Late joiners & leavers
Players who join mid-round wait in the lobby (spectate). Remove leavers from the alive list (\`p.Parent == nil\`). End early when a side is empty.

## UI
Top-center status bar reading the attributes (StatusText + countdown from EndsAt), alive counter, results screen with winners and rewards (notifications-dialog).
`,
  },
  {
    id: 'npc-ai',
    name: 'NPCs & enemy AI',
    cat: 'gameplay',
    summary: 'Enemy and NPC behavior: patrol, chase with PathfindingService, attack, flee, waves and spawners, plus friendly shopkeepers and followers.',
    keywords: ['npc', 'npcs', 'enemy', 'enemies', 'monster', 'monsters', 'zombie', 'zombies', 'boss', 'mob', 'mobs', 'ai', 'pathfinding', 'chase', 'patrol', 'wave', 'waves', 'spawner', 'tower defense', 'guard', 'shopkeeper'],
    body: `
NPC bodies: build one with the characters-npcs skill, or clone a rig the user inserts. Put enemy templates in ServerStorage.Enemies.

## Brain loop (server, one Script for all NPCs of a kind)
States: Idle/Patrol → Chase (target within 60 studs and visible) → Attack (within 5) → back to Patrol when the target is lost for 4 s. Tick every 0.2–0.3 s, not every frame.

~~~lua
local Players = game:GetService("Players")
local PathfindingService = game:GetService("PathfindingService")

local function nearestPlayer(root, maxDist)
	local best, bestDist = nil, maxDist
	for _, p in Players:GetPlayers() do
		local r = p.Character and p.Character:FindFirstChild("HumanoidRootPart")
		local h = p.Character and p.Character:FindFirstChildOfClass("Humanoid")
		if r and h and h.Health > 0 then
			local d = (r.Position - root.Position).Magnitude
			if d < bestDist then best, bestDist = r, d end
		end
	end
	return best, bestDist
end

local function run(npc)
	local hum = npc:WaitForChild("Humanoid")
	local root = npc:WaitForChild("HumanoidRootPart")
	local lastHit = 0
	while npc.Parent and hum.Health > 0 do
		local target, dist = nearestPlayer(root, 60)
		if target then
			if dist < 5 then
				if os.clock() - lastHit > 1 then
					lastHit = os.clock()
					local th = target.Parent:FindFirstChildOfClass("Humanoid")
					if th then th:TakeDamage(10) end
				end
			elseif dist < 20 then
				hum:MoveTo(target.Position) -- close: go straight
			else
				local path = PathfindingService:CreatePath({ AgentRadius = 2, AgentHeight = 5, AgentCanJump = true })
				local ok = pcall(function() path:ComputeAsync(root.Position, target.Position) end)
				if ok and path.Status == Enum.PathStatus.Success then
					local wps = path:GetWaypoints()
					local wp = wps[math.min(3, #wps)]
					if wp then
						if wp.Action == Enum.PathWaypointAction.Jump then hum.Jump = true end
						hum:MoveTo(wp.Position)
					end
				end
			end
		end
		task.wait(0.25)
	end
end
~~~
Start \`task.spawn(run, npc)\` for each spawned NPC. Give NPC roots network ownership to the server (\`root:SetNetworkOwner(nil)\`) so they don't jitter.

## Spawners & waves
Spawn points in a folder; wave n spawns \`5 + n*2\` enemies with Health × 1.15^n; next wave when all are dead plus 5 s; show "Wave 4" banner. Cap living NPCs (≈ 30) for performance; despawn bodies after 3 s (Debris).

## Animations
NPC with an Animator: load idle/walk tracks and switch on \`hum.Running\` speed (character-animation). Face targets with \`root.CFrame = CFrame.lookAt(root.Position, Vector3.new(t.X, root.Position.Y, t.Z))\` when attacking.

## Friendly NPCs
Stand still with idle animation, ProximityPrompt to talk (notifications-dialog), look at the nearest player by rotating the head/root slowly. Followers: MoveTo a point 4 studs behind the player every 0.3 s.

## Bosses
Big health bar at top-center, 2–3 telegraphed attacks (red warning circles on the ground 1 s before damage), phases at 50%/25% HP, loot on death.
`,
  },
  {
    id: 'pets-follow',
    name: 'Pets & eggs',
    cat: 'gameplay',
    summary: 'Pet systems: egg hatching with weighted rarities and animation, pets that follow and float, equip limits, multipliers, inventory and trading-safe data.',
    keywords: ['pet', 'pets', 'egg', 'eggs', 'hatch', 'hatching', 'follow', 'companion', 'rarity', 'gacha', 'crate', 'loot box', 'luck', 'shiny'],
    body: `
## Data
ModuleScript \`Pets\` in ReplicatedStorage: { Dog = {rarity="Common", mult=1.2, model="Dog"}, ... } and \`Eggs\`: { Starter = { price=100, currency="Coins", chances = { Dog=60, Cat=30, Bunny=9, Dragon=1 } } }. Pet models (small, cute, ~2 studs, built per lowpoly-modeling) in ReplicatedStorage.PetModels.

Player data keeps a list of pet instances: { id = HttpService:GenerateGUID(false), name = "Dog", equipped = false }. Max inventory (e.g. 50) and max equipped (3–4).

## Hatching (server)
~~~lua
local function roll(chances)
	local total = 0
	for _, w in chances do total += w end
	local r = Random.new():NextNumber(0, total)
	for name, w in chances do
		r -= w
		if r <= 0 then return name end
	end
end
~~~
Remote \`Hatch(eggName)\`: validate the player is near that egg's stand and can pay, subtract, roll, add the pet, save, return the pet name. Apply luck boosts by multiplying rare weights before rolling.

## Hatch animation (client)
Center-screen egg (a ViewportFrame created by script showing the egg model, or a big egg-shaped Frame) wobbles 3 times (Rotation tween ±15°, faster each time), flashes white, pops into the pet with rays and rarity-colored text, then "Equip"/"OK". Rarer = longer suspense and bigger fanfare.

## Following (client-side for smoothness)
Each client animates ALL equipped pets in the server (pets exist as models in workspace.Pets.<UserId>, created by the server; the client moves them). Position k of n in an arc behind the player, bob with \`math.sin(t*3 + k)*0.3\`, and face the player's direction:
~~~lua
local RunService = game:GetService("RunService")
RunService.RenderStepped:Connect(function()
	local t = os.clock()
	for _, folder in workspace.Pets:GetChildren() do
		local player = game:GetService("Players"):GetPlayerByUserId(tonumber(folder.Name) or 0)
		local root = player and player.Character and player.Character:FindFirstChild("HumanoidRootPart")
		if root then
			local pets = folder:GetChildren()
			for i, pet in pets do
				local angle = math.rad(180 + (i - (#pets + 1) / 2) * 35)
				local offset = Vector3.new(math.sin(angle) * 5, 1 + math.sin(t * 3 + i) * 0.3, math.cos(angle) * 5)
				local goal = root.CFrame * CFrame.new(offset)
				pet:PivotTo(pet:GetPivot():Lerp(goal, 0.15))
			end
		end
	end
end)
~~~
Pet models should be Anchored with CanCollide/CanQuery false.

## Multipliers
Total multiplier = product (or sum) of equipped pets' mult; the server computes it whenever equipment changes and uses it for rewards. "Equip best" button sorts by mult.
`,
  },
  {
    id: 'tools-weapons',
    name: 'Tools & items',
    cat: 'gameplay',
    summary: 'Roblox Tools done right: handles and grips, activation, cooldowns, server validation, consumables, gear given on spawn and starter packs.',
    keywords: ['tool', 'tools', 'gear', 'item', 'items', 'hold', 'holding', 'equip', 'handle', 'sword', 'pickaxe', 'axe', 'flashlight', 'food', 'potion', 'consumable', 'starter pack', 'backpack'],
    body: `
## Making a Tool
Tool in StarterPack (everyone spawns with it) or ServerStorage (given by scripts). It needs a part named **Handle** (RequiresHandle true) — the player holds the Handle at its Grip. Extra parts are welded to the Handle with WeldConstraints (Part0 = Handle, Part1 = the part), all **unanchored**, CanCollide false. Set Massless true on decorative parts.
Grip: change the Tool's GripPos/GripForward in Studio if it's held wrong; build the model along the Handle's −Z axis (forward) to avoid most issues.

## Behavior
~~~lua
-- LocalScript inside the Tool
local tool = script.Parent
local remote = tool:WaitForChild("Use")
local ready = true
tool.Activated:Connect(function()
	if not ready then return end
	ready = false
	-- play animation / effects locally here
	remote:FireServer()
	task.delay(0.6, function() ready = true end)
end)
~~~
~~~lua
-- Script inside the Tool (server)
local tool = script.Parent
local last = 0
tool.Use.OnServerEvent:Connect(function(player)
	if tool.Parent ~= player.Character then return end -- must be equipped
	if os.clock() - last < 0.5 then return end
	last = os.clock()
	-- do the real effect: damage, heal, mine, etc.
end)
~~~
(Create the RemoteEvent "Use" inside the Tool.)

## Kinds
- **Consumables**: heal (\`humanoid.Health = math.min(MaxHealth, Health + 30)\`), speed potion (WalkSpeed 28 for 10 s), then \`tool:Destroy()\`.
- **Mining / farming tools**: raycast or overlap from the character to the target node; server checks distance ≤ 10 and node health.
- **Building tools**: place a ghost preview on the client, server validates grid position and ownership.
- **Flashlight**: SpotLight in the Handle toggled by Activated.

## Giving tools
\`tool:Clone().Parent = player.Backpack\` (and to StarterGear to keep after death). Owned tools come from saved data on join (data-saving).
`,
  },
  {
    id: 'monetization',
    name: 'Monetization (ethical)',
    cat: 'gameplay',
    summary: 'Game passes, developer products, ProcessReceipt done right, private-server perks, premium payouts and fair offers that players like.',
    keywords: ['monetization', 'monetize', 'robux', 'gamepass', 'game pass', 'gamepasses', 'developer product', 'dev product', 'purchase', 'donate', 'donation', 'vip', '2x', 'premium', 'make money', 'revenue'],
    body: `
Ids for passes/products come from the Creator Dashboard — ask the user for them, never invent ids. Use clearly named constants (\`local VIP_PASS_ID = 0 -- set your game pass id\`).

## Game passes (one-time, permanent)
Ideas: VIP (chat tag + 1.5x), 2x Coins, Auto-collect, Extra pet slots, Fast hatch, Radio.
~~~lua
local MarketplaceService = game:GetService("MarketplaceService")
local function owns(player, passId)
	local ok, has = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, passId)
	return ok and has
end
MarketplaceService.PromptGamePassPurchaseFinished:Connect(function(player, passId, purchased)
	if purchased then
		-- apply the perk immediately
	end
end)
~~~
Cache ownership per player on join; re-check after purchase.

## Developer products (repeatable)
Coins packs, skip stage, revive, boosts, hatch eggs. Grant ONLY in \`MarketplaceService.ProcessReceipt\` (server), exactly once:
~~~lua
local handlers = {} -- [productId] = function(player) ... end
MarketplaceService.ProcessReceipt = function(info)
	local player = game:GetService("Players"):GetPlayerByUserId(info.PlayerId)
	if not player then return Enum.ProductPurchaseDecision.NotProcessedYet end
	local grant = handlers[info.ProductId]
	if not grant then return Enum.ProductPurchaseDecision.NotProcessedYet end
	local ok = pcall(grant, player)
	-- save the player's data (and info.PurchaseId to avoid double grants) before confirming
	return ok and Enum.ProductPurchaseDecision.PurchaseGranted or Enum.ProductPurchaseDecision.NotProcessedYet
end
~~~
Only one script may set ProcessReceipt.

## Fair design (players stay and pay more)
- Sell time and convenience, not power that ruins PvP.
- Show value clearly ("2x Coins forever!"), with a nice shop page (shop-inventory-ui) and a small "+" next to currency.
- Offers at natural moments (out of coins, after a loss "Revive for 15 R$?"), never spam popups.
- Free daily rewards, group-join rewards, and codes keep non-payers happy.
- Premium players: \`player.MembershipType == Enum.MembershipType.Premium\` → small perk; engagement-based payouts reward playtime.
- Follow Roblox rules: no paid random items without showing odds; no misleading prices.
`,
  },
  {
    id: 'leaderboards-badges',
    name: 'Leaderboards, badges & daily rewards',
    cat: 'gameplay',
    summary: 'leaderstats, global leaderboards with OrderedDataStore on in-world boards, badges, daily login rewards with streaks, codes and group rewards.',
    keywords: ['leaderboard', 'leaderboards', 'global leaderboard', 'top players', 'leaderstats', 'badge', 'badges', 'achievement', 'achievements', 'daily reward', 'daily rewards', 'streak', 'codes', 'redeem code', 'group reward'],
    body: `
## leaderstats
Folder named exactly "leaderstats" under the Player with IntValue/NumberValue children → shown in the player list. Max 3–4 stats.

## Global leaderboard board
OrderedDataStore("TopCoins"): each player's best value is written on save (\`SetAsync(userId, math.floor(value))\` – integers only). Every 60 s the server reads \`GetSortedAsync(false, 50)\`, then fills a SurfaceGui on a board part: rank, avatar thumbnail (\`Players:GetUserThumbnailAsync(userId, Enum.ThumbnailType.HeadShot, Enum.ThumbnailSize.Size48x48)\`), name (\`Players:GetNameFromUserIdAsync\`, cached, in pcall), value abbreviated. Gold/silver/bronze rows for top 3. Wrap every DataStore call in pcall.

## Badges
Badge ids come from the Creator Dashboard (ask the user). Award on the server:
\`pcall(BadgeService.AwardBadge, BadgeService, player.UserId, BADGE_ID)\` after checking \`UserHasBadgeAsync\`. Good badges: "Welcome", "Beat stage 10", "First rebirth", "Met the creator", "Played 1 hour".

## Daily rewards
Store \`lastClaim\` (os.time()) and \`streak\` in player data. Claimable when ≥ 20 h passed; streak continues if < 48 h, else resets to 1. Reward grows per day (day 7 = big chest). UI: 7-day calendar row with the current day glowing and a CLAIM button; show a red dot on the menu button when ready.

## Codes
Server table of codes → rewards and expiry; a TextBox in a Codes panel calls a remote; the server checks the code, that the player hasn't redeemed it (saved list), grants and responds. Codes are case-insensitive.

## Group rewards
\`player:IsInGroup(GROUP_ID)\` (ask for the id) → chest unlock or 10% bonus; prompt joining with a message, not by forcing.
`,
  },
  {
    id: 'quests-progression',
    name: 'Quests, levels & progression',
    cat: 'gameplay',
    summary: 'XP and level curves, quests and daily missions with tracking UI, unlockable areas, achievements and a sense of progress.',
    keywords: ['quest', 'quests', 'mission', 'missions', 'tasks', 'objective', 'objectives', 'xp', 'experience', 'level', 'levels', 'level up', 'leveling', 'progression', 'unlock', 'unlocks', 'rpg', 'skill tree'],
    body: `
## Levels
XP to next level: \`floor(100 * level ^ 1.5)\`. On level up: VFX burst + sound + banner "LEVEL 12!" + reward. Show the XP bar under the level badge (hud-elements). Gate content by level: areas, items, abilities.

## Quest data (ModuleScript)
~~~lua
return {
	{ id = "collect_10", text = "Collect 10 apples", type = "Collect", target = "Apple", amount = 10, reward = { Coins = 100, XP = 50 } },
	{ id = "defeat_5", text = "Defeat 5 slimes", type = "Defeat", target = "Slime", amount = 5, reward = { Coins = 250 } },
	{ id = "visit_cave", text = "Find the hidden cave", type = "Visit", target = "CaveZone", amount = 1, reward = { Gems = 5 } },
}
~~~

## Tracking (server)
One QuestService module: \`QuestService.progress(player, type, target, n)\` called by gameplay code (collect, kill, enter zone). It updates matching active quests in the player's data, notifies the client (\`Remotes.Quest:FireClient\`), and marks them complete. Rewards are claimed through a validated remote.

## Kinds
- Story/chain quests (unlock the next when done; NPC givers with dialogue).
- Daily missions: 3 random from a pool, reset each UTC day (\`os.date("!*t")\`), with a timer.
- Achievements: lifetime counters with tiers (10/100/1000).

## UI
Right-side tracker with the 1–3 active quests: title, progress "7 / 10" with a small bar, tick + glow when done. Full quest log panel with tabs (Active, Daily, Completed). Waypoint markers to the quest target (hud-elements).

## Progress feel
Always show the next goal. Mix short (30 s) and long (1 day) goals. Celebrate every completion. Save progress often (data-saving).
`,
  },
  {
    id: 'horror-game',
    name: 'Horror games',
    cat: 'gameplay',
    summary: 'Atmosphere and scares: darkness and flashlights, sound design, chase monsters, jump scares, doors and keys, story notes and pacing.',
    keywords: ['horror', 'scary', 'creepy', 'spooky', 'jumpscare', 'jump scare', 'monster', 'haunted', 'ghost', 'backrooms', 'escape', 'survive the night', 'flashlight', 'dark'],
    body: `
## Atmosphere
- Lighting: the "Horror fog" preset (lighting-atmosphere). Very low Ambient, so only lights the player carries or finds reveal the world.
- Flashlight: SpotLight (Angle 55, Range 50, Brightness 2, Shadows true) attached to the camera on the client (a part following \`workspace.CurrentCamera.CFrame\` each frame), toggled with F.
- Flickering lights: random Enabled toggles and Brightness dips with short buzz sounds.
- Sound is 50% of horror: ambience drones, distant thumps, creaks on 3D Sounds around the map, heartbeat when the monster is near (sound-design; ask for ids).
- Map: narrow corridors, dead ends, doors, a few safe rooms (warmer light) to release tension.

## Monster
Enemy AI (npc-ai) that is slower than the player in the open but cuts corners, with long sight lines and a hearing check (player sprinting within 30 studs). Telegraph: footsteps sound and light flicker before it appears. Hiding spots (closets) with a ProximityPrompt: while hidden, the monster loses the target.

## Jump scares (use sparingly — 2–3 per game)
Triggered by an invisible part: on the client, snap the camera toward a scary face model (cutscenes-camera), play a loud sting, shake 0.4 s, then fade. Don't loop or spam; never trap a player in a scare.

## Progression
Keys and locked doors, generators to power, notes that tell the story (SurfaceGui text on paper parts with ProximityPrompt to read), timed nights ("Night 1: 12 AM → 6 AM"). Checkpoints between chapters.

## Comfort
Keep it fun-scary for the audience: no gore. A settings toggle for jump scare sound volume.
`,
  },
];

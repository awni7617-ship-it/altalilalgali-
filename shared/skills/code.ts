import type { Skill } from './index';

export const CODE_SKILLS: Skill[] = [
  {
    id: 'luau-architecture',
    name: 'Luau project architecture',
    cat: 'code',
    summary: 'How to organize scripts: services as ModuleScripts, one bootstrap per side, shared config, remotes folder, CollectionService tags, clean connections.',
    keywords: ['architecture', 'organize', 'organized', 'structure', 'modules', 'module', 'modulescript', 'framework', 'clean code', 'refactor', 'big game', 'systems', 'code structure', 'best practices'],
    body: `
## Layout
- ReplicatedStorage
  - Shared/ (ModuleScripts used by both sides: Config, Items, Util, Abbreviate)
  - Remotes/ (RemoteEvents and RemoteFunctions, created as instances — clear verb names: BuyItem, Attack, ClaimReward)
- ServerScriptService
  - Main (Script) — requires each service and calls :Start()
  - Services/ (ModuleScripts: DataService, ShopService, CombatService, RoundService …)
- StarterPlayer.StarterPlayerScripts
  - Client (LocalScript) — requires controllers
  - Controllers/ (ModuleScripts: UIController, EffectsController, InputController …)
- ServerStorage: templates only the server clones (maps, enemies, tools).

Small games can use a few plain Scripts; switch to services once there are 4+ systems.

## Service pattern
~~~lua
-- ServerScriptService.Services.ShopService
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Items = require(ReplicatedStorage.Shared.Items)
local DataService = require(script.Parent.DataService)

local ShopService = {}

function ShopService.buy(player, itemId)
	local item = Items[itemId]
	if not item then return false, "Unknown item" end
	local data = DataService.get(player)
	if not data or data.Coins < item.price then return false, "Not enough coins" end
	data.Coins -= item.price
	data.Owned[itemId] = true
	return true
end

function ShopService.start()
	ReplicatedStorage.Remotes.BuyItem.OnServerInvoke = function(player, itemId)
		if typeof(itemId) ~= "string" then return false end
		return ShopService.buy(player, itemId)
	end
end

return ShopService
~~~
Main: \`for _, m in script.Parent.Services:GetChildren() do local s = require(m) if s.start then task.spawn(s.start) end end\`.

## Tags over copy-paste
Instead of a Script inside every lava brick, tag parts (or keep them in a folder) and have one script handle all: \`CollectionService:GetTagged("Lava")\` + \`GetInstanceAddedSignal\`. Note: tags must be added by a script or in Roblox Studio; in this editor, prefer folders or an attribute on the parts and loop over them.

## Hygiene
- Disconnect connections and clear per-player tables on PlayerRemoving (memory leaks).
- No globals (_G/shared); require modules.
- Constants at the top in UPPER_CASE; config in data modules so tuning doesn't touch logic.
- \`--!strict\` at the top of modules is welcome but keep types simple.
- Short comments that explain why.
`,
  },
  {
    id: 'data-saving',
    name: 'Saving player data (DataStores)',
    cat: 'code',
    summary: 'Reliable saving: one profile table per player, defaults and migration, UpdateAsync with retries, autosave, BindToClose, session caching.',
    keywords: ['save', 'saving', 'saves', 'datastore', 'data store', 'datastores', 'persist', 'persistence', 'load', 'progress', 'player data', 'profile', 'data loss', 'autosave'],
    body: `
## One table per player
~~~lua
-- ServerScriptService.Services.DataService
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData_v1")

local DEFAULTS = { Coins = 0, Gems = 0, Level = 1, XP = 0, Owned = {}, Settings = { Music = true } }
local profiles = {}

local function reconcile(data, defaults)
	for k, v in defaults do
		if data[k] == nil then
			data[k] = if type(v) == "table" then table.clone(v) else v
		elseif type(v) == "table" and type(data[k]) == "table" then
			reconcile(data[k], v)
		end
	end
	return data
end

local function withRetries(fn)
	for attempt = 1, 4 do
		local ok, result = pcall(fn)
		if ok then return true, result end
		warn("DataStore attempt " .. attempt .. " failed: " .. tostring(result))
		task.wait(attempt * 1.5)
	end
	return false
end

local DataService = {}

function DataService.get(player)
	return profiles[player]
end

local function load(player)
	local ok, data = withRetries(function() return store:GetAsync("u_" .. player.UserId) end)
	if not ok then
		player:Kick("Couldn't load your data. Please rejoin!")
		return
	end
	profiles[player] = reconcile(type(data) == "table" and data or {}, DEFAULTS)
end

local function save(player)
	local data = profiles[player]
	if not data then return end
	withRetries(function()
		store:UpdateAsync("u_" .. player.UserId, function() return data end)
	end)
end

function DataService.start()
	Players.PlayerAdded:Connect(load)
	for _, p in Players:GetPlayers() do task.spawn(load, p) end
	Players.PlayerRemoving:Connect(function(p)
		save(p)
		profiles[p] = nil
	end)
	game:BindToClose(function()
		local left = 0
		for _, p in Players:GetPlayers() do
			left += 1
			task.spawn(function() save(p) left -= 1 end)
		end
		while left > 0 do task.wait() end
	end)
	task.spawn(function()
		while true do
			task.wait(120)
			for _, p in Players:GetPlayers() do task.spawn(save, p) end
		end
	end)
end

return DataService
~~~

## Rules
- Keep data small and plain (numbers, strings, booleans, tables). No Instances, Vector3 or Color3 — convert to arrays.
- Mirror values to leaderstats/attributes for UI; the table is the truth.
- Bump the store name (\`_v2\`) only when you intentionally reset data; otherwise migrate with a \`Version\` field.
- DataStores don't work in Studio unless "Enable Studio Access to API Services" is on (Game Settings → Security). Tell the user.
- For big games, suggest the community ProfileStore module for session locking.
`,
  },
  {
    id: 'security-anti-exploit',
    name: 'Security & anti-exploit',
    cat: 'code',
    summary: 'Never trust the client: validate remotes (types, ranges, distance, ownership, cooldowns), server-side rewards, sanity checks and safe patterns.',
    keywords: ['security', 'secure', 'exploit', 'exploits', 'exploiter', 'exploiters', 'hack', 'hacks', 'hacker', 'cheat', 'cheating', 'anti cheat', 'anticheat', 'anti-cheat', 'validate', 'validation', 'remote', 'remotes', 'remoteevent'],
    body: `
Exploiters can run any LocalScript code and fire any remote with any arguments. Assume every client message is a lie until checked.

## Validate every remote
~~~lua
Remotes.BuyItem.OnServerInvoke = function(player, itemId, amount)
	if typeof(itemId) ~= "string" or #itemId > 50 then return false end
	if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 99 then return false end
	amount = math.floor(amount)
	-- look up the price on the server, check funds, then grant
end
~~~
- **Types & ranges**: typeof checks; reject NaN (\`x ~= x\`) and infinities; clamp counts.
- **Rate limits**: per-player last-call time or token bucket; drop extra calls silently.
- **Distance / position**: "collect this coin" → is the character within ~12 studs of it on the server?
- **Ownership / state**: does the player own the item, is the round active, is the character alive?
- **Server values only**: prices, damage, rewards, cooldowns come from server config, never arguments.
- Instances passed by clients may be anything — check \`typeof(x) == "Instance"\`, \`x:IsDescendantOf(expectedFolder)\`.

## Physics & movement
The client owns its character physics, so speed and teleport hacks are possible. Light checks: compare HumanoidRootPart positions every second on the server; if a player moved much farther than WalkSpeed allows (with tolerance for falling, vehicles, launch pads, teleports you did), pull them back. Never kick on one sample — log or pull back.

## Safe patterns
- RemoteFunctions: never InvokeClient from the server (a client can hang it). Use RemoteEvents to clients.
- Don't put secrets or admin logic in ReplicatedStorage or LocalScripts (clients can read them).
- Admin commands: check \`player.UserId\` against a server list.
- Filter all user text shown to others with TextService:FilterStringAsync (names for pets, signs, chat-like messages).
- Keep damage checks on the server (combat-system); clients only predict visuals.
`,
  },
  {
    id: 'performance',
    name: 'Performance & optimization',
    cat: 'code',
    summary: 'Keep games smooth on phones: part counts, anchoring, streaming, client-side effects, throttled loops, cheap physics and network use.',
    keywords: ['performance', 'optimize', 'optimise', 'optimization', 'lag', 'laggy', 'fps', 'frame rate', 'slow', 'memory', 'streaming', 'streamingenabled', 'low end', 'smooth', 'efficient'],
    body: `
## Building
- Anchor everything static. Unanchored parts cost physics.
- CanCollide false and CanQuery/CanTouch false on decorations (leaves, small props, VFX holders).
- Fewer, bigger parts > many tiny parts. Use textures/materials instead of detail parts far away.
- CastShadow false on small props and particles' holders; limit shadow-casting lights to a few.
- Meshes ≤ 10k triangles each for props; RenderFidelity Automatic.
- Big maps: suggest StreamingEnabled (Workspace property in Roblox Studio) and keep important parts in Models with ModelStreamingMode Persistent if scripts need them; client code must WaitForChild because parts may not be streamed in yet.

## Scripts
- No \`while true do\` without a wait; prefer events. Throttle loops to 0.1–0.5 s when they don't need every frame.
- One script for many things (all coins, all kill bricks) instead of a script per part.
- Cache \`game:GetService\` and frequently used instances in locals; avoid FindFirstChild chains inside per-frame code.
- Disconnect events and clear tables when players leave or objects are destroyed.
- Use \`task.spawn\`/\`task.defer\` instead of coroutine juggling; \`Debris:AddItem\` for timed cleanup.

## Client vs server
- Cosmetic motion (spinning coins, bobbing pets, UI animation, VFX) runs on the client.
- The server sends small messages (ids, positions), not tables of hundreds of items every frame. Batch updates.
- RenderStepped only for camera/visual work; Heartbeat for logic; avoid heavy work in either.

## Effects
- Particle Rate and Lifetime set the alive count — keep effects to ~100 particles; disable emitters far from the camera.
- Limit Highlights (31 max) and lights with Shadows.
- A "Low graphics" setting that turns off particles, shadows and post effects for weak devices.

## Measure
In Roblox Studio: MicroProfiler (Ctrl+F6), the Script Performance window, Developer Console (F9) memory tab. Test on a phone with the Device Emulator.
`,
  },
  {
    id: 'movement-abilities',
    name: 'Movement & abilities',
    cat: 'code',
    summary: 'Sprint with stamina, double jump, dash, wall-jump, slide, grapple, launch pads and speed boosts that feel good and stay exploit-safe.',
    keywords: ['movement', 'sprint', 'run', 'running', 'stamina', 'double jump', 'dash', 'dodge', 'wall jump', 'wallrun', 'wall run', 'slide', 'sliding', 'grapple', 'grappling', 'launch pad', 'jump pad', 'bounce pad', 'speed boost', 'fly', 'flying', 'glide'],
    body: `
Character movement is client-owned, so do movement on the client (LocalScript in StarterPlayerScripts) and keep server checks loose (security-anti-exploit).

## Sprint with stamina
~~~lua
local Players = game:GetService("Players")
local UserInputService = game:GetService("UserInputService")
local RunService = game:GetService("RunService")
local player = Players.LocalPlayer
local WALK, SPRINT, MAX = 16, 26, 100
local stamina, sprinting = MAX, false

UserInputService.InputBegan:Connect(function(input, processed)
	if not processed and input.KeyCode == Enum.KeyCode.LeftShift then sprinting = true end
end)
UserInputService.InputEnded:Connect(function(input)
	if input.KeyCode == Enum.KeyCode.LeftShift then sprinting = false end
end)

RunService.Heartbeat:Connect(function(dt)
	local hum = player.Character and player.Character:FindFirstChildOfClass("Humanoid")
	if not hum then return end
	local moving = hum.MoveDirection.Magnitude > 0
	if sprinting and moving and stamina > 0 then
		stamina = math.max(0, stamina - 25 * dt)
		hum.WalkSpeed = SPRINT
	else
		stamina = math.min(MAX, stamina + 15 * dt)
		hum.WalkSpeed = WALK
	end
end)
~~~
Add a mobile sprint button with ContextActionService and a stamina bar (hud-elements). Widen the camera FieldOfView 70 → 80 while sprinting (tween).

## Double jump
On \`UserInputService.JumpRequest\`: if the humanoid state is Freefall and the extra jump is unused, \`hum:ChangeState(Enum.HumanoidStateType.Jumping)\` and set root velocity Y to 50; reset when \`hum.StateChanged\` hits Landed. Add a puff particle.

## Dash
On Q: \`root:ApplyImpulse(dir * root.AssemblyMass * 80)\` where dir is MoveDirection (or LookVector) flattened, cooldown 1 s, trail on during dash (beams-trails), FOV kick.

## Launch / bounce pads (server or client)
On Touched by a character: \`root.AssemblyLinearVelocity = Vector3.new(0, 120, 0) + pad.CFrame.LookVector * 40\`. Debounce per character for 0.5 s. Arrow textures + a spring sound.

## Speed boost pads & zones
Set WalkSpeed higher while inside a zone (check on Heartbeat with \`workspace:GetPartsInPart\` or simple bounds), revert on exit.

## Wall jump / slide / grapple
- Wall jump: in Freefall, raycast 3 studs left/right/forward; on jump press push away from the wall normal + up.
- Slide: on C while sprinting: crouch animation, keep speed with a decaying velocity, lower HipHeight briefly.
- Grapple: raycast from camera to mouse (max 120), attach a RopeConstraint (created at runtime) or pull with a LinearVelocity toward the point; draw a Beam.

## Server side
Keep a speed sanity check on the server with generous limits (higher than your fastest ability).
`,
  },
  {
    id: 'debugging-testing',
    name: 'Debugging & testing',
    cat: 'code',
    summary: 'How to explain testing to the user: Play/Run/Start Server, Output window, common errors and what they mean, test checklists.',
    keywords: ['debug', 'debugging', 'bug', 'bugs', 'error', 'errors', 'not working', "doesn't work", 'broken', 'fix', 'test', 'testing', 'output', 'console', 'crash', 'infinite yield'],
    body: `
The quickest test is Zest's own Play button: scripts run right in the browser. Errors show as an orange ⚠ button at the top of the game, and "Ask Claude to fix it" sends them to you with the script and line. After building gameplay, give the user one or two things to try there. Roblox Studio is for what Play can't do: several players, real asset ids, Terrain, real purchases.

## How to test in Roblox Studio
1. Download the .rbxlx (Download button), open it in Roblox Studio.
2. View → Output (shows errors in red, prints in white). F9 opens the in-game console.
3. Home → Play (F5) to test as a player; Run (F8) to watch the server only; Test → Start with 2+ Players for multiplayer and remotes.
4. Game Settings → Security → "Enable Studio Access to API Services" for DataStores.

## Common errors → fix
- "Infinite yield possible on WaitForChild" → the name/path is wrong or the object is created later; check spelling and parent.
- "attempt to index nil with 'X'" → something wasn't found; add a nil check or WaitForChild.
- "X is not a valid member of Y" → wrong name or the object doesn't exist yet (use WaitForChild on the client).
- LocalScript not running → it's in Workspace or ServerScriptService; move it to StarterPlayerScripts, StarterGui, StarterPack or the character.
- Script not running → it's in ReplicatedStorage/StarterPlayerScripts; server Scripts live in ServerScriptService or Workspace.
- Remote does nothing → the server didn't connect OnServerEvent, or the remote was created by the client (create remotes on the server or as instances).
- Part falls through the map → it's unanchored; anchor or weld it.
- Tool won't hold → missing Handle, or the Handle is anchored.

## When the user reports a bug
read_script the relevant scripts, look for the issues above and logic errors, fix with edit_script, and add a \`print\` or two in key places if the cause is unclear, telling the user what to look for in Output.
`,
  },
];

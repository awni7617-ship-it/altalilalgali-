import type { Skill } from './index';

export const ANIMATION_SKILLS: Skill[] = [
  {
    id: 'tween-animations',
    name: 'TweenService animations',
    cat: 'animation',
    summary: 'Smooth motion for parts, models, lights and UI with TweenService: easing, loops, sequences, models via PivotTo.',
    keywords: ['tween', 'tweenservice', 'animate', 'animation', 'animated', 'smooth', 'move smoothly', 'floating', 'float', 'bob', 'bobbing', 'spin', 'spinning', 'rotate', 'rotating', 'pulse', 'pulsing', 'glow pulse', 'easing'],
    body: `
## Basics
~~~lua
local TweenService = game:GetService("TweenService")
local info = TweenInfo.new(1.2, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true) -- time, style, dir, repeat (-1 = forever), reverses
TweenService:Create(part, info, { Position = part.Position + Vector3.new(0, 2, 0) }):Play()
~~~
- Tween any number/Vector3/CFrame/Color3/UDim2 property: Position, CFrame, Size, Color, Transparency, Brightness, Range, ImageTransparency, BackgroundColor3…
- Easing: Sine (gentle), Quad/Cubic (UI), Back (overshoot "pop"), Elastic/Bounce (cartoon), Linear (constant spin).
- Sequence: \`local t = TweenService:Create(...); t:Play(); t.Completed:Wait()\` then the next.
- Cosmetic motion (coins, floating islands, glowing signs) belongs in a **LocalScript** so it's smooth and costs the server nothing.

## Spinning forever
Tweening Orientation past 360 jumps; use a loop instead:
~~~lua
local RunService = game:GetService("RunService")
RunService.RenderStepped:Connect(function(dt)
	coin.CFrame = coin.CFrame * CFrame.Angles(0, math.rad(120) * dt, 0)
end)
~~~

## Tweening a whole Model
Models have no CFrame property; tween a CFrameValue and pivot the model:
~~~lua
local function tweenModel(model, target, info)
	local v = Instance.new("CFrameValue")
	v.Value = model:GetPivot()
	v.Changed:Connect(function(cf) model:PivotTo(cf) end)
	local t = TweenService:Create(v, info, { Value = target })
	t.Completed:Connect(function() v:Destroy() end)
	t:Play()
	return t
end
~~~

## Many animated things, one script
Put them in a folder (e.g. Workspace.Coins) and animate all from one LocalScript in StarterPlayerScripts; handle new ones with ChildAdded. Give each a random phase so they don't move in lockstep:
~~~lua
local items = workspace:WaitForChild("Coins")
local base = {}
RunService.RenderStepped:Connect(function()
	local t = os.clock()
	for i, c in items:GetChildren() do
		base[c] = base[c] or c.CFrame
		c.CFrame = base[c] * CFrame.new(0, math.sin(t * 2 + i) * 0.5, 0) * CFrame.Angles(0, t * 2, 0)
	end
end)
~~~
(Anchored parts only; client-side motion doesn't replicate, which is what you want for decoration.)

## Lights & colors
Pulse a PointLight: tween Brightness 0.5↔3 with Sine, -1 repeats, reverses. Rainbow: loop Color3.fromHSV((t*0.1)%1, 0.8, 1).
`,
  },
  {
    id: 'procedural-animation',
    name: 'Procedural animation',
    cat: 'animation',
    summary: 'Code-driven motion with sin waves, springs and lerps: swaying trees, hovering, bouncing, wobble, follow, look-at.',
    keywords: ['procedural', 'sway', 'swaying', 'wobble', 'bounce', 'bouncy', 'hover', 'hovering', 'spring', 'jiggle', 'wave', 'waving flag', 'breathing', 'look at', 'follow', 'orbit', 'orbiting', 'wind'],
    body: `
Procedural animation = computing a CFrame every frame from time and input. Run it in a LocalScript with RunService.RenderStepped (client) for smoothness; keep the server for gameplay.

## Building blocks
- Oscillate: \`math.sin(t * speed + phase) * amount\`
- Ease toward a target: \`current = current:Lerp(target, 1 - math.exp(-sharpness * dt))\` (frame-rate independent)
- Spring (bouncy follow):
~~~lua
local pos, vel = Vector3.zero, Vector3.zero
local function spring(target, dt, stiffness, damping)
	local force = (target - pos) * stiffness - vel * damping
	vel += force * dt
	pos += vel * dt
	return pos
end
~~~
- Look-at: \`CFrame.lookAt(fromPos, targetPos)\`
- Orbit: \`center * CFrame.Angles(0, t * speed, 0) * CFrame.new(radius, 0, 0)\`

## Recipes
- **Tree sway**: rotate the crown around the trunk top: \`base * CFrame.Angles(math.sin(t*1.3+phase)*0.03, 0, math.sin(t*0.9+phase)*0.04)\`
- **Flag wave**: split the flag into 6–8 thin vertical parts; each column gets a sin offset with phase = column index × 0.6.
- **Hover + tilt** (drones, pets): Y offset sin(t*2)*0.4 and tilt toward movement direction.
- **Squash & stretch** on landing: tween Size of a mesh-like part [1.2,0.8,1.2] then back with Back easing.
- **Wobble jelly**: scale X/Z by 1 + sin(t*8)*0.05 and Y opposite.
- **Breathing idle** (statues/NPC parts): Y scale 1 + sin(t*1.5)*0.02.

## Performance
- One RenderStepped connection for all animated objects (loop a list), not one per object.
- Skip objects far from the camera: \`if (obj.Position - camera.CFrame.Position).Magnitude > 200 then continue end\`.
- Cache base CFrames once; don't read-modify-write positions (drift).
`,
  },
  {
    id: 'character-animation',
    name: 'Character animation',
    cat: 'animation',
    summary: 'Play, blend and replace animations on players and NPCs with Animator, priorities, default R15 ids, emotes and custom run/walk.',
    keywords: ['character animation', 'animation id', 'animationid', 'emote', 'emotes', 'dance', 'wave', 'run animation', 'walk animation', 'idle animation', 'attack animation', 'animator', 'loadanimation', 'animation track', 'play animation'],
    body: `
## Playing an animation
~~~lua
local function play(humanoid, id, looped)
	local animator = humanoid:FindFirstChildOfClass("Animator") or Instance.new("Animator", humanoid)
	local anim = Instance.new("Animation")
	anim.AnimationId = id
	local track = animator:LoadAnimation(anim)
	track.Looped = looped or false
	track.Priority = Enum.AnimationPriority.Action
	track:Play(0.15) -- fade time
	return track
end
~~~
- Load each animation ONCE per character and reuse the track (LoadAnimation every time leaks).
- Priorities: Core < Idle < Movement < Action (< Action2–4). Attacks/emotes = Action so they override walking.
- \`track:AdjustSpeed(1.5)\`, \`track:Stop(0.2)\`, \`track.Stopped:Wait()\`, markers: \`track:GetMarkerReachedSignal("Hit"):Connect(...)\` (markers are added in the Animation Editor).
- For the local player, play from a LocalScript (it replicates automatically). For NPCs, play on the server.

## Roblox's default R15 animations (anyone can use these)
idle 507766388, walk 507777826, run 507767714, jump 507765000, fall 507767968, climb 507765644, sit 2506281703, wave 507770239, point 507770453, cheer 507770677, laugh 507770818, dance 507771019, dance2 507776043, dance3 507777268 → "rbxassetid://<id>".

## Replacing the player's walk/run/idle
LocalScript in StarterPlayer.StarterCharacterScripts:
~~~lua
local character = script.Parent
local animate = character:WaitForChild("Animate")
animate.run.RunAnim.AnimationId = "rbxassetid://YOUR_RUN_ID"
animate.walk.WalkAnim.AnimationId = "rbxassetid://YOUR_WALK_ID"
animate.idle.Animation1.AnimationId = "rbxassetid://YOUR_IDLE_ID"
~~~

## Custom animations
Custom moves must be made in Roblox Studio's Animation Editor (Avatar tab) on a rig, then published to get an id. Tell the user this honestly; write the code with clearly named placeholder ids ("rbxassetid://0" plus a comment) and fall back to default ids where one fits (wave/point/cheer for interactions, dance for victory).

## Animation-free alternatives
For simple moves on custom models (no Humanoid), animate Motor6D.C0 with TweenService or CFrames in code (see rig-animation).
`,
  },
  {
    id: 'rig-animation',
    name: 'Rig & mechanism animation',
    cat: 'animation',
    summary: 'Animate custom multi-part models (robots, wings, cranes, turrets) with Motor6D joints created in scripts and tweened C0.',
    keywords: ['rig', 'motor6d', 'joint', 'joints', 'robot arm', 'wings', 'flapping', 'crane', 'turret', 'mechanism', 'pistons', 'gears', 'windmill', 'clock', 'claw', 'animated model'],
    body: `
Custom models animate best with joints: Motor6Ds hold parts together, and you move the joint instead of the parts.

## Rig a model in a script
Build parts in the editor (unanchored except a root), then:
~~~lua
local TweenService = game:GetService("TweenService")
local model = workspace:WaitForChild("Windmill")
local root = model:WaitForChild("Base")      -- anchored
local blades = model:WaitForChild("Blades")  -- unanchored part (or weld a blade group to it)

local joint = Instance.new("Motor6D")
joint.Part0 = root
joint.Part1 = blades
-- C0 = where the joint sits relative to Part0; C1 = relative to Part1.
joint.C0 = root.CFrame:ToObjectSpace(blades.CFrame)
joint.C1 = CFrame.new()
joint.Parent = root
blades.Anchored = false

-- Spin forever by changing C0
game:GetService("RunService").Heartbeat:Connect(function(dt)
	joint.C0 = joint.C0 * CFrame.Angles(0, 0, math.rad(45) * dt)
end)
~~~
- Use WeldConstraints (you can create these in the editor) to glue several unanchored parts into one moving piece, then drive that piece with one Motor6D.
- Pivot point: the joint rotates around Part1's origin offset by C1. To rotate a door/arm around its edge, set C1 = CFrame.new(halfLength, 0, 0).

## Keyframe-style motion with tweens
~~~lua
local function pose(joint, cf, t)
	TweenService:Create(joint, TweenInfo.new(t, Enum.EasingStyle.Quad, Enum.EasingDirection.InOut), { C0 = cf }):Play()
end
local rest = joint.C0
while true do
	pose(joint, rest * CFrame.Angles(math.rad(-40), 0, 0), 0.4) task.wait(0.5)
	pose(joint, rest, 0.4) task.wait(0.8)
end
~~~

## Tips
- Anchor only the root; everything else unanchored + jointed, or physics will fight you.
- Set \`root:SetNetworkOwner(nil)\` (when unanchored) for server-driven machines.
- Animate cosmetic machines on the client (LocalScript) to save the server.
- Turrets: \`CFrame.lookAt(pivotPos, targetPos)\` converted into C0 space with \`root.CFrame:ToObjectSpace(...)\`.
`,
  },
  {
    id: 'doors-platforms',
    name: 'Doors, elevators & moving platforms',
    cat: 'animation',
    summary: 'Hinged and sliding doors with ProximityPrompts, elevators, drawbridges and moving platforms that carry players.',
    keywords: ['door', 'doors', 'gate', 'elevator', 'lift', 'drawbridge', 'moving platform', 'platform', 'sliding door', 'open the door', 'garage', 'hatch', 'trapdoor', 'bridge'],
    body: `
## Hinged door (rotates around its edge)
Door part 4×7×0.4 named "Door" with an invisible anchored "Hinge" part at its left edge, both in Model "FrontDoor", plus a ProximityPrompt in Door (ActionText "Open").
~~~lua
local TweenService = game:GetService("TweenService")
local model = script.Parent
local door, hinge = model.Door, model.Hinge
local offset = hinge.CFrame:ToObjectSpace(door.CFrame)
local closed = hinge.CFrame
local open = closed * CFrame.Angles(0, math.rad(-100), 0)
local isOpen, busy = false, false
local angle = Instance.new("CFrameValue")
angle.Value = closed
angle.Changed:Connect(function(cf) door.CFrame = cf * offset end)
door.ProximityPrompt.Triggered:Connect(function()
	if busy then return end
	busy = true
	isOpen = not isOpen
	door.ProximityPrompt.ActionText = isOpen and "Close" or "Open"
	local t = TweenService:Create(angle, TweenInfo.new(0.6, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), { Value = isOpen and open or closed })
	t:Play() t.Completed:Wait()
	busy = false
end)
~~~
(Script inside the Model; door Anchored.)

## Sliding door / gate
Tween Door.CFrame to \`closedCF * CFrame.new(4.2, 0, 0)\`. Auto-close after 3 s. For two halves slide in opposite directions.

## Elevator
Platform part with TweenService between floor heights; buttons (ClickDetector or ProximityPrompt) per floor; disable buttons while moving.

## Platforms that carry players
Players slide off anchored platforms moved by CFrame/tweens. Add this LocalScript to StarterPlayer.StarterCharacterScripts and put moving platforms in Workspace.MovingPlatforms:
~~~lua
local RunService = game:GetService("RunService")
local character = script.Parent
local root = character:WaitForChild("HumanoidRootPart")
local folder = workspace:WaitForChild("MovingPlatforms")
local params = RaycastParams.new()
params.FilterType = Enum.RaycastFilterType.Include
params.FilterDescendantsInstances = { folder }
local lastPart, lastCF
RunService.Heartbeat:Connect(function()
	local hit = workspace:Raycast(root.Position, Vector3.new(0, -6, 0), params)
	if hit then
		local part = hit.Instance
		if part == lastPart and lastCF then
			local delta = part.CFrame * lastCF:Inverse()
			root.CFrame = delta * root.CFrame
		end
		lastPart, lastCF = part, part.CFrame
	else
		lastPart, lastCF = nil, nil
	end
end)
~~~
(Move the platforms on the server so everyone sees the same thing.)

## Drawbridge / trapdoor
Same as a hinged door but rotate on X around the hinge edge (CFrame.Angles(math.rad(-90),0,0)).
`,
  },
  {
    id: 'cutscenes-camera',
    name: 'Cutscenes & camera work',
    cat: 'animation',
    summary: 'Intro flyovers, scripted cutscenes, letterbox bars, camera shake, menu cameras and smooth return to the player.',
    keywords: ['cutscene', 'cut scene', 'cinematic', 'camera', 'intro', 'flyover', 'fly over', 'camera shake', 'screen shake', 'menu camera', 'letterbox', 'trailer'],
    body: `
Cameras are client-only: use a LocalScript (StarterPlayerScripts or StarterGui).

## Cutscene along points
Create invisible anchored parts Workspace.Cutscene.Cam1, Cam2, Cam3… (Transparency 1, CanCollide false), each rotated to look where the shot should look (front face = view direction).
~~~lua
local TweenService = game:GetService("TweenService")
local camera = workspace.CurrentCamera
local folder = workspace:WaitForChild("Cutscene")

local function playCutscene()
	camera.CameraType = Enum.CameraType.Scriptable
	camera.CFrame = folder.Cam1.CFrame
	for i = 2, #folder:GetChildren() do
		local target = folder:FindFirstChild("Cam" .. i)
		if not target then break end
		local t = TweenService:Create(camera, TweenInfo.new(3, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut), { CFrame = target.CFrame })
		t:Play() t.Completed:Wait()
	end
	camera.CameraType = Enum.CameraType.Custom
end
playCutscene()
~~~
- Letterbox: two black Frames (Size {1,0},{0.12,0}) at top and bottom of a ScreenGui (IgnoreGuiInset true), tween in/out.
- Hide the HUD during cutscenes (set other ScreenGuis Enabled false) and lock movement: \`humanoid.WalkSpeed = 0\` locally, restore after.
- Let players skip with a "Skip" button.

## Camera shake
~~~lua
local RunService = game:GetService("RunService")
local function shake(intensity, duration)
	local start = os.clock()
	local conn
	conn = RunService.RenderStepped:Connect(function()
		local k = 1 - (os.clock() - start) / duration
		if k <= 0 then conn:Disconnect() return end
		local r = intensity * k
		camera.CFrame = camera.CFrame * CFrame.Angles(math.rad((math.random() - 0.5) * r), math.rad((math.random() - 0.5) * r), 0)
	end)
end
~~~

## Menu camera
While the main menu is open: Scriptable camera slowly orbiting the map (center * CFrame.Angles(0, t*0.05, 0) * CFrame.new(0, 40, 120) looking at center). Restore Custom when Play is pressed.

## Field of view kicks
Sprinting/dashing: tween camera.FieldOfView 70 → 85 and back — feels fast and costs nothing.
`,
  },
  {
    id: 'ui-animation',
    name: 'UI animation & juice',
    cat: 'animation',
    summary: 'Button hover/press bounce, popup open/close, slide-in panels, count-up numbers, shine sweeps and rotating gradients.',
    keywords: ['ui animation', 'button animation', 'hover', 'hover effect', 'bounce', 'pop up', 'popup', 'slide in', 'fade in', 'juice', 'juicy', 'tween ui', 'animated ui', 'shine', 'count up'],
    body: `
All in LocalScripts inside the ScreenGui. Use Back/Quad easing, 0.1–0.3 s — fast and snappy.

## Hover & press (scale with UIScale so layout doesn't shift)
~~~lua
local TweenService = game:GetService("TweenService")
local function juice(button)
	local scale = button:FindFirstChildOfClass("UIScale") or Instance.new("UIScale", button)
	local function to(s, t) TweenService:Create(scale, TweenInfo.new(t or 0.12, Enum.EasingStyle.Back, Enum.EasingDirection.Out), { Scale = s }):Play() end
	button.MouseEnter:Connect(function() to(1.06) end)
	button.MouseLeave:Connect(function() to(1) end)
	button.MouseButton1Down:Connect(function() to(0.92, 0.06) end)
	button.MouseButton1Up:Connect(function() to(1.06) end)
end
for _, b in script.Parent:GetDescendants() do
	if b:IsA("GuiButton") then juice(b) end
end
~~~

## Popup open/close
Open: Visible=true, UIScale 0.6→1 (Back Out 0.25 s), CanvasGroup GroupTransparency 1→0. Close: reverse with Quad In 0.15 s then Visible=false. Add a dim background Frame (black, Transparency 1→0.5).

## Slide-in panel
Start Position off-screen ({1.2,0},{0.5,0}) with AnchorPoint (0.5,0.5); tween to ({0.8,0},{0.5,0}) Quint Out 0.35 s.

## Number count-up
~~~lua
local function countTo(label, from, to, seconds)
	local v = Instance.new("NumberValue")
	v.Value = from
	v.Changed:Connect(function(x) label.Text = string.format("%d", math.floor(x)) end)
	local t = TweenService:Create(v, TweenInfo.new(seconds, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), { Value = to })
	t.Completed:Connect(function() v:Destroy() end)
	t:Play()
end
~~~
Pop the label (UIScale 1.25→1) when the value changes.

## Shine sweep on a button
UIGradient with Transparency keypoints [[0,1],[0.45,1],[0.5,0.4],[0.55,1],[1,1]] and white Color, Rotation 20; tween Offset from (-1,0) to (1,0) over 0.8 s every 2–3 s.

## Rotating rainbow border
UIStroke + UIGradient child with a rainbow ColorSequence; rotate the gradient's Rotation += 90*dt in RenderStepped.

## Notifications
Slide down from the top, wait 2.5 s, slide up and destroy. Queue them so they don't overlap.
`,
  },
];

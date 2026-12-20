import type { Skill } from './index';

export const MODEL_SKILLS: Skill[] = [
  {
    id: 'lowpoly-modeling',
    name: 'Low-poly modeling with parts',
    cat: 'models',
    summary: 'Blender-quality models from Parts, Wedges, Cylinders and Balls: block-out, proportions, detail passes, recipes.',
    keywords: ['model', 'prop', 'props', 'low poly', 'lowpoly', 'detailed', 'realistic', 'statue', 'furniture', 'crate', 'barrel', 'lamp', 'tower', 'castle', 'blender', 'sculpt', 'house', 'tree'],
    body: `
Build models the way a 3D artist works in Blender, using only Part (Block/Ball/Cylinder), WedgePart and CornerWedgePart.

## Workflow
1. **Block-out**: 3–8 big shapes that read as the object from far away (silhouette first). Get the proportions right before any detail.
2. **Secondary shapes**: break up flat faces — trims, bevels, frames, caps, legs, handles.
3. **Detail pass**: small accents only where the eye lands (top, front, edges). Stop before it looks noisy.
4. **Color & material pass**: 3–5 colors per model (one base, one dark, one light, one accent). Vary Material (Wood, WoodPlanks, Brick, Slate, Metal, Fabric, Neon for emissive bits).
5. **Group** everything in a Model with a clear name; put children in ONE create_instances call with nested children, and use the \`offset\` argument to place the whole model.

## Rules that make parts look modeled, not "stacked boxes"
- **Overlap** parts slightly (0.05–0.2 studs) so there are no hairline gaps or z-fighting faces. Never put two coplanar faces in exactly the same place.
- **Bevel trick**: a block edge reads as beveled when you lay a thin WedgePart or a slightly smaller, slightly lighter block along it.
- **Chamfered corners**: 4 WedgeParts (rotated 0/90/180/270 on Y) around a box make an octagon-like shape.
- **Round things**: a Cylinder (axis along X) rotated [0,0,90] stands upright. Stack 2–3 cylinders of shrinking diameter for a tapered column. Balls squashed (Size [4,2,4]) make domes, bushes and cushions.
- **Wedge slopes** rise toward +Z (low edge at -Z). Rotate on Y (0/90/180/270) to face other ways; two wedges back to back make a roof ridge.
- **Scale**: a character is ~5 studs tall, a door 4×7, a table 4×3 high, a chair seat 2 high, a ceiling 12–14 high, a tree 12–30 tall.
- **Small decor**: CanCollide=false, CastShadow=false for tiny pieces (flowers, trims) — faster and nicer to walk through.
- **Anchored=true** on everything static.

## Recipes (center positions; build at origin and use offset)
- **Wooden crate (4×4×4)**: core Block 3.8³ WoodPlanks #a0703c; 12 edge beams 0.5×0.5×4.1 Wood #6e4a26 along every edge; one diagonal brace (Orientation [0,0,45]) on two faces.
- **Barrel**: Cylinder Size [4,3,3] Orientation [0,0,90] Wood #8a5a2b; two rings Cylinder [0.3,3.15,3.15] Metal #4a4a4a at Y ±1.2.
- **Street lamp**: base Cylinder [0.6,1.6,1.6] upright; pole Cylinder [9,0.5,0.5] upright Metal #2b2b2b; arm Block 2×0.3×0.3; lamp head Block 1.2×0.6×1.2 + Neon Block 1×0.15×1 underneath #fff2c2 with a PointLight (Brightness 2, Range 18, Color #ffd9a0, Shadows true).
- **Stylized tree**: trunk Cylinder upright Size [8,1.4,1.4] Wood #6b4423; 3–5 Balls for the crown (Size 6–9, Grass/LeafyGrass, two greens #4caf50 #2e7d32) clustered and overlapping, slightly random sizes and offsets.
- **Rock**: 3 Blocks of different sizes rotated by random-looking angles ([12,35,-8], [-20,70,15]…) overlapping, Slate/Rock #7d7f86/#5f6168.
- **Fence**: post 0.6×4×0.6 every 6 studs; 2 rails 6×0.4×0.3 between posts — build one segment then duplicate_instances with offset [6,0,0] and count.

## Make it look finished
- Add 1–2 PointLights/SurfaceLights for warmth, a Neon accent, and props around big objects (crates by a house, rocks around a tree).
- Name parts meaningfully (Trunk, Crown1, Lamp, Glass) so the user can edit them.
`,
  },
  {
    id: 'blender-meshes',
    name: 'Blender meshes for Roblox',
    cat: 'models',
    summary: 'Make custom meshes in Blender (incl. writing a Blender Python script for the user), export FBX/OBJ, import as MeshParts in Roblox Studio.',
    keywords: ['blender', 'mesh', 'meshpart', 'fbx', 'obj', 'import 3d', 'custom model', 'sculpt', 'smooth model', 'high quality model', 'bpy'],
    body: `
Zest can't create MeshParts directly (meshes must be uploaded to Roblox). For shapes parts can't make (smooth organic shapes, characters, sculpted rocks), use Blender and Roblox Studio's 3D Importer. You can still help:

## 1. Build a placeholder in Zest
Build the object from parts at the right size and position, named e.g. "Statue_Placeholder", inside a Model. The user swaps it for the mesh later, so gameplay scripts keep working.

## 2. Give the user a Blender Python script (if they want a generated mesh)
Write a complete bpy script in your reply (they paste it in Blender → Scripting → New → Run). Rules:
- Start with \`import bpy, bmesh, math\`; clear the default scene objects (\`bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()\`).
- Build with primitives (\`bpy.ops.mesh.primitive_cylinder_add\`, \`primitive_uv_sphere_add\`, \`primitive_cube_add\`), modifiers (Bevel, Subdivision with levels 1–2, Solidify, Array, Mirror) and \`bpy.ops.object.modifier_apply\`.
- Join parts (\`bpy.ops.object.join()\`), apply transforms (\`bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)\`), shade smooth/auto smooth.
- Plain material colors don't carry over reliably: for a one-color mesh tell them to set the MeshPart's Color in Studio; for several colors, bake or paint an image texture (UV unwrap → Smart UV Project) and export it with the mesh.
- End by exporting: \`bpy.ops.export_scene.fbx(filepath=bpy.path.abspath('//model.fbx'), use_selection=False, apply_scale_options='FBX_SCALE_UNITS')\` and tell them to save the .blend first (the // path is next to it).
- Keep it under 20,000 triangles per mesh (Roblox's limit); low-poly is fine and fast.

## 3. Import into Roblox Studio
- Scale: Blender 1 m ≈ 3.57 studs (1 stud = 0.28 m). Easiest: model in Blender at "stud scale" (a 5-unit-tall character) and import with the 3D Importer's scale untouched, then resize in Studio.
- Studio: Avatar/Home → Import 3D → pick the .fbx → check the preview → Insert. It becomes a MeshPart (with textures if exported).
- Put it where the placeholder was (copy the placeholder's CFrame), delete the placeholder, keep the same name.
- Set CollisionFidelity to Hull or Box for performance unless precise collision is needed, and RenderFidelity Automatic.

## Tips to share
- Origins at the base of the object make placing easy.
- Apply all transforms before export; fix normals (Mesh → Normals → Recalculate Outside).
- For many copies of the same mesh, upload once and duplicate the MeshPart (it reuses the asset).
`,
  },
  {
    id: 'nature-environment',
    name: 'Nature & landscapes',
    cat: 'models',
    summary: 'Trees, bushes, rocks, flowers, water, cliffs, islands, hills and paths that look natural, built from parts.',
    keywords: ['nature', 'forest', 'tree', 'trees', 'bush', 'rock', 'rocks', 'flower', 'grass', 'water', 'lake', 'river', 'island', 'mountain', 'hill', 'cliff', 'landscape', 'terrain', 'beach', 'jungle', 'park', 'garden'],
    body: `
## Natural look = variation
Nothing in nature repeats exactly. For every repeated thing vary size (±30%), rotation (random-looking Y angles like 17, 73, 141, 238), and shade (2–3 close colors). Cluster objects in groups of 3–7 with open space between clusters.

## Palette
- Grass #5aa04a / #4c8c3f / #6bb352 (Grass/LeafyGrass)
- Dark leaves #2e7d32, light leaves #66bb6a, autumn #e07a2e #c94a2a #f2b134
- Bark #6b4423 / #5a3a1e (Wood)
- Rock #7d7f86 / #63656c / #8e8a80 (Slate, Rock, Basalt)
- Sand #e8d29a (Sand), dirt path #8b6b47 (Ground/Mud)
- Water #3fa7d6 (Glass, Transparency 0.3, Reflectance 0.2) or #2d8bc9 SmoothPlastic Transparency 0.25

## Pieces
- **Pine**: trunk Cylinder upright [10,1.2,1.2]; 4 stacked "tiers" made of a squashed Ball or 4 WedgeParts forming a pyramid, each tier smaller and higher.
- **Round tree**: trunk + 3–5 overlapping Balls (6–10 studs).
- **Bush**: 2–3 Balls 3–5 studs, half sunk in the ground.
- **Flowers**: stem Cylinder [1.2,0.15,0.15] + Ball 0.6 colored, CanCollide false, CastShadow false. Scatter in patches.
- **Rocks**: 2–4 rotated Blocks overlapping; partially below ground so they look embedded.
- **Cliff**: big Blocks of Slate/Rock stepped and rotated a few degrees each, overlapping, with lighter tops.
- **Hill**: overlapping squashed Balls (Size [60,14,50]) of Grass sunk into the ground; or terraced Blocks with WedgePart slopes between levels.
- **Water**: one large thin part (Size [80,1,60]) at Y≈-0.3, Glass/SmoothPlastic, Transparency 0.25–0.35, CanCollide false, plus a darker part below for depth. Add a shore of Sand around it.
- **Path**: chain of flat Blocks [6,0.2,6] slightly rotated, Ground/Pavement/Cobblestone, a bit lower than the grass edge.

## Real terrain (optional)
The editor has no Terrain, but you can give the user a one-time Roblox Studio Command Bar snippet that bakes terrain permanently, e.g.:
~~~lua
local t = workspace.Terrain
t:FillBlock(CFrame.new(0, -6, 0), Vector3.new(400, 12, 400), Enum.Material.Grass)
t:FillBall(Vector3.new(60, -4, 40), 30, Enum.Material.Grass)
t:FillBlock(CFrame.new(-40, -3, -30), Vector3.new(60, 6, 40), Enum.Material.Water)
~~~
Tell them: View → Command Bar, paste, press Enter, then delete the parts it replaces.

## Lighting for nature
Atmosphere (Density 0.3, Haze 1, Color #c7d9e8), ClockTime 15, OutdoorAmbient #8c9aa6, SunRaysEffect (Intensity 0.08). Fog via Atmosphere, not FogEnd.
`,
  },
  {
    id: 'buildings-interiors',
    name: 'Buildings & interiors',
    cat: 'models',
    summary: 'Houses, shops, castles and rooms on a stud grid: walls, floors, doors, windows, roofs, stairs and furnished interiors.',
    keywords: ['house', 'building', 'home', 'room', 'interior', 'shop', 'store', 'castle', 'tower', 'school', 'hospital', 'cafe', 'restaurant', 'city', 'town', 'village', 'wall', 'roof', 'stairs', 'door', 'window', 'apartment', 'office', 'lobby', 'mansion'],
    body: `
## Grid & sizes
- Work on a 1-stud grid; plan rooms in multiples of 4.
- Walls 1 stud thick, 12–14 studs tall per floor. Floors/ceilings 1 stud.
- Doors 4–5 wide × 7–8 tall. Windows 4×4 or 6×4, bottom edge ~3 studs above the floor.
- Stairs: steps 1 tall × 2 deep (or a WedgePart ramp for simplicity). Railings 3 tall.
- Leave doorways at least 5 wide so characters (2 studs wide) never get stuck.

## Building walls with openings
Make each wall from pieces around the opening instead of one big block: left piece, right piece, top piece (lintel) above the door/window. For windows add a Glass pane (Transparency 0.4, Reflectance 0.2, CanCollide true) and a trim frame 0.3 thick in a contrasting color.

## Roofs
- Gable: two WedgeParts back to back along the ridge (or two rotated Blocks at ±30° on X/Z), overhanging the walls by 1–2 studs, darker color (#5b3a29, #3e4a5c, #8b2f2f).
- Flat roof: a Block plus a 1-stud parapet around the edge.

## Interiors that feel lived in
- Floor material differs per room (WoodPlanks living room, Marble/Slate kitchen, Fabric carpet as a thin rug part).
- Furniture recipes: table = top 6×0.4×3 + 4 legs 0.4×2.6×0.4; chair = seat 2×0.3×2 + back 2×2.5×0.3 + legs; bed = frame 5×1×8, mattress 4.8×0.8×7.8 Fabric white, pillow, blanket in an accent color; shelves with small colored blocks as books.
- Lighting: SurfaceLight on ceiling panels (Face Bottom, Brightness 1.5, Range 16) or PointLights in lamps. Warm #ffd9a0 for homes, cool #dde8ff for offices/labs.
- Add clutter in small groups (plants in corners, rugs, frames on walls) — 3–6 props per room.

## Exterior polish
- Foundation/base strip 1 stud tall in stone around the bottom.
- Corner trims and a band between floors in a contrasting color.
- Path to the door, a lamp by the entrance, bushes along the walls.

## Organization
Model "House" → Models "Walls", "Roof", "Interior", "Doors" so the user can hide or edit groups. Doors that open should be their own Model with a hinge part (see doors skill).
`,
  },
  {
    id: 'vehicles-machines',
    name: 'Vehicles & machines',
    cat: 'models',
    summary: 'Cars, trucks, boats, planes, rockets and machinery as detailed static models, plus simple drivable setups.',
    keywords: ['car', 'vehicle', 'truck', 'bus', 'boat', 'ship', 'plane', 'airplane', 'jet', 'helicopter', 'rocket', 'spaceship', 'train', 'tank', 'bike', 'kart', 'machine', 'robot', 'drive', 'driving'],
    body: `
## Proportions
- Car: 6–7 wide, 13–15 long, 4–5 tall; wheels diameter 2.5–3, 1 thick. Truck: 8 wide, 22 long.
- A Cylinder's axis is X, so a wheel on a car that faces -Z is Size [1, 3, 3] with no rotation (the axle runs left-right along X).
- Leave the cabin open or use Glass (Transparency 0.4) windows so it reads as a vehicle.

## Car recipe (centered at origin, facing -Z)
- Body: Block 6.4×1.6×14 at Y 2, SmoothPlastic, main color.
- Cabin: Block 5.8×1.8×6.5 at Y 3.7, Z +0.8; front/back windshields as WedgeParts so the cabin slopes.
- Hood/trunk lines: thin darker Blocks; bumpers 6.6×0.6×0.6 at Z ±7 (Metal).
- Wheels: 4 × Cylinder [1,2.8,2.8] at X ±3.1, Y 1.4, Z ±4.5, Color #1e1e1e; hubcaps Cylinder [1.05,1.4,1.4] Metal.
- Lights: headlights Neon #fff6d5 0.2 thick at the front with a SpotLight (Face Front, Angle 45, Range 30); tail lights Neon #ff2a2a.
- Group as Model "Car" with a part named "Body"; keep everything Anchored for a static prop.

## Drivable vehicles
Real driving needs a VehicleSeat + constraints, which this editor can't create. Options:
1. Build the car here as a nice static model; tell the user to add the Roblox "Jeep" chassis from the Creator Store and copy the body on top, or
2. Make a simple scripted kart: unanchored Body with a Seat, WeldConstraints from every part to Body, and a Script that reads the sitting player's input via a RemoteEvent and drives Body with LinearVelocity/AngularVelocity created in the script (server owns physics: SetNetworkOwner(player) for smooth control).

## Machines & sci-fi
- Robots: boxy torso, cylinder joints (darker, Metal), glowing Neon eyes/panels, small antenna Balls.
- Spaceships: elongated body from Blocks + WedgeParts for a pointed nose, wings as flat WedgeParts, engine Cylinders at the back with Neon cores and a ParticleEmitter for exhaust (see particle-vfx).
- Panels & greebles: rows of thin Blocks/Cylinders in 2 shades break up big flat surfaces.
`,
  },
  {
    id: 'characters-npcs',
    name: 'Characters & NPC rigs',
    cat: 'models',
    summary: 'Real animated NPCs from HumanoidDescription, R15 default animation ids, name tags, dialog prompts, and blocky stylized characters.',
    keywords: ['npc', 'character', 'person', 'villager', 'shopkeeper', 'guard', 'enemy', 'zombie', 'monster', 'boss', 'dummy', 'rig', 'humanoid', 'avatar', 'mannequin', 'statue of a person'],
    body: `
## Best way: build the NPC in a script (real rig, animates, walks)
Parts-built "characters" can't animate. A Script can create a full R15 rig with Roblox's default look:
~~~lua
-- Script in ServerScriptService: spawns a friendly NPC at a marker part.
local Players = game:GetService("Players")
local marker = workspace:WaitForChild("NPCSpawn") -- an anchored, invisible part

local desc = Instance.new("HumanoidDescription")
desc.HeadColor = Color3.fromRGB(255, 204, 153)
desc.TorsoColor = Color3.fromRGB(52, 120, 220)
desc.LeftArmColor = desc.HeadColor
desc.RightArmColor = desc.HeadColor
desc.LeftLegColor = Color3.fromRGB(40, 40, 60)
desc.RightLegColor = desc.LeftLegColor

local npc = Players:CreateHumanoidModelFromDescription(desc, Enum.HumanoidRigType.R15)
npc.Name = "Guide"
npc.Humanoid.DisplayName = "Guide"
npc:PivotTo(marker.CFrame + Vector3.new(0, 3, 0))
npc.Parent = workspace
npc.HumanoidRootPart:SetNetworkOwner(nil) -- server controls it

-- Idle animation (Roblox's own R15 animations)
local animator = npc.Humanoid:FindFirstChildOfClass("Animator") or Instance.new("Animator", npc.Humanoid)
local idle = Instance.new("Animation")
idle.AnimationId = "rbxassetid://507766388"
local track = animator:LoadAnimation(idle)
track.Looped = true
track:Play()
~~~
In the editor, create the marker part ("NPCSpawn", Transparency 1, CanCollide false, Anchored) where the NPC should stand.
To use a real player's look: \`Players:GetHumanoidDescriptionFromUserId(userId)\` (wrap in pcall).

## Roblox's default R15 animation ids (free to use)
idle 507766388 (and 507766666), walk 507777826, run 507767714, jump 507765000, fall 507767968, climb 507765644, sit 2506281703, wave 507770239, point 507770453, cheer 507770677, laugh 507770818, dance 507771019, dance2 507776043, dance3 507777268. Use as "rbxassetid://<id>".

## Making NPCs walk
\`npc.Humanoid:MoveTo(position)\` then \`npc.Humanoid.MoveToFinished:Wait()\`; play walk (507777826) while moving and stop it after. For obstacles use PathfindingService (see npc-ai).

## Talk & interact
- ProximityPrompt in the HumanoidRootPart (ActionText "Talk", ObjectText the NPC's name, HoldDuration 0).
- On Triggered, FireClient a RemoteEvent to show a dialog box (see notifications-dialog) — keep dialog text in a ModuleScript table.
- Name tag: Humanoid.DisplayName shows automatically; for a styled one use a BillboardGui on the Head (Size {0,200},{0,50}, StudsOffset [0,2.5,0], AlwaysOnTop) with a TextLabel (FredokaOne, TextStrokeTransparency 0.5).

## Stylized blocky statues (no animation needed)
For decoration only, build a 5-stud figure from parts: legs 1×2×1 each, torso 2×2×1, arms 1×2×1, head Ball/Block 1.2. Group as a Model. Use for statues, mannequins, scarecrows.
`,
  },
  {
    id: 'level-design',
    name: 'Level & map design',
    cat: 'models',
    summary: 'Layouts that play well: spawn areas, landmarks, paths, sightlines, pacing, safe jump distances and scale.',
    keywords: ['map', 'level', 'world', 'lobby', 'spawn', 'arena', 'layout', 'zone', 'area', 'island', 'hub', 'design the map', 'open world', 'dungeon', 'maze'],
    body: `
## Start with the player's first 10 seconds
- Spawn on a clear, well-lit platform facing the main attraction. Put the most interesting thing in the first view.
- One obvious path forward (lighter color, lights, arrows, a gate). Signs (SurfaceGui text) for key places.
- A lobby/hub should be compact (60–120 studs across) with everything within a short walk.

## Layout principles
- **Landmarks**: one tall, unique object per zone (tower, giant tree, statue) so players orient themselves.
- **Paths & loops**: paths 8–12 studs wide; avoid dead ends unless they reward (chest, secret).
- **Zones**: give each zone its own palette and lighting so players feel progress (green meadow → orange desert → blue ice → purple lava).
- **Sightlines**: from each zone you should see the next one.
- **Borders**: invisible walls (Transparency 1, CanCollide true) or natural ones (cliffs, water, fences) — never let players fall off the world by accident.
- **Kill plane**: a big part far below (Y -50) with a script that respawns (or rely on FallenPartsDestroyHeight).

## Movement numbers (default character: WalkSpeed 16, JumpPower 50)
- Max jump height ≈ 7 studs; comfortable step-up ≤ 4.
- Horizontal running jump ≈ 12–14 studs edge to edge; use 6–9 for easy, 10–12 for hard.
- Characters are 2 wide × 5 tall: corridors ≥ 5 wide, doorways ≥ 5 wide × 7 tall.

## Pacing
Easy → harder → rest area (checkpoint, shop, view) → harder. Introduce one new idea per section, then combine ideas.

## Finishing a map
Decorate edges and corners, add lights along paths, ambient sound (see sound-design), and a nice Lighting mood (see lighting-atmosphere). Set Workspace.Camera to a good overview so Studio opens looking at it.
`,
  },
  {
    id: 'colors-materials',
    name: 'Color palettes & materials',
    cat: 'models',
    summary: 'Ready-made palettes by mood (cartoon, pastel, neon, fantasy, horror, sci-fi) and when to use each Roblox material.',
    keywords: ['color', 'colors', 'colour', 'palette', 'material', 'materials', 'style', 'theme', 'aesthetic', 'pastel', 'neon', 'cute', 'look better', 'prettier', 'beautiful', 'polish'],
    body: `
## Rules
- 60/30/10: one dominant color, one support, one accent. Accent marks what matters (buttons, goals, danger).
- Keep saturation consistent across the scene; one or two saturated accents pop against muted bases.
- Danger = red/orange Neon; safe/goal = green/gold; interactive = bright and lit.

## Palettes (hex)
- **Cartoon bright**: #4cc9f0 #f72585 #ffd60a #80ed99 #ff9f1c, base #f1f5f9
- **Pastel cute**: #ffc8dd #bde0fe #a2d2ff #cdb4db #ffafcc, base #fff7ed
- **Neon cyber**: base #0b0f1a #141a2a, neon #00f5ff #ff00e5 #7cff00, metal #2a3142
- **Fantasy**: stone #8d8a83, moss #5b7d3a, roof #7a2e2e, gold #e0b04a, magic #8f6bff
- **Horror**: #1b1c1f #2c2b29 #3d3a34, blood #8a0b0b, sick #6b7a4a, light #d9c7a1 (dim)
- **Sci-fi clean**: #e9eef5 #c7d1de #2f80ed #56ccf2, accent #ff6b35
- **Desert**: #e8c48a #d9a25f #b5743a, sky #9ad0f5, cactus #4f8a3b
- **Winter**: #f3f7fb #cfe3f2 #8fb8d8, wood #6e4b2a, warm light #ffcf8a

## Materials
- SmoothPlastic: clean modern/cartoon look (most UI-like games). Plastic: classic.
- Neon: glowing (signs, lava, lasers, magic) — pair with a PointLight of the same color.
- Glass: windows, ice, water (with Transparency 0.3–0.5).
- Wood / WoodPlanks: furniture, floors, cabins. Brick, Cobblestone, Slate, Granite, Marble, Concrete, Pavement, Asphalt for buildings and streets.
- Grass, LeafyGrass, Ground, Mud, Sand, Snow, Ice, Glacier, Rock, Basalt, Sandstone, Limestone for nature.
- Metal, DiamondPlate, CorrodedMetal, Foil for industrial; ForceField for shields/holograms; CrackedLava for lava.

## Fast "make it prettier" pass
1. Replace default grey parts with the palette. 2. SmoothPlastic for anything stylized. 3. Add Neon accents + lights. 4. Lighting mood + Atmosphere. 5. Small props at edges.
`,
  },
  {
    id: 'obstacle-parts',
    name: 'Obstacle & interactive parts',
    cat: 'models',
    summary: 'Kill bricks, lava, spinners, moving platforms, conveyors, jump pads, trampolines, lasers and doors that work in Roblox.',
    keywords: ['kill brick', 'killbrick', 'lava', 'spinner', 'spinning', 'moving platform', 'conveyor', 'jump pad', 'bounce', 'trampoline', 'laser', 'trap', 'obstacle', 'obstacles', 'disappearing', 'falling platform', 'teleport', 'portal'],
    body: `
Use ONE script per obstacle type that finds all parts by name or folder, instead of a script inside every part.

## Kill bricks / lava
Put them in Workspace.Obstacles.KillBricks (Neon #ff3b30 or CrackedLava). Script in ServerScriptService:
~~~lua
local folder = workspace:WaitForChild("Obstacles"):WaitForChild("KillBricks")
local function hook(part)
	if not part:IsA("BasePart") then return end
	part.Touched:Connect(function(hit)
		local hum = hit.Parent and hit.Parent:FindFirstChildOfClass("Humanoid")
		if hum and hum.Health > 0 then hum.Health = 0 end
	end)
end
for _, p in folder:GetDescendants() do hook(p) end
folder.DescendantAdded:Connect(hook)
~~~

## Conveyor
Anchored part with \`part.AssemblyLinearVelocity = part.CFrame.LookVector * 20\` set once from a script (anchored parts keep it and push players). Add an arrow Texture/Decal or stripes.

## Jump pad
Touched → set the character's HumanoidRootPart.AssemblyLinearVelocity = Vector3.new(0, 100, 0) (use a debounce per character). Neon green top + ParticleEmitter sparkles.

## Spinners (kill bars)
Anchored bar rotated every frame on the client for smoothness, or on the server with a Heartbeat loop:
~~~lua
local RunService = game:GetService("RunService")
local spinners = workspace.Obstacles.Spinners:GetChildren()
RunService.Heartbeat:Connect(function(dt)
	for _, s in spinners do
		s.CFrame = s.CFrame * CFrame.Angles(0, math.rad(90) * dt, 0)
	end
end)
~~~
(Name the bar parts; for a Model use PivotTo.)

## Moving platforms
TweenService between two positions (repeat, reverse). Players slide off anchored tweened parts, so add the "carry the player" LocalScript from the doors-platforms skill.

## Disappearing / falling platforms
On touch: tween Transparency to 0.8 over 0.4 s, CanCollide=false, wait 2 s, restore. Use a per-part debounce.

## Teleport pads / portals
Two parts "PortalA"/"PortalB"; on touch PivotTo the character to the other pad + Vector3.new(0,4,0); 1 s cooldown per player. Add a swirling Beam or ParticleEmitter (see vfx skills).

## Lasers
Neon thin part or a Beam between two Attachments; toggle on/off with a loop (task.wait(1.5)) and change Transparency + CanTouch together.
`,
  },
];

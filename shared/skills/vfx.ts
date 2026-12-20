import type { Skill } from './index';

export const VFX_SKILLS: Skill[] = [
  {
    id: 'particle-vfx',
    name: 'Particle VFX recipes',
    cat: 'vfx',
    summary: 'ParticleEmitter recipes for fire, smoke, magic, aura, sparkles, confetti, explosions, dust, rain and snow, with built-in textures.',
    keywords: ['particle', 'particles', 'vfx', 'effect', 'effects', 'fire', 'smoke', 'magic', 'aura', 'sparkle', 'sparkles', 'confetti', 'explosion', 'explode', 'dust', 'rain', 'snow', 'embers', 'fireflies', 'portal', 'campfire', 'torch', 'potion', 'glow', 'spell', 'fx'],
    body: `
A ParticleEmitter lives in a part (emits from its volume) or an Attachment (emits from a point). Make emitters with create_instances as children of the part/Attachment.

## Properties that matter
- Size / Transparency: NumberSequence — a number, or keypoints over each particle's life: [[0,0.5],[0.3,2],[1,0]] grows then shrinks; [[0,0],[0.7,0.2],[1,1]] fades out.
- Color: ColorSequence — "#ffffff", ["#ffe08a", "#ff5a1f"], or [[0,"#fff"],[0.4,"#ffb13b"],[1,"#d1220f"]].
- LightEmission 1 = additive glow (fire, magic). LightInfluence 0 = ignores scene darkness (VFX stay bright at night).
- Rate (per second), Lifetime [min,max], Speed [min,max], SpreadAngle [x,y] degrees, EmissionDirection (Top default), Shape Box/Sphere/Cylinder/Disc, ShapeStyle Volume/Surface.
- Acceleration [0,-30,0] gravity / [0,6,0] rising; Drag slows; RotSpeed [-90,90] spin; Rotation [0,360] random start.
- Brightness >1 with LightEmission makes very hot cores; ZOffset 1–2 draws VFX in front of their part.
- For bursts: Rate 0 and call \`emitter:Emit(30)\` from a script.

## Built-in textures (no upload needed)
- rbxasset://textures/particles/sparkles_main.dds — soft star sparkle (default)
- rbxasset://textures/particles/fire_main.dds — flame
- rbxasset://textures/particles/smoke_main.dds — soft smoke puff
- rbxasset://textures/particles/forcefield_glow_main.dds — round glow
- rbxasset://textures/particles/forcefield_vortex_main.dds — swirl
- rbxasset://textures/particles/explosion01_core_main.dds, explosion01_smoke_main.dds, explosion01_shockwave_main.dds, explosion01_implosion_main.dds
If the user gives decal ids, use "rbxassetid://<id>".

## Recipes (props for one emitter; stack 2–3 emitters for richer effects)
- **Campfire flame**: Texture fire_main, Color [[0,"#fff3b0"],[0.3,"#ffab2e"],[1,"#c4280b"]], Size [[0,1.6],[1,0.2]], Transparency [[0,0.2],[1,1]], LightEmission 1, Lifetime [0.6,1], Speed [3,5], SpreadAngle [12,12], Rate 40, Acceleration [0,4,0], RotSpeed [-60,60]. Add a PointLight #ff9a3c Brightness 2 Range 14 and an embers emitter (sparkles_main, Size 0.15, Rate 8, Speed [6,10], Lifetime [1.5,2.5], Color #ffb347, LightEmission 1, Acceleration [0,2,0], SpreadAngle [30,30]).
- **Smoke column**: smoke_main, Color "#5a5a5a", Size [[0,2],[1,7]], Transparency [[0,0.6],[1,1]], Lifetime [3,5], Speed [3,5], Rate 8, RotSpeed [-20,20], Rotation [0,360], Acceleration [1,1.5,0].
- **Magic aura** (around a character/crystal): forcefield_glow_main, Color ["#9d7bff","#4cc9f0"], Size [[0,0],[0.3,1.2],[1,0]], LightEmission 1, LightInfluence 0, Shape Sphere, ShapeStyle Surface, Speed [0.5,1], Lifetime [1,1.5], Rate 25, Drag 2.
- **Sparkle pickup/coin**: sparkles_main, Color "#ffe14d", Size [[0,0],[0.5,0.6],[1,0]], LightEmission 1, Lifetime [0.6,1], Speed [1,2], SpreadAngle [180,180], Rate 10.
- **Confetti burst**: no texture change, Size 0.4, Color keypoints of 4–5 bright colors, Lifetime [2,3], Speed [25,40], SpreadAngle [40,40], Acceleration [0,-35,0], Drag 1, RotSpeed [-300,300], Rotation [0,360], Orientation VelocityPerpendicular, Rate 0 → Emit(80) on win.
- **Explosion** (Rate 0, Emit on cue): core (explosion01_core_main, Size [[0,4],[1,10]], Color ["#fff4c2","#ff6a00"], LightEmission 1, Lifetime [0.3,0.5], Speed 0) + smoke (explosion01_smoke_main, Size [[0,5],[1,14]], Color "#3a3a3a", Transparency [[0,0.3],[1,1]], Lifetime [1.5,2.5], Speed [8,15], SpreadAngle [180,180], Drag 3) + debris sparks (sparkles_main Size 0.3, Speed [40,60], Acceleration [0,-60,0], Lifetime [0.6,1]).
- **Dust kick**: smoke_main, Color "#c9b79c", Size [[0,0.5],[1,2.5]], Transparency [[0,0.5],[1,1]], Lifetime [0.6,1], Speed [2,4], SpreadAngle [60,10], Rate 0 → Emit(6) on landing/footsteps.
- **Rain**: big invisible part 120×1×120 high above the player (move it with the camera in a LocalScript), Size 0.1, Texture sparkles_main, Color "#a8c8ff", Transparency 0.4, Speed [80,100], EmissionDirection Bottom, Lifetime [1,1.2], Rate 600, Orientation VelocityParallel. Snow: Size 0.25, Speed [6,10], Rate 200, Acceleration [1,0,0], RotSpeed [-40,40].
- **Fireflies**: forcefield_glow_main, Color "#d4ff6b", Size 0.25, LightEmission 1, LightInfluence 0, Speed [0.5,1.5], SpreadAngle [180,180], Lifetime [4,6], Rate 3, Shape Box on a large zone part.
- **Portal swirl**: forcefield_vortex_main, Color ["#7b2ff7","#00e5ff"], Size [[0,6],[1,1]], Orientation FacingCamera, RotSpeed [180,240], LightEmission 1, Lifetime [0.8,1.2], Speed 0, Rate 12 — plus Beams around the ring (see beams-trails).

## Triggering from scripts
~~~lua
local emitter = workspace.Effects.Burst.Attachment.ParticleEmitter
emitter:Emit(40)
~~~
Do bursts on the client (FireAllClients with a position) when many players should see them, to keep the server light.

## Taste
- Less is more: 20–60 particles alive per effect; huge Rates tank FPS on phones.
- Contrast: bright core + darker/colored outer + a few sparks reads as "AAA".
- Match the effect's PointLight color to its particles.
`,
  },
  {
    id: 'beams-trails',
    name: 'Beams & trails',
    cat: 'vfx',
    summary: 'Lasers, light shafts, ropes, energy links, portals with Beams; sword slashes, dash streaks and speed lines with Trails.',
    keywords: ['beam', 'beams', 'laser', 'lasers', 'trail', 'trails', 'rope', 'light shaft', 'god ray', 'lightning', 'slash', 'sword trail', 'speed lines', 'dash', 'energy', 'tether', 'zipline'],
    body: `
Both need two Attachments. Create them in ONE create_instances call: the part, its Attachments (Position is relative to the part, in studs), then the Beam/Trail with Attachment0/Attachment1 set to the Attachment names (nearby names resolve automatically).

Example item:
~~~json
{"class":"Part","name":"LaserEmitter","parent":"Workspace","props":{"Position":[0,4,0],"Size":[1,1,1],"Anchored":true,"Material":"Metal"},
 "children":[
  {"class":"Attachment","name":"A0","props":{"Position":[0,0,-0.5]}},
  {"class":"Attachment","name":"A1","props":{"Position":[0,0,-40]}},
  {"class":"Beam","name":"Laser","props":{"Attachment0":"A0","Attachment1":"A1","Color":"#ff2a2a","Width0":0.3,"Width1":0.3,"LightEmission":1,"LightInfluence":0,"Transparency":0,"FaceCamera":true}}
 ]}
~~~

## Beam recipes
- **Laser**: Width 0.2–0.4, LightEmission 1, LightInfluence 0, FaceCamera true, solid color; add a second wider (Width 1) beam with Transparency 0.7 for glow.
- **Light shaft / god ray**: from a window down to the floor, Width0 4 Width1 7, Color "#fff1c9", Transparency [[0,0.6],[1,1]], LightEmission 1, FaceCamera false.
- **Rope / cable**: CurveSize0 -3 and CurveSize1 3 for a sag, Width 0.2, dark color, LightInfluence 1, Segments 20.
- **Energy link / tether**: Texture sparkles_main, TextureMode Wrap, TextureLength 4, TextureSpeed 2, LightEmission 1, Color ["#4cc9f0","#b5179e"].
- **Portal ring**: 4–6 short curved beams around a circle of Attachments with TextureSpeed for motion.
- Scrolling texture: TextureSpeed (units per second), TextureMode Wrap with TextureLength = repeat size.

## Trails
Attachments at the two edges of the moving thing (e.g. blade base and tip, or left/right of a character's root):
- **Sword slash**: Lifetime 0.2, Color ["#ffffff","#7fd4ff"], Transparency [[0,0.2],[1,1]], LightEmission 1, MinLength 0.05, FaceCamera false, WidthScale [[0,1],[1,0]].
- **Dash streak** on HumanoidRootPart: Attachments at Y ±1; Lifetime 0.3, Enabled only while dashing.
- **Speed lines on vehicles**: thin trails at wingtips/wheels, Lifetime 0.5, Transparency [[0,0.5],[1,1]].
Trails only draw while the part moves; toggle Enabled from scripts for abilities.

## Lightning bolt (script)
Create a chain of short Neon parts or Beams between random jittered points from A to B, show for 0.1 s with a white flash (see hit-effects), then destroy. Regenerate the points each strike.
`,
  },
  {
    id: 'lighting-atmosphere',
    name: 'Lighting moods & post effects',
    cat: 'vfx',
    summary: 'Exact Lighting, Atmosphere, Bloom, ColorCorrection, SunRays and DepthOfField settings for day, golden hour, night, neon, horror, underwater.',
    keywords: ['lighting', 'light', 'atmosphere', 'mood', 'sunset', 'sunrise', 'golden hour', 'night', 'dark', 'day', 'fog', 'foggy', 'bloom', 'color correction', 'sun rays', 'depth of field', 'post processing', 'graphics', 'realistic', 'cinematic', 'beautiful', 'ambient', 'shadows'],
    body: `
Set these on Lighting with update_instances, and create Atmosphere/Sky/effects inside Lighting with create_instances. Use Technology "Future" for the best lights and shadows.

## Presets
**Bright day (cartoon/sim)**: Lighting ClockTime 14, Brightness 2.5, Ambient #6e6e6e, OutdoorAmbient #8c8c8c, GlobalShadows true. Atmosphere Density 0.25, Offset 0.1, Color #c7dcf0, Decay #7f99b3, Glare 0, Haze 0.5. ColorCorrection Saturation 0.15, Contrast 0.05. Bloom Intensity 0.4, Size 24, Threshold 1.8.

**Golden hour**: ClockTime 17.6, Brightness 2.2, Ambient #5a4a3c, OutdoorAmbient #9a7a5c. Atmosphere Density 0.35, Offset 0.25, Color #ffc89a, Decay #b35a3a, Glare 0.6, Haze 1.2. SunRays Intensity 0.12, Spread 0.6. ColorCorrection TintColor #fff0dc, Saturation 0.1, Contrast 0.1.

**Moonlit night**: ClockTime 0.5, Brightness 1, Ambient #23283a, OutdoorAmbient #3a4563. Atmosphere Density 0.4, Color #1d2740, Decay #0e1424, Haze 1. Sky StarCount 3000. Lights become the stars: warm PointLights (Shadows true) on lamps/windows. Bloom Intensity 0.8, Threshold 1.2.

**Neon city / cyberpunk**: ClockTime 0, Brightness 0.5, Ambient #1a1030, OutdoorAmbient #2a1a40. Atmosphere Density 0.45, Color #3b1d5e, Decay #12081f, Haze 2. Bloom Intensity 1.2, Size 32, Threshold 1. ColorCorrection Saturation 0.25, Contrast 0.15, TintColor #f2e6ff. Lots of Neon (#00f5ff, #ff00e5) with matching PointLights.

**Horror fog**: ClockTime 22, Brightness 0.3, Ambient #141414, OutdoorAmbient #1f1f22. Atmosphere Density 0.65, Offset 0, Color #2b2d2f, Decay #101112, Haze 3. ColorCorrection Saturation -0.45, Contrast 0.2, TintColor #d9e6d9. Flickering lights (see horror-game).

**Underwater**: ClockTime 13, Brightness 1, Ambient #1c4b66, OutdoorAmbient #2a6c8c. Atmosphere Density 0.6, Color #2a8bbd, Decay #0c3a56, Haze 2.5. ColorCorrection TintColor #9fe0ff, Saturation -0.1. Blur Size 3. Particle bubbles rising.

**Stylized clean (showcase)**: ClockTime 14.5, Brightness 3, Ambient #8a8a8a, OutdoorAmbient #a0a0a0, GlobalShadows true; Bloom Intensity 0.25; ColorCorrection Contrast 0.1, Saturation 0.1; no Atmosphere haze.

## Post effects (inside Lighting)
- BloomEffect: glow on bright/Neon things. Intensity 0.3–1.2, Size 24–40, Threshold 0.9–2 (lower = more glow).
- ColorCorrectionEffect: Brightness −0.1..0.1, Contrast 0..0.25, Saturation −0.5..0.3, TintColor for grading.
- SunRaysEffect: Intensity 0.05–0.25, Spread 0.5–1.
- DepthOfFieldEffect: cinematic blur of the distance (FarIntensity 0.3, FocusDistance 40, InFocusRadius 30, NearIntensity 0). Subtle! Heavy DOF hurts gameplay.
- BlurEffect: menus and pause screens only (Size 12–20), toggled from scripts.

## Local lights
- PointLight: Range 8–20, Brightness 1–3, Shadows true on a few key lights only.
- SpotLight: street lamps/flashlights (Angle 45–70, Face Bottom/Front). SurfaceLight: screens, ceiling panels, signs.
- Warm #ffcc88 for homes and fire, cool #bcd7ff for moon/tech, saturated for neon.

## Day/night cycle (server Script)
~~~lua
local Lighting = game:GetService("Lighting")
local MINUTES_PER_DAY = 12
while true do
	Lighting.ClockTime = (Lighting.ClockTime + 24 / (MINUTES_PER_DAY * 60) * 0.5) % 24
	task.wait(0.5)
end
~~~
Turn lamps on at night: tag lamp lights by putting them in a folder and set Enabled = ClockTime < 6.5 or ClockTime > 18.
`,
  },
  {
    id: 'neon-glow',
    name: 'Neon, glow & emissive style',
    cat: 'vfx',
    summary: 'Make things glow convincingly: Neon parts, matched lights, bloom, glowing signs, holograms, outlines and emissive trims.',
    keywords: ['neon', 'glow', 'glowing', 'emissive', 'sign', 'signs', 'hologram', 'holographic', 'cyber', 'synthwave', 'rgb', 'light up', 'lit', 'bright'],
    body: `
## Convincing glow = 3 layers
1. **Neon material** part (the light source itself), saturated color.
2. **A light** of the same color nearby: PointLight (Range 8–16, Brightness 1–3) or SurfaceLight facing outward for strips/signs.
3. **Bloom** in Lighting (Intensity 0.6–1.2, Threshold ~1) so Neon bleeds light.
Without the light it looks flat; without bloom it looks like plastic.

## Patterns
- **Edge trims**: 0.2-thick Neon strips along floor edges, stairs and roof lines (cyber/sci-fi).
- **Signs**: SurfaceGui on a dark panel (PixelsPerStud 50) with TextLabels in LuckiestGuy/Bangers, TextColor3 bright, UIStroke Thickness 3 in a darker shade of the same hue; a SurfaceLight on the panel's front face.
- **Hologram**: ForceField material or Neon with Transparency 0.5, a slow spin (tween-animations), and a cyan Highlight (FillTransparency 0.8, OutlineTransparency 0.2).
- **Lava/energy**: Neon orange/red with CrackedLava around it, PointLights every ~16 studs, ember particles.
- **Pickups**: Neon core + Highlight (FillTransparency 1, OutlineColor white) + sparkle particles + bob/spin animation.

## Highlight (outline)
Highlight in a model/part: FillColor + FillTransparency (0.5–1), OutlineColor + OutlineTransparency (0–0.3), DepthMode AlwaysOnTop (seen through walls) or Occluded. Max 31 visible at once — use for important things only (selected items, quest targets, teammates).

## Night needs glow
In dark scenes, lower Brightness/Ambient so glowing things stand out; keep 1–2 cool fill lights so the player can still see the path.
`,
  },
  {
    id: 'hit-effects',
    name: 'Impact & feedback effects',
    cat: 'vfx',
    summary: 'Game feel: hit sparks, flashes, damage numbers, screen shake, hit-stop, squash, sounds — triggered client-side via remotes.',
    keywords: ['hit effect', 'impact', 'damage number', 'damage numbers', 'screen shake', 'flash', 'hitstop', 'game feel', 'feedback', 'juice', 'satisfying', 'pop', 'collect effect', 'pickup effect', 'level up effect', 'critical'],
    body: `
Every player action should answer back within 0.1 s with sight + sound + motion.

## Architecture
Server decides (damage, rewards) → \`Effects:FireAllClients("Hit", position, data)\` (RemoteEvent ReplicatedStorage.Remotes.Effects) → a LocalScript plays the effect. Effects never change game state.

## Effect kit (client)
~~~lua
local Debris = game:GetService("Debris")
local TweenService = game:GetService("TweenService")
local template = game:GetService("ReplicatedStorage"):WaitForChild("VFX"):WaitForChild("HitSpark") -- an Attachment with ParticleEmitters

local function burstAt(position)
	local holder = Instance.new("Part")
	holder.Anchored, holder.CanCollide, holder.CanQuery, holder.CanTouch = true, false, false, false
	holder.Transparency = 1
	holder.Size = Vector3.one
	holder.Position = position
	holder.Parent = workspace
	local a = template:Clone()
	a.Parent = holder
	for _, e in a:GetChildren() do
		if e:IsA("ParticleEmitter") then e:Emit(e:GetAttribute("Count") or 20) end
	end
	Debris:AddItem(holder, 2)
end
~~~
(Build the VFX template in ReplicatedStorage.VFX with create_instances: an Attachment holding 2–3 emitters with Rate 0.)

## Damage numbers
BillboardGui (AlwaysOnTop, Size {0,120},{0,50}, StudsOffset random X ±1) with a TextLabel (LuckiestGuy, TextScaled, white with black UIStroke 2; crits yellow and bigger). Tween StudsOffset up by 3 and TextTransparency to 1 over 0.7 s, then Destroy.

## Flash
Highlight on the hit character: FillColor white, FillTransparency 0 → tween to 1 in 0.15 s, then destroy.

## Screen shake & hit-stop
Small camera shake (see cutscenes-camera) only for the player who hits or gets hit. Hit-stop: briefly slow the attacker's animation track (AdjustSpeed(0.05) for 0.06 s, then back).

## Collect / reward
Coin pickup: sparkle burst + "ding" + the currency counter pops (UIScale 1.3→1) + "+5" floating text that flies to the counter.

## Sound
Every effect has a sound (Sound in SoundService played with SoundService:PlayLocalSound or a Sound parented to the holder part). Vary PlaybackSpeed 0.9–1.1 so repeats don't sound robotic. Only use sound ids the user gives or ones from the Creator Store — never invent ids; leave SoundId empty with a clear name otherwise.
`,
  },
  {
    id: 'weather-environment',
    name: 'Weather & living world',
    cat: 'vfx',
    summary: 'Rain, snow, thunderstorms, wind, day/night with lamps, ambient creatures and animated water to make maps feel alive.',
    keywords: ['weather', 'rain', 'raining', 'snow', 'snowing', 'storm', 'thunder', 'lightning', 'wind', 'clouds', 'day night', 'day/night', 'day and night', 'cycle', 'seasons', 'alive', 'ambient', 'birds', 'butterflies', 'waves'],
    body: `
## Weather follows the camera (client)
One LocalScript owns weather. Keep an invisible, anchored, CanCollide/CanQuery/CanTouch=false "WeatherBox" part 150×1×150 at camera position + (0,40,0) every frame; it holds the rain or snow ParticleEmitter (recipes in particle-vfx). This looks infinite and stays cheap.

## Thunderstorm
- Darken: tween Lighting.Brightness to 0.6, Atmosphere Density to 0.55, ColorCorrection Saturation −0.3.
- Every 8–20 s: flash (Lighting.Brightness to 4 for 0.08 s, back, again after 0.1 s), play thunder 0.5–2 s later (louder when closer).
- Optional lightning bolt beam in the distance (beams-trails).

## Wind
Sway trees and grass procedurally (procedural-animation), drift particles with Acceleration X, flags wave. Same wind direction everywhere.

## Day/night with life
Server cycles Lighting.ClockTime (lighting-atmosphere). Client reacts: lamps on at dusk (PointLights Enabled), fireflies at night, birds by day, crickets ambience at night, music changes.

## Ambient creatures
Butterflies/birds: small part groups moving along sin/orbit paths around points (procedural-animation), client-side only, despawn far from the camera.

## Water motion
Animate a Texture on the water part (StudsPerTileU/V) by changing OffsetStudsU/V in a LocalScript, or bob a slightly transparent second layer up and down 0.2 studs. Add foam: small white parts at the shoreline with gentle bobbing.

## Ambience sound
Looping Sounds in SoundService for the zone (wind, birds, rain) with volume crossfades when weather or zones change (tween Volume).
`,
  },
  {
    id: 'sound-design',
    name: 'Sound & music',
    cat: 'vfx',
    summary: 'Music playlists, ambient loops, 3D positional sounds, UI clicks and sound groups — wired correctly without inventing asset ids.',
    keywords: ['sound', 'sounds', 'music', 'audio', 'sfx', 'soundtrack', 'song', 'playlist', 'footsteps', 'ambience', 'ambient sound', 'click sound', 'volume'],
    body: `
## Asset ids
Never make up sound ids — wrong ids are silent or play something unexpected. Use ids the user gives you. Otherwise create the Sound objects with clear names and empty SoundId, and tell the user to pick sounds from the Creator Store (Toolbox → Audio) and paste the ids in.

## Where sounds go
- **2D (everyone hears equally)**: SoundService or inside a ScreenGui. Music, UI clicks, announcements.
- **3D (positional)**: inside a part or Attachment. Waterfalls, machines, campfires. RollOffMinDistance 10, RollOffMaxDistance 60–150.
- Group volumes with SoundGroups (create in a script: Music, SFX, Ambience) so a settings menu can change each.

## Music playlist (LocalScript)
~~~lua
local SoundService = game:GetService("SoundService")
local tracks = SoundService:WaitForChild("Music"):GetChildren() -- Sounds with SoundIds set
local i = 0
while true do
	i = i % #tracks + 1
	local s = tracks[i]
	s.Volume = 0.4
	s:Play()
	s.Ended:Wait()
	task.wait(1)
end
~~~
Crossfade by tweening Volume. Give players a mute toggle (save the choice with the player's data).

## UI sounds
Play on the client: \`SoundService:PlayLocalSound(SoundService.UI.Click)\`. Click, hover (quiet), purchase, error, reward. Keep them short (<0.3 s) and quiet (Volume 0.3–0.5).

## Footsteps & character
Roblox plays default character sounds. To change, edit the RbxCharacterSounds script copy in StarterPlayerScripts in Studio — mention this rather than doing it here.

## Mixing
Music 0.3–0.5, ambience 0.2–0.4, SFX 0.5–0.8. Vary PlaybackSpeed ±10% on repeated SFX.
`,
  },
];

import type { Skill } from './index';

export const UI_SKILLS: Skill[] = [
  {
    id: 'modern-ui-style',
    name: 'Modern UI style guide',
    cat: 'ui',
    summary: 'A clean, modern look for any Roblox UI: palette, type scale, spacing, rounded cards, strokes, gradients, depth and states.',
    keywords: ['ui', 'gui', 'interface', 'menu', 'modern', 'clean', 'sleek', 'polished', 'design', 'style', 'theme', 'button', 'buttons', 'frame', 'screen', 'layout', 'pretty', 'nice ui', 'good ui', 'beautiful'],
    body: `
## Structure first
- ScreenGui (ResetOnSpawn false, IgnoreGuiInset false, ZIndexBehavior Sibling) in StarterGui → one Frame per panel.
- Size and position with **Scale** ({0.3,0},{0.5,0}) so it fits every screen; AnchorPoint [0.5,0.5] + Position {0.5,0},{0.5,0} to center.
- UIAspectRatioConstraint on cards/buttons so they keep shape on phones and wide monitors.
- Layout objects (UIListLayout / UIGridLayout + UIPadding) instead of hand-placing items.

## Palette (pick one; stay consistent)
- **Dark glass**: panel #14161f (BackgroundTransparency 0.1), card #1e2130, stroke #ffffff Transparency 0.85, text #f4f5fa, muted #9aa0b5, accent #5b8cff, success #3ddc84, warn #ffb020, danger #ff4d5e.
- **Bright playful**: panel #ffffff, card #f3f5ff, stroke #1b1b2f Thickness 3, text #1b1b2f, accents #ff5ea0 / #ffcf3f / #33d17a / #3fa9ff.
- **Neon sci-fi**: #0b0f1a panels, #00e5ff and #ff2bd6 accents, thin glowing UIStroke (Thickness 1.5, accent color).
Don't use pure #000000 / #ffffff panels at 0 transparency for dark themes — slightly tinted looks premium.

## Type
- Titles: FredokaOne or LuckiestGuy (playful) / BuilderSans or GothamSSm bold (clean), white with a dark UIStroke (Thickness 2–3, Transparency 0) on busy backgrounds.
- Body: BuilderSans / GothamSSm / Nunito. TextScaled true with a UITextSizeConstraint (MaxTextSize 32–48) so text never becomes huge on big screens.
- 3 sizes only: title, label, small. Left-align body text; center titles and buttons.

## Shape & depth
- UICorner on everything: cards {0,12}–{0,16}, buttons {0,10} or {1,0} (pill), avatars {1,0} (circle).
- UIStroke for edges (ApplyStrokeMode Border on frames, Contextual on text).
- **Soft shadow**: a sibling Frame behind the card, Position offset {0,0},{0,4}, color #000000 Transparency 0.7, same UICorner.
- **3D button**: button frame + a darker "base" frame 4–6 px lower behind it; on press move the top down 4 px.
- UIGradient (Rotation 90, Color from lighter to darker of the base hue, base BackgroundColor3 white) gives depth to buttons and headers.

## Spacing
UIPadding 12–20 px on panels (or Scale {0.04,0}), gaps 8–12 px (UIListLayout Padding {0,10}). Group related items; leave empty space — cramped UI looks cheap.

## Interaction states (LocalScript)
Hover: TweenService size up 5% (UIScale 1 → 1.05) + brighten. Press: UIScale 0.95. Disabled: Transparency 0.5, grey. Selected: accent stroke. Every click plays a soft click sound. See ui-animation for the tween code.

## Icons
Use emoji-free icon ImageLabels when the user gives asset ids; otherwise use clean text glyphs (✕ ✓ ★ ⚙ ▶ + −) in bold fonts, or simple Frame shapes (circles with UICorner {1,0}). Don't invent image ids.

## Build tip
Make the full panel with ONE create_instances call (ScreenGui → Frame → UICorner/UIStroke/UIPadding/UIListLayout + children), then one LocalScript for behavior.
`,
  },
  {
    id: 'simulator-ui',
    name: 'Simulator / cartoon UI',
    cat: 'ui',
    summary: 'The chunky, colorful style of popular simulator games: thick outlines, gradient buttons, side button stack, currency bars, pop animations.',
    keywords: ['simulator', 'sim', 'cartoon', 'chunky', 'colorful', 'bubbly', 'cute', 'kid', 'fun ui', 'popular', 'viral', 'pet sim', 'clicker', 'currency bar', 'coins', 'gems', 'rebirth button'],
    body: `
## Signature look
- Fonts: **LuckiestGuy** or **FredokaOne**, white text, black UIStroke Thickness 2.5–3.5.
- Buttons: bright base color, UICorner {0,14}, UIStroke black Thickness 3, UIGradient (Rotation 90) from a light tint to the base color, slight Rotation (−3..3°) on some for playfulness.
- Panels: white or very light pastel with black stroke 4, title "tab" sticking out above the top edge (a separate rounded Frame overlapping the border), a round red ✕ close button at the top-right corner hanging over the edge.
- Everything has a 4–6 px dark "base" offset below for a toy-like 3D feel.

## Standard layout
- **Left side stack** (AnchorPoint [0,0.5], Position {0.01,0},{0.5,0}): square buttons Shop (yellow #ffcf3f), Pets (purple #b06bff), Rebirth (green #33d17a), Codes (blue #3fa9ff), Settings (grey). Each ~ {0.06,0}×{0.06,0} with UIAspectRatioConstraint 1, icon glyph + small label under it.
- **Top center**: currency bars — pill frames (#1b1b2f at 0.2 transparency) with a coin circle on the left and the amount in LuckiestGuy; "+" button on the right that opens the shop.
- **Bottom center**: main action/progress (e.g. backpack capacity bar "45 / 100").
- **Right side**: boosts with countdown timers, quests.

## Numbers
Abbreviate: 1.2K, 3.4M, 5.6B, 7.8T (write an \`abbreviate(n)\` function in a shared ModuleScript). Animate counters up with a quick tween of a NumberValue, and "pop" the label (UIScale 1.25 → 1, Back easing) whenever it changes.

## Juice
- Buttons bounce on hover/press, and idle-wiggle when something is available (e.g. "Rebirth ready!" pulses).
- Notification dot: small red circle with a white number at a button's top-right.
- Reward popups: big centered card that scales in with Back easing, confetti (particle-vfx), then "Claim" button.

## Example button (create_instances item)
~~~json
{"class":"TextButton","name":"ShopButton","props":{"Size":[0.065,0,0.065,0],"BackgroundColor3":"#ffffff","Text":"SHOP","Font":"LuckiestGuy","TextScaled":true,"TextColor3":"#ffffff","AutoButtonColor":false},
 "children":[
  {"class":"UIAspectRatioConstraint","props":{"AspectRatio":1}},
  {"class":"UICorner","props":{"CornerRadius":[0,14]}},
  {"class":"UIStroke","props":{"Thickness":3,"Color":"#1b1b2f","ApplyStrokeMode":"Border"}},
  {"class":"UIGradient","props":{"Rotation":90,"Color":["#ffe680","#ffb800"]}},
  {"class":"UIPadding","props":{"PaddingTop":[0.18,0],"PaddingBottom":[0.18,0],"PaddingLeft":[0.1,0],"PaddingRight":[0.1,0]}}
 ]}
~~~
Text strokes need a separate UIStroke with ApplyStrokeMode Contextual — put the label in its own TextLabel child when the button also has a border stroke.
`,
  },
  {
    id: 'shop-inventory-ui',
    name: 'Shops, inventories & item cards',
    cat: 'ui',
    summary: 'Shop and inventory screens: tabs, scrolling grids of item cards with rarity colors, prices, owned/equipped states, and the server purchase flow.',
    keywords: ['shop', 'store', 'inventory', 'backpack', 'items', 'item', 'buy', 'purchase', 'equip', 'skins', 'crates', 'eggs', 'rarity', 'grid', 'catalog', 'upgrade', 'upgrades', 'gamepass shop'],
    body: `
## Layout
Panel (≈ {0.55,0}×{0.65,0}, centered) → header (title + close) → tab row (UIListLayout Horizontal) → **ScrollingFrame** (ScrollBarThickness 6, AutomaticCanvasSize Y, CanvasSize {0,0},{0,0}, BackgroundTransparency 1) with **UIGridLayout** (CellSize {0.23,0},{0,0} + UIAspectRatioConstraint on the cards, or CellSize {0,130},{0,160}; CellPadding {0,10},{0,10}) → details pane on the right for the selected item.

## Item card
- Rounded frame with a rarity UIGradient and a UIStroke in the rarity color.
- Big icon area (ImageLabel if ids are known, else a colored shape or the item's emoji-free name), name (bold), price row with currency icon.
- States: **Locked** (dark overlay + lock glyph), **Affordable** (green price), **Too expensive** (red price), **Owned** ("OWNED"), **Equipped** (accent stroke + "EQUIPPED" ribbon).
- Rarity colors: Common #b0b7c3, Uncommon #3ddc84, Rare #3fa9ff, Epic #b06bff, Legendary #ffb020, Mythic #ff4d6d (animated rainbow UIGradient rotation for Mythic).

## Data-driven
Keep items in a ModuleScript in ReplicatedStorage (e.g. ReplicatedStorage.Shared.Items): id, name, price, currency, rarity, stats, order. The UI builds cards from this table by cloning a hidden template card — never hand-make 20 cards.

## Purchase flow (secure)
1. Client: click Buy → \`Remotes.Purchase:InvokeServer(itemId)\` (RemoteFunction).
2. Server: look up the item in the SAME module, check the player has enough currency and doesn't own it, subtract, grant, save, return {ok=true} or {ok=false, reason="Not enough coins"}.
3. Client: on ok → card switches to Owned with a pop + sound; on failure → shake the price and show the reason.
Never accept a price or item data from the client.

## Inventory
Same grid, filtered to owned items, with Equip/Unequip, a counter "12 / 50", sort (rarity, newest), and search TextBox (filter on Text changes). Equipping goes through a server remote too.

## Robux items
Developer products / game passes use MarketplaceService:PromptProductPurchase / PromptGamePassPurchase with ids the user provides; grant in ProcessReceipt on the server (see monetization).
`,
  },
  {
    id: 'hud-elements',
    name: 'HUD: health, stats, bars & markers',
    cat: 'ui',
    summary: 'In-game HUD pieces: health/stamina bars, XP and level, timers, ammo, objective markers, minimap ideas, overhead name tags and health bars.',
    keywords: ['hud', 'health bar', 'healthbar', 'stamina', 'xp bar', 'level bar', 'progress bar', 'timer', 'countdown', 'ammo', 'crosshair', 'objective', 'marker', 'waypoint', 'name tag', 'nametag', 'overhead', 'billboard', 'minimap', 'compass'],
    body: `
## Bars (health, stamina, XP)
Background Frame (dark, UICorner {1,0}) → Fill Frame (Size {ratio,0},{1,0}, UICorner {1,0}, UIGradient) → TextLabel overlay "75 / 100". Update by tweening Fill.Size over 0.2 s (Quad Out). A second, lighter "damage trail" fill that catches up after 0.4 s looks great on health bars. Colors: health #3ddc84 → #ffb020 → #ff4d5e by ratio.

~~~lua
local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")
local player = Players.LocalPlayer
local fill = script.Parent:WaitForChild("Health"):WaitForChild("Fill")
local label = script.Parent.Health:WaitForChild("Label")

local function bind(character)
	local humanoid = character:WaitForChild("Humanoid")
	local function update()
		local r = math.clamp(humanoid.Health / humanoid.MaxHealth, 0, 1)
		TweenService:Create(fill, TweenInfo.new(0.2, Enum.EasingStyle.Quad), { Size = UDim2.fromScale(r, 1) }):Play()
		fill.BackgroundColor3 = Color3.fromRGB(255, 77, 94):Lerp(Color3.fromRGB(61, 220, 132), r)
		label.Text = math.floor(humanoid.Health) .. " / " .. humanoid.MaxHealth
	end
	humanoid.HealthChanged:Connect(update)
	update()
end
player.CharacterAdded:Connect(bind)
if player.Character then bind(player.Character) end
~~~

## Layout of a HUD
- Top-left: player stats/level. Top-center: round timer / objective text. Top-right: leave space (Roblox menu buttons are top-left and top-right — keep 60 px clear at the top, or use the GuiInset).
- Bottom-center: health/stamina/hotbar. Bottom-right: ammo/abilities with cooldown overlays (a dark Frame whose Size Y shrinks as the cooldown ends).
- Keep the center clear for gameplay. Fade unimportant HUD (Transparency) when not in use.

## Overhead name tags & enemy bars (BillboardGui)
BillboardGui in the character's Head or an NPC part: Size {4,0},{1,0} (scales with distance) or {0,200},{0,50}, StudsOffset [0,2.5,0], AlwaysOnTop false, MaxDistance 60. Inside: name TextLabel (FredokaOne, white, black stroke) + small health bar. Show enemy bars only after they're damaged.

## Markers & waypoints
BillboardGui with AlwaysOnTop true on the target, an arrow/diamond + distance label updated every 0.2 s ("42m"). Use Highlight on quest targets (neon-glow).

## Timers
Server owns time (a NumberValue or attribute in ReplicatedStorage, e.g. RoundEnd = os.time()+120); clients display \`math.max(0, roundEnd - workspace:GetServerTimeNow())\` formatted "m:ss". Turn red and pulse under 10 s.
`,
  },
  {
    id: 'menus-loading',
    name: 'Main menu, loading screen & settings menu',
    cat: 'ui',
    summary: 'A polished intro flow: loading screen with progress, main menu with Play/Settings over a moving camera, settings panel with toggles and sliders.',
    keywords: ['main menu', 'title screen', 'start screen', 'menu', 'loading', 'loading screen', 'intro', 'play button', 'settings menu', 'options', 'toggle', 'slider', 'pause', 'pause menu', 'credits'],
    body: `
## Loading screen (ReplicatedFirst LocalScript)
Put a LocalScript in ReplicatedFirst: it runs first, so create the loading ScreenGui from code (or clone one from ReplicatedFirst) and parent it to PlayerGui, then call \`game:GetService("ReplicatedFirst"):RemoveDefaultLoadingScreen()\`.
- Full-screen gradient background, game title (big LuckiestGuy/FredokaOne with stroke), a progress bar and a tip line that cycles every 3 s.
- Progress: \`game:GetService("ContentProvider"):PreloadAsync(list, callback)\` over key assets (UI images, sounds) updating the bar; then wait for \`game:IsLoaded()\`.
- Finish: tween the bar to full, fade everything out (GroupTransparency on a CanvasGroup is the easiest whole-screen fade), Destroy.
- Add a "Skip" button after 5 s.

## Main menu
- Camera: Scriptable, slowly orbiting or panning across the best view of the map (cutscenes-camera).
- Left-aligned big title and a vertical stack: PLAY (big, accent), SETTINGS, CREDITS. Blur in Lighting (BlurEffect Size 12) while open.
- PLAY: tween the menu out, remove blur, set CameraType back to Custom, then show the HUD.
- Characters: set \`Players.CharacterAutoLoads = false\` on the server and spawn with \`player:LoadCharacter()\` after a "Play" remote, if the menu should come before spawning.

## Settings panel
Rows built from a ModuleScript list (name, type, default):
- **Toggle**: pill track (UICorner {1,0}) + knob circle; tween knob Position and track color (off #3a3d4d → on accent).
- **Slider**: track Frame + fill + knob; on InputBegan/InputChanged convert mouse X to 0–1 (\`(input.Position.X - track.AbsolutePosition.X) / track.AbsoluteSize.X\`), clamp, update; works with touch too.
- Typical settings: Music volume, SFX volume, Show other players' VFX, Low graphics (turn off particles/shadows locally), Camera shake.
Save choices on the server with the player's data (a remote with validated values) so they persist.

## Pause/close behavior
Esc already opens the Roblox menu; use a dedicated "Menu" button for your panel. Close panels with an ✕ and by clicking the dark backdrop behind them.
`,
  },
  {
    id: 'notifications-dialog',
    name: 'Notifications, dialogs & tooltips',
    cat: 'ui',
    summary: 'Toast notifications, reward popups, confirm dialogs, NPC dialogue boxes with typewriter text and choices, and tooltips.',
    keywords: ['notification', 'notifications', 'toast', 'popup', 'pop up', 'alert', 'dialog', 'dialogue', 'npc talk', 'conversation', 'typewriter', 'confirm', 'tooltip', 'message', 'announcement', 'reward popup', 'quest giver'],
    body: `
## Toasts (client module)
A ModuleScript \`Notify\` in ReplicatedStorage used by every LocalScript and by a server remote (\`Remotes.Notify:FireClient(player, text, kind)\`):
- Container Frame top-center with UIListLayout (VerticalAlignment Top, Padding 6).
- Each toast: rounded card (kind color stripe on the left: info #3fa9ff, success #3ddc84, warn #ffb020, error #ff4d5e), text, slides in from above (Position Y −0.1 → 0, Back Out 0.35 s), stays 3 s, fades out and is destroyed.
- Max 4 visible; merge duplicates ("+50 Coins x3").

## Reward popup
Dark backdrop (Transparency 0.4) + centered card scaling in (UIScale 0 → 1, Back Out), shining rotating rays behind the item (an ImageLabel or a Frame with UIGradient rotating), item name in rarity color, CLAIM button. Confetti + sound.

## Confirm dialog
"Buy Speed Coil for 500 coins?" with Cancel (grey) and Confirm (accent) buttons. Return a promise-like result through a BindableEvent or a callback. Use for anything costly or irreversible.

## NPC dialogue
- ProximityPrompt on the NPC (ActionText "Talk", ObjectText = NPC name, HoldDuration 0).
- Bottom dialogue box: NPC name tag on top-left, text typed letter by letter (MaxVisibleGraphemes from 0 to #text, 40 chars/s; click to finish instantly), choice buttons stacked on the right.
- Conversation data as a tree in a ModuleScript: { id, text, choices = { {text="Sure!", next="accept"}, ... } }.
- Camera: optional gentle zoom toward the NPC (cutscenes-camera) while talking; disable movement by setting the Humanoid WalkSpeed to 0 locally — restore it after.

## Tooltips
On MouseEnter show a small dark rounded label that follows the mouse (UserInputService:GetMouseLocation() minus GuiInset), hide on MouseLeave. On touch devices show tooltips on long-press instead.
`,
  },
  {
    id: 'mobile-responsive',
    name: 'Mobile, console & responsive UI',
    cat: 'ui',
    summary: 'Make UI work on phones, tablets, PC and console: scale sizing, aspect constraints, safe areas, touch targets, text limits and input types.',
    keywords: ['mobile', 'phone', 'tablet', 'touch', 'responsive', 'scale', 'scaling', 'console', 'xbox', 'controller', 'gamepad', 'different screens', 'fits screen', 'small screen'],
    body: `
Over half of Roblox players are on phones. Check every UI against a 16:9 phone (≈ 800×390 logical px).

## Rules
- **Scale, not offset**, for sizes and positions. Use offset only for thin details (strokes, 2–6 px gaps).
- **UIAspectRatioConstraint** on every square-ish thing (buttons, cards, icons) so they don't stretch.
- **Text**: TextScaled + UITextSizeConstraint (MinTextSize 10–14, MaxTextSize 36–48). Never rely on tiny text.
- **Touch targets** ≥ 44 px on phones: buttons at least {0.06,0} wide with aspect 1 on the side stack; spacing between them.
- **Safe areas**: Roblox buttons sit in the top-left and top-right corners; the jump button and thumbstick take the bottom-right and bottom-left on touch. Keep action buttons above/next to the jump button, not under it.
- **Big panels**: on phones use ~90% width; on PC ~50%. Switch with a check in the LocalScript:

~~~lua
local camera = workspace.CurrentCamera
local function layout()
	local small = camera.ViewportSize.X < 900
	panel.Size = small and UDim2.fromScale(0.9, 0.85) or UDim2.fromScale(0.5, 0.7)
end
camera:GetPropertyChangedSignal("ViewportSize"):Connect(layout)
layout()
~~~

## Input types
- \`UserInputService.TouchEnabled\` and \`not KeyboardEnabled\` → show on-screen ability buttons.
- Keyboard hints ("[E] Open") only when KeyboardEnabled; gamepad hints ("Ⓧ") when \`GamepadEnabled\` or on \`LastInputTypeChanged\`.
- ContextActionService:BindAction(name, fn, true, Enum.KeyCode.E, Enum.KeyCode.ButtonX) creates a mobile button automatically and works with all inputs.
- Make GuiObjects \`Selectable\` for gamepad navigation in menus.

## Performance
Few large ImageLabels are better than hundreds of frames. Hide (Visible false) closed panels instead of only moving them off-screen. Don't update UI every frame unless it's animating.
`,
  },
];

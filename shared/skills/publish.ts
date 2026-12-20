import type { Skill } from './index';

export const PUBLISH_SKILLS: Skill[] = [
  {
    id: 'thumbnail-icon-design',
    name: 'Thumbnails & icons that get clicks',
    cat: 'publish',
    summary: 'Design game thumbnails (1920×1080) and icons (512×512): one clear focal point, big readable title, bold colors, emotion, and the safe zones.',
    keywords: ['thumbnail', 'thumbnails', 'icon', 'icons', 'game icon', 'cover', 'banner', 'click', 'clicks', 'ctr', 'click through', 'promo', 'poster', 'showcase shot', 'screenshot'],
    body: `
Zest Studio has a Thumbnails page (Thumbnail button in the top bar) where the user poses a shot of their game and adds text and stickers, and where you can design it for them.

## What works
- **One focal point**: a character, pet, monster or key object large in frame (fills 40–60%). No tiny scenes.
- **Readable at phone size**: test at 15% zoom. Title ≤ 3 words, huge, thick outline (6–10% of letter height), slight rotation (−4°..4°).
- **Contrast & saturation**: bright subject on a darker or blurred background; complementary colors (orange/blue, pink/teal, yellow/purple).
- **Emotion & action**: surprised faces, mid-jump, explosions, chase moments. Show what you DO in the game.
- **Depth**: foreground element partially in front, glow/rim light behind the subject, vignette edges.
- **Badges**: a burst/sticker with "NEW!", "UPDATE 2", "2X", "🎃 EVENT" in the corner (top-left or top-right). Keep it to one.

## Icon (512×512, shown at ~150 px)
- No small text, maybe one bold word or number. A single object or face, centered, filling 70%.
- Strong silhouette and a solid or simple gradient background in the game's main color.
- Consistent with the thumbnail so players recognize it.

## Safe zones
Roblox crops/overlays: keep titles away from the bottom 15% and the corners on thumbnails; icons get rounded corners — keep content inside the inner 85%.

## Setting up the shot in the editor
- Lighting: golden hour or bright day preset, Bloom slightly higher, saturation +0.2 (lighting-atmosphere).
- Pose characters with animations' first frames or rotate parts; add particles/sparkles for magic.
- Camera: low angle for heroic, wide FOV for scale, close-up for characters.

## Style presets
- Simulator: rainbow/sky blue background, LuckiestGuy yellow-orange gradient title, big pet or number "1,000,000".
- Obby: player mid-jump over lava, tilted camera, "OBBY" in bold with red/yellow.
- Horror: dark blue/green grade, a lit face in the dark, red Creepster title, heavy vignette.
- Tycoon: big golden building, money particles, "$$$".

## Rules
Follow Roblox policy: no misleading images (show the real game), no fake UI buttons like "PLAY", no copyrighted characters or logos.
`,
  },
  {
    id: 'game-page-launch',
    name: 'Game page & launch checklist',
    cat: 'publish',
    summary: 'Name, description, genre, settings, testing, and the launch checklist for publishing a Roblox game from the downloaded .rbxlx.',
    keywords: ['publish', 'publishing', 'launch', 'release', 'game page', 'description', 'title', 'name', 'seo', 'tags', 'go live', 'public', 'checklist', 'upload', 'update log'],
    body: `
## Publishing from Zest
1. Download the .rbxlx (or use Publish in Zest when Open Cloud is set up for the place).
2. Open in Roblox Studio → File → Publish to Roblox As… → create a new experience (or overwrite a place).
3. Game Settings: Basic Info (name, description, genre, devices), Permissions (Public when ready), Security (API services for DataStores), Avatar (R15/R6, scale), Monetization (passes/products).

## Name
2–4 words, the genre or hook first: "Pet Hatch Simulator", "Lava Tower Obby", "Escape the Backrooms". Add emojis and update tags later ("[UPDATE 2] 🍀"). Avoid trademarked names.

## Description
First 2 lines matter most: what you do + why it's fun. Then features as short bullets, update notes, and social links (group). Mention codes if you have them ("Codes: RELEASE for 500 coins").

## Launch checklist
- [ ] Spawn works for new and returning players; data saves and loads (test leaving and rejoining).
- [ ] Mobile: UI fits, buttons reachable (mobile-responsive). Test with the Device Emulator.
- [ ] No errors in Output during a full playthrough; 2-player test for remotes.
- [ ] First 60 seconds: player knows what to do (arrows, short tips, first reward quickly).
- [ ] Thumbnail + icon made (thumbnail-icon-design); 3–5 thumbnails including gameplay shots.
- [ ] Badges for early goals; a "Welcome" badge.
- [ ] Monetization ids set and tested in Studio test purchases.
- [ ] Max players set (6–12 for most games), server fill.

## After launch
Watch the Analytics dashboard (retention D1/D7, session length, where players leave). Update weekly at first with an "Update" sign/UI. Listen to players in the group wall/comments.
`,
  },
  {
    id: 'retention-onboarding',
    name: 'Fun, onboarding & retention',
    cat: 'publish',
    summary: 'Game design that keeps players: the first 60 seconds, clear goals, reward pacing, social features, events and reasons to come back.',
    keywords: ['fun', 'boring', 'more fun', 'retention', 'onboarding', 'tutorial', 'new players', 'first time', 'engaging', 'addictive', 'keep playing', 'come back', 'game design', 'idea', 'ideas', 'improve my game', 'events', 'update'],
    body: `
## First 60 seconds
- Spawn facing the action. Within 10 s the player does the core verb (jump, click, collect). Within 60 s they get a reward and see a bigger goal.
- Teach with the world, not walls of text: glowing path or arrow (Beam from the player to the goal), one-line tips at the top, a tiny guided quest ("Collect 5 coins").
- Remove early friction: no long menus before play; loading screen ≤ 5 s.

## Core loop & goals
Short loop (seconds): act → feedback. Mid loop (minutes): earn → upgrade/unlock. Long loop (days): rebirths, collections, levels, events. Always show the next goal and progress toward it.

## Reward pacing
Fast early rewards, then spaced out. Mix guaranteed rewards with occasional surprise bonuses. Every action has feedback (hit-effects).

## Social
Players stay for friends: trading, co-op goals, leaderboards, emotes, showing off (titles, auras, rare pets visible to others), invite rewards (\`SocialService:PromptGameInvite\`).

## Come-back reasons
Daily rewards and streaks, daily quests, timed events (weekends 2x), limited items, regular updates with codes, favorites/notifications ("Like and favorite for updates!" sign near spawn).

## Variety
New zone or mechanic every ~10 minutes of play; mini-bosses; secret areas and badges for exploring.

## Respect players
Fair monetization, no forced waits that only Robux skip, clear rules, family-friendly content.
`,
  },
];

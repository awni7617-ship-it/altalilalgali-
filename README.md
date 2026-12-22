# 🍋 Zest Studio

**Your own AI game studio for Roblox, just for you, made for your iPhone.** Type what you want and you *join
your game as a player* while a team of AI robots builds it around you. Everything runs on your
**Claude Pro/Max subscription (no API key)**. A full Roblox Studio–style editor is one tap away. When you're done,
download the `.rbxlx` file and open it in Roblox Studio, or publish it straight to your Roblox place.

![Zest Studio](docs/studio.png)

## What you get

- **Play mode: you're in the game while the AI builds it.** Type an idea on the home screen ("a lava obby with
  15 stages and a timer") and press **Build & play**. You spawn in as a player, and Claude does all the work:
  - **Five robot helpers fly around the world** and build in front of you: Zip (lead), Bolt (builder), Nova
    (VFX artist), Byte (scripter) and Pixel (UI designer). Each one flies to the new part it's working on,
    with a speech bubble saying what it's doing, and the part pops in with sparkles when it's done.
  - **They build the whole time.** The moment you press Send, hard hats go on: a blueprint of what you asked
    for appears in front of you ("make a house" gets a house), and the helpers carry blocks over, hammer,
    drill, weld and paint until Claude is done. Building from the Claude app starts them too.
  - **Press Play and really play it.** When a build is done, the green **Play** button runs your game right in the
    browser, on your phone too: the scripts Claude wrote, coins and leaderboards, shops and menus, tools, doors,
    enemies, checkpoints and saves. Stop, restart or reset from the menu, and if a script breaks, **Ask Claude to
    fix it** sends it the error. A few things only exist on Roblox itself: other players, real purchases, and
    sounds, meshes and animations from Roblox's library (you hear similar made-up sounds).
  - **Walk and jump** with an on-screen joystick and jump button (or WASD and Space). Drag to look around,
    pinch to zoom, and **tap anything** to point at it ("make *this* bigger").
  - **Usage left** in the top-left corner shows how much of your Claude plan is left (5-hour and weekly
    windows, with reset times). Tap it for details.
  - **You always know what's happening.** A build bar above the prompt shows who is working and on what
    ("Bolt: Building Obby · 3 steps · 24 new"), a running timer, and a stop button. While Claude is still
    planning it says so, and if something takes unusually long it tells you and offers to stop.
  - **Send it and leave.** Lock your phone or close the browser and the build carries on on your computer. When
    you come back, the home screen shows it as finished (or still going), and the game says "Finished while you
    were away". The computer is kept awake while Claude builds. In the claude.ai artifact this works
    differently, see [below](#zest-studio-as-a-claude-artifact-nothing-to-install).
  - **Line up more messages.** Send another while the team is busy and it goes next (up to five).
  - **Next-step ideas** after every build. Tap one and the team builds it.
  - **You play as your own avatar.** Characters are made in Blender (see `blender/`): a blocky 15-part body
    with idle, walk, run, jump, fall and fly animations, plus emotes (wave, cheer, dance, point, think, sit)
    from the 😊 button. Your name floats over your head and you're at the top of the player list. The sky has
    a sun, drifting clouds and stars at night.
  - Particles, fire, smoke and sparkles play live; your game's ScreenGuis show on top.
  - The ⋯ menu has Put it on Roblox, Download, Export for Blender, Make a thumbnail, Open in Studio, Your
    avatar, team chat and Undo.
  - Works great on iPhone: add it to your Home Screen to use it full screen.
- **Your avatar and Roblox account.** The **Avatar** page shows your character in 3D (drag to spin, try
  emotes):
  - **Sign in with Roblox** (self-hosted) and your real Roblox avatar comes with you: your body colors, your
    headshot, and your actual 3D avatar, fitted onto the animated rig so it walks, jumps and dances. You can
    also load any account's public avatar by @username. Zest only reads public avatar info and never asks for
    your Roblox password.
  - **Match my look with Claude:** upload a screenshot of your avatar (or press **Match my Roblox outfit**)
    and Claude picks the closest skin, clothes, hair, hat and face.
  - Or dress the character yourself: skin and body colors, shirt and sleeves, pants, shoes, hair, hats,
    faces, glasses, and the name over your head.
- **Blender.** The characters, accessories and every animation are built by a Blender script
  (`blender/characters.py`), and **Export for Blender** (Play menu or the Studio ribbon) saves your game as a
  `.glb` to open in Blender (File → Import → glTF 2.0) for modeling, lighting or animation.
- **Blender in the browser (being tried out).** The page `/blender` runs real Blender 5.3 inside the browser and
  makes a car, a house or a tree with it, to find out which phones can. The 34 MB it needs come from
  [`@knervous/blender-web`](https://www.npmjs.com/package/@knervous/blender-web) (GPL-3.0-or-later; its licence is
  served next to it), and Blender's code runs with no network access.
- **Studio-style editor.** 3D viewport, Explorer, Properties, Output, a ribbon (Home / Model / UI / View), move,
  scale and rotate tools with snapping, drag-to-place, copy/paste, group, anchor, lock, undo/redo, and a
  right-click Insert Object menu.
- **Claude builds in your game, live.** Describe what you want ("a lava obby with 15 stages and a timer"). Claude
  makes parts, models, lights, effects, UI and Luau scripts while you watch. It can also *look* at your viewport
  to check its work.
  - **Build speed:** ⚡ **Fast** (the default) plans briefly and then builds live, piece by piece, in a single
    pass, so the first parts appear within seconds of Claude starting to write. **Balanced** thinks longer
    first (better for big games and tricky scripts). **Careful** builds step by step with tools, reads your
    scripts and checks its work, and is the slowest. Change it in team chat, the Studio AI panel or Settings.
  - Pick the model: **Opus**, **Sonnet** or **Haiku** (or type any model name), plus a thinking-effort setting.
  - **Undo changes** on any reply undoes everything Claude did in that reply.
  - It knows what you have selected, and can attach a snapshot of the viewport.
- **51 built-in skills.** Expert guides Claude follows while it builds:
  - Blender-quality low-poly models, Blender meshes (with a Blender Python script you can run), buildings,
    nature, vehicles and characters.
  - Animation: tweens, rigs, Animator tracks and day/night.
  - VFX recipes and lighting moods: particles, beams, trails, bloom, color grading and sun rays.
  - Modern UI: shops, HUDs, menus and tweened buttons.
  - Game systems (obbies, tycoons, simulators, combat, data saving), clean Luau and publishing.

  The best matches are attached to each message automatically, and Claude can open any other skill itself. In
  **Settings → Skills** you can switch skills off, pin your favorites, try out which skills a message would get,
  write your own, and import or export `SKILL.md` files.
- **Thumbnails & icons.** Click **Thumbnail** in the top bar to design your game's 1920×1080 thumbnails and
  512×512 icon:
  - Pose a shot of your 3D build, pick the time of day and a color look.
  - Add big 3D titles, stickers (NEW!, UPDATE, 2X, …) and your own pictures, or start from a template.
  - Or press **Design it for me** and Claude designs the whole thing.
  - Download a PNG, or a `.zip` of all of them. The **Thumbnails** page lists the designs for every game.
- **Effects, animation and UI parts.** ParticleEmitter (with size/transparency/color curves), Beam, Trail, Smoke,
  Sparkles, Highlight, Bloom/ColorCorrection/SunRays/Blur/DepthOfField, Attachment, WeldConstraint, Humanoid,
  AnimationController/Animator/Animation, CanvasGroup and more. All of them export to `.rbxlx`.
- **Script editor** with Luau highlighting, Roblox autocomplete and snippets, and auto `end` like Studio.
- **UI preview.** ScreenGuis are drawn over the viewport (UDim2, anchor points, list/grid layouts, corners,
  strokes, gradients, padding). Click and drag to move them.
- **Walk preview.** Press F5 in Studio to walk and jump around your map with a blocky character. Scripts don't
  run in the browser; test gameplay in Roblox Studio.
- **Touch-friendly Studio.** On a phone the panels slide over the 3D view. One finger turns the camera, two
  fingers move and zoom, and you tap a part to pick it, then drag it to move it.
- **Real Roblox files.** Export `.rbxlx` (whole place) or `.rbxmx` (selected models), and import your existing
  `.rbxlx` places. Things Zest doesn't edit (MeshParts, Unions, Terrain and so on) are kept and exported
  unchanged.
- **Optional 1-click publish** to an existing Roblox place through Roblox Open Cloud.
- **MCP connector.** Plug Zest into Claude Code or Claude Desktop too, so the same building tools work from
  there.
- **Private.** It runs on your computer. It's locked to *your* Roblox account. Your projects are plain files
  in `data/`.

## Zest as your own website, for free

Put Zest online for yourself and the friends you invite, on Cloudflare's free plan, and use it from any phone or computer.
No server to rent, nothing to keep running at home, and no Roblox sign-in: you pick a name and a password. You can set it up
from a phone.
**[Step-by-step guide: docs/CLOUDFLARE.md](docs/CLOUDFLARE.md)**

## Zest as a website for everyone

The same code can run as a public website: people sign in with their own Roblox account, connect their own Claude by
running one line on their computer, and build from any device. The website never runs Claude itself and never sees
anyone's sign-in. **[Step-by-step guide: docs/WEBSITE.md](docs/WEBSITE.md)**

## Zest Studio as a Claude artifact (nothing to install)

The same studio also runs as a claude.ai artifact, a page inside Claude. You don't need a server, a terminal or
`claude auth login`.

- **Speed:** each tool step in a page like this is a separate request in which Claude thinks and re-reads the
  whole game, so Fast and Balanced skip tool steps entirely. Claude writes the whole change as a stream of small
  JSON steps, and each one runs in your game as soon as it's complete. A picture of the viewport is only sent
  once there's something to see.
- **Leaving mid-build:** a page inside Claude can only ask Claude for things while the page is alive. A build
  carries on while you look around the app (the home screen shows it going), and the screen is kept on where
  the browser allows it. If you lock the phone or close the page, the build pauses. Everything made so far is
  saved, and it picks up by itself when you open the page or the game again, or when you tap **Keep building**.
  Opening another game pauses it too. Messages waiting in line are kept only while the page is open. For builds
  that finish with the phone off, use the self-hosted app.
- **Claude** runs on your claude.ai plan. The first time you ask it to build, Claude asks you to allow it. The
  model picker offers *Balanced* and *Most capable*, plus Opus, Sonnet and Haiku by name. If a named model isn't
  offered there, it falls back to the closest tier and says so under the reply.
- **Your games and chats** are saved privately to your claude.ai account, so they follow you to any device. If
  that storage isn't available, they're saved in this browser instead, and the dashboard tells you which one is
  in use.
- **Usage left:** a page inside Claude can't read your plan's exact percentages, so the usage card shows your
  builds today and turns red if you hit a limit. It links to your claude.ai usage page for
  the exact numbers. The self-hosted app shows the real 5-hour and weekly percentages.
- **Skills, settings and thumbnails** work the same as in the self-hosted app. Designs are saved with your games,
  and **Design it for me** runs on your claude.ai plan.
- **Download** gives you a `.zip` with the `.rbxlx` inside, because the artifact frame only saves some file types.
  Unzip it and open the `.rbxlx` in Roblox Studio.
- **Your Roblox account in the artifact:** link it by @username and display name (no password, ever) to put
  your Roblox name over your head, and let Claude match your avatar from a screenshot. Loading your exact 3D
  avatar needs the self-hosted app, because a page inside claude.ai can't reach roblox.com.
- **Export for Blender** saves a `.zip` with the `.glb` inside (the artifact frame only saves some file types).
- **Not in the artifact:** Roblox sign-in, loading your 3D avatar from Roblox, one-click publish to Roblox, and
  the MCP connector. A page inside claude.ai can't reach Roblox or run a server, so use the self-hosted version
  below for those.

To rebuild the artifact from source:

```bash
npm run build:artifact   # writes dist/artifact (index.html + assets/)
```

Then update the artifact with the files in `dist/artifact`. It uses these capabilities: `sample` (with images),
`downloads`, `db`, `user` and `ui`.

## 1. Install (one time)

You need **[Node.js 20 or newer](https://nodejs.org)** and **Git**.

```bash
git clone https://github.com/awni7617-ship-it/altalilalgali-.git zest-studio
cd zest-studio
npm install
```

## 2. Connect Claude (your Pro/Max plan, no API key)

Zest talks to Claude through **Claude Code**, Anthropic's official app, signed in with your Claude account.

```bash
npm install -g @anthropic-ai/claude-code
claude auth login
```

Pick **"Claude account (Pro/Max)"** when it asks, and sign in. That's it. Zest never uses an API key: it even
removes `ANTHROPIC_API_KEY` from Claude's environment so you're never billed per token by accident.

> Using Zest on a server or another machine? Run `claude setup-token` and put the token in `.env` as
> `CLAUDE_CODE_OAUTH_TOKEN=...`.

Which models you can use (Opus, Sonnet, Haiku) depends on your Claude plan. Every message counts against your
normal Claude usage limits. Haiku is the lightest; switch to it for small edits. The AI panel shows a warning
as you get close to a limit.

## 3. Start it

```bash
npm run build
npm start
```

Open **http://localhost:3000**. (For development with hot reload, use `npm run dev` instead.)

Until you set up Roblox sign-in, you can click **"Continue without Roblox"**. This works only from the same
computer.

## 4. Sign in with Roblox (recommended)

1. Go to **[create.roblox.com](https://create.roblox.com) → Dashboard → Credentials → OAuth 2.0 Apps → Create
   OAuth App**.
2. Add the redirect URL **`http://localhost:3000/auth/callback`**. The login page shows the exact one.
3. Add the scopes **`openid`** and **`profile`**.
4. Copy `.env.example` to `.env` and fill in:

   ```ini
   ROBLOX_CLIENT_ID=your client id
   ROBLOX_CLIENT_SECRET=your client secret
   OWNER_ROBLOX_USER=your Roblox username   # optional: the first account to sign in becomes the owner anyway
   ```

5. Restart Zest and click **Sign in with Roblox**.

Only the owner account can get in. Everyone else is turned away, even if they find your link.

Once you're signed in, Zest loads your avatar from Roblox's public avatar service (body colors, headshot and the
3D avatar's mesh and textures) and you play as it. The files are cached in `data/avatar/`. Change your avatar
on Roblox, then press **Refresh** on the Avatar page to get the new one.

## 5. Put your game on Roblox

**Option A: download (always works).** Click **Download** (top right). In Roblox Studio use
**File → Open from File…**, pick the `.rbxlx`, then **File → Publish to Roblox**.

**Option B: publish from Zest.**
1. Add the scope **`universe-places:write`** to your Roblox OAuth app.
2. In `.env`, set `ROBLOX_OAUTH_SCOPES=openid profile universe-places:write`.
3. Restart, sign out and sign in again, and choose your experience when Roblox asks.
4. Click **Publish**, enter the **Place ID** (from the Creator Dashboard or the game's URL), and press
   Publish. This replaces that place with your Zest game.

## Use it from anywhere

Zest runs on the computer where you started it, because Claude Code and your files live there. To build from
your laptop, school computer or tablet, keep Zest running at home and open it remotely:

- Set `HOST=0.0.0.0` (or use a tunnel such as Tailscale or Cloudflare Tunnel), and
- set `PUBLIC_URL` to the address you'll use, e.g. `https://zest.example.com`, and
- add `PUBLIC_URL/auth/callback` as a redirect URL in your Roblox OAuth app.

Builds run on that computer, not in the browser, so you can send an idea from your phone and lock it. The
computer has to stay on and connected. Zest stops it from going to sleep while Claude is building (closing a
laptop's lid can still put it to sleep). If Zest or the computer restarts mid-build, the build shows as paused
and **Keep building** finishes it.

Roblox sign-in is required for remote access. "Continue without Roblox" only works on the computer running
Zest.

## Use Zest's tools from other Claude apps (MCP connector)

Click **Connector** to get your private link. Then:

- **Claude Code:** `claude mcp add --transport http zest-studio <your link>`
- **Claude Desktop:** paste the JSON config shown in the dialog into `claude_desktop_config.json`.

Claude then gets the same tools (`get_game_tree`, `create_instances`, `write_script`, `view_game`, …) and works
on the game you have open in Zest. Keep the link secret. You can make a new one at any time.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `1` `2` `3` `4` | Select / Move / Scale / Rotate |
| Right-drag, `WASD` `Q` `E` | Look around and fly (hold Shift to go slower) |
| Mouse wheel, middle-drag, `Alt`+drag | Zoom, pan, orbit |
| `F` | Focus the selection |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Ctrl+D`, `Ctrl+C`, `Ctrl+X`, `Ctrl+V` | Duplicate, copy, cut, paste (`Ctrl+Shift+V` pastes into the selection) |
| `Ctrl+G` / `Ctrl+U` | Group into a Model / Ungroup |
| `Ctrl+L` | Anchor / unanchor |
| `Ctrl+I` | Insert any object |
| `Delete`, `F2` | Delete, rename |
| Arrow keys, `PageUp`/`PageDown` | Nudge by the snap size (`Shift`+←/→ rotates) |
| `F5` | Walk preview (Esc to stop) |
| Alt+click | Select a part inside a model |

## Play mode controls

| On a phone | With a keyboard | Action |
| --- | --- | --- |
| Left-thumb joystick | `WASD` / arrow keys | Walk |
| Jump button | `Space` | Jump |
| Drag the world, pinch | Drag, mouse wheel | Look around, zoom |
| Tap a part | Click a part | Point at it for your next message (`Esc` clears) |
| ⋯ → Respawn | `R` | Back to the spawn |
| 😊 button | 😊 button | Emotes: wave, cheer, dance, point, think, sit (moving stops them) |

## Thumbnail designer shortcuts

| Keys | Action |
| --- | --- |
| Drag the picture, right-drag, `WASD`, wheel | Orbit, look, fly and zoom the 3D shot |
| Drag a layer, corner handles, top handle | Move (snaps to the center lines), scale, rotate (`Shift` = 15° steps) |
| Arrow keys (`Shift` = bigger steps) | Nudge the selected layer |
| `Ctrl+Z` / `Ctrl+Y`, `Ctrl+D`, `Delete` | Undo / Redo, duplicate, delete |
| Double-click text | Edit it |

## Settings (`.env`)

| Variable | What it does |
| --- | --- |
| `ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET` | Your Roblox OAuth app |
| `ROBLOX_OAUTH_SCOPES` | Default `openid profile`; add `universe-places:write` for publishing |
| `OWNER_ROBLOX_USER` | Lock to this Roblox username or user id |
| `PORT`, `HOST`, `PUBLIC_URL` | Where Zest listens and the address you open it at |
| `CLAUDE_MODEL` | Default model (`sonnet`) |
| `CLAUDE_BIN` | Full path to `claude` if it isn't on your PATH |
| `DATA_DIR` | Where projects are stored (default `./data`) |
| `ZEST_PRIVATE` | On a website, `1` lets in only the owner and the people they invite (Settings → People) |
| `ZEST_OWNER_PASSWORD` | On a private website: a second password for its owner, for when they forgot theirs |
| `ZEST_KEEP_AWAKE` | `0` lets the computer go to sleep even while Claude is building |

## Good to know

- **Saving is automatic.** Projects live in `data/projects/`. Back that folder up to keep your games safe.
- **Play is a close copy, not Roblox itself.** Zest runs your scripts with its own Luau engine and its own version of
  Roblox's parts, players and screens, for one player. Test in Roblox Studio before you publish, above all
  anything with several players, purchases, Terrain, or meshes, sounds and animations by asset id.
- MeshParts, Unions and Terrain from imported places show as simple boxes (or not at all) but are exported
  exactly as they came in.
- Binary `.rbxl` files can't be imported. In Roblox Studio use **File → Save to File As…** and pick **.rbxlx**.

## Troubleshooting

- **"Claude not connected"**: run `claude auth login` in a terminal, then click *Check again* in the AI panel.
  If `claude` isn't found, set `CLAUDE_BIN` in `.env`.
- **"You've hit your Claude usage limit"**: wait for it to reset (the usage card in Play mode shows when), or
  switch to Haiku.
- **Builds feel slow**: check that build speed is ⚡ Fast and thinking effort is Auto (Settings → Claude). A
  bigger model or higher effort thinks longer before the first part appears. The build bar shows whether
  Claude is still planning or already building.
- **Roblox sign-in says redirect mismatch**: the redirect URL in your Roblox app must exactly match
  `PUBLIC_URL/auth/callback`.

## For developers

```bash
npm run dev        # server + hot-reloading client on http://localhost:3000
npm test           # .rbxlx round-trip, document, effects, skills, thumbnail, avatar, build-record and website tests
npm run typecheck
npm run test:cloudflare   # the website tests again, on Cloudflare's own runtime
```

- `server/`: Express + WebSocket server, Roblox OAuth, project storage, the Claude Code runner
  (`claude.ts`), and the MCP tools Claude uses (`tools.ts`).
- `connect/`: `zest-connect`, the program that runs a person's own Claude Code for the website (`server/bridge.ts` is
  the other end).
- `server/cloudflare/`: what lets the same server run on Cloudflare's free plan (files in a database, live connections).
- `shared/`: the place model, Roblox class/property definitions, `.rbxlx` import/export, templates.
- `client/`: React UI. The 3D engine (three.js) is in `client/src/studio/engine/`.
- `client/src/local/`: the artifact build's browser-only backend: storage (`store.ts`), the local API
  (`api.ts`) and the Claude runner (`ai.ts`). `__ARTIFACT__` switches between the two builds at compile time.
- `shared/aitools.ts` and `shared/prompt.ts`: Claude's building tools and instructions, shared by the
  server's MCP tools and the artifact.
- `shared/livebuild.ts`: the live build format (one JSON step per line), the stream parser that pulls complete
  steps out of streamed text, and the speed settings. `client/src/studio/progress.ts` turns AI events into
  the build bar's phase, timer and stall notices.
- `shared/jobs.ts`: each game's latest build (running, paused, done), kept under the `jobs` key, and the message
  that asks Claude to finish a build that was cut off. The server writes it in `claude.ts`, the artifact in
  `client/src/local/ai.ts` and `local/jobs.ts`; the home screen reads it through `client/src/lib/jobs.ts`.
- `shared/skills/`: the built-in skills (one file per category), matching (`pickSkills`), and the
  `read_skill` tool. Add a skill by adding an entry to a category file. `tests/skills.test.ts` checks them all.
- `client/src/play/`: Play mode. `world.ts` (the 3D world and input), `player.ts` (walking and collisions),
  `team.ts` (the five robot helpers, their jobs, speech bubbles and building crew), `site.ts` (the building
  site; its plans are in `shared/blueprint.ts` and never go into the game), `effects.ts` (live particles),
  `chat.ts`, `usage.ts` and `PlayView.tsx` (the phone HUD). `shared/agents.ts` maps Claude's tool calls to the
  helper who does them, and adds the Play-mode instructions (short replies plus `IDEAS:` next steps).
- Blender in the browser: `client/src/blender/` (page, runner, models), `server/blender.ts` and
  `scripts/build-cloudflare.mjs` (its browser rules), `scripts/blender-runtime.mjs` (puts Blender in the build).
- Characters: `blender/characters.py` builds `client/src/play/models/characters.glb` (rig, body, hats,
  hair, tools and 22 animations) with Blender's Python module: `pip install bpy`, then `npm run build:models`.
  `client/src/play/rig.ts` loads it and plays the clips; `avatar.ts` dresses you and the five helpers.
- Your avatar: `shared/avatar.ts` (the look, the Roblox link, the picture-matching prompt), `server/roblox.ts`
  (public avatar info and 3D files from Roblox, cached in `data/avatar/`, served at `/api/roblox/...`),
  `client/src/play/fit.ts` (cuts a whole-body .obj into the rig's 15 parts) and `client/src/pages/AvatarPage.tsx`.
- Usage: the server reads Claude Code's `rate_limit_event` messages and serves them at `GET /api/claude/usage`.
- `shared/thumbs.ts` (design model, templates, Claude's design guide) and `client/src/thumbs/` (the designer,
  its 2D renderer and the Claude "design it" call). On the server, Claude's one-shot replies come from
  `POST /api/claude/once`, which runs `claude -p` with no tools.

Zest Studio is an independent project. It is not affiliated with Roblox Corporation or Anthropic.

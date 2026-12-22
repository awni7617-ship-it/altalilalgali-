# Your own Zest website, for free

This puts Zest online for **you and your friends**, on Cloudflare's free plan. You can do all of it in your phone's
browser; it takes about 20 minutes. Only people you add can come in.

**What it costs: nothing.** Stay on the plan called **Free**. You don't need to buy anything, so if a page asks for a
payment card, go back: that's a paid plan or a domain. If you ever used up a day's free amount, the site would
[stop working until midnight UTC](https://developers.cloudflare.com/durable-objects/platform/pricing/) instead of
charging you.

You need:

- this repository in your GitHub account,
- a Roblox account that has done Roblox's ID check (Roblox asks for that to make a sign-in app; your friends don't need it),
- a Claude account, for each person who wants to build with Claude.

## 1. Put it on Cloudflare

1. Make a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
2. Open **Workers & Pages → Create application → GitHub**, sign in to GitHub and pick this repository.
3. Fill in the form:

   | Box | What to put |
   | --- | --- |
   | Project name | `zest-studio` (this becomes part of your address) |
   | Branch | the branch Zest is on |
   | Build command | `npm run build:cloudflare` |
   | Deploy command | `npx wrangler deploy` (already filled in) |

4. Press **Save and Deploy** and wait a few minutes.

**No box for the branch?** Create it anyway (the first build may fail), then choose the branch under your project's
**Settings → Build → Branch control**, and start the build again.

Your address looks like `https://zest-studio.your-name.workers.dev`. Open it: the front page is there, with a box that says
sign-in is the one thing left. Keep it open, you need the redirect URL from it.

## 2. Make the Roblox sign-in

1. Go to [create.roblox.com/dashboard/credentials](https://create.roblox.com/dashboard/credentials) → **OAuth 2.0 Apps** →
   create an app. Call it Zest Studio, or anything you like.
2. **Redirect URL:** paste the one from your site's front page. It ends in `/auth/callback`.
3. **Permissions (scopes):** `openid` and `profile`. Add `universe-places:write` too if you want to publish games to Roblox
   straight from your phone.
4. Privacy and terms links: your address with `/privacy` and `/terms` at the end.
5. Copy the **Client ID** and the **Secret**. The secret is like a password: don't send it to anyone, and don't paste it
   into a chat or into GitHub.

## 3. Give the codes to your site

On Cloudflare, open your project → **Settings → Variables and Secrets → Add**. Pick the type **Secret** for each one:

| Name | Value |
| --- | --- |
| `ROBLOX_CLIENT_ID` | the Client ID |
| `ROBLOX_CLIENT_SECRET` | the Secret |
| `OWNER_ROBLOX_USER` | your Roblox username, so nobody else can become the owner |
| `ROBLOX_OAUTH_SCOPES` | only if you added the third permission: `openid profile universe-places:write` |

Press **Deploy**. Open your site again and sign in with Roblox.

## 4. Connect your Claude

On your site, open **Connect**.

- **With the Claude app.** Your phone is enough. You add your private Zest link to Claude once, and from then on you ask
  Claude for a game and watch it being built on your site.
- **With a computer.** You run one line on a Mac, Windows or Linux computer that has Claude Code. Then you type in Zest
  itself, and that computer does the building while it's on.

Both use the Claude plan you already have. The website never sees your Claude sign-in.

## 5. Add your friend

**Settings → People → Add a friend**, type their Roblox username, and send them your address. They sign in with their own
Roblox account, connect their own Claude, and have their own games. Removing them there locks them out right away.

## Good to know

- **Put it on your home screen.** In Safari: Share → **Add to Home Screen**. It opens like an app.
- **Updates** go online by themselves when the branch changes on GitHub. Your games and settings stay.
- **Your own domain** (optional; domains cost money): add it under **Settings → Domains & Routes**, set `PUBLIC_URL` to
  `https://your-domain`, and add `https://your-domain/auth/callback` to the Roblox app.
- **Backups:** each game can be downloaded from the site. Everything is stored inside your Cloudflare project, so deleting
  that project deletes the games.
- **What's free** ([Cloudflare's list](https://developers.cloudflare.com/workers/platform/pricing/)): 100,000 requests and
  100,000 saved rows a day, enough server time to stay awake all day, and
  [1 GB of storage](https://developers.cloudflare.com/durable-objects/platform/limits/) for all games together. The pages
  themselves don't count, and the server sleeps when nobody is using it.
- **A new Roblox app works for 10 people** until Roblox reviews it.

## If something doesn't work

- **The first build failed:** check the branch and the build command from step 1.
- **"Sign-in isn't switched on" or the set-up box is still there:** the two Roblox codes are missing or their names are
  misspelled.
- **Roblox says the redirect URL is wrong:** it has to match exactly, with `https://` and without a `/` at the end.
- **"This Zest is private":** that Roblox username isn't on the list in **Settings → People**, or `OWNER_ROBLOX_USER` is
  someone else.

## For developers

`npm run build:cloudflare` makes `dist/cloudflare/worker.js`; `npm run dev:cloudflare` runs it here on Cloudflare's own
runtime; `npm run test:cloudflare` runs the website tests on it. Pages are static files. Everything else goes to one
Durable Object, which runs the same Express server as everywhere else and keeps the files in its SQLite database
(`server/cloudflare/`). To open the site to everyone instead of a list, set `ZEST_PRIVATE=0` and read
[WEBSITE.md](WEBSITE.md) first; the free limits are meant for a few people.

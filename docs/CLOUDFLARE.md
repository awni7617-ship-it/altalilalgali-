# Your own Zest website, for free

This puts Zest online for **you and your friends**, on Cloudflare's free plan. You can do all of it in your phone's
browser; it takes about 10 minutes. Only people you invite can come in.

**What it costs: nothing.** Stay on the plan called **Free**. You don't need to buy anything, so if a page asks for a
payment card, go back: that's a paid plan or a domain. If you ever used up a day's free amount, the site would
[stop working until midnight UTC](https://developers.cloudflare.com/durable-objects/platform/pricing/) instead of
charging you.

You need this repository in your GitHub account, and a Claude account for each person who wants to build with Claude. You
don't need a Roblox sign-in: people pick a name and a password for your site.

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

Your address looks like `https://zest-studio.your-name.workers.dev`.

## 2. Make it yours

Open your address and pick a name and a password. **Do this right after step 1:** the first person to do it owns the site.
From then on, nobody else can come in unless you invite them.

Let your phone save the password. It's only for this site, so don't reuse the one from Roblox or anywhere else.

## 3. Connect your Claude

On your site, open **Connect**.

- **With the Claude app.** Your phone is enough. You add your private Zest link to Claude once, and from then on you ask
  Claude for a game and watch it being built on your site.
- **With a computer.** You run one line on a Mac, Windows or Linux computer that has Claude Code. Then you type in Zest
  itself, and that computer does the building while it's on.

Both use the Claude plan you already have. The website never sees your Claude sign-in.

## 4. Invite your friend

**Settings → People → Add a friend**, type their name, and send them the link you get. They pick their own password and
they're in, with their own games and their own Claude. The link works once, for a week.

- **They forgot their password?** Press **New link** next to their name and send them that one.
- **Removing them** there locks them out right away. If you add the same name again, their games are back.

## Good to know

- **Put it on your home screen.** In Safari: Share → **Add to Home Screen**. It opens like an app.
- **Updates** go online by themselves when the branch changes on GitHub. Your games and settings stay.
- **Your own domain** (optional; domains cost money): add it under **Settings → Domains & Routes**, set `PUBLIC_URL` to
  `https://your-domain`.
- **Your Roblox avatar:** type your Roblox username on the **Avatar** page and you walk around as yourself. That uses what
  anyone can see on Roblox, so there's no password.
- **Putting a game on Roblox:** download it, open it in Roblox Studio on a Mac or Windows computer and publish it there.
- **Backups:** each game can be downloaded from the site. Everything is stored inside your Cloudflare project, so deleting
  that project deletes the games.
- **What's free** ([Cloudflare's list](https://developers.cloudflare.com/workers/platform/pricing/)): 100,000 requests and
  100,000 saved rows a day, enough server time to stay awake all day, and
  [1 GB of storage](https://developers.cloudflare.com/durable-objects/platform/limits/) for all games together. The pages
  themselves don't count, and the server sleeps when nobody is using it.

## If something doesn't work

- **The first build failed:** check the branch and the build command from step 1.
- **You forgot your own password:** on Cloudflare, open your project → **Settings → Variables and Secrets → Add**, pick the
  type **Secret**, name it `ZEST_OWNER_PASSWORD`, type a new password as the value and press **Deploy**. Sign in with your
  name and that password, then set a new one in **Settings → Account** and remove the secret again.
- **Somebody else was first:** delete the project on Cloudflare and do step 1 again. Nothing is lost on a new site.

## For developers

`npm run build:cloudflare` makes `dist/cloudflare/worker.js`; `npm run dev:cloudflare` runs it here on Cloudflare's own
runtime; `npm run test:cloudflare` runs the website tests on it. Pages are static files. Everything else goes to one
Durable Object, which runs the same Express server as everywhere else and keeps the files in its SQLite database
(`server/cloudflare/`). To open the site to everyone instead of a list, set `ZEST_PRIVATE=0` and read
[WEBSITE.md](WEBSITE.md) first; the free limits are meant for a few people.

Prefer Roblox sign-in on a private site? Set `ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET` and `OWNER_ROBLOX_USER` before you
start (see [WEBSITE.md](WEBSITE.md)). It replaces names and passwords, and the two kinds of account don't share games.

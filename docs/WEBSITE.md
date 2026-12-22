# Put Zest online for everyone

This turns Zest into a public website: people sign in with their own Roblox account, connect their own Claude, and
build from any device. For only you and a few friends, the free way is simpler: [CLOUDFLARE.md](CLOUDFLARE.md). For a
studio on your own computer, follow the main [README](../README.md).

## How it works

| Where | What happens there |
| --- | --- |
| **The website** (your server) | Accounts, games, the editor and Play. It never runs Claude and never sees anyone's Claude or Roblox password. |
| **Each person's computer** | A small program, `zest-connect`, that runs *their own* Claude Code, signed in by them, on *their own* plan. |
| **Any phone, tablet or laptop** | Just the website. |

To connect Claude, a person opens **Connect** on the website and runs one line on their computer:

```
npx -y https://your-site.example/cli
```

It shows a code, they approve that code on the website, and from then on builds they start on their phone run on that
computer. It has to be on, with `zest-connect` open, while something is being built. If it drops off for a moment
the build carries on; if it's gone longer, the build is put aside and **Keep building** finishes it later.

People without a computer can add their Zest link to the Claude app as a custom connector and build from there.

## 1. Register the website with Roblox

1. Go to [create.roblox.com](https://create.roblox.com) → Credentials → **OAuth 2.0 Apps** and create an app. Roblox
   wants the person registering it to be ID-verified.
2. Scopes: **`openid`** and **`profile`**. Nothing else is needed.
3. Redirect URL: `https://<your site>/auth/callback`. You'll know the address after step 2, so come back and add it.
4. Where it asks for links, use `https://<your site>/privacy` and `https://<your site>/terms`.
5. Copy the **Client ID** and **Secret**. Never put the secret in the repository or in a chat.

**A new app is limited to 10 different people** until Roblox reviews it. Test with friends first, then submit it for
review; Roblox asks for a short video of the sign-in working.

## 2. Start the server

The repository has a [`render.yaml`](../render.yaml) for [Render](https://render.com):

1. Sign up, then **New → Blueprint**, connect this GitHub repository and pick the branch.
2. Fill in what it asks for: `ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET`, and `ZEST_CONTACT` (an email or link people can
   reach you at; it's shown publicly, so use one you don't mind sharing).
3. Create it and wait for the build. Your address looks like `https://zest-studio-xxxx.onrender.com`.
4. Add `https://<that address>/auth/callback` to your Roblox app and sign in.

It uses the smallest paid plan, because games are files on a disk and the free plan has none. Check
[Render's prices](https://render.com/pricing) before you confirm.

**Your own domain:** add it in Render, set `PUBLIC_URL=https://your-domain`, and add
`https://your-domain/auth/callback` to the Roblox app. Computers that were linked at the old address need to be linked
again.

**Any other server** with Node.js 20+ and a disk works too:

```bash
npm ci && npm run build
ZEST_SITE=1 PUBLIC_URL=https://your-domain DATA_DIR=/var/lib/zest \
ROBLOX_CLIENT_ID=… ROBLOX_CLIENT_SECRET=… ZEST_CONTACT=… npm start
```

Put HTTPS in front of it, pass WebSockets through, and run exactly **one** copy: games are kept in files, not in a
shared database.

## 3. Before you invite strangers

- **Read `/privacy` and `/terms`** and change them to fit you (`client/src/pages/Landing.tsx`). They're a plain-language
  starting point, not legal advice. Children use Roblox, so look up the rules for children's data where you live.
- **Ask Anthropic if your use is OK.** Their
  [rules](https://code.claude.com/docs/en/legal-and-compliance) don't allow a product to offer Claude sign-in or to send
  requests through people's plans on their behalf. Zest is built to stay clear of that: everyone runs their own, unmodified
  Claude Code, signed in by themselves, on their own computer. That's a reading of the rules, not an approval, and they
  point to their sales team for questions.
- **Claude is for adults (18+).** Younger people can still sign in, build by hand and download games.
- **Don't add logos** or wording that suggests Roblox or Anthropic made or endorsed it.

## Running it

- **Back up `DATA_DIR`.** Everything is in there: `users/<roblox id>/` holds one person's games, chats and settings.
- **Updating** restarts the server. Builds that are running are put aside and can be continued.
- **Is it up?** `/healthz` answers when it is.

| Setting | Default | What it does |
| --- | --- | --- |
| `ZEST_SITE` | off | `1` = public website, off = personal studio |
| `PUBLIC_URL` | found on Render, Railway and Fly | The address people open, with `https://` |
| `ZEST_CONTACT` | none | Shown on the privacy and terms pages |
| `ZEST_MAX_USERS` | no limit | Turn away new accounts after this many |
| `ZEST_USER_MB` | 200 | Space for one account |
| `ZEST_MAX_GAMES` | 50 | Games per account |
| `ZEST_MAX_GAME_MB`, `ZEST_MAX_INSTANCES` | 16, 40000 | Size of one game |
| `ZEST_MAX_RUNS` | 3 | Builds one person can have going at once |

A 5 GB disk holds 25 accounts that each use all of their 200 MB. Most use far less, but keep an eye on it and make the disk
bigger (or set `ZEST_MAX_USERS`) as people join.

## Try it on your own computer

```bash
npm run build
ZEST_SITE=1 npm start
```

Use a Roblox app with the redirect URL `http://localhost:3000/auth/callback`.

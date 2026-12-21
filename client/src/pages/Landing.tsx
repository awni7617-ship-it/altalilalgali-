// The website's front page: what Zest is, what you need, and Roblox sign-in. Privacy and terms too:
// all of it can be read without an account.

import type { ReactNode } from 'react';
import { siteContact } from '../lib/site';
import { Glyph } from '../studio/icons';

const signInHref = (next: string | null) => `/auth/roblox${next ? `?next=${encodeURIComponent(next)}` : ''}`;

function SignIn({ next, configured }: { next: string | null; configured: boolean }) {
  if (!configured) return <div className="notice warn">Sign-in isn’t switched on yet. Please come back soon.</div>;
  return (
    <a className="roblox-btn land-signin" href={signInHref(next)}>
      <Glyph name="user" size={19} />
      Sign in with Roblox
    </a>
  );
}

export function Landing({ configured }: { configured: boolean }) {
  const q = new URLSearchParams(location.search);
  const error = q.get('error');
  const next = q.get('next');
  const linking = next?.startsWith('/connect');
  return (
    <div className="land">
      <header className="land-head">
        <span className="brand">
          <span className="logo">Z</span>
          <span className="brand-name">Zest Studio</span>
        </span>
        <span className="grow" />
        {configured && (
          <a className="btn" href={signInHref(next)}>
            Sign in
          </a>
        )}
      </header>

      <main>
        <section className="land-hero">
          <div className="land-copy">
            {error && (
              <div className="notice err" role="alert">
                {error}
              </div>
            )}
            {linking && <div className="notice ok">Sign in first, then you can link your computer.</div>}
            <h1>Describe a Roblox game. Walk around in it while it’s built.</h1>
            <p>Your own Claude builds the map, the scripts and the menus around you. When you like it, download the place file and open it in Roblox Studio.</p>
            <SignIn next={next} configured={configured} />
            <p className="land-fine">You sign in on Roblox’s own page. Zest never sees your password.</p>
          </div>
          <div className="land-phone">
            <img src="/play.webp" width={585} height={1266} alt="A game being built in Zest on a phone: you stand in the world while AI helpers fly around placing parts." />
          </div>
        </section>

        <section className="land-steps" aria-label="How it works">
          <div>
            <b>Sign in with Roblox</b>
            <p>You join your games as your own avatar, and your games are waiting on every device you sign in on.</p>
          </div>
          <div>
            <b>Connect your Claude</b>
            <p>Paste one line on your computer. Builds run in your own Claude Code there, on your own Claude plan. No API key.</p>
          </div>
          <div>
            <b>Build from any device</b>
            <p>Send an idea from your phone, lock it, and come back to a finished build.</p>
          </div>
        </section>

        <section className="land-need">
          <h2>What you need</h2>
          <ul>
            <li>A Roblox account.</li>
            <li>
              A Claude account that can use Claude Code. Claude is made by Anthropic and is for adults (18 or older).
            </li>
            <li>A Mac, Windows or Linux computer that stays on while a game is being built. After it’s linked, your phone is enough to use it.</li>
          </ul>
          <p>No Claude yet? You can still sign in, build by hand in the editor and download your game.</p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="land-foot">
      <span>Zest Studio is an independent tool. It isn’t made by, or connected to, Roblox or Anthropic.</span>
      <nav>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
      </nav>
    </footer>
  );
}

function Contact() {
  const c = siteContact();
  if (!c) return <>the person who runs this website</>;
  return <a href={/^https?:\/\//.test(c) ? c : `mailto:${c}`}>{c}</a>;
}

function Doc({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="land">
      <header className="land-head">
        <a className="brand" href="/">
          <span className="logo">Z</span>
          <span className="brand-name">Zest Studio</span>
        </a>
      </header>
      <main className="land-doc">
        <h1>{title}</h1>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}

export function Privacy() {
  return (
    <Doc title="Privacy">
      <p>Zest keeps what it needs to run your account and nothing for advertising. There are no ads, no trackers and no selling of data.</p>
      <h2>What is kept</h2>
      <ul>
        <li>
          <b>From Roblox, when you sign in:</b> your Roblox user id, username, display name and profile picture. Never your password. If this website offers uploading to Roblox and you allow it,
          the permission Roblox gives is kept encrypted until you delete your account.
        </li>
        <li>
          <b>What you make:</b> your games, thumbnails, the messages you send and Claude’s answers, your settings, and how much of your Claude limit was used at the last build.
        </li>
        <li>
          <b>Computers you link:</b> the computer’s name, whether it’s a Mac, Windows or Linux, when it was last connected, and whether Claude Code is installed and signed in there. Your Claude
          sign-in stays on your computer; Zest can’t see it.
        </li>
      </ul>
      <h2>Who else is involved</h2>
      <ul>
        <li>
          <b>Anthropic:</b> your messages and your game go to Claude from your own Claude Code, under your own agreement with Anthropic.
        </li>
        <li>
          <b>Roblox:</b> sign-in, and public avatar pictures and models.
        </li>
        <li>
          <b>Google Fonts:</b> the page’s lettering is loaded from Google, which sees your internet address.
        </li>
        <li>
          <b>The company hosting this website</b> stores the data above and sees connection details such as internet addresses, which are also used briefly to stop abuse.
        </li>
      </ul>
      <h2>Your choices</h2>
      <ul>
        <li>Games are private. Only your account can open them.</li>
        <li>Remove a linked computer any time on the Connect page.</li>
        <li>Delete your account in Settings → Account. Everything listed above is erased from the website straight away.</li>
      </ul>
      <p>
        One cookie keeps you signed in, and one lasts a few minutes while you sign in. Questions, or a parent who wants a child’s account removed: contact <Contact />.
      </p>
    </Doc>
  );
}

export function Terms() {
  return (
    <Doc title="Terms">
      <p>By using this website you agree to these terms.</p>
      <h2>Who can use it</h2>
      <ul>
        <li>You need to be at least 13, and old enough where you live to have an account like this one. If you’re under 18, ask a parent or guardian first.</li>
        <li>Connecting Claude is for people who may have a Claude account, which Anthropic limits to adults. Use only your own Claude account.</li>
      </ul>
      <h2>Your games are yours</h2>
      <p>You keep all rights to what you make. The website stores it only to show it back to you and to build what you ask for.</p>
      <h2>Fair use</h2>
      <ul>
        <li>Follow Roblox’s and Anthropic’s own rules when you use Zest with them.</li>
        <li>Don’t make anything illegal or harmful, copy other people’s work without permission, get into other people’s accounts, or try to break or overload the website.</li>
        <li>Accounts that do can be closed.</li>
      </ul>
      <h2>No promises</h2>
      <p>
        Zest is provided as it is. Claude makes mistakes, so check a game before you put it online, and download copies of games you care about. As far as the law allows, whoever runs this website isn’t
        responsible for lost work, or for costs on your Claude, Roblox or other accounts.
      </p>
      <p>
        Zest Studio is independent and not affiliated with or endorsed by Roblox or Anthropic. Questions: contact <Contact />.
      </p>
    </Doc>
  );
}

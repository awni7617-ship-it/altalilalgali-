import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;

export const ROOT_DIR = process.cwd();
export const DATA_DIR = path.resolve(env.DATA_DIR || path.join(ROOT_DIR, 'data'));

/**
 * Site mode: a public website where anyone signs in with their own Roblox account and connects
 * their own Claude (through zest-connect on their computer). Off, Zest is a personal studio that
 * belongs to one person and runs Claude on this computer.
 */
export const SITE = env.ZEST_SITE === '1' || env.ZEST_SITE === 'true';
/** Running on Cloudflare (server/cloudflare): no disk, no other programs, and this process can end without a word. */
export const CLOUD = env.ZEST_CLOUDFLARE === '1';
/** A site for one person and the friends they add, instead of for everyone. */
export const PRIVATE = SITE && (env.ZEST_PRIVATE === '1' || env.ZEST_PRIVATE === 'true');
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!SITE) fs.mkdirSync(path.join(DATA_DIR, 'claude-workspace'), { recursive: true });

export const PORT = Number(env.PORT || 3000);
export const HOST = env.HOST || (SITE ? '0.0.0.0' : '127.0.0.1');
/** Hosts tell us our own address: Render sets RENDER_EXTERNAL_URL, Railway RAILWAY_PUBLIC_DOMAIN, Fly FLY_APP_NAME. */
const hostedUrl =
  env.RENDER_EXTERNAL_URL || (env.RAILWAY_PUBLIC_DOMAIN && `https://${env.RAILWAY_PUBLIC_DOMAIN}`) || (env.FLY_APP_NAME && `https://${env.FLY_APP_NAME}.fly.dev`) || '';
export const PUBLIC_URL = (env.PUBLIC_URL || (SITE && hostedUrl) || `http://localhost:${PORT}`).replace(/\/$/, '');

export const ROBLOX = {
  clientId: env.ROBLOX_CLIENT_ID || '',
  clientSecret: env.ROBLOX_CLIENT_SECRET || '',
  scopes: env.ROBLOX_OAUTH_SCOPES || 'openid profile',
  redirectUri: `${PUBLIC_URL}/auth/callback`,
  /** Only this Roblox user id (or username) may own a personal studio or private site. Empty = the first sign-in claims it. */
  owner: (env.OWNER_ROBLOX_USER || '').trim(),
};
/** Where "Sign in with Roblox" talks to (only changed by tests, to a stand-in). */
export const ROBLOX_OAUTH = (env.ROBLOX_OAUTH_URL || 'https://apis.roblox.com/oauth/v1').replace(/\/$/, '');
export const robloxConfigured = () => !!(ROBLOX.clientId && ROBLOX.clientSecret);
/** A private site without a Roblox app: people sign in with a name and a password (server/accounts.ts). */
export const OWN_LOGIN = PRIVATE && !robloxConfigured();
/** For an owner who forgot their password: set where the site is hosted, it works next to their own. */
export const OWNER_PASSWORD = env.ZEST_OWNER_PASSWORD || '';
export const canPublish = () => ROBLOX.scopes.split(/\s+/).includes('universe-places:write');

export const CLAUDE = {
  bin: env.CLAUDE_BIN || '',
  defaultModel: env.CLAUDE_MODEL || 'sonnet',
};

const num = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Number(v) : fallback);

/** What one person may use. On a personal studio there are no limits; a shared server needs them. */
export const LIMITS = SITE
  ? {
      games: num(env.ZEST_MAX_GAMES, 50),
      /** Things in one game. */
      instances: num(env.ZEST_MAX_INSTANCES, CLOUD ? 20_000 : 40_000),
      gameBytes: num(env.ZEST_MAX_GAME_MB, CLOUD ? 8 : 16) * 1024 * 1024, // Cloudflare gives 128 MB of memory in all
      userBytes: num(env.ZEST_USER_MB, 200) * 1024 * 1024,
      /** Builds one person can have running at once. */
      runs: num(env.ZEST_MAX_RUNS, 3),
      /** New accounts are turned away after this many (0 = no limit). */
      users: num(env.ZEST_MAX_USERS, 0),
      devices: 5,
    }
  : { games: Infinity, instances: Infinity, gameBytes: Infinity, userBytes: Infinity, runs: Infinity, users: 0, devices: 0 };

/** Site mode: how people reach whoever runs it (shown on the privacy and terms pages). */
export const CONTACT = (env.ZEST_CONTACT || '').trim();

/** Keep the computer awake while Claude builds (set ZEST_KEEP_AWAKE=0 to let it sleep). */
export const KEEP_AWAKE = env.ZEST_KEEP_AWAKE !== '0';

/** Secret used to sign session cookies. Generated once and kept in data/. */
function loadSecret(): string {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  const file = path.join(DATA_DIR, 'secret.key');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(file, s, { mode: 0o600 });
    return s;
  }
}
export const SESSION_SECRET = loadSecret();

/** True when a browser request comes from this app's own pages (blocks other sites, even other localhost ports). */
export function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true; // non-browser clients and same-origin GETs
  try {
    const o = new URL(origin);
    return o.host === host || o.origin === new URL(PUBLIC_URL).origin;
  } catch {
    return false;
  }
}

/** Serve the built client (dist/) instead of the Vite dev server. */
export const IS_PROD = env.NODE_ENV === 'production' || /[\\/]dist[\\/]server[\\/]/.test(import.meta.url);

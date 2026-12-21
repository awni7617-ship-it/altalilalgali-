import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;

export const ROOT_DIR = process.cwd();
export const DATA_DIR = path.resolve(env.DATA_DIR || path.join(ROOT_DIR, 'data'));
fs.mkdirSync(path.join(DATA_DIR, 'projects'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'claude-workspace'), { recursive: true });

export const PORT = Number(env.PORT || 3000);
export const HOST = env.HOST || '127.0.0.1';
export const PUBLIC_URL = (env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

export const ROBLOX = {
  clientId: env.ROBLOX_CLIENT_ID || '',
  clientSecret: env.ROBLOX_CLIENT_SECRET || '',
  scopes: env.ROBLOX_OAUTH_SCOPES || 'openid profile',
  redirectUri: `${PUBLIC_URL}/auth/callback`,
  /** Only this Roblox user id (or username) may sign in. Empty = first sign-in claims the app. */
  owner: (env.OWNER_ROBLOX_USER || '').trim(),
};
export const robloxConfigured = () => !!(ROBLOX.clientId && ROBLOX.clientSecret);
export const canPublish = () => ROBLOX.scopes.split(/\s+/).includes('universe-places:write');

export const CLAUDE = {
  bin: env.CLAUDE_BIN || '',
  defaultModel: env.CLAUDE_MODEL || 'sonnet',
};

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

/** Token the spawned Claude Code process uses to reach our MCP endpoint (changes every start). */
export const INTERNAL_MCP_TOKEN = crypto.randomBytes(24).toString('hex');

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

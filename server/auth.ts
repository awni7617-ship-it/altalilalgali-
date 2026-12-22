// "Sign in with Roblox" (OAuth 2.0 + PKCE) and signed session cookies. Roblox's own page does the
// sign-in: Zest never sees a Roblox password. A personal studio belongs to one Roblox account (the
// owner); a website (site mode) opens an account for everyone who signs in. A private site without a
// Roblox app has its own names and passwords instead (accounts.ts).

import crypto from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { accountRoutes } from './accounts';
import { canPublish, CONTACT, OWN_LOGIN, PRIVATE, PUBLIC_URL, ROBLOX, ROBLOX_OAUTH, robloxConfigured, SESSION_SECRET, SITE } from './config';
import { perIp } from './limits';
import { admit, people, type Player } from './players';
import { LimitError, myStore, openAccount, userStore, type Store } from './storage';

export interface SessionUser {
  userId: string;
  username: string;
  displayName: string;
  avatar?: string;
  local?: boolean;
  /** An account of this site: there is no Roblox account behind it. */
  own?: boolean;
}

/** Who is asking, and the only store they can touch. */
export interface Session {
  user: SessionUser;
  store: Store;
}
export type AuthedRequest = Request & { user: SessionUser; store: Store };

const COOKIE = 'zest_session';
const TMP_COOKIE = 'zest_oauth';
const MAX_AGE = 30 * 24 * 3600 * 1000;
const secure = PUBLIC_URL.startsWith('https://');

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function sign(payload: object): string {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify<T>(token: string | undefined): T | undefined {
  if (!token) return undefined;
  const [body, mac] = token.split('.');
  if (!body || !mac) return undefined;
  const expect = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return undefined;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString()) as T & { exp?: number };
    if (data.exp && data.exp < Date.now()) return undefined;
    return data;
  } catch {
    return undefined;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* not one of ours */
    }
  }
  return out;
}

function setCookie(res: Response, name: string, value: string, maxAgeMs: number) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function sessionFromCookieHeader(header: string | undefined): Session | undefined {
  const s = verify<SessionUser & { exp: number; sv?: number }>(parseCookies(header)[COOKIE]);
  if (!s || typeof s.userId !== 'string') return undefined;
  if (SITE) {
    if (s.local) return undefined;
    const store = userStore(s.userId);
    const account = store?.account();
    // Deleted accounts and "sign out everywhere" end the session.
    if (!store || !account || account.sessions !== s.sv) return undefined;
    return { user: { userId: account.userId, username: account.username, displayName: account.displayName, avatar: account.avatar, own: OWN_LOGIN || undefined }, store };
  }
  // If Roblox sign-in got configured after using local mode, local sessions stop working.
  if (s.local && !localModeAllowed()) return undefined;
  const store = myStore();
  const owner = store.getSettings().owner;
  if (!s.local && owner && owner.userId !== s.userId) return undefined;
  return { user: { userId: s.userId, username: s.username, displayName: s.displayName, avatar: s.avatar, local: s.local }, store };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  const s = sessionFromCookieHeader(req.headers.cookie);
  if (!s) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  Object.assign(req, s);
  next();
}

function isLoopback(req: Request): boolean {
  const a = req.socket.remoteAddress ?? '';
  const forwarded = req.headers['x-forwarded-for'] || req.headers['forwarded'];
  return !forwarded && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}

/** Local mode = no Roblox OAuth app configured yet; allowed only from this computer. */
export function localModeAllowed(): boolean {
  return !SITE && !robloxConfigured();
}

const AUTHORIZE_URL = `${ROBLOX_OAUTH}/authorize`;
const TOKEN_URL = `${ROBLOX_OAUTH}/token`;
const USERINFO_URL = `${ROBLOX_OAUTH}/userinfo`;

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: ROBLOX.clientId, client_secret: ROBLOX.clientSecret, ...params }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, string | number>;
  if (!res.ok) throw new Error(`Roblox token error ${res.status}: ${data.error_description || data.error || 'unknown'}`);
  return data as { access_token: string; refresh_token?: string; expires_in: number; scope?: string; id_token?: string };
}

/** A valid Roblox access token (refreshing if needed), for Open Cloud publishing. */
export async function robloxAccessToken(store: Store): Promise<string> {
  const t = store.getRobloxTokens();
  if (!t) throw new Error('Sign in with Roblox again to allow publishing.');
  if (t.expiresAt - 60_000 > Date.now()) return t.accessToken;
  if (!t.refreshToken) throw new Error('Roblox session expired. Sign out and sign in again.');
  const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken });
  store.setRobloxTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? t.refreshToken,
    expiresAt: Date.now() + data.expires_in * 1000,
    scope: data.scope ?? t.scope,
  });
  return data.access_token;
}

function ownerMatches(info: { sub: string; preferred_username?: string }): boolean {
  const want = ROBLOX.owner.toLowerCase();
  if (want) return info.sub === want || (info.preferred_username ?? '').toLowerCase() === want;
  const saved = myStore().getSettings().owner;
  return !saved || saved.userId === info.sub;
}

/** Tell Roblox to forget the permission it gave (when an account is deleted). */
export async function revokeRoblox(store: Store) {
  const t = store.getRobloxTokens();
  if (!t) return;
  await fetch(`${TOKEN_URL}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: ROBLOX.clientId, client_secret: ROBLOX.clientSecret, token: t.refreshToken ?? t.accessToken }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** Where to go after signing in: a page of ours, never another site. */
function localPath(v: unknown): string {
  if (typeof v !== 'string' || !v.startsWith('/') || v.length > 300) return '/';
  try {
    const u = new URL(v, PUBLIC_URL);
    return u.origin === new URL(PUBLIC_URL).origin ? u.pathname + u.search : '/';
  } catch {
    return '/';
  }
}

/** A website's session cookie for this account. */
function giveSession(res: Response, store: Store) {
  const a = store.account()!;
  setCookie(res, COOKIE, sign({ userId: a.userId, sv: a.sessions, exp: Date.now() + MAX_AGE }), MAX_AGE);
}

/** Own accounts: a new password ends every other session. */
export function renewSessions(res: Response, store: Store) {
  const a = store.account()!;
  store.saveAccount({ ...a, sessions: a.sessions + 1 });
  giveSession(res, store);
}

export function authRouter(): Router {
  const r = express.Router();
  r.use(
    accountRoutes((res: Response, p: Player, fresh) => {
      const store = openAccount({ userId: p.userId!, username: p.username, displayName: p.displayName || p.username });
      if (fresh) renewSessions(res, store);
      else giveSession(res, store);
      res.json({ ok: true });
    }),
  );

  r.get('/auth/status', (req, res) => {
    const session = sessionFromCookieHeader(req.headers.cookie);
    const u = session?.user;
    // Whoever keeps coming back stays signed in.
    if (SITE && session && (verify<{ exp: number }>(parseCookies(req.headers.cookie)[COOKIE])?.exp ?? 0) < Date.now() + MAX_AGE - 24 * 3600_000) giveSession(res, session.store);
    res.json({
      user: u ?? null,
      site: SITE,
      contact: SITE ? CONTACT : undefined,
      private: PRIVATE || undefined,
      ownLogin: OWN_LOGIN || undefined,
      fresh: (OWN_LOGIN && !people().owner) || undefined,
      robloxConfigured: robloxConfigured(),
      localAllowed: localModeAllowed() && isLoopback(req),
      ownerLocked: !SITE && !!(ROBLOX.owner || myStore().getSettings().owner),
      redirectUri: ROBLOX.redirectUri,
    });
  });

  r.get('/auth/roblox', perIp('signin', 30, 5 * 60_000), (req, res) => {
    if (!robloxConfigured()) {
      res.redirect('/login?error=' + encodeURIComponent(SITE ? 'Roblox sign-in isn’t switched on yet. Please come back soon.' : 'Roblox sign-in is not set up yet. Add ROBLOX_CLIENT_ID and ROBLOX_CLIENT_SECRET to .env (see README).'));
      return;
    }
    const state = b64u(crypto.randomBytes(16));
    const nonce = b64u(crypto.randomBytes(16));
    const verifier = b64u(crypto.randomBytes(48));
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    setCookie(res, TMP_COOKIE, sign({ state, verifier, nonce, next: localPath(req.query.next), exp: Date.now() + 10 * 60_000 }), 10 * 60_000);
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: ROBLOX.clientId,
      redirect_uri: ROBLOX.redirectUri,
      scope: ROBLOX.scopes,
      response_type: 'code',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    res.redirect(url.toString());
  });

  r.get('/auth/callback', perIp('callback', 30, 5 * 60_000), async (req, res) => {
    const fail = (msg: string) => res.redirect('/login?error=' + encodeURIComponent(msg));
    try {
      if (req.query.error) return fail(String(req.query.error_description || req.query.error));
      const tmp = verify<{ state: string; verifier: string; next?: string }>(parseCookies(req.headers.cookie)[TMP_COOKIE]);
      if (!tmp || typeof tmp.state !== 'string' || tmp.state !== req.query.state) return fail('Sign-in expired or was tampered with. Please try again.');
      setCookie(res, TMP_COOKIE, '', 0);
      const tokens = await tokenRequest({
        grant_type: 'authorization_code',
        code: String(req.query.code ?? ''),
        code_verifier: tmp.verifier,
        redirect_uri: ROBLOX.redirectUri,
      });
      const infoRes = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
      if (!infoRes.ok) return fail(`Could not read your Roblox profile (${infoRes.status}).`);
      const info = (await infoRes.json()) as { sub: string; name?: string; nickname?: string; preferred_username?: string; picture?: string };
      const user: SessionUser = {
        userId: String(info.sub),
        username: info.preferred_username ?? info.sub,
        displayName: info.nickname || info.name || info.preferred_username || 'Builder',
        avatar: info.picture,
      };
      let store: Store;
      if (!admit(user)) return fail(`This Zest is private. Ask its owner to add @${user.username} in Settings, then sign in again.`);
      if (SITE) store = openAccount({ userId: user.userId, username: user.username, displayName: user.displayName, avatar: user.avatar });
      else {
        if (!ownerMatches(info)) return fail(`This studio belongs to someone else. @${user.username} is not allowed.`);
        store = myStore();
        if (!store.getSettings().owner) store.updateSettings({ owner: { userId: user.userId, username: user.username } });
      }
      // Only publishing needs Roblox after this; a website doesn't keep what it won't use.
      if (!SITE || canPublish())
        store.setRobloxTokens({
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: Date.now() + tokens.expires_in * 1000,
          scope: tokens.scope,
        });
      setCookie(res, COOKIE, sign({ ...user, sv: SITE ? store.account()?.sessions : undefined, exp: Date.now() + MAX_AGE }), MAX_AGE);
      res.redirect(localPath(tmp.next));
    } catch (e) {
      if (SITE && !(e instanceof LimitError)) {
        console.error(`[auth] ${(e as Error).message}`);
        return fail('Roblox sign-in didn’t finish. Please try again.');
      }
      fail((e as Error).message);
    }
  });

  r.post('/auth/local', (req, res) => {
    if (!localModeAllowed() || !isLoopback(req)) {
      res.status(403).json({ error: 'Local mode is only available on this computer before Roblox sign-in is set up.' });
      return;
    }
    const user: SessionUser = { userId: 'local', username: 'local', displayName: 'Local Builder', local: true };
    setCookie(res, COOKIE, sign({ ...user, exp: Date.now() + MAX_AGE }), MAX_AGE);
    res.json({ user });
  });

  r.post('/auth/logout', (_req, res) => {
    setCookie(res, COOKIE, '', 0);
    res.json({ ok: true });
  });

  return r;
}

// "Sign in with Roblox" (OAuth 2.0 + PKCE) and signed session cookies.
// Only one Roblox account (the owner) can ever use this app.

import crypto from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { PUBLIC_URL, ROBLOX, robloxConfigured, SESSION_SECRET } from './config';
import { getRobloxTokens, getSettings, setRobloxTokens, updateSettings } from './storage';

export interface SessionUser {
  userId: string;
  username: string;
  displayName: string;
  avatar?: string;
  local?: boolean;
}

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
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(res: Response, name: string, value: string, maxAgeMs: number) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function sessionFromCookieHeader(header: string | undefined): SessionUser | undefined {
  const s = verify<SessionUser & { exp: number }>(parseCookies(header)[COOKIE]);
  if (!s) return undefined;
  // If Roblox sign-in got configured after using local mode, local sessions stop working.
  if (s.local && !localModeAllowed()) return undefined;
  const owner = getSettings().owner;
  if (!s.local && owner && owner.userId !== s.userId) return undefined;
  return s;
}

export function getUser(req: Request): SessionUser | undefined {
  return sessionFromCookieHeader(req.headers.cookie);
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  const u = getUser(req);
  if (!u) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  (req as Request & { user: SessionUser }).user = u;
  next();
}

function isLoopback(req: Request): boolean {
  const a = req.socket.remoteAddress ?? '';
  const forwarded = req.headers['x-forwarded-for'] || req.headers['forwarded'];
  return !forwarded && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}

/** Local mode = no Roblox OAuth app configured yet; allowed only from this computer. */
export function localModeAllowed(): boolean {
  return !robloxConfigured();
}

const AUTHORIZE_URL = 'https://apis.roblox.com/oauth/v1/authorize';
const TOKEN_URL = 'https://apis.roblox.com/oauth/v1/token';
const USERINFO_URL = 'https://apis.roblox.com/oauth/v1/userinfo';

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
export async function robloxAccessToken(): Promise<string> {
  const t = getRobloxTokens();
  if (!t) throw new Error('Sign in with Roblox again to allow publishing.');
  if (t.expiresAt - 60_000 > Date.now()) return t.accessToken;
  if (!t.refreshToken) throw new Error('Roblox session expired. Sign out and sign in again.');
  const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken });
  setRobloxTokens({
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
  const saved = getSettings().owner;
  return !saved || saved.userId === info.sub;
}

export function authRouter(): Router {
  const r = express.Router();

  r.get('/auth/status', (req, res) => {
    const u = getUser(req);
    res.json({
      user: u ?? null,
      robloxConfigured: robloxConfigured(),
      localAllowed: localModeAllowed() && isLoopback(req),
      ownerLocked: !!(ROBLOX.owner || getSettings().owner),
      redirectUri: ROBLOX.redirectUri,
    });
  });

  r.get('/auth/roblox', (_req, res) => {
    if (!robloxConfigured()) {
      res.redirect('/login?error=' + encodeURIComponent('Roblox sign-in is not set up yet. Add ROBLOX_CLIENT_ID and ROBLOX_CLIENT_SECRET to .env (see README).'));
      return;
    }
    const state = b64u(crypto.randomBytes(16));
    const nonce = b64u(crypto.randomBytes(16));
    const verifier = b64u(crypto.randomBytes(48));
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    setCookie(res, TMP_COOKIE, sign({ state, verifier, nonce, exp: Date.now() + 10 * 60_000 }), 10 * 60_000);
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

  r.get('/auth/callback', async (req, res) => {
    const fail = (msg: string) => res.redirect('/login?error=' + encodeURIComponent(msg));
    try {
      if (req.query.error) return fail(String(req.query.error_description || req.query.error));
      const tmp = verify<{ state: string; verifier: string }>(parseCookies(req.headers.cookie)[TMP_COOKIE]);
      if (!tmp || tmp.state !== req.query.state) return fail('Sign-in expired or was tampered with. Please try again.');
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
      if (!ownerMatches(info)) return fail(`This studio belongs to someone else. @${info.preferred_username ?? info.sub} is not allowed.`);
      if (!getSettings().owner) updateSettings({ owner: { userId: info.sub, username: info.preferred_username ?? info.sub } });
      setRobloxTokens({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: Date.now() + tokens.expires_in * 1000,
        scope: tokens.scope,
      });
      const user: SessionUser = {
        userId: info.sub,
        username: info.preferred_username ?? info.sub,
        displayName: info.nickname || info.name || info.preferred_username || 'Builder',
        avatar: info.picture,
      };
      setCookie(res, COOKIE, sign({ ...user, exp: Date.now() + MAX_AGE }), MAX_AGE);
      res.redirect('/');
    } catch (e) {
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

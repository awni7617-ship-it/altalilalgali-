// A private site with its own accounts: a name and a password, and nothing to set up anywhere else.
// Whoever opens a new site first makes the owner's account. Friends come in through an invite link
// the owner sends them, and pick their own password. Only a scrambled (scrypt) copy is kept.

import crypto from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { OWN_LOGIN, OWNER_PASSWORD, PUBLIC_URL } from './config';
import { allow, perIp, TOO_MANY } from './limits';
import { cleanName, findPlayer, invited, isOwner, NAME_RULE, newOwner, people, updatePlayer, type Player } from './players';

export const PASSWORD_RULE = 'Pick a password with at least 8 characters.';
const COST = 16384;
const scrypt = (password: string, salt: Buffer, N: number) => crypto.scryptSync(password.normalize('NFKC'), salt, 32, { N, r: 8, p: 1 });
export const okPassword = (v: unknown): v is string => typeof v === 'string' && v.length >= 8 && v.length <= 200;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  return `${COST}:${salt.toString('base64')}:${scrypt(password, salt, COST).toString('base64')}`;
}
function matches(password: string, kept: string): boolean {
  const [n, salt, hash] = kept.split(':');
  const want = Buffer.from(hash, 'base64');
  return crypto.timingSafeEqual(scrypt(password, Buffer.from(salt, 'base64'), Number(n)), want);
}
const NOBODY = `${COST}:${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(32).toString('base64')}`;
const digest = (v: string) => crypto.createHash('sha256').update(v).digest();

/** Is this their password? Takes as long for a name that isn't there. */
export function checkPassword(p: Player | undefined, password: unknown): boolean {
  if (typeof password !== 'string' || password.length > 200) return false;
  // The owner forgot theirs: a new one, set where the site is hosted, works too.
  if (p?.userId && isOwner(p.userId) && OWNER_PASSWORD && crypto.timingSafeEqual(digest(password), digest(OWNER_PASSWORD))) return true;
  const ok = matches(password, p?.password ?? NOBODY);
  return ok && !!p?.password;
}

/** A link that lets one person pick their password, once, within a week. */
export function inviteLink(p: Player): string {
  const code = crypto.randomBytes(18).toString('base64url');
  updatePlayer(p.userId!, { invite: digest(code).toString('hex'), inviteUntil: Date.now() + 7 * 24 * 3600_000 });
  return `${PUBLIC_URL}/join?code=${code}`;
}
const byCode = (code: unknown) => (typeof code === 'string' && code.length < 100 ? invited(digest(code).toString('hex')) : undefined);
const OLD_LINK = 'This invite link doesn’t work any more. Ask for a new one.';

/** Sign in, sign up and invites. `enter` opens the person's account and gives them a session. */
export function accountRoutes(enter: (res: Response, p: Player, fresh?: boolean) => void): Router {
  const r = express.Router();
  if (!OWN_LOGIN) return r;
  const json = express.json({ limit: '4kb' });
  const no = (res: Response, error: string, status = 400) => void res.status(status).json({ error });

  // A new site: the first person to open it is its owner.
  r.post('/auth/claim', perIp('claim', 10, 10 * 60_000), json, (req, res) => {
    if (people().owner) return no(res, 'This Zest already has an owner. Sign in instead.', 409);
    const name = cleanName(req.body?.name);
    if (!name) return no(res, NAME_RULE);
    if (!okPassword(req.body?.password)) return no(res, PASSWORD_RULE);
    enter(res, newOwner(name, hashPassword(req.body.password)));
  });

  r.post('/auth/password', perIp('password', 10, 5 * 60_000), json, (req, res) => {
    const name = cleanName(req.body?.name);
    if (!allow(`password:${name.toLowerCase()}`, 60, 15 * 60_000)) return no(res, TOO_MANY, 429);
    const p = name ? findPlayer(name) : undefined;
    if (!checkPassword(p, req.body?.password)) return no(res, 'That name and password don’t match. Check both and try again.', 403);
    enter(res, p!);
  });

  const link = perIp('invite', 30, 5 * 60_000);
  r.get('/auth/invite', link, (req: Request, res: Response) => {
    const p = byCode(req.query.code);
    if (!p) return no(res, OLD_LINK, 404);
    res.json({ name: p.username, owner: people().owner?.username, again: !!p.password });
  });
  r.post('/auth/join', link, json, (req, res) => {
    const p = byCode(req.body?.code);
    if (!p) return no(res, OLD_LINK, 404);
    if (!okPassword(req.body?.password)) return no(res, PASSWORD_RULE);
    enter(res, updatePlayer(p.userId!, { password: hashPassword(req.body.password), invite: undefined, inviteUntil: undefined })!, !!p.password);
  });
  return r;
}

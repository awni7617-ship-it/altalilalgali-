// Simple rate limits for a shared server: "at most N of this per window", kept in memory.

import type { NextFunction, Request, Response } from 'express';
import { CLOUD, SITE } from './config';

const hits = new Map<string, { n: number; until: number }>();

/** Count one more use of `key`. False when it went over. Personal studios are never limited. */
export function allow(key: string, max: number, windowMs: number, on = SITE): boolean {
  if (!on) return true;
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.until <= now) hits.set(key, (h = { n: 0, until: now + windowMs }));
  h.n++;
  return h.n <= max;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (h.until <= now) hits.delete(k);
}, 60_000).unref();

/**
 * Who is calling, for limits only (never for permission). Hosts put the visitor's address in a
 * header of their own; anything a visitor could fake is backed by a limit for everyone together.
 */
export function clientIp(req: Request): string {
  const h = (n: string) => (typeof req.headers[n] === 'string' ? (req.headers[n] as string).split(',')[0].trim() : '');
  if (CLOUD) return h('cf-connecting-ip') || '?';
  return (SITE && (h('fly-client-ip') || h('cf-connecting-ip') || h('x-real-ip'))) || req.ip || req.socket.remoteAddress || '?';
}

export const TOO_MANY = 'That’s a lot at once. Wait a minute and try again.';

/** Middleware: `max` requests per `windowMs` for each visitor, and `total` for everyone together. */
export function perIp(name: string, max: number, windowMs: number, total = max * 50) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (allow(`${name}:${clientIp(req)}`, max, windowMs) && allow(`${name}:*`, total, windowMs)) return next();
    res.status(429).json({ error: TOO_MANY });
  };
}

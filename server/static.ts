// Sends the page's scripts and styles compressed (phones on mobile data load it several times
// faster). Each file is compressed once, the first time someone asks for it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const TYPES: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

export function pressed(dir: string) {
  const cache = new Map<string, Promise<Buffer>>();
  return async (req: Request, res: Response, next: NextFunction) => {
    const name = req.path.slice(1);
    const type = TYPES[path.extname(name)];
    const how = /\bbr\b/.test(String(req.headers['accept-encoding'])) ? 'br' : /\bgzip\b/.test(String(req.headers['accept-encoding'])) ? 'gzip' : '';
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !type || !how || !/^[\w.-]+$/.test(name)) return next();
    const key = `${how}:${name}`;
    let body = cache.get(key);
    if (!body) {
      body = fs.readFile(path.join(dir, name)).then((b) => (how === 'br' ? brotli(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : gzip(b)));
      cache.set(key, body);
    }
    try {
      const data = await body;
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Encoding', how);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(data);
    } catch {
      cache.delete(key);
      next();
    }
  };
}

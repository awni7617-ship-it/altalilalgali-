// Zest on Cloudflare. The pages are plain files Cloudflare serves by itself; everything else (sign-in,
// games, live connections, Claude's tools) goes to one Durable Object, which runs the same server as
// everywhere else and keeps the data in its own database. Made for one person and their friends.

import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import type { Server } from 'node:http';
import connectSource from 'zest:connect';
import nodeModules from 'zest:node';
import startServer from 'zest:server';
import { databaseFiles } from './files';
import { Door, WebSocket, WebSocketServer } from './sockets';

interface Env {
  ZEST: { getByName(name: string): { fetch(req: Request): Promise<Response> } };
}

const PORT = 8080;
const notHere = (what: string) => () => {
  throw new Error(`${what} doesn’t exist on Cloudflare.`);
};

/** The server of the object that is awake now. (This code can outlive the object: a new one starts clean.) */
let current: { owner: Zest; server: Server } | undefined;

export class Zest extends DurableObject<Env> {
  private boot(req: Request): Server {
    if (current?.owner === this) return current.server;
    current?.server.close();
    const env = process.env;
    env.ZEST_SITE = '1';
    env.ZEST_CLOUDFLARE = '1';
    env.ZEST_PRIVATE ??= '1';
    env.NODE_ENV = 'production';
    env.DATA_DIR = '/data';
    env.PORT = String(PORT);
    const at = new URL(req.url);
    env.PUBLIC_URL ||= /^(localhost|127\.0\.0\.1)$/.test(at.hostname) ? at.origin : `https://${at.host}`;
    const files = databaseFiles(this.ctx.storage, { [`${process.cwd().replace(/\/$/, '')}/dist/connect/zest-connect.cjs`]: connectSource });
    const own: Record<string, unknown> = {
      fs: files,
      ws: { WebSocket, WebSocketServer },
      child_process: { spawn: notHere('Starting programs') },
      'cross-spawn': { spawn: notHere('Starting programs') },
      vm: { runInNewContext: notHere('A second JavaScript') },
      'dotenv/config': {},
    };
    const { server } = startServer((name) => {
      const n = name.replace(/^node:/, '');
      const m = own[n] ?? nodeModules[n];
      if (!m) throw new Error(`The server asked for "${name}", which isn’t in the Cloudflare build.`);
      return m;
    });
    current = { owner: this, server };
    return server;
  }

  async fetch(req: Request): Promise<Response> {
    const server = this.boot(req);
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return handleAsNodeRequest(PORT, req);
    const url = new URL(req.url);
    const door = new Door();
    server.emit('upgrade', { method: 'GET', url: url.pathname + url.search, headers: { ...Object.fromEntries(req.headers), host: url.host } }, door, Buffer.alloc(0));
    return door.answer ?? new Response(null, { status: 404 });
  }
}

export default {
  fetch: (req: Request, env: Env) => env.ZEST.getByName('zest').fetch(req),
};

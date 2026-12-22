// A whole website on this computer for the tests: a stand-in for Roblox's sign-in, the server in
// site mode, and people who sign in to it.

import { buildSync } from 'esbuild';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(import.meta.dirname, '../..');
export const FAKE_CLAUDE = path.join(ROOT, 'tests', 'site', 'claude.cjs');
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: string, f: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(60);
  }
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = http.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** Roblox's sign-in, as far as Zest sees it. "Who signs in" is chosen by the test. */
function fakeRoblox() {
  const codes = new Map<string, string>();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = (o: unknown, status = 200) => (res.writeHead(status, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(o)));
      if (url.pathname === '/token') {
        const id = codes.get(new URLSearchParams(body).get('code') ?? '');
        return id ? json({ access_token: `at-${id}`, refresh_token: `rt-${id}`, expires_in: 900, scope: 'openid profile' }) : json({ error: 'invalid_grant' }, 400);
      }
      if (url.pathname === '/userinfo') {
        const id = (req.headers.authorization ?? '').replace('Bearer at-', '');
        return json({ sub: id, preferred_username: `player${id}`, nickname: `Player ${id}` });
      }
      json({}, 404);
    });
  });
  return { server, codeFor: (id: string) => (codes.set(`code-${id}`, id), `code-${id}`) };
}

export interface Site {
  url: string;
  dataDir: string;
  signIn(id: string): Promise<Person>;
  /** Stop and start again, with other settings if you like. */
  restart(more?: Record<string, string>): Promise<void>;
  stop(): void;
  log(): string;
  /** Accounts that still have files. */
  accountsKept(): string[];
}

export class Person {
  constructor(
    readonly url: string,
    readonly cookie: string,
  ) {}
  async req(method: string, p: string, body?: unknown) {
    const res = await fetch(this.url + p, { method, headers: { Cookie: this.cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* text */
    }
    return { status: res.status, data };
  }
  get = async (p: string) => (await this.req('GET', p)).data;
  post = async (p: string, body: unknown = {}) => (await this.req('POST', p, body)).data;
}

/** ZEST_TEST_HOST=cloudflare: the same tests on Cloudflare's own runtime (after npm run build:cloudflare). */
export const ON_CLOUDFLARE = process.env.ZEST_TEST_HOST === 'cloudflare';

/** How the site is started: the server itself, or Cloudflare's runtime with the built worker. */
function siteCommand(dataDir: string, port: number, env: Record<string, string>): { args: string[]; env: NodeJS.ProcessEnv } {
  if (!ON_CLOUDFLARE) return { args: ['--import', 'tsx', 'server/index.ts'], env: { ...process.env, ...env } };
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  delete config.build; // built once, before the tests
  delete config.$schema;
  // The built worker, plus a way to put it to sleep whenever a test wants (Cloudflare does it after minutes of quiet).
  // (In a folder of its own: the tool starts the site again whenever something changes next to it.)
  const main = path.join(dataDir, 'app', 'worker.js');
  buildSync({
    stdin: {
      resolveDir: ROOT,
      contents: `import worker, { Zest as Real } from './${config.main}';
        let naps = 0;
        export class Zest extends Real {
          async fetch(req) {
            if (new URL(req.url).pathname !== '/healthz/nap') return super.fetch(req);
            naps++;
            setTimeout(() => this.ctx.abort('nap'), 50);
            return Response.json({ naps });
          }
        }
        export default worker;`,
    },
    bundle: true, format: 'esm', platform: 'neutral', outfile: main, external: ['cloudflare:*', 'node:*'], logLevel: 'error',
  });
  config.main = main;
  config.assets.run_worker_first.push('/healthz/*');
  config.assets.directory = path.join(ROOT, config.assets.directory);
  const file = path.join(dataDir, 'app', 'wrangler.json');
  fs.writeFileSync(file, JSON.stringify(config));
  const vars = Object.entries(env).flatMap(([k, v]) => ['--var', `${k}:${v}`]);
  return {
    args: [path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev', '--config', file, '--port', String(port), '--ip', '127.0.0.1', '--persist-to', path.join(dataDir, 'state'), '--inspector-port', '0', ...vars],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false', CI: '1' },
  };
}

export async function startSite(env: Record<string, string> = {}): Promise<Site> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zest-site-'));
  const roblox = fakeRoblox();
  await new Promise<void>((r) => roblox.server.listen(0, '127.0.0.1', r));
  const port = await freePort();
  const url = `http://localhost:${port}`;
  let log = '';
  let child: ChildProcess | undefined;
  const start = async () => {
    const cmd = siteCommand(dataDir, port, {
      ZEST_SITE: '1', ZEST_PRIVATE: '0', HOST: '127.0.0.1', PORT: String(port), PUBLIC_URL: url, DATA_DIR: dataDir, NODE_ENV: 'production', SESSION_SECRET: 'test-secret',
      ROBLOX_CLIENT_ID: 'id', ROBLOX_CLIENT_SECRET: 'secret', ROBLOX_OAUTH_URL: `http://127.0.0.1:${(roblox.server.address() as AddressInfo).port}`, ...env,
    });
    child = spawn(process.execPath, cmd.args, { cwd: ROOT, env: cmd.env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.on('data', (c) => (log += c));
    child.stderr!.on('data', (c) => (log += c));
    await until('the site to start', () => fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false), 25_000);
  };
  await start();
  const stop = () =>
    new Promise<void>((r) => {
      if (!child || child.exitCode !== null) return r();
      child.once('exit', () => r());
      child.kill('SIGTERM');
    });
  return {
    url,
    dataDir,
    log: () => log,
    accountsKept() {
      if (!ON_CLOUDFLARE) return fs.readdirSync(path.join(dataDir, 'users'));
      const dir = path.join(dataDir, 'state', 'v3', 'do');
      const file = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).find((f) => /[0-9a-f]{64}\.sqlite$/.test(f))!;
      const db = new DatabaseSync(path.join(dir, file), { readOnly: true });
      const rows = db.prepare('SELECT path FROM files').all() as { path: string }[];
      db.close();
      return [...new Set(rows.flatMap((r) => /^\/data\/users\/(\d+)\//.exec(r.path)?.[1] ?? []))];
    },
    async signIn(id) {
      const go = await fetch(`${url}/auth/roblox?next=/connect`, { redirect: 'manual' });
      const tmp = go.headers.getSetCookie()[0].split(';')[0];
      const state = new URL(go.headers.get('location')!).searchParams.get('state')!;
      const back = await fetch(`${url}/auth/callback?code=${roblox.codeFor(id)}&state=${state}`, { redirect: 'manual', headers: { Cookie: tmp } });
      if (back.headers.get('location') !== '/connect') throw new Error(`Sign-in went to ${back.headers.get('location')}`);
      return new Person(url, back.headers.getSetCookie().find((c) => c.startsWith('zest_session='))!.split(';')[0]);
    },
    async restart(more = {}) {
      env = { ...env, ...more };
      await stop();
      await start();
    },
    stop() {
      void stop().then(() => fs.rmSync(dataDir, { recursive: true, force: true }));
      roblox.server.close();
    },
  };
}

/** The internet between a computer and the website: cut() drops every connection and lets none through for a while. */
export async function startWire(to: string) {
  const open = new Set<net.Socket>();
  let down = false;
  let cuts = 0;
  const server = net.createServer((a) => {
    if (down) return void a.destroy();
    const b = net.connect(Number(new URL(to).port), '127.0.0.1');
    for (const [x, y] of [[a, b], [b, a]]) {
      open.add(x);
      x.on('error', () => undefined);
      x.on('close', () => (open.delete(x), y.destroy()));
      x.pipe(y);
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    async cut(ms: number) {
      down = true;
      cuts = open.size;
      for (const s of open) s.destroy();
      await wait(ms);
      down = false;
      return cuts;
    },
    stop: () => (server.close(), open.forEach((s) => s.destroy())),
  };
}

/** zest-connect on somebody's computer. */
export function startConnect(site: string, env: Record<string, string> = {}) {
  const home = env.ZEST_CONNECT_HOME ?? fs.mkdtempSync(path.join(os.tmpdir(), 'zest-connect-'));
  let log = '';
  const child = spawn(process.execPath, ['--import', 'tsx', 'connect/cli.ts', '--site', site], {
    cwd: ROOT,
    env: { ...process.env, ZEST_CONNECT_HOME: home, CLAUDE_BIN: FAKE_CLAUDE, ZEST_NO_BROWSER: '1', FAKE_LOG: path.join(home, 'claude.log'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => (log += c));
  child.stderr.on('data', (c) => (log += c));
  return {
    child,
    home,
    log: () => log,
    code: () => until('a code', () => /code:\s+([A-Z]{4}-[A-Z]{4})/.exec(log)?.[1]),
    quit: () => new Promise<void>((r) => (child.exitCode !== null ? r() : (child.once('exit', () => r()), child.kill('SIGINT')))),
    calls: () => (fs.existsSync(path.join(home, 'claude.log')) ? fs.readFileSync(path.join(home, 'claude.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; cfg: any; cwd: string }) : []),
  };
}

// Site mode: the link to each person's own computer. They run zest-connect there once and approve
// it on the website (the way a TV app signs in: a short code, confirmed in the browser). After that
// it keeps one outgoing connection open, and builds started from any device run in that person's own
// Claude Code, on their own plan. Zest never sees a Claude password, key or token.

import crypto from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Request } from 'express';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { cliLine, CONNECT_VERSION, makeCode, PROTOCOL, readCode, showCode, type ConnectClaude, type FromComputer, type ToComputer } from '../shared/connect';
import type { AuthedRequest } from './auth';
import type { ClaudeStatus, RunEnd, RunHandle, RunHooks, RunSpec } from './claudecode';
import { CLOUD, LIMITS, PUBLIC_URL } from './config';
import { allow, perIp, TOO_MANY } from './limits';
import { userStore, type Device, type Store } from './storage';

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const plain = (v: unknown, max: number, fallback: string) =>
  (typeof v === 'string' ? v : '').replace(/[^\p{L}\p{N} ._()'’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || fallback;

// ---- linking a computer ---------------------------------------------------------------------

interface Pair {
  code: string;
  /** sha256 of the secret only that zest-connect knows. */
  secret: string;
  name: string;
  platform: string;
  at: number;
  answer?: { token: string; user: { username: string; displayName: string } } | 'no';
}
const PAIR_MS = 10 * 60_000;
const pairs = new Map<string, Pair>(); // by code

setInterval(() => {
  for (const [k, p] of pairs) if (Date.now() - p.at > PAIR_MS) pairs.delete(k);
}, 30_000).unref();

const livePair = (code: string) => {
  const p = pairs.get(code);
  return p && !p.answer && Date.now() - p.at < PAIR_MS ? p : undefined;
};

/** Called by zest-connect (no account yet). */
export function connectRouter() {
  const r = express.Router();
  const json = express.json({ limit: '4kb' });

  r.post('/connect/start', perIp('pair', 20, 10 * 60_000), json, (req, res) => {
    if (pairs.size > 5000) {
      res.status(503).json({ error: TOO_MANY });
      return;
    }
    let code = makeCode(crypto.randomInt);
    while (pairs.has(code)) code = makeCode(crypto.randomInt);
    const secret = crypto.randomBytes(32).toString('base64url');
    pairs.set(code, { code, secret: sha(secret), name: plain(req.body?.name, 40, 'My computer'), platform: plain(req.body?.platform, 20, 'computer'), at: Date.now() });
    res.json({ secret, code: showCode(code), url: `${PUBLIC_URL}/connect?code=${showCode(code)}`, page: `${PUBLIC_URL}/connect`, expiresIn: PAIR_MS / 1000, interval: 2 });
  });

  r.post('/connect/poll', perIp('poll', 90, 60_000), json, (req, res) => {
    const secret = sha(String(req.body?.secret ?? ''));
    const p = [...pairs.values()].find((x) => same(x.secret, secret));
    if (!p) {
      res.json({ state: 'expired' });
      return;
    }
    if (!p.answer) {
      res.json({ state: 'waiting' });
      return;
    }
    pairs.delete(p.code); // the token is handed over once
    res.json(p.answer === 'no' ? { state: 'denied' } : { state: 'linked', ...p.answer });
  });

  // "zest-connect logout": the computer unlinks itself.
  r.post('/connect/unlink', perIp('pair', 20, 10 * 60_000), (req, res) => {
    const who = authorize(req.headers.authorization);
    if (who) {
      who.store.updateSettings({ devices: (who.store.getSettings().devices ?? []).filter((d) => d.id !== who.device.id) });
      unlink(who.device.id);
    }
    res.json({ ok: true });
  });
  return r;
}

/** The website's side, for the signed-in person (mounted under /api). */
export function connectApi() {
  const r = express.Router();
  const storeOf = (req: Request) => (req as AuthedRequest).store;
  const codeOf = (req: Request, res: express.Response) => {
    const store = storeOf(req);
    if (!allow(`code:${store.uid}`, 20, 10 * 60_000)) {
      res.status(429).json({ error: TOO_MANY });
      return undefined;
    }
    const p = livePair(readCode(String(req.body?.code ?? '')));
    if (!p) res.status(404).json({ error: 'That code isn’t right, or it has expired. Check your computer’s screen, or start zest-connect again for a new one.' });
    return p;
  };

  r.get('/connect', async (req, res) => {
    const store = storeOf(req);
    const devices = devicesView(store);
    res.json({ command: cliLine(PUBLIC_URL, devices.some((d) => d.outdated) ? CONNECT_VERSION : undefined), claude: await computerStatus(store), devices });
  });

  r.post('/connect/look', (req, res) => {
    const p = codeOf(req, res);
    if (p) res.json({ name: p.name, platform: p.platform, at: p.at });
  });

  r.post('/connect/approve', (req, res) => {
    const p = codeOf(req, res);
    if (!p) return;
    const store = storeOf(req);
    const account = store.account()!;
    // The same computer linked again replaces its old link.
    const kept = (store.getSettings().devices ?? []).filter((d) => links.has(d.id) || d.name !== p.name || d.platform !== p.platform);
    if (kept.length >= LIMITS.devices) {
      res.status(400).json({ error: `You already have ${LIMITS.devices} computers linked. Remove one first.` });
      return;
    }
    const id = crypto.randomBytes(8).toString('hex');
    const token = `zc_${store.uid}_${id}_${crypto.randomBytes(32).toString('base64url')}`;
    const device: Device = { id, name: p.name, platform: p.platform, hash: sha(token), createdAt: Date.now() };
    store.updateSettings({ devices: [...kept, device] });
    p.answer = { token, user: { username: account.username, displayName: account.displayName } };
    res.json({ ok: true, name: p.name });
  });

  r.post('/connect/deny', (req, res) => {
    const p = codeOf(req, res);
    if (!p) return;
    p.answer = 'no';
    res.json({ ok: true });
  });

  r.delete('/connect/devices/:id', (req, res) => {
    const store = storeOf(req);
    const id = String(req.params.id);
    const devices = store.getSettings().devices ?? [];
    if (!devices.some((d) => d.id === id)) {
      res.status(404).json({ error: 'That computer is not linked.' });
      return;
    }
    store.updateSettings({ devices: devices.filter((d) => d.id !== id) });
    unlink(id);
    res.json({ ok: true });
  });
  return r;
}

function unlink(id: string) {
  const l = links.get(id);
  if (!l) return;
  send(l, { t: 'bye', why: 'This computer was removed on the website.', unlinked: true });
  l.ws.close(4001, 'unlinked');
  dropped(l, 0);
}

/** An account is being deleted. */
export function unlinkAll(store: Store) {
  for (const d of store.getSettings().devices ?? []) unlink(d.id);
}

// ---- the open connections ---------------------------------------------------------------------

interface Link {
  ws: WebSocket;
  uid: string;
  store: Store;
  device: Device;
  claude: ConnectClaude;
  version: string;
  at: number;
  ready: boolean;
  /** Waiting for a fresh look at Claude Code. */
  asked: (() => void)[];
}

interface RemoteRun {
  id: string;
  uid: string;
  deviceId: string;
  hooks: RunHooks;
  /** Lines received so far. */
  seq: number;
  acked: number;
  lostTimer?: NodeJS.Timeout;
  stopping?: boolean;
}

const links = new Map<string, Link>(); // by device id
const remote = new Map<string, RemoteRun>(); // by run id

/** How long a build waits for a computer that dropped off before it is put aside. */
const LOST_MS = Number(process.env.ZEST_LOST_MS) || 120_000;

export const isUserLinked = (uid: string) => [...links.values()].some((l) => l.uid === uid);

function send(l: Link, m: ToComputer) {
  if (l.ws.readyState === WebSocket.OPEN) l.ws.send(JSON.stringify(m));
}

function finishRun(r: RemoteRun, end: RunEnd) {
  if (!remote.delete(r.id)) return;
  clearTimeout(r.lostTimer);
  r.hooks.end(end);
}

/** A connection ended: its builds get a while for the computer to come back. */
function dropped(l: Link, grace = LOST_MS) {
  if (links.get(l.device.id) === l) links.delete(l.device.id);
  for (const f of l.asked.splice(0)) f();
  for (const r of [...remote.values()]) {
    if (r.deviceId !== l.device.id || links.has(l.device.id)) continue;
    if (r.stopping || !grace) {
      finishRun(r, { code: null, stderr: '', lost: true });
      continue;
    }
    r.hooks.notice?.(`${l.device.name} lost its connection. Waiting for it to come back…`);
    clearTimeout(r.lostTimer);
    r.lostTimer = setTimeout(() => finishRun(r, { code: null, stderr: '', lost: true }), grace);
  }
}

function devicesView(store: Store) {
  return (store.getSettings().devices ?? []).map((d) => {
    const l = links.get(d.id);
    return { id: d.id, name: d.name, platform: d.platform, createdAt: d.createdAt, lastSeen: l?.ready ? Date.now() : d.lastSeen, online: !!l?.ready, claude: l?.ready ? l.claude : undefined, outdated: l?.ready ? l.version !== CONNECT_VERSION : undefined };
  });
}

const usable = (l: Link) => l.claude.installed && l.claude.loggedIn !== false;

/** The computer to use: one where Claude is ready, best the one that has this chat's session. */
function pickLink(uid: string, prefer?: string): Link | undefined {
  return [...links.values()]
    .filter((l) => l.uid === uid && l.ready)
    .sort((a, b) => Number(usable(b)) - Number(usable(a)) || Number(b.device.id === prefer) - Number(a.device.id === prefer) || b.at - a.at)[0];
}

export type ConnectState = 'none' | 'offline' | 'no-claude' | 'signed-out' | 'ready';

/** How Claude is doing for this person, in the shape the pages know. */
/** How building works for this person right now: a linked computer, and whether the Claude app has used Zest lately. */
export async function computerStatus(store: Store, force = false): Promise<ClaudeStatus & { connect: ConnectState; device?: string; app: boolean }> {
  return { ...(await linkStatus(store, force)), app: Date.now() - (store.getSettings().connectorUsedAt ?? 0) < 60 * 24 * 3600_000 };
}
async function linkStatus(store: Store, force: boolean): Promise<ClaudeStatus & { connect: ConnectState; device?: string }> {
  if (force) {
    await Promise.all(
      [...links.values()]
        .filter((l) => l.uid === store.uid && l.ready)
        .map(
          (l) =>
            new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 10_000);
              l.asked.push(() => (clearTimeout(t), resolve()));
              send(l, { t: 'check' });
            }),
        ),
    );
  }
  const l = pickLink(store.uid);
  if (!l) {
    const devices = store.getSettings().devices ?? [];
    if (!devices.length) return { installed: false, connect: 'none', message: 'Connect your Claude first. Your phone is enough, or link a computer.' };
    const last = [...devices].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))[0];
    return { installed: false, connect: 'offline', device: last.name, message: `${last.name} is offline. Turn it on and start zest-connect there, then try again.` };
  }
  const c = l.claude;
  if (!c.installed) return { installed: false, connect: 'no-claude', device: l.device.name, message: `${l.device.name} is connected, but Claude Code isn’t installed there yet.` };
  if (c.loggedIn === false) return { installed: true, loggedIn: false, version: c.version, connect: 'signed-out', device: l.device.name, message: `${l.device.name} is connected, but Claude Code isn’t signed in there. Run "claude auth login" on it.` };
  return { installed: true, loggedIn: c.loggedIn, version: c.version, authMethod: c.authMethod, connect: 'ready', device: l.device.name };
}

/** Run Claude Code on the person's computer. */
export async function startOnComputer(store: Store, spec: RunSpec, hooks: RunHooks, o: { mcpToken?: string; label: string; device?: string }): Promise<{ handle: RunHandle; device: string }> {
  const l = pickLink(store.uid, o.device);
  if (!l || !usable(l)) throw new Error((await computerStatus(store)).message || 'Your computer is not connected.');
  const run: RemoteRun = { id: spec.id, uid: store.uid, deviceId: l.device.id, hooks, seq: 0, acked: 0 };
  remote.set(run.id, run);
  // A Claude session lives on the computer it started on.
  const resume = o.device === l.device.id ? spec.resume : undefined;
  send(l, { t: 'run', run: { ...spec, resume }, token: o.mcpToken, label: o.label.slice(0, 200) });
  const handle: RunHandle = {
    stop: (force) => {
      run.stopping = true;
      const now = links.get(run.deviceId);
      if (now) send(now, { t: 'stop', id: run.id, force });
      else finishRun(run, { code: null, stderr: '', lost: true });
    },
  };
  return { handle, device: l.device.id };
}

function readClaude(v: unknown): ConnectClaude {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    installed: c.installed === true,
    version: typeof c.version === 'string' ? plain(c.version, 60, '') : undefined,
    loggedIn: typeof c.loggedIn === 'boolean' ? c.loggedIn : undefined,
    authMethod: typeof c.authMethod === 'string' ? plain(c.authMethod, 40, '') : undefined,
  };
}

function onMessage(l: Link, m: FromComputer) {
  if (m.t === 'hello') {
    if (m.protocol !== PROTOCOL) {
      send(l, { t: 'bye', why: `This zest-connect is out of date. Start it again with: ${cliLine(PUBLIC_URL, CONNECT_VERSION)}` });
      l.ws.close(4002, 'protocol');
      return;
    }
    l.claude = readClaude(m.claude);
    l.version = plain(m.version, 20, '?');
    l.ready = true;
    const account = l.store.account();
    send(l, { t: 'welcome', user: { username: account?.username ?? '', displayName: account?.displayName ?? '' }, latest: CONNECT_VERSION });
    const here = new Map((Array.isArray(m.runs) ? m.runs : []).map((r) => [String(r?.id), r]));
    for (const id of here.keys()) {
      const r = remote.get(id);
      if (r?.deviceId !== l.device.id) send(l, { t: 'stop', id, force: true }); // from before a restart: nobody is listening
      else {
        if (r.lostTimer) {
          clearTimeout(r.lostTimer);
          r.lostTimer = undefined;
          r.hooks.notice?.(`${l.device.name} is back.`);
        }
        send(l, { t: 'from', id, seq: r.seq });
        if (r.stopping) send(l, { t: 'stop', id });
      }
    }
    // Builds this computer no longer knows about (zest-connect was closed and started again).
    for (const r of [...remote.values()]) if (r.deviceId === l.device.id && !here.has(r.id)) finishRun(r, { code: null, stderr: '', lost: true });
    return;
  }
  if (!l.ready) return;
  if (m.t === 'claude') {
    l.claude = readClaude(m.claude);
    for (const f of l.asked.splice(0)) f();
    return;
  }
  if (m.t !== 'line' && m.t !== 'end') return;
  const r = remote.get(String(m.id));
  if (!r || r.deviceId !== l.device.id || typeof m.seq !== 'number' || m.seq <= r.seq) return;
  if (m.seq !== r.seq + 1) {
    send(l, { t: 'from', id: r.id, seq: r.seq });
    return;
  }
  r.seq = m.seq;
  if (m.t === 'line') {
    if (r.seq - r.acked >= 50) {
      r.acked = r.seq;
      send(l, { t: 'ack', id: r.id, seq: r.seq });
    }
    try {
      r.hooks.line(String(m.line));
    } catch (e) {
      console.error(`[connect] a line from Claude Code couldn’t be read: ${(e as Error).message}`);
    }
  } else {
    send(l, { t: 'ack', id: r.id, seq: r.seq });
    finishRun(r, { code: typeof m.code === 'number' ? m.code : null, stderr: String(m.stderr ?? '').slice(-4000), error: typeof m.error === 'string' ? m.error.slice(0, 1000) : undefined });
  }
}

/** zc_<account>_<device>_<secret> → the device it belongs to. */
function authorize(header: string | undefined): { store: Store; device: Device } | undefined {
  const token = (header ?? '').replace(/^Bearer\s+/i, '');
  const m = /^zc_(\d{1,20})_([0-9a-f]{16})_[\w-]{43}$/.exec(token);
  if (!m) return undefined;
  const store = userStore(m[1]);
  const device = store?.getSettings().devices?.find((d) => d.id === m[2]);
  return store && device && same(device.hash, sha(token)) ? { store, device } : undefined;
}

const seen = (l: Link) =>
  l.store.updateSettings({ devices: (l.store.getSettings().devices ?? []).map((d) => (d.id === l.device.id ? { ...d, lastSeen: Date.now() } : d)) });

export function attachBridge(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    if ((req.url ?? '').split('?')[0] !== '/connect/ws') return;
    const who = authorize(req.headers.authorization);
    if (!who) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const l: Link = { ws, uid: who.store.uid, store: who.store, device: who.device, claude: { installed: false }, version: '', at: Date.now(), ready: false, asked: [] };
      const old = links.get(l.device.id);
      links.set(l.device.id, l);
      if (old) {
        // A half-dead connection from before, or zest-connect started twice: the newest one counts.
        send(old, { t: 'bye', why: 'zest-connect was started again on this computer.' });
        old.ws.close(4003, 'replaced');
      }
      seen(l);
      let alive = true;
      ws.on('pong', () => (alive = true));
      const ping = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
        if (CLOUD) send(l, { t: 'ping' }); // Cloudflare can't ping: ask in words, and any answer counts
      }, 20_000);
      ws.on('message', (raw) => {
        try {
          onMessage(l, JSON.parse(raw.toString()) as FromComputer);
        } catch (e) {
          console.error(`[connect] ${(e as Error).message}`);
        }
      });
      ws.on('error', () => undefined);
      ws.on('close', (code) => {
        clearInterval(ping);
        if (links.get(l.device.id) !== l) return;
        if (!l.store.gone && l.store.getSettings().devices?.some((d) => d.id === l.device.id)) seen(l);
        dropped(l, code === 4000 ? 0 : undefined); // 4000: closed on purpose, so it isn't coming back
      });
    });
  });
}

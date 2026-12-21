// WebSocket hub: keeps every open editor tab in sync with the server copy of the project,
// relays AI activity live, and lets AI tools ask the browser for a viewport screenshot.

import crypto from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { cloneInst } from '../shared/doc';
import type { Patch } from '../shared/types';
import { sessionFromCookieHeader } from './auth';
import { sameOrigin, SITE } from './config';
import { allow } from './limits';
import type { Project, Store } from './storage';

interface Client {
  ws: WebSocket;
  id: string;
  projectId: string;
  store: Store;
  selection: string[];
  lastActive: number;
  /** The page is in the background (phone locked, another tab): it can't draw a screenshot. */
  hidden: boolean;
}

const rooms = new Map<string, Set<Client>>();
const pendingShots = new Map<string, { client: Client; resolve: (v: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

const AWAY = 'The user has stepped away (the game is not on their screen), so there is no picture. Check your work with get_game_tree instead and carry on.';

/** This page was locked, hidden or closed: a picture it was asked for isn't coming. */
function dropShots(client: Client) {
  for (const [id, p] of pendingShots) {
    if (p.client !== client) continue;
    clearTimeout(p.timer);
    pendingShots.delete(id);
    p.reject(new Error(AWAY));
  }
}

function send(c: Client, msg: unknown) {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(msg));
}

export function broadcast(projectId: string, msg: unknown, except?: string) {
  const room = rooms.get(projectId);
  if (!room) return;
  const data = JSON.stringify(msg);
  for (const c of room) if (c.id !== except && c.ws.readyState === WebSocket.OPEN) c.ws.send(data);
}

/** Apply a patch made on the server (AI, import...) and push it to every tab. */
export function serverPatch(project: Project, patch: Patch) {
  project.store.checkPatch(project, patch);
  const touched = project.store.applyProjectPatch(project, patch);
  broadcast(project.meta.id, { t: 'patch', patch, version: project.version });
  sendRepairs(project, patch, touched);
}

function sendRepairs(project: Project, patch: Patch, touched: Set<string>, toAll = true, origin?: string) {
  const inPatch = new Set(patch.changes.map((c) => c.id));
  const extra = [...touched].filter((id) => !inPatch.has(id));
  if (!extra.length) return;
  const fix: Patch = {
    tx: 'repair-' + patch.tx,
    label: 'Sync',
    origin: 'server',
    changes: extra.map((id) => ({ id, before: null, after: project.doc.inst[id] ? cloneInst(project.doc.inst[id]) : null })),
  };
  if (toAll) broadcast(project.meta.id, { t: 'patch', patch: fix, version: project.version });
  else if (origin) broadcast(project.meta.id, { t: 'patch', patch: fix, version: project.version });
}

export function roomSelection(projectId: string): string[] {
  const room = rooms.get(projectId);
  if (!room?.size) return [];
  return [...room].sort((a, b) => b.lastActive - a.lastActive)[0].selection;
}

/** An account was deleted, or signed out everywhere: close its open pages. */
export function closeUser(store: Store) {
  for (const room of rooms.values()) for (const c of [...room]) if (c.store === store) c.ws.close(4001, 'signed out');
}

export const isUserOnline = (uid: string) => [...rooms.values()].some((room) => [...room].some((c) => c.store.uid === uid));

export function isOpenInBrowser(projectId: string) {
  return (rooms.get(projectId)?.size ?? 0) > 0;
}

/** Ask the most recently active tab for a JPEG of the viewport. Resolves to base64. */
export function requestScreenshot(projectId: string, opts: { focus?: string[]; angle?: string } = {}): Promise<string> {
  const room = rooms.get(projectId);
  if (!room?.size) return Promise.reject(new Error(AWAY));
  const target = [...room].filter((c) => !c.hidden).sort((a, b) => b.lastActive - a.lastActive)[0];
  if (!target) return Promise.reject(new Error(AWAY));
  const reqId = crypto.randomBytes(8).toString('hex');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingShots.delete(reqId);
      reject(new Error('The game’s screen did not answer in time. Check your work with get_game_tree instead and carry on.'));
    }, 15000);
    pendingShots.set(reqId, { client: target, resolve, reject, timer });
    send(target, { t: 'screenshot:req', reqId, ...opts });
  });
}

/** Ids are keys of the game's map of things: nothing that means something to JavaScript itself. */
const validInstId = (id: string) => id.length > 0 && id.length <= 80 && !(id in Object.prototype);

function validPatch(p: unknown): p is Patch {
  const x = p as Patch;
  return (
    !!x && typeof x.tx === 'string' && Array.isArray(x.changes) && x.changes.length < 100000 &&
    x.changes.every((c) => c && typeof c.id === 'string' && validInstId(c.id) && (c.after === null || (typeof c.after === 'object' && typeof c.after.cls === 'string' && Array.isArray(c.after.children) && typeof c.after.p === 'object')))
  );
}

export function attachRealtime(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: (SITE ? 24 : 64) * 1024 * 1024 });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/ws') return;
    if (!sameOrigin(req.headers.origin, req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    const session = sessionFromCookieHeader(req.headers.cookie);
    const project = session?.store.getProject(url.searchParams.get('project') ?? '');
    if (!session || !project || !allow(`ws:${session.store.uid}`, 120, 60_000)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, project));
  });

  const onConnect = (ws: WebSocket, project: Project) => {
    const { store } = project;
    const client: Client = { ws, store, id: crypto.randomBytes(6).toString('hex'), projectId: project.meta.id, selection: [], lastActive: Date.now(), hidden: false };
    if (!rooms.has(client.projectId)) rooms.set(client.projectId, new Set());
    rooms.get(client.projectId)!.add(client);
    if (store.getSettings().lastProjectId !== client.projectId) store.updateSettings({ lastProjectId: client.projectId });
    send(client, { t: 'init', clientId: client.id, meta: project.meta, doc: project.doc, version: project.version });

    let alive = true;
    ws.on('pong', () => (alive = true));
    const ping = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 25000);

    ws.on('error', () => undefined);
    ws.on('message', (raw) => {
      try {
        onMessage(raw.toString());
      } catch (e) {
        // One page's bad message must never take the server down for everyone.
        console.error(`[live] ${(e as Error).message}`);
      }
    });
    const onMessage = (raw: string) => {
      let msg: { t: string; [k: string]: unknown };
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      client.lastActive = Date.now();
      if (msg.t === 'patch' && validPatch(msg.patch)) {
        const patch = msg.patch as Patch;
        patch.origin = client.id;
        try {
          store.checkPatch(project, patch);
        } catch (e) {
          // Too big: put the page back to how the game is here.
          send(client, { t: 'init', clientId: client.id, meta: project.meta, doc: project.doc, version: project.version });
          send(client, { t: 'ai', ev: { kind: 'notice', text: (e as Error).message } });
          return;
        }
        const touched = store.applyProjectPatch(project, patch);
        broadcast(client.projectId, { t: 'patch', patch, version: project.version }, client.id);
        sendRepairs(project, patch, touched);
        send(client, { t: 'ack', tx: patch.tx, version: project.version });
        // Undo/redo of a whole Claude turn in the browser keeps the server's turn history in step.
        const ai = /^(undo|redo)-(ai-[a-z0-9]+)-\d+$/.exec(patch.tx);
        if (ai) {
          if (ai[1] === 'undo') store.takeAITurn(client.projectId, ai[2]);
          else store.recordAIChanges(client.projectId, ai[2], String(patch.label ?? '').replace(/^Redo /, ''), patch.changes);
          broadcast(client.projectId, { t: 'ai', ev: { kind: 'undoable', tx: ai[2], value: ai[1] === 'redo' } });
        }
      } else if (msg.t === 'selection' && Array.isArray(msg.ids)) {
        client.selection = (msg.ids as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 500);
      } else if (msg.t === 'screenshot:res' && typeof msg.reqId === 'string') {
        const p = pendingShots.get(msg.reqId);
        if (!p) return;
        clearTimeout(p.timer);
        pendingShots.delete(msg.reqId);
        if (typeof msg.data === 'string' && msg.data) p.resolve(msg.data);
        else p.reject(new Error(String(msg.error || 'Screenshot failed')));
      } else if (msg.t === 'visibility') {
        client.hidden = msg.hidden === true;
        if (client.hidden) dropShots(client);
      } else if (msg.t === 'resync') {
        send(client, { t: 'init', clientId: client.id, meta: project.meta, doc: project.doc, version: project.version });
      }
    };

    ws.on('close', () => {
      clearInterval(ping);
      const room = rooms.get(client.projectId);
      room?.delete(client);
      if (room && !room.size) rooms.delete(client.projectId);
      dropShots(client);
    });
  };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { importXml, exportModel, exportPlace, ensureServices } from '../shared/rbxlx';
import { buildTemplate, TEMPLATES } from '../shared/templates';
import { normalizeSkillPrefs } from '../shared/skills';
import { normalizeSpeed } from '../shared/livebuild';
import { cloneInst, Tx } from '../shared/doc';
import { checkPassword, hashPassword, inviteLink, okPassword, PASSWORD_RULE } from './accounts';
import { authRouter, renewSessions, requireUser, revokeRoblox, type AuthedRequest } from './auth';
import { attachBridge, connectApi, connectRouter, isUserLinked, unlinkAll } from './bridge';
import { canPublish, CLOUD, DATA_DIR, HOST, IS_PROD, LIMITS, OWN_LOGIN, PORT, PRIVATE, PUBLIC_URL, ROOT_DIR, robloxConfigured, sameOrigin, SITE } from './config';
import { connectPackage } from './connectcli';
import { allow, perIp, TOO_MANY } from './limits';
import { addPlayer, cleanName, findPlayer, inviteByName, isOwner, MAX_PLAYERS, NAME_RULE, people, removePlayer, updatePlayer, type Player } from './players';
import { isUserId, RobloxAvatars } from './roblox';
import { ask, askOnce, claudeStatus, dropUser, EFFORTS, getUsage, isRunning, isUserBusy, MODELS, queueOf, runAccess, saveRuns, stopAll, stopRun, unqueue } from './claude';
import { publishProject } from './publish';
import { attachRealtime, broadcast, closeUser, isOpenInBrowser, isUserOnline, serverPatch } from './realtime';
import { blenderFiles } from './blender';
import { pressed } from './static';
import { deleteAccount, evictStores, flushAll, LimitError, myStore, userStore, validKvKey, type Store } from './storage';
import { buildMcpServer, type ToolContext } from './tools';

const app = express();
app.disable('x-powered-by');
if (SITE) app.set('trust proxy', 1);
const https = PUBLIC_URL.startsWith('https://');
const wsOrigin = PUBLIC_URL.replace(/^http/, 'ws');
// Only our own code runs on the site; pictures may also come from Roblox (avatars) and fonts from Google.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.rbxcdn.com",
  "media-src 'self' data: blob:",
  `connect-src 'self' ${wsOrigin} data: blob: https://fonts.googleapis.com https://fonts.gstatic.com`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (SITE) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Frame-Options', 'DENY');
    if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  // Refuse state-changing requests made by other websites.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/mcp') && !req.path.startsWith('/connect/') && !sameOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: 'Cross-site request blocked' });
    return;
  }
  next();
});

// ---- MCP endpoint (Claude's building tools) --------------------------------------------
interface McpRequest extends Request {
  ctx: ToolContext;
}
/** The key in the link (or header) says whose games, and for a build which game. */
function mcpContext(token: string): ToolContext | undefined {
  const run = runAccess(token);
  if (run) return run;
  if (!token) return undefined;
  const store = SITE ? userStore(/^(\d+)-[0-9a-f]{40}$/.exec(token)?.[1] ?? '') : myStore();
  // Hashing both sides first makes the comparison take the same time whatever is sent.
  const same = !!store?.getSettings().connectorToken && crypto.timingSafeEqual(sha(token), sha(store.connectorToken()));
  if (!same) return undefined;
  store!.connectorUsed();
  return { store: store! };
}
const sha = (v: string) => crypto.createHash('sha256').update(v).digest();

const mcpAuth = (req: Request, res: Response, next: NextFunction) => {
  const ctx = mcpContext(String(req.params.token ?? '') || (req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
  if (!ctx) {
    res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Invalid connector token' }, id: null });
    return;
  }
  if (!allow(`mcp:${ctx.store.uid}`, 600, 60_000)) {
    res.status(429).json({ jsonrpc: '2.0', error: { code: -32002, message: TOO_MANY }, id: null });
    return;
  }
  (req as McpRequest).ctx = ctx;
  next();
};
const mcpHandler = async (req: Request, res: Response) => {
  const { ctx } = req as McpRequest;
  const server = buildMcpServer(ctx);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: (e as Error).message }, id: null });
  }
};
const mcpJson = express.json({ limit: SITE ? '12mb' : '50mb' });
const mcpWrong = perIp('mcp-any', 3000, 60_000);
app.post('/mcp/:token', mcpWrong, mcpAuth, mcpJson, mcpHandler);
app.post('/mcp', mcpWrong, mcpAuth, mcpJson, mcpHandler);
const notAllowed = (_req: Request, res: Response) => {
  res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
};
app.get('/mcp/:token', notAllowed);
app.get('/mcp', notAllowed);
app.delete('/mcp/:token', notAllowed);

// ---- Auth ------------------------------------------------------------------------------
app.use(authRouter());

// ---- Site mode: linking people's computers -----------------------------------------------
const startedAt = Date.now();
app.get('/healthz', (_req, res) => {
  res.json({ ok: true, startedAt });
});
if (SITE) {
  app.use(connectRouter());
  app.get(['/cli', '/cli/:version'], perIp('cli', 60, 60_000), (_req, res) => {
    const pkg = connectPackage();
    if (!pkg) {
      res.status(503).json({ error: 'zest-connect has not been built (npm run build).' });
      return;
    }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', 'attachment; filename="zest-connect.tgz"');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(pkg);
  });
}
// Programs look for sign-in details here; without this they would get the web page instead.
app.use('/.well-known', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ---- API -------------------------------------------------------------------------------
const api = express.Router();
api.use(requireUser);
const storeOf = (req: Request): Store => (req as AuthedRequest).store;
/** At most `max` a minute for each person (site mode). */
const slow = (name: string, max: number) => (req: Request, res: Response, next: NextFunction) => {
  if (allow(`${name}:${storeOf(req).uid}`, max, 60_000)) return next();
  res.status(429).json({ error: TOO_MANY });
};
api.use(slow('api', 600));
api.use(express.json({ limit: SITE ? '25mb' : '60mb' }));

const projectOr404 = (req: Request, res: Response) => {
  const p = storeOf(req).getProject(String(req.params.id));
  if (!p) res.status(404).json({ error: 'Project not found' });
  return p;
};
const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'game';

api.get('/templates', (_req, res) => {
  res.json(TEMPLATES);
});

api.get('/projects', (req, res) => {
  res.json(storeOf(req).listProjects());
});

api.post('/projects', slow('new', 20), (req, res) => {
  const template = String(req.body?.template || 'baseplate');
  const p = storeOf(req).createProject(String(req.body?.name || 'My Game'), buildTemplate(template), template);
  res.json(p.meta);
});

api.post('/projects/import', slow('new', 20), (req, res) => {
  try {
    const xml = String(req.body?.xml ?? '');
    if (!xml) throw new Error('No file content received.');
    const { doc, warnings, stats } = importXml(xml);
    ensureServices(doc, (cls, parent) => new Tx(doc).create(cls, parent, { name: cls }));
    const p = storeOf(req).createProject(String(req.body?.name || 'Imported Game'), doc, 'import');
    res.json({ meta: p.meta, warnings, stats });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

api.get('/projects/:id', (req, res) => {
  const p = projectOr404(req, res);
  if (p) res.json(p.meta);
});

api.patch('/projects/:id', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const name = String(req.body?.name ?? '').trim().slice(0, 80);
  if (name) {
    const meta = p.store.updateMeta(p.meta.id, { name });
    broadcast(p.meta.id, { t: 'meta', meta });
  }
  res.json(p.meta);
});

api.delete('/projects/:id', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  stopRun(p.meta.id);
  p.store.deleteProject(p.meta.id);
  p.store.forgetJob(p.meta.id);
  res.json({ ok: true });
});

api.post('/projects/:id/duplicate', slow('new', 20), (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const copy = p.store.createProject(`${p.meta.name} (copy)`, JSON.parse(JSON.stringify(p.doc)), p.meta.template);
  res.json(copy.meta);
});

api.get('/projects/:id/export.rbxlx', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName(p.meta.name)}.rbxlx"`);
  res.send(exportPlace(p.doc));
});

api.post('/projects/:id/export-model', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x: unknown) => typeof x === 'string' && p.doc.inst[x as string]);
  if (!ids.length) {
    res.status(400).json({ error: 'Select something to export.' });
    return;
  }
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(exportModel(p.doc, ids));
});

api.get('/projects/:id/thumbnail', (req, res) => {
  const file = storeOf(req).thumbPath(String(req.params.id));
  if (!file) {
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.type('jpg').send(fs.readFileSync(file));
});

api.post('/projects/:id/thumbnail', (req, res) => {
  const data = String(req.body?.jpeg ?? '').replace(/^data:image\/jpeg;base64,/, '');
  if (data) storeOf(req).saveThumb(String(req.params.id), Buffer.from(data, 'base64'));
  res.json({ ok: true });
});

api.get('/projects/:id/chat', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const { id } = p.meta;
  res.json({ messages: p.store.getChat(id).messages.slice(-200), running: isRunning(id), undoable: Object.keys(p.store.getAIHistory(id)), queue: queueOf(id) });
});

/** Undo everything one Claude reply changed. */
api.post('/projects/:id/ai/undo', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const tx = String(req.body?.tx ?? '');
  const turn = p.store.takeAITurn(p.meta.id, tx);
  if (!turn) {
    res.status(404).json({ error: 'Those changes can no longer be undone.' });
    return;
  }
  serverPatch(p, {
    tx: `undo-${tx}-${Date.now()}`,
    label: `Undo Claude: ${turn.label}`,
    origin: 'server',
    changes: turn.changes.map((c) => ({ id: c.id, before: p.doc.inst[c.id] ? cloneInst(p.doc.inst[c.id]) : null, after: c.before })),
  });
  broadcast(p.meta.id, { t: 'ai', ev: { kind: 'undoable', tx, value: false } });
  res.json({ ok: true, count: turn.changes.length });
});

api.delete('/projects/:id/chat', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  stopRun(p.meta.id);
  p.store.clearChat(p.meta.id);
  broadcast(p.meta.id, { t: 'ai', ev: { kind: 'cleared' } });
  res.json({ ok: true });
});

api.post('/projects/:id/ai', slow('ask', 30), async (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const prompt = String(req.body?.prompt ?? '').trim();
  const resume = req.body?.resume === true;
  if (!prompt && !resume) {
    res.status(400).json({ error: 'Type a message first.' });
    return;
  }
  try {
    const out = await ask({
      store: p.store,
      projectId: p.meta.id,
      prompt: prompt.slice(0, 50000),
      model: req.body?.model,
      effort: req.body?.effort,
      image: typeof req.body?.image === 'string' ? req.body.image.replace(/^data:image\/\w+;base64,/, '') : undefined,
      selection: Array.isArray(req.body?.selection) ? req.body.selection : [],
      skills: Array.isArray(req.body?.skills) ? req.body.skills.filter((x: unknown) => typeof x === 'string').slice(0, 12) : [],
      context: typeof req.body?.context === 'string' ? req.body.context.slice(0, 4000) : undefined,
      mode: req.body?.mode === 'play' ? 'play' : req.body?.mode === 'studio' ? 'studio' : resume ? undefined : 'studio',
      resume,
      queue: req.body?.queue === true,
    });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

api.post('/projects/:id/ai/stop', (req, res) => {
  const p = projectOr404(req, res);
  if (p) res.json({ stopped: stopRun(p.meta.id) });
});

api.delete('/projects/:id/ai/queue/:item', (req, res) => {
  const p = projectOr404(req, res);
  if (p) res.json({ ok: unqueue(p.meta.id, String(req.params.item)) });
});

api.post('/projects/:id/publish', slow('publish', 10), async (req, res) => {
  try {
    const out = await publishProject(storeOf(req), String(req.params.id), {
      placeId: String(req.body?.placeId ?? ''),
      universeId: req.body?.universeId ? String(req.body.universeId) : undefined,
      versionType: req.body?.versionType === 'Saved' ? 'Saved' : 'Published',
    });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

// A single answer with no tools (the thumbnail designer asks for a JSON layout).
api.post('/claude/once', slow('ask', 30), async (req, res) => {
  const prompt = String(req.body?.prompt ?? '').trim();
  if (!prompt) {
    res.status(400).json({ error: 'Empty prompt' });
    return;
  }
  try {
    const out = await askOnce(storeOf(req), {
      prompt: prompt.slice(0, 200_000),
      system: typeof req.body?.system === 'string' ? req.body.system.slice(0, 100_000) : undefined,
      image: typeof req.body?.image === 'string' ? req.body.image.replace(/^data:image\/\w+;base64,/, '') : undefined,
      model: typeof req.body?.model === 'string' ? req.body.model : undefined,
    });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

api.get('/claude/usage', (req, res) => {
  res.json(getUsage(storeOf(req)));
});

api.get('/claude/status', async (req, res) => {
  res.json(await claudeStatus(storeOf(req), req.query.force === '1'));
});

function settingsView(store: Store) {
  const s = store.getSettings();
  return {
    model: s.model || 'sonnet',
    effort: s.effort || '',
    speed: normalizeSpeed(s.speed),
    sendSnapshot: s.sendSnapshot ?? true,
    models: MODELS,
    efforts: EFFORTS,
    canPublish: canPublish(),
    robloxConfigured: robloxConfigured(),
    skills: normalizeSkillPrefs(s.skills),
  };
}

api.get('/settings', (req, res) => {
  res.json(settingsView(storeOf(req)));
});

api.patch('/settings', (req, res) => {
  const b = req.body ?? {};
  const next: Record<string, unknown> = {};
  if (typeof b.model === 'string') next.model = b.model.trim().slice(0, 100);
  if (typeof b.effort === 'string') next.effort = EFFORTS.includes(b.effort) ? b.effort : '';
  if (typeof b.speed === 'string') next.speed = normalizeSpeed(b.speed);
  if (typeof b.sendSnapshot === 'boolean') next.sendSnapshot = b.sendSnapshot;
  if (b.skills && typeof b.skills === 'object') next.skills = normalizeSkillPrefs(b.skills);
  storeOf(req).updateSettings(next);
  res.json(settingsView(storeOf(req)));
});

// Small JSON values for the page (thumbnail designs), kept per person.
api.get('/kv', (req, res) => {
  res.json(storeOf(req).kvList(String(req.query.prefix ?? '')));
});
api.get('/kv/:key', (req, res) => {
  res.json({ value: storeOf(req).kvGet(String(req.params.key)) });
});
api.put('/kv/:key', (req, res) => {
  const key = String(req.params.key);
  if (!validKvKey(key)) {
    res.status(400).json({ error: 'Bad key' });
    return;
  }
  storeOf(req).kvPut(key, req.body?.value ?? null);
  res.json({ ok: true });
});
api.delete('/kv/:key', (req, res) => {
  storeOf(req).kvDel(String(req.params.key));
  res.json({ ok: true });
});

// Your Roblox avatar: the signed-in account's, or any account by @username (public info only).
const avatars = new RobloxAvatars({ dir: path.join(DATA_DIR, 'avatar'), fileBase: '/api/roblox/file/', keep: SITE ? 300 : undefined });

api.post('/roblox/avatar', slow('avatar', 12), async (req, res) => {
  const { user } = req as AuthedRequest;
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  try {
    let link;
    if (username) link = await avatars.lookup(username);
    else if (!user.local && !user.own && isUserId(user.userId)) link = await avatars.user(user.userId, 'signin');
    else throw new Error('Type your Roblox username.');
    res.json(await avatars.avatar(link, req.body?.refresh === true));
  } catch (e) {
    const msg = (e as Error).message;
    res.status(400).json({ error: /fetch failed|ENOTFOUND|EAI_AGAIN|timeout/i.test(msg) ? 'Couldn’t reach Roblox' + (SITE ? ' right now. Try again in a minute.' : ' from this computer. Check the internet connection.') : msg });
  }
});

// Pictures for a game's rbxassetid:// images, so they show up when you play it here.
api.post('/roblox/images', slow('images', 60), async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]) : []).map(String).filter(isUserId).slice(0, 50);
  res.json(ids.length ? await avatars.images(ids).catch(() => ({})) : {});
});

api.get('/roblox/file/:userId/:name', (req, res) => {
  const f = avatars.file(String(req.params.userId), String(req.params.name));
  if (!f) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.setHeader('Content-Type', f.type);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(fs.readFileSync(f.path));
});

api.get('/connector', (req, res) => {
  const token = storeOf(req).connectorToken();
  const url = `${PUBLIC_URL}/mcp/${token}`;
  res.json({
    url,
    claudeCode: `claude mcp add --transport http zest-studio ${url}`,
    desktopConfig: { mcpServers: { 'zest-studio': { command: 'npx', args: ['-y', 'mcp-remote', url] } } },
  });
});

api.post('/connector/rotate', (req, res) => {
  const store = storeOf(req);
  store.updateSettings({ connectorToken: undefined, connectorUsedAt: undefined });
  res.json({ url: `${PUBLIC_URL}/mcp/${store.connectorToken()}` });
});

if (SITE) {
  api.use(connectApi());

  // Your account on this site.
  api.get('/account', (req, res) => {
    const store = storeOf(req);
    const a = store.account()!;
    res.json({ username: a.username, displayName: a.displayName, createdAt: a.createdAt, usedBytes: store.usedBytes(), maxBytes: LIMITS.userBytes, games: store.listProjects().length, maxGames: LIMITS.games });
  });
  api.post('/account/signout-everywhere', (req, res) => {
    const store = storeOf(req);
    const a = store.account()!;
    store.saveAccount({ ...a, sessions: a.sessions + 1 });
    closeUser(store);
    res.json({ ok: true });
  });
  api.post('/account/delete', async (req, res) => {
    const store = storeOf(req);
    const typed = String(req.body?.username ?? '').trim().replace(/^@/, '').toLowerCase();
    if (typed !== store.account()!.username.toLowerCase()) {
      res.status(400).json({ error: `Type ${store.account()!.username} exactly to delete your account.` });
      return;
    }
    dropUser(store);
    unlinkAll(store);
    closeUser(store);
    await revokeRoblox(store);
    // (The owner stays the owner: a private site never becomes free for the next one to take.)
    if (OWN_LOGIN) removePlayer(store.account()!.username, true);
    deleteAccount(store);
    res.json({ ok: true });
  });

  // A private site: who may use it. Everyone in it sees the list; only the owner changes it.
  if (PRIVATE) {
    const view = (p: Player) => ({ username: p.username, displayName: p.displayName, joined: OWN_LOGIN ? !!p.password : !!p.userId && !!userStore(p.userId)?.account() });
    const list = (req: Request) => ({ owner: people().owner && view(people().owner!), players: people().players.map(view), mine: isOwner(storeOf(req).uid), max: MAX_PLAYERS });
    const owner = (req: Request, res: Response, next: NextFunction) => (isOwner(storeOf(req).uid) ? next() : void res.status(403).json({ error: 'Only the owner can change who uses this Zest.' }));
    api.get('/people', (req, res) => void res.json(list(req)));
    if (OWN_LOGIN) {
      api.post('/account/password', slow('password', 6), (req, res) => {
        const store = storeOf(req);
        const me = findPlayer(store.account()!.username);
        if (!checkPassword(me, req.body?.old)) return void res.status(400).json({ error: 'That isn’t your password now. Check it and try again.' });
        if (!okPassword(req.body?.password)) return void res.status(400).json({ error: PASSWORD_RULE });
        updatePlayer(store.uid, { password: hashPassword(req.body.password), invite: undefined });
        renewSessions(res, store);
        closeUser(store);
        res.json({ ok: true });
      });
      // Someone new, or a new link for someone who lost theirs or forgot their password.
      api.post('/people/:username/link', owner, slow('people', 20), (req, res) => {
        const them = people().players.find((p) => p === findPlayer(String(req.params.username)));
        if (!them) return void res.status(404).json({ error: 'They aren’t on the list any more.' });
        res.json({ ...list(req), link: inviteLink(them) });
      });
      api.post('/people', owner, slow('people', 20), (req, res) => {
        const name = cleanName(req.body?.username);
        if (!name) return void res.status(400).json({ error: NAME_RULE });
        try {
          const link = inviteLink(inviteByName(name));
          res.json({ ...list(req), link });
        } catch (e) {
          res.status(400).json({ error: (e as Error).message });
        }
      });
    }
    api.post('/people', owner, slow('people', 20), async (req, res) => {
      const username = String(req.body?.username ?? '').trim().replace(/^@/, '');
      if (!/^\w{3,20}$/.test(username)) return void res.status(400).json({ error: 'Type their Roblox username: 3 to 20 letters, numbers or underscores.' });
      try {
        const asked = avatars.lookup(username).catch((e: Error) => {
          if (/^No Roblox account/.test(e.message)) throw e;
          return undefined; // Roblox can't be asked right now: their name is enough until they sign in
        });
        const who = await Promise.race([asked, new Promise<undefined>((r) => setTimeout(r, 5000))]);
        addPlayer({ userId: who?.userId, username: who?.name ?? username, displayName: who?.displayName });
        res.json(list(req));
      } catch (e) {
        res.status(400).json({ error: (e as Error).message });
      }
    });
    api.delete('/people/:username', owner, (req, res) => {
      const them = people().players.find((p) => p.username.toLowerCase() === String(req.params.username).toLowerCase());
      const store = them?.userId ? userStore(them.userId) : undefined;
      if (store) {
        dropUser(store);
        unlinkAll(store);
        closeUser(store);
        const a = store.account();
        if (a) store.saveAccount({ ...a, sessions: a.sessions + 1 });
        store.updateSettings({ connectorToken: undefined, connectorUsedAt: undefined });
      }
      if (them) removePlayer(them.username);
      res.json(list(req));
    });
  }
}

app.use('/api', api);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Errors: what the person can fix is said as it is; anything else stays in the log.
app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof LimitError) res.status(400).json({ error: err.message });
  else if (err.type === 'entity.too.large') res.status(413).json({ error: 'That’s too big to send.' });
  else if (err.status && err.status < 500) res.status(err.status).json({ error: 'That request couldn’t be read.' });
  else {
    console.error(err);
    res.status(500).json({ error: SITE ? 'Something went wrong. Please try again.' : err.message });
  }
});

// ---- Client ----------------------------------------------------------------------------
export const server = http.createServer(app);
attachRealtime(server);
if (SITE) attachBridge(server);

async function setupClient() {
  const dist = path.join(ROOT_DIR, 'dist', 'client');
  if (IS_PROD && fs.existsSync(path.join(dist, 'index.html'))) {
    blenderFiles(app, dist, CSP);
    app.use('/assets', pressed(path.join(dist, 'assets')), express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('/{*splat}', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true, ws: { server } }, appType: 'spa' });
    app.use(vite.middlewares);
  }
}

if (!SITE) myStore(); // reads the settings and marks builds a restart cut off
setInterval(() => evictStores({ project: (id) => isRunning(id) || isOpenInBrowser(id), user: (uid) => isUserBusy(uid) || isUserLinked(uid) || isUserOnline(uid) }), 60_000).unref();

function hello() {
  const local = `http://localhost:${PORT}`;
  if (SITE) {
    console.log(`\n  🍋 Zest website running at ${PUBLIC_URL}`);
    if (OWN_LOGIN) console.log(`     Private, with its own accounts. ${people().owner ? '' : 'The first person to open it becomes the owner.'}`);
    else if (!robloxConfigured()) console.log('     ! Nobody can sign in yet: set ROBLOX_CLIENT_ID and ROBLOX_CLIENT_SECRET (see docs/WEBSITE.md).');
    else console.log(`     Roblox redirect URL: ${PUBLIC_URL}/auth/callback`);
    if (!https) console.log('     ! PUBLIC_URL is not https. Fine for trying it here, not for real visitors.');
    if (!process.env.ZEST_CONTACT) console.log('     ! Set ZEST_CONTACT (an email or link) so the privacy page says how to reach you.');
    if (!connectPackage()) console.log('     ! zest-connect is not built: run npm run build.');
    return;
  }
  console.log(`\n  🍋 Zest Studio running at ${local}${PUBLIC_URL !== local ? `  (public: ${PUBLIC_URL})` : ''}`);
  console.log(`     Roblox sign-in: ${robloxConfigured() ? 'configured' : 'not set up (local mode on this computer) — see README'}`);
  void claudeStatus(undefined).then((s) => {
    if (!s.installed) console.log('     Claude: Claude Code CLI not found — npm install -g @anthropic-ai/claude-code');
    else console.log(`     Claude: ${s.version}${s.loggedIn === false ? ' — NOT signed in, run: claude auth login' : s.loggedIn ? ' (signed in)' : ''}`);
  });
}

const shutdown = () => {
  // A website restarting (a new version) puts builds aside so they can be continued.
  if (SITE) saveRuns();
  else stopAll();
  flushAll();
  process.exit(0);
};

if (CLOUD) {
  // Cloudflare serves the pages and can stop us without a word: what builds are writing is kept as they go.
  server.listen(PORT);
  setInterval(saveRuns, 10_000);
} else {
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  void setupClient().then(() => server.listen(PORT, HOST, hello));
}

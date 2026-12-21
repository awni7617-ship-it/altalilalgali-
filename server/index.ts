import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { importXml, exportModel, exportPlace, ensureServices } from '../shared/rbxlx';
import { buildTemplate, TEMPLATES } from '../shared/templates';
import { normalizeSkillPrefs } from '../shared/skills';
import { normalizeSpeed } from '../shared/livebuild';
import { cloneInst, Tx } from '../shared/doc';
import { authRouter, getUser, requireUser } from './auth';
import { canPublish, DATA_DIR, HOST, INTERNAL_MCP_TOKEN, IS_PROD, PORT, PUBLIC_URL, ROOT_DIR, robloxConfigured, sameOrigin } from './config';
import { isUserId, RobloxAvatars } from './roblox';
import { ask, askOnce, claudeStatus, EFFORTS, forgetJob, getUsage, isRunning, MODELS, queueOf, recoverJobs, stopAll, stopRun, unqueue } from './claude';
import { publishProject } from './publish';
import { attachRealtime, broadcast, serverPatch } from './realtime';
import {
  clearChat, connectorToken, createProject, deleteProject, flushAll, getAIHistory, getChat, getProject, getSettings, listProjects,
  saveThumb, takeAITurn, thumbPath, updateMeta, updateSettings, kvGet, kvPut, kvDel, kvList, validKvKey,
} from './storage';
import { buildMcpServer, type ToolContext } from './tools';

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  // Refuse state-changing requests made by other websites.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/mcp') && !sameOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: 'Cross-site request blocked' });
    return;
  }
  next();
});

// ---- MCP endpoint (Claude's building tools) --------------------------------------------
const mcpHandler = async (req: Request, res: Response) => {
  const token = String(req.params.token ?? '') || (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  let ctx: ToolContext;
  if (token === INTERNAL_MCP_TOKEN) ctx = { projectId: String(req.query.project ?? '') || undefined, runId: String(req.query.run ?? '') || undefined };
  else if (token && token === connectorToken()) ctx = {};
  else {
    res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Invalid connector token' }, id: null });
    return;
  }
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
const mcpJson = express.json({ limit: '50mb' });
app.post('/mcp/:token', mcpJson, mcpHandler);
app.post('/mcp', mcpJson, mcpHandler);
const notAllowed = (_req: Request, res: Response) => {
  res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
};
app.get('/mcp/:token', notAllowed);
app.get('/mcp', notAllowed);
app.delete('/mcp/:token', notAllowed);

// ---- Auth ------------------------------------------------------------------------------
app.use(express.json({ limit: '60mb' }));
app.use(authRouter());

// ---- API -------------------------------------------------------------------------------
const api = express.Router();
api.use(requireUser);

const projectOr404 = (req: Request, res: Response) => {
  const p = getProject(String(req.params.id));
  if (!p) res.status(404).json({ error: 'Project not found' });
  return p;
};
const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'game';

api.get('/templates', (_req, res) => {
  res.json(TEMPLATES);
});

api.get('/projects', (_req, res) => {
  res.json(listProjects());
});

api.post('/projects', (req, res) => {
  const template = String(req.body?.template || 'baseplate');
  const p = createProject(String(req.body?.name || 'My Game'), buildTemplate(template), template);
  res.json(p.meta);
});

api.post('/projects/import', (req, res) => {
  try {
    const xml = String(req.body?.xml ?? '');
    if (!xml) throw new Error('No file content received.');
    const { doc, warnings, stats } = importXml(xml);
    ensureServices(doc, (cls, parent) => new Tx(doc).create(cls, parent, { name: cls }));
    const p = createProject(String(req.body?.name || 'Imported Game'), doc, 'import');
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
    const meta = updateMeta(p.meta.id, { name });
    broadcast(p.meta.id, { t: 'meta', meta });
  }
  res.json(p.meta);
});

api.delete('/projects/:id', (req, res) => {
  stopRun(String(req.params.id));
  deleteProject(String(req.params.id));
  forgetJob(String(req.params.id));
  res.json({ ok: true });
});

api.post('/projects/:id/duplicate', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const copy = createProject(`${p.meta.name} (copy)`, JSON.parse(JSON.stringify(p.doc)), p.meta.template);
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
  const file = thumbPath(String(req.params.id));
  if (!file) {
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(file);
});

api.post('/projects/:id/thumbnail', (req, res) => {
  const data = String(req.body?.jpeg ?? '').replace(/^data:image\/jpeg;base64,/, '');
  if (data) saveThumb(String(req.params.id), Buffer.from(data, 'base64'));
  res.json({ ok: true });
});

api.get('/projects/:id/chat', (req, res) => {
  const chat = getChat(String(req.params.id));
  const id = String(req.params.id);
  res.json({ messages: chat.messages.slice(-200), running: isRunning(id), undoable: Object.keys(getAIHistory(id)), queue: queueOf(id) });
});

/** Undo everything one Claude reply changed. */
api.post('/projects/:id/ai/undo', (req, res) => {
  const p = projectOr404(req, res);
  if (!p) return;
  const tx = String(req.body?.tx ?? '');
  const turn = takeAITurn(p.meta.id, tx);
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
  stopRun(String(req.params.id));
  clearChat(String(req.params.id));
  broadcast(String(req.params.id), { t: 'ai', ev: { kind: 'cleared' } });
  res.json({ ok: true });
});

api.post('/projects/:id/ai', async (req, res) => {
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
  res.json({ stopped: stopRun(String(req.params.id)) });
});

api.delete('/projects/:id/ai/queue/:item', (req, res) => {
  res.json({ ok: unqueue(String(req.params.id), String(req.params.item)) });
});

api.post('/projects/:id/publish', async (req, res) => {
  try {
    const out = await publishProject(String(req.params.id), {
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
api.post('/claude/once', async (req, res) => {
  const prompt = String(req.body?.prompt ?? '').trim();
  if (!prompt) {
    res.status(400).json({ error: 'Empty prompt' });
    return;
  }
  try {
    const out = await askOnce({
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

api.get('/claude/usage', (_req, res) => {
  res.json(getUsage());
});

api.get('/claude/status', async (req, res) => {
  res.json(await claudeStatus(req.query.force === '1'));
});

function settingsView() {
  const s = getSettings();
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

api.get('/settings', (_req, res) => {
  res.json(settingsView());
});

api.patch('/settings', (req, res) => {
  const b = req.body ?? {};
  const next: Record<string, unknown> = {};
  if (typeof b.model === 'string') next.model = b.model.trim().slice(0, 100);
  if (typeof b.effort === 'string') next.effort = EFFORTS.includes(b.effort) ? b.effort : '';
  if (typeof b.speed === 'string') next.speed = normalizeSpeed(b.speed);
  if (typeof b.sendSnapshot === 'boolean') next.sendSnapshot = b.sendSnapshot;
  if (b.skills && typeof b.skills === 'object') next.skills = normalizeSkillPrefs(b.skills);
  updateSettings(next);
  res.json(settingsView());
});

// Small JSON values for the page (thumbnail designs). One user, so one shared space.
api.get('/kv', (req, res) => {
  res.json(kvList(String(req.query.prefix ?? '')));
});
api.get('/kv/:key', (req, res) => {
  res.json({ value: kvGet(String(req.params.key)) });
});
api.put('/kv/:key', (req, res) => {
  const key = String(req.params.key);
  if (!validKvKey(key)) {
    res.status(400).json({ error: 'Bad key' });
    return;
  }
  kvPut(key, req.body?.value ?? null);
  res.json({ ok: true });
});
api.delete('/kv/:key', (req, res) => {
  kvDel(String(req.params.key));
  res.json({ ok: true });
});

// Your Roblox avatar: the signed-in account's, or any account by @username (public info only).
const avatars = new RobloxAvatars({ dir: path.join(DATA_DIR, 'avatar'), fileBase: '/api/roblox/file/' });

api.post('/roblox/avatar', async (req, res) => {
  const user = getUser(req)!;
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  try {
    let link;
    if (username) link = await avatars.lookup(username);
    else if (!user.local && isUserId(user.userId)) link = await avatars.user(user.userId, 'signin');
    else throw new Error('Type your Roblox username (you signed in without Roblox).');
    res.json(await avatars.avatar(link, req.body?.refresh === true));
  } catch (e) {
    const msg = (e as Error).message;
    res.status(400).json({ error: /fetch failed|ENOTFOUND|EAI_AGAIN|timeout/i.test(msg) ? 'Couldn’t reach Roblox from this computer. Check the internet connection.' : msg });
  }
});

api.get('/roblox/file/:userId/:name', (req, res) => {
  const f = avatars.file(String(req.params.userId), String(req.params.name));
  if (!f) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.setHeader('Content-Type', f.type);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(f.path);
});

api.get('/connector', (_req, res) => {
  const token = connectorToken();
  const url = `${PUBLIC_URL}/mcp/${token}`;
  res.json({
    url,
    claudeCode: `claude mcp add --transport http zest-studio ${url}`,
    desktopConfig: { mcpServers: { 'zest-studio': { command: 'npx', args: ['-y', 'mcp-remote', url] } } },
  });
});

api.post('/connector/rotate', (_req, res) => {
  updateSettings({ connectorToken: undefined });
  res.json({ url: `${PUBLIC_URL}/mcp/${connectorToken()}` });
});

app.use('/api', api);

// ---- Client ----------------------------------------------------------------------------
const server = http.createServer(app);
attachRealtime(server);

async function setupClient() {
  const dist = path.join(ROOT_DIR, 'dist', 'client');
  if (IS_PROD && fs.existsSync(path.join(dist, 'index.html'))) {
    app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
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

await setupClient();
recoverJobs();

server.listen(PORT, HOST, () => {
  const local = `http://localhost:${PORT}`;
  console.log(`\n  🍋 Zest Studio running at ${local}${PUBLIC_URL !== local ? `  (public: ${PUBLIC_URL})` : ''}`);
  console.log(`     Roblox sign-in: ${robloxConfigured() ? 'configured' : 'not set up (local mode on this computer) — see README'}`);
  void claudeStatus().then((s) => {
    if (!s.installed) console.log('     Claude: Claude Code CLI not found — npm install -g @anthropic-ai/claude-code');
    else console.log(`     Claude: ${s.version}${s.loggedIn === false ? ' — NOT signed in, run: claude auth login' : s.loggedIn ? ' (signed in)' : ''}`);
  });
  void getUser;
});

const shutdown = () => {
  stopAll();
  flushAll();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Project storage: JSON files in data/projects, cached in memory, saved with a debounce
// and atomic renames so a crash never leaves a half-written project.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPatch, countScripts, repairAll, sortServices } from '../shared/doc';
import { ensureServices } from '../shared/rbxlx';
import { Tx } from '../shared/doc';
import type { Change, ChatMessage, Doc, Patch, ProjectMeta } from '../shared/types';
import { DATA_DIR } from './config';

const PROJECTS = path.join(DATA_DIR, 'projects');

export interface Project {
  meta: ProjectMeta;
  doc: Doc;
  /** Server-side patch counter: lets clients detect gaps. */
  version: number;
}

function atomicWrite(file: string, data: string | Buffer) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

const cache = new Map<string, Project>();
const saveTimers = new Map<string, NodeJS.Timeout>();

const validId = (id: string) => /^[a-z0-9-]{6,64}$/.test(id);
const docFile = (id: string) => path.join(PROJECTS, `${id}.json`);
const chatFile = (id: string) => path.join(PROJECTS, `${id}.chat.json`);
const thumbFile = (id: string) => path.join(PROJECTS, `${id}.jpg`);

export function listProjects(): ProjectMeta[] {
  const out: ProjectMeta[] = [];
  for (const f of fs.readdirSync(PROJECTS)) {
    if (!f.endsWith('.json') || f.endsWith('.chat.json')) continue;
    const id = f.slice(0, -5);
    const cached = cache.get(id);
    if (cached) {
      out.push(cached.meta);
      continue;
    }
    const data = readJson<{ meta?: ProjectMeta } | null>(docFile(id), null);
    if (data?.meta) out.push(data.meta);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getProject(id: string): Project | undefined {
  if (!validId(id)) return undefined;
  const cached = cache.get(id);
  if (cached) return cached;
  const data = readJson<{ meta: ProjectMeta; doc: Doc } | null>(docFile(id), null);
  if (!data?.doc) return undefined;
  repairAll(data.doc);
  const project: Project = { meta: data.meta, doc: data.doc, version: 0 };
  cache.set(id, project);
  return project;
}

export function createProject(name: string, doc: Doc, template?: string): Project {
  const id = crypto.randomBytes(6).toString('hex');
  ensureServices(doc, (cls, parent) => new Tx(doc).create(cls, parent, { name: cls }));
  sortServices(doc);
  const now = Date.now();
  const project: Project = { meta: { id, name: name.slice(0, 80) || 'Untitled Game', createdAt: now, updatedAt: now, template }, doc, version: 0 };
  updateStats(project);
  cache.set(id, project);
  saveNow(id);
  return project;
}

function updateStats(p: Project) {
  p.meta.instanceCount = Object.keys(p.doc.inst).length - 1;
  p.meta.scriptCount = countScripts(p.doc);
}

export function applyProjectPatch(p: Project, patch: Patch): Set<string> {
  const touched = applyPatch(p.doc, patch, 'after');
  p.version++;
  p.meta.updatedAt = Date.now();
  scheduleSave(p.meta.id);
  return touched;
}

export function updateMeta(id: string, changes: Partial<ProjectMeta>) {
  const p = getProject(id);
  if (!p) return undefined;
  Object.assign(p.meta, changes, { id });
  p.meta.updatedAt = Date.now();
  saveNow(id);
  return p.meta;
}

export function scheduleSave(id: string, delay = 800) {
  const t = saveTimers.get(id);
  if (t) clearTimeout(t);
  saveTimers.set(id, setTimeout(() => saveNow(id), delay));
}

export function saveNow(id: string) {
  const t = saveTimers.get(id);
  if (t) clearTimeout(t);
  saveTimers.delete(id);
  const p = cache.get(id);
  if (!p) return;
  updateStats(p);
  atomicWrite(docFile(id), JSON.stringify({ meta: p.meta, doc: p.doc }));
}

export function flushAll() {
  for (const [id, t] of histTimers) {
    clearTimeout(t);
    atomicWrite(histFile(id), JSON.stringify(getAIHistory(id)));
  }
  histTimers.clear();
  for (const id of [...saveTimers.keys()]) saveNow(id);
}

export function deleteProject(id: string) {
  if (!validId(id)) return;
  cache.delete(id);
  histCache.delete(id);
  for (const f of [docFile(id), chatFile(id), thumbFile(id), histFile(id)]) fs.rmSync(f, { force: true });
}

// --- Claude turn history (so "Undo changes" works after a reload) ------------------------

export interface AITurn {
  label: string;
  ts: number;
  changes: Change[];
}

const MAX_TURNS = 30;
const histCache = new Map<string, Record<string, AITurn>>();
const histTimers = new Map<string, NodeJS.Timeout>();
const histFile = (id: string) => path.join(PROJECTS, `${id}.history.json`);

export function getAIHistory(id: string): Record<string, AITurn> {
  let h = histCache.get(id);
  if (!h) {
    h = validId(id) ? readJson<Record<string, AITurn>>(histFile(id), {}) : {};
    histCache.set(id, h);
  }
  return h;
}

function saveHistorySoon(id: string) {
  clearTimeout(histTimers.get(id));
  histTimers.set(
    id,
    setTimeout(() => {
      histTimers.delete(id);
      atomicWrite(histFile(id), JSON.stringify(getAIHistory(id)));
    }, 1000),
  );
}

/** Remember what a Claude turn changed (first "before" and last "after" of each instance). */
export function recordAIChanges(id: string, tx: string, label: string, changes: Change[]) {
  const h = getAIHistory(id);
  const turn = h[tx] ?? (h[tx] = { label, ts: Date.now(), changes: [] });
  const map = new Map(turn.changes.map((c) => [c.id, c]));
  for (const c of changes) {
    const prev = map.get(c.id);
    map.set(c.id, prev ? { id: c.id, before: prev.before, after: c.after } : c);
  }
  turn.changes = [...map.values()];
  turn.label = label;
  const keys = Object.keys(h);
  if (keys.length > MAX_TURNS) {
    for (const k of keys.sort((a, b) => h[a].ts - h[b].ts).slice(0, keys.length - MAX_TURNS)) delete h[k];
  }
  saveHistorySoon(id);
}

/** Remove and return a turn (when it is undone). */
export function takeAITurn(id: string, tx: string): AITurn | undefined {
  const h = getAIHistory(id);
  const turn = h[tx];
  if (turn) {
    delete h[tx];
    saveHistorySoon(id);
  }
  return turn;
}

// --- chat history -----------------------------------------------------------------------

export interface ChatState {
  sessionId?: string;
  model?: string;
  messages: ChatMessage[];
}

const chatCache = new Map<string, ChatState>();

export function getChat(id: string): ChatState {
  let c = chatCache.get(id);
  if (!c) {
    c = readJson<ChatState>(chatFile(id), { messages: [] });
    chatCache.set(id, c);
  }
  return c;
}

export function saveChat(id: string) {
  const c = chatCache.get(id);
  if (c && validId(id)) atomicWrite(chatFile(id), JSON.stringify(c));
}

export function clearChat(id: string) {
  chatCache.set(id, { messages: [] });
  saveChat(id);
}

// --- thumbnails -------------------------------------------------------------------------

export function saveThumb(id: string, jpeg: Buffer) {
  if (validId(id) && jpeg.length < 2_000_000) atomicWrite(thumbFile(id), jpeg);
}
export const thumbPath = (id: string) => (validId(id) && fs.existsSync(thumbFile(id)) ? thumbFile(id) : undefined);

// --- app settings -----------------------------------------------------------------------

export interface Settings {
  owner?: { userId: string; username: string };
  connectorToken?: string;
  model?: string;
  effort?: string;
  /** fast | balanced | careful (see shared/livebuild). */
  speed?: string;
  lastProjectId?: string;
  sendSnapshot?: boolean;
  /** Skill preferences (see shared/skills); normalized when read. */
  skills?: unknown;
}

const settingsFile = path.join(DATA_DIR, 'settings.json');
let settings: Settings = readJson<Settings>(settingsFile, {});

export function getSettings(): Settings {
  return settings;
}

export function updateSettings(changes: Partial<Settings>): Settings {
  settings = { ...settings, ...changes };
  atomicWrite(settingsFile, JSON.stringify(settings, null, 2));
  return settings;
}

export function connectorToken(): string {
  if (!settings.connectorToken) updateSettings({ connectorToken: crypto.randomBytes(20).toString('hex') });
  return settings.connectorToken!;
}

// --- Roblox OAuth tokens (for publishing) --------------------------------------------------

export interface RobloxTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
}
const tokensFile = path.join(DATA_DIR, 'roblox-tokens.json');

export function getRobloxTokens(): RobloxTokens | undefined {
  return readJson<RobloxTokens | undefined>(tokensFile, undefined);
}

export function setRobloxTokens(t: RobloxTokens | undefined) {
  if (!t) fs.rmSync(tokensFile, { force: true });
  else {
    atomicWrite(tokensFile, JSON.stringify(t));
    try {
      fs.chmodSync(tokensFile, 0o600);
    } catch {
      /* not supported on this platform */
    }
  }
}

// --- small JSON values (thumbnail designs and the like) -----------------------------------

const KV = path.join(DATA_DIR, 'kv');
export const validKvKey = (k: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(k);
const kvFile = (k: string) => path.join(KV, `${k}.json`);

export function kvGet(key: string): unknown {
  return validKvKey(key) ? readJson<{ value?: unknown }>(kvFile(key), {}).value ?? null : null;
}

export function kvPut(key: string, value: unknown) {
  if (!validKvKey(key)) throw new Error('Bad key');
  fs.mkdirSync(KV, { recursive: true });
  atomicWrite(kvFile(key), JSON.stringify({ value }));
}

export function kvDel(key: string) {
  if (validKvKey(key)) fs.rmSync(kvFile(key), { force: true });
}

export function kvList(prefix: string): { key: string; updatedAt: number; size: number }[] {
  if (!fs.existsSync(KV)) return [];
  return fs
    .readdirSync(KV)
    .filter((f) => f.endsWith('.json') && f.startsWith(prefix))
    .map((f) => {
      const st = fs.statSync(path.join(KV, f));
      return { key: f.slice(0, -5), updatedAt: st.mtimeMs, size: st.size };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

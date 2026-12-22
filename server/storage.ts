// Storage: JSON files, cached in memory, saved with a debounce and atomic renames so a crash never
// leaves a half-written project. Everything belongs to a Store: one person's games, chats, settings
// and small values. A personal studio has one store (the data folder itself); on a website every
// Roblox account has its own under data/users/<id>, and nothing reads across them.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPatch, countScripts, repairAll, sortServices, Tx } from '../shared/doc';
import { JOBS_KEY, normalizeJobs, type BuildJob, type Jobs } from '../shared/jobs';
import { ensureServices } from '../shared/rbxlx';
import type { Change, ChatMessage, Doc, Patch, ProjectMeta } from '../shared/types';
import { mayUse } from './players';
import { CLOUD, DATA_DIR, LIMITS, SESSION_SECRET, SITE } from './config';

export interface Project {
  meta: ProjectMeta;
  doc: Doc;
  /** Server-side patch counter: lets clients detect gaps. */
  version: number;
  /** Whose game it is. */
  store: Store;
  /** Size of the saved file. */
  bytes: number;
  lastUsed: number;
}

export interface AITurn {
  label: string;
  ts: number;
  changes: Change[];
}

export interface ChatState {
  sessionId?: string;
  /** Site mode: which computer has that Claude session. */
  sessionDevice?: string;
  model?: string;
  messages: ChatMessage[];
}

export interface Device {
  id: string;
  name: string;
  platform: string;
  /** sha256 of the token zest-connect keeps on that computer. */
  hash: string;
  createdAt: number;
  lastSeen?: number;
}

export interface Settings {
  owner?: { userId: string; username: string };
  connectorToken?: string;
  /** When Claude (the app) last used the connector link, to the nearest half day. */
  connectorUsedAt?: number;
  model?: string;
  effort?: string;
  /** fast | balanced | careful (see shared/livebuild). */
  speed?: string;
  lastProjectId?: string;
  sendSnapshot?: boolean;
  /** Skill preferences (see shared/skills); normalized when read. */
  skills?: unknown;
  /** Site mode: the computers linked with zest-connect. */
  devices?: Device[];
}

/** Site mode: the account a store belongs to. */
export interface Account {
  userId: string;
  username: string;
  displayName: string;
  avatar?: string;
  createdAt: number;
  lastSeen: number;
  /** Raised to sign out everywhere: older session cookies stop working. */
  sessions: number;
}

export interface RobloxTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
}

function atomicWrite(file: string, data: string | Buffer, mode?: number) {
  const tmp = `${file}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data, mode ? { mode } : undefined);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** A write on a timer: a full disk must not take the whole server down. */
function quietly(what: string, f: () => void) {
  try {
    f();
  } catch (e) {
    console.error(`[storage] ${what}: ${(e as Error).message}`);
  }
}

const validId = (id: string) => /^[a-z0-9-]{6,64}$/.test(id);
export const validKvKey = (k: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(k);
const MAX_TURNS = 30;
const MAX_CHAT = 400;
const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/** Something the person can fix (too many games, a game that is too big): the message is for them. */
export class LimitError extends Error {}

export class Store {
  private readonly projectsDir: string;
  private readonly kvDir: string;
  private cache = new Map<string, Project>();
  private saveTimers = new Map<string, NodeJS.Timeout>();
  private histCache = new Map<string, Record<string, AITurn>>();
  private histTimers = new Map<string, NodeJS.Timeout>();
  private chatCache = new Map<string, ChatState>();
  /** Game list entries, by file time: listing doesn't read every game again. */
  private metas = new Map<string, { at: number; meta: ProjectMeta }>();
  private settings: Settings;
  private used: { at: number; bytes: number } | undefined;
  /** The account was deleted: nothing may be written again. */
  gone = false;

  constructor(
    readonly uid: string,
    readonly dir: string,
  ) {
    this.projectsDir = path.join(dir, 'projects');
    this.kvDir = path.join(dir, 'kv');
    fs.mkdirSync(this.projectsDir, { recursive: true });
    this.settings = readJson<Settings>(this.settingsFile, {});
    this.recoverJobs();
  }

  private get settingsFile() {
    return path.join(this.dir, 'settings.json');
  }
  private docFile = (id: string) => path.join(this.projectsDir, `${id}.json`);
  private chatFile = (id: string) => path.join(this.projectsDir, `${id}.chat.json`);
  private thumbFile = (id: string) => path.join(this.projectsDir, `${id}.jpg`);
  private histFile = (id: string) => path.join(this.projectsDir, `${id}.history.json`);

  private write(file: string, data: string | Buffer, mode?: number) {
    if (!this.gone) atomicWrite(file, data, mode);
  }

  // --- games ------------------------------------------------------------------------------

  listProjects(): ProjectMeta[] {
    const out: ProjectMeta[] = [];
    for (const f of fs.readdirSync(this.projectsDir)) {
      if (!f.endsWith('.json') || f.endsWith('.chat.json') || f.endsWith('.history.json')) continue;
      const id = f.slice(0, -5);
      const cached = this.cache.get(id);
      if (cached) {
        out.push(cached.meta);
        continue;
      }
      const at = fs.statSync(path.join(this.projectsDir, f), { throwIfNoEntry: false })?.mtimeMs ?? 0;
      let known = this.metas.get(id);
      if (!known || known.at !== at) {
        const meta = readJson<{ meta?: ProjectMeta } | null>(this.docFile(id), null)?.meta;
        if (!meta) continue;
        known = { at, meta };
        this.metas.set(id, known);
      }
      out.push(known.meta);
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getProject(id: string): Project | undefined {
    if (!validId(id)) return undefined;
    const cached = this.cache.get(id);
    if (cached) {
      cached.lastUsed = Date.now();
      return cached;
    }
    let raw: string;
    try {
      raw = fs.readFileSync(this.docFile(id), 'utf8');
    } catch {
      return undefined;
    }
    let data: { meta: ProjectMeta; doc: Doc };
    try {
      data = JSON.parse(raw) as { meta: ProjectMeta; doc: Doc };
    } catch {
      return undefined;
    }
    if (!data?.doc) return undefined;
    repairAll(data.doc);
    const project: Project = { meta: data.meta, doc: data.doc, version: 0, store: this, bytes: raw.length, lastUsed: Date.now() };
    this.cache.set(id, project);
    return project;
  }

  createProject(name: string, doc: Doc, template?: string): Project {
    this.checkRoom();
    if (Object.keys(doc.inst).length > LIMITS.instances) throw new LimitError(`That game is too big for this site (more than ${LIMITS.instances.toLocaleString('en')} things in it).`);
    const id = crypto.randomBytes(8).toString('hex');
    ensureServices(doc, (cls, parent) => new Tx(doc).create(cls, parent, { name: cls }));
    sortServices(doc);
    const now = Date.now();
    const project: Project = { meta: { id, name: name.slice(0, 80) || 'Untitled Game', createdAt: now, updatedAt: now, template }, doc, version: 0, store: this, bytes: 0, lastUsed: now };
    this.cache.set(id, project);
    try {
      this.saveNow(id);
    } catch (e) {
      this.cache.delete(id);
      throw e;
    }
    return project;
  }

  /** Room for one more game? */
  private checkRoom() {
    if (LIMITS.games === Infinity) return;
    if (this.listProjects().length >= LIMITS.games) throw new LimitError(`You have ${LIMITS.games} games, the most this site keeps for one account. Download one and delete it to make room.`);
    if (this.usedBytes() > LIMITS.userBytes) throw new LimitError(`Your games use all ${mb(LIMITS.userBytes)} of your space. Download one and delete it to make room.`);
  }

  /** Bytes on disk for this person (looked up at most twice a minute). */
  usedBytes(): number {
    if (this.used && Date.now() - this.used.at < 30_000) return this.used.bytes;
    let bytes = 0;
    for (const dir of [this.projectsDir, this.kvDir]) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) bytes += fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.size ?? 0;
    }
    this.used = { at: Date.now(), bytes };
    return bytes;
  }

  /** Refuse a change that would make a game too big (removing things is always fine). */
  checkPatch(p: Project, patch: Patch) {
    if (LIMITS.instances === Infinity) return;
    let grow = 0;
    for (const c of patch.changes) grow += (c.after ? 1 : 0) - (Object.hasOwn(p.doc.inst, c.id) ? 1 : 0);
    const adds = patch.changes.some((c) => c.after);
    if (grow > 0 && Object.keys(p.doc.inst).length + grow > LIMITS.instances) throw new LimitError(`This game is full: ${LIMITS.instances.toLocaleString('en')} things is the most this site allows. Delete some first.`);
    if (adds && p.bytes > LIMITS.gameBytes) throw new LimitError(`This game is too big (${mb(p.bytes)}). Delete some things or shorten scripts first.`);
  }

  applyProjectPatch(p: Project, patch: Patch): Set<string> {
    const touched = applyPatch(p.doc, patch, 'after');
    p.version++;
    p.meta.updatedAt = Date.now();
    p.lastUsed = Date.now();
    this.scheduleSave(p.meta.id);
    return touched;
  }

  updateMeta(id: string, changes: Partial<ProjectMeta>) {
    const p = this.getProject(id);
    if (!p) return undefined;
    Object.assign(p.meta, changes, { id });
    p.meta.updatedAt = Date.now();
    this.saveNow(id);
    return p.meta;
  }

  private scheduleSave(id: string) {
    // A live build changes the game many times a second: save at most this often, but do save.
    if (this.saveTimers.has(id)) return;
    const delay = (this.cache.get(id)?.bytes ?? 0) > 2_000_000 ? 4000 : CLOUD ? 2000 : 800; // Cloudflare counts every write
    this.saveTimers.set(id, setTimeout(() => quietly(`saving game ${id}`, () => this.saveNow(id)), delay));
  }

  saveNow(id: string) {
    clearTimeout(this.saveTimers.get(id));
    this.saveTimers.delete(id);
    const p = this.cache.get(id);
    if (!p) return;
    p.meta.instanceCount = Object.keys(p.doc.inst).length - 1;
    p.meta.scriptCount = countScripts(p.doc);
    const data = JSON.stringify({ meta: p.meta, doc: p.doc });
    p.bytes = data.length;
    this.write(this.docFile(id), data);
  }

  deleteProject(id: string) {
    if (!validId(id)) return;
    clearTimeout(this.saveTimers.get(id));
    clearTimeout(this.histTimers.get(id));
    this.saveTimers.delete(id);
    this.histTimers.delete(id);
    this.cache.delete(id);
    this.metas.delete(id);
    this.histCache.delete(id);
    this.chatCache.delete(id);
    this.used = undefined;
    for (const f of [this.docFile(id), this.chatFile(id), this.thumbFile(id), this.histFile(id)]) fs.rmSync(f, { force: true });
  }

  flush() {
    for (const [id, t] of this.histTimers) {
      clearTimeout(t);
      quietly(`saving history ${id}`, () => this.write(this.histFile(id), JSON.stringify(this.getAIHistory(id))));
    }
    this.histTimers.clear();
    for (const id of [...this.saveTimers.keys()]) quietly(`saving game ${id}`, () => this.saveNow(id));
  }

  /** Forget games nobody has touched for a while (they stay on disk). True when nothing is left in memory. */
  evictIdle(isBusy: (projectId: string) => boolean, idleMs: number): boolean {
    for (const [id, p] of this.cache) {
      if (isBusy(id) || this.saveTimers.has(id) || this.histTimers.has(id) || Date.now() - p.lastUsed < idleMs) continue;
      this.cache.delete(id);
      this.histCache.delete(id);
      this.chatCache.delete(id);
    }
    return !this.cache.size && !this.saveTimers.size && !this.histTimers.size;
  }

  // --- Claude turn history (so "Undo changes" works after a reload) ------------------------

  getAIHistory(id: string): Record<string, AITurn> {
    let h = this.histCache.get(id);
    if (!h) {
      h = validId(id) ? readJson<Record<string, AITurn>>(this.histFile(id), {}) : {};
      if (this.cache.has(id)) this.histCache.set(id, h);
    }
    return h;
  }

  private saveHistorySoon(id: string) {
    clearTimeout(this.histTimers.get(id));
    this.histTimers.set(
      id,
      setTimeout(() => {
        this.histTimers.delete(id);
        quietly(`saving history ${id}`, () => this.write(this.histFile(id), JSON.stringify(this.getAIHistory(id))));
      }, 1000),
    );
  }

  /** Remember what a Claude turn changed (first "before" and last "after" of each instance). */
  recordAIChanges(id: string, tx: string, label: string, changes: Change[]) {
    const h = this.getAIHistory(id);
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
    this.saveHistorySoon(id);
  }

  /** Remove and return a turn (when it is undone). */
  takeAITurn(id: string, tx: string): AITurn | undefined {
    const h = this.getAIHistory(id);
    const turn = Object.hasOwn(h, tx) ? h[tx] : undefined;
    if (turn) {
      delete h[tx];
      this.saveHistorySoon(id);
    }
    return turn;
  }

  // --- chat history -----------------------------------------------------------------------

  getChat(id: string): ChatState {
    let c = this.chatCache.get(id);
    if (!c) {
      c = validId(id) ? readJson<ChatState>(this.chatFile(id), { messages: [] }) : { messages: [] };
      if (this.cache.has(id)) this.chatCache.set(id, c);
    }
    return c;
  }

  saveChat(id: string) {
    const c = this.chatCache.get(id);
    if (!c || !validId(id)) return;
    if (c.messages.length > MAX_CHAT) c.messages.splice(0, c.messages.length - MAX_CHAT);
    quietly(`saving chat ${id}`, () => this.write(this.chatFile(id), JSON.stringify(c)));
  }

  clearChat(id: string) {
    this.chatCache.set(id, { messages: [] });
    this.saveChat(id);
  }

  // --- thumbnails -------------------------------------------------------------------------

  saveThumb(id: string, jpeg: Buffer) {
    if (validId(id) && jpeg.length < 2_000_000 && jpeg[0] === 0xff && jpeg[1] === 0xd8 && fs.existsSync(this.docFile(id))) this.write(this.thumbFile(id), jpeg);
  }
  thumbPath(id: string) {
    return validId(id) && fs.existsSync(this.thumbFile(id)) ? this.thumbFile(id) : undefined;
  }

  // --- settings ---------------------------------------------------------------------------

  getSettings(): Settings {
    return this.settings;
  }

  updateSettings(changes: Partial<Settings>): Settings {
    this.settings = { ...this.settings, ...changes };
    this.write(this.settingsFile, JSON.stringify(this.settings, null, 2), 0o600);
    return this.settings;
  }

  /** The key in the connector link. On a website it starts with the account it belongs to. */
  connectorToken(): string {
    if (!this.settings.connectorToken) this.updateSettings({ connectorToken: (SITE ? `${this.uid}-` : '') + crypto.randomBytes(20).toString('hex') });
    return this.settings.connectorToken!;
  }
  /** The link was used just now. Written down at most twice a day. */
  connectorUsed() {
    if (Date.now() - (this.settings.connectorUsedAt ?? 0) > 12 * 3600_000) this.updateSettings({ connectorUsedAt: Date.now() });
  }

  // --- Roblox OAuth tokens (for publishing) -------------------------------------------------

  private get tokensFile() {
    return path.join(this.dir, 'roblox-tokens.json');
  }

  getRobloxTokens(): RobloxTokens | undefined {
    const v = readJson<RobloxTokens | { sealed: string } | undefined>(this.tokensFile, undefined);
    return v && 'sealed' in v ? unseal<RobloxTokens>(v.sealed) : v;
  }

  setRobloxTokens(t: RobloxTokens | undefined) {
    if (!t) fs.rmSync(this.tokensFile, { force: true });
    else this.write(this.tokensFile, JSON.stringify(SITE ? { sealed: seal(t) } : t), 0o600);
  }

  // --- small JSON values (thumbnail designs and the like) -----------------------------------

  private kvFile = (k: string) => path.join(this.kvDir, `${k}.json`);

  kvGet(key: string): unknown {
    return validKvKey(key) ? (readJson<{ value?: unknown }>(this.kvFile(key), {}).value ?? null) : null;
  }

  kvPut(key: string, value: unknown) {
    if (!validKvKey(key)) throw new Error('Bad key');
    const data = JSON.stringify({ value });
    // Small values always fit, so builds and settings keep working when the space is full.
    if (data.length > 200_000 && this.usedBytes() + data.length > LIMITS.userBytes) throw new LimitError(`Your space is full (${mb(LIMITS.userBytes)}). Delete a game or a thumbnail to make room.`);
    fs.mkdirSync(this.kvDir, { recursive: true });
    this.write(this.kvFile(key), data);
  }

  kvDel(key: string) {
    if (validKvKey(key)) fs.rmSync(this.kvFile(key), { force: true });
    this.used = undefined;
  }

  kvList(prefix: string): { key: string; updatedAt: number; size: number }[] {
    if (!fs.existsSync(this.kvDir)) return [];
    return fs
      .readdirSync(this.kvDir)
      .filter((f) => f.endsWith('.json') && f.startsWith(prefix))
      .map((f) => {
        const st = fs.statSync(path.join(this.kvDir, f));
        return { key: f.slice(0, -5), updatedAt: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // --- build records (see shared/jobs) ------------------------------------------------------

  readJobs(): Jobs {
    return normalizeJobs(this.kvGet(JOBS_KEY));
  }

  writeJob(projectId: string, change: Partial<BuildJob>) {
    const jobs = this.readJobs();
    const prev = jobs[projectId];
    jobs[projectId] = { ...(prev ?? { projectId, name: 'Game', prompt: '', state: 'running', startedAt: Date.now(), steps: 0 }), ...change, projectId, updatedAt: Date.now() } as BuildJob;
    quietly('saving builds', () => this.kvPut(JOBS_KEY, jobs));
  }

  forgetJob(projectId: string) {
    const jobs = this.readJobs();
    if (!jobs[projectId]) return;
    delete jobs[projectId];
    this.kvPut(JOBS_KEY, jobs);
  }

  /** After a restart: builds that were running when the app stopped can't carry on by themselves. */
  private recoverJobs() {
    const jobs = this.readJobs();
    let changed = false;
    for (const j of Object.values(jobs)) {
      if (j.state !== 'running') continue;
      j.state = 'paused';
      j.why = 'restart';
      j.updatedAt = Date.now();
      changed = true;
    }
    if (changed) quietly('saving builds', () => this.kvPut(JOBS_KEY, jobs));
  }

  // --- site mode: the account ---------------------------------------------------------------

  private accountCache: Account | null | undefined;
  private get accountFile() {
    return path.join(this.dir, 'account.json');
  }
  account(): Account | undefined {
    if (this.accountCache === undefined) this.accountCache = readJson<Account | null>(this.accountFile, null);
    return this.accountCache ?? undefined;
  }
  saveAccount(a: Account) {
    this.accountCache = a;
    this.write(this.accountFile, JSON.stringify(a, null, 2), 0o600);
  }
}

// ---- stores ----------------------------------------------------------------------------------

const USERS = path.join(DATA_DIR, 'users');
const stores = new Map<string, Store>();
const lastAsked = new Map<string, number>();
/** Roblox user ids are the folder names: digits only, so nothing can step outside. */
export const validUid = (uid: string) => /^\d{1,20}$/.test(uid);

/** The one store of a personal studio. */
export function myStore(): Store {
  if (SITE) throw new Error('A website has a store per account.');
  let s = stores.get('me');
  if (!s) stores.set('me', (s = new Store('me', DATA_DIR)));
  return s;
}

/** Site mode: an account's store, if that account exists. */
export function userStore(uid: string): Store | undefined {
  if (!validUid(uid) || !mayUse(uid)) return undefined;
  lastAsked.set(uid, Date.now());
  const s = stores.get(uid);
  if (s) return s;
  const dir = path.join(USERS, uid);
  if (!fs.existsSync(path.join(dir, 'account.json'))) return undefined;
  const store = new Store(uid, dir);
  stores.set(uid, store);
  return store;
}

export const countUsers = () => (fs.existsSync(USERS) ? fs.readdirSync(USERS).filter(validUid).length : 0);

/** Sign-in: make the account the first time, refresh its name and picture after that. */
export function openAccount(info: { userId: string; username: string; displayName: string; avatar?: string }): Store {
  if (!validUid(info.userId)) throw new Error('That account has no id.');
  let store = userStore(info.userId);
  if (!store) {
    if (LIMITS.users && countUsers() >= LIMITS.users) throw new LimitError('Zest is full right now, so it can’t take new accounts. Please try again later.');
    store = new Store(info.userId, path.join(USERS, info.userId));
    stores.set(info.userId, store);
  }
  const prev = store.account();
  store.saveAccount({ ...info, createdAt: prev?.createdAt ?? Date.now(), lastSeen: Date.now(), sessions: prev?.sessions ?? Math.floor(Date.now() / 1000) }); // (never one an older, deleted account had)
  return store;
}

/** Delete an account with everything in it. */
export function deleteAccount(store: Store) {
  if (!SITE || !validUid(store.uid)) throw new Error('Not an account.');
  store.flush();
  store.gone = true;
  stores.delete(store.uid);
  fs.rmSync(path.join(USERS, store.uid), { recursive: true, force: true });
}

export function flushAll() {
  for (const s of stores.values()) s.flush();
}

/** Site mode: let go of what nobody is using, so memory follows the people online and not everyone who ever joined. */
export function evictStores(busy: { project: (id: string) => boolean; user: (uid: string) => boolean }, idleMs = 10 * 60_000) {
  for (const [uid, s] of stores) {
    const empty = s.evictIdle(busy.project, idleMs);
    if (SITE && empty && !busy.user(uid) && Date.now() - (lastAsked.get(uid) ?? 0) > idleMs) {
      stores.delete(uid);
      lastAsked.delete(uid);
    }
  }
}

// ---- sealing: Roblox tokens on a shared server are encrypted with the session secret -----------

const sealKey = () => crypto.createHash('sha256').update(`roblox-tokens:${SESSION_SECRET}`).digest();

function seal(v: unknown): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', sealKey(), iv);
  return Buffer.concat([iv, c.update(JSON.stringify(v), 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}

function unseal<T>(v: string): T | undefined {
  try {
    const b = Buffer.from(v, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', sealKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8')) as T;
  } catch {
    return undefined;
  }
}

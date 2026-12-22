import type { RobloxAvatarInfo } from '@shared/avatar';
import type { Speed } from '@shared/livebuild';
import type { ChatMessage, ProjectMeta } from '@shared/types';
import type { Jobs } from '@shared/jobs';
import type { SkillPrefs } from '@shared/skills';
import { localApi } from './local/api';

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && !url.startsWith('/auth/')) {
    if (location.pathname !== '/login') location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
    throw new Error('Not signed in');
  }
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data as { error?: string })?.error || `Request failed (${res.status})`);
  return data as T;
}

export interface SessionUser {
  userId: string;
  username: string;
  displayName: string;
  avatar?: string;
  local?: boolean;
  /** An account of this site, without a Roblox account behind it. */
  own?: boolean;
}

export interface AuthStatus {
  user: SessionUser | null;
  robloxConfigured: boolean;
  localAllowed: boolean;
  ownerLocked: boolean;
  redirectUri: string;
  /** A public website (many accounts), not a personal studio. */
  site?: boolean;
  /** Only the owner and the people they add can sign in. */
  private?: boolean;
  /** People sign in with a name and a password of this site, not with Roblox. */
  ownLogin?: boolean;
  /** Nobody has an account here yet: the next one is the owner's. */
  fresh?: boolean;
  contact?: string;
}

export interface ClaudeStatus {
  installed: boolean;
  version?: string;
  loggedIn?: boolean;
  authMethod?: string;
  message?: string;
  /** Website only: how the linked computer is doing, and its name. */
  connect?: 'none' | 'offline' | 'no-claude' | 'signed-out' | 'ready';
  device?: string;
  /** Website only: the Claude app has used this account's Zest connector lately. */
  app?: boolean;
}

/** The website's Connect page. */
export interface ConnectInfo {
  command: string;
  claude: ClaudeStatus;
  devices: { id: string; name: string; platform: string; createdAt: number; lastSeen?: number; online: boolean; outdated?: boolean }[];
}

/** A private website: who may use it. */
export interface Person {
  userId?: string;
  username: string;
  displayName?: string;
  /** They have signed in at least once. */
  joined?: boolean;
}
export interface PeopleInfo {
  owner?: Person;
  players: Person[];
  /** You are the owner, so you can change the list. */
  mine: boolean;
  max: number;
  /** An invite link that was just made. */
  link?: string;
}

export interface AccountInfo {
  username: string;
  displayName: string;
  createdAt: number;
  usedBytes: number;
  maxBytes: number;
  games: number;
  maxGames: number;
}

export interface AppSettings {
  model: string;
  effort: string;
  /** How Claude builds: fast (live, light thinking), balanced (live) or careful (step by step). */
  speed: Speed;
  sendSnapshot: boolean;
  models: { id: string; label: string; hint: string }[];
  efforts: string[];
  canPublish: boolean;
  robloxConfigured: boolean;
  /** Which skills Claude uses, and the user's own. */
  skills: SkillPrefs;
}

export type SettingsChange = Partial<Pick<AppSettings, 'model' | 'effort' | 'speed' | 'sendSnapshot' | 'skills'>>;

export interface AskBody {
  prompt: string;
  model?: string;
  effort?: string;
  image?: string;
  selection?: string[];
  /** Skill ids the user picked for this message. */
  skills?: string[];
  /** Extra instructions for this message (Play mode). */
  context?: string;
  /** Where it was sent from: Play asks for next-step ideas. */
  mode?: 'play' | 'studio';
  /** Finish the build that was cut off (the prompt is made from it). */
  resume?: boolean;
  /** Claude is busy: run this one next. */
  queue?: boolean;
}

/** A message waiting for Claude to finish the one before. */
export interface QueuedAsk {
  id: string;
  prompt: string;
  at: number;
}

export interface ChatView {
  messages: ChatMessage[];
  running: boolean;
  undoable: string[];
  queue?: QueuedAsk[];
}

/** What's known about your Claude plan's limits. */
export interface UsageWindow {
  utilization?: number;
  resetsAt?: number;
  status: string;
  at: number;
}
export interface UsageInfo {
  /** By limit: five_hour, seven_day, … Empty until Claude has answered once. */
  windows: Record<string, UsageWindow>;
  today: { day: string; runs: number; ok: number };
  /** The artifact can't see your plan's numbers, only when a limit is hit. */
  exact?: boolean;
}

/** One answer with no tools (the thumbnail designer). */
export interface OnceBody {
  prompt: string;
  system?: string;
  /** Base64 PNG or JPEG (no data: prefix needed). */
  image?: string;
  model?: string;
}

export interface KvEntry {
  key: string;
  updatedAt: number;
  size: number;
}

const serverApi = {
  authStatus: () => req<AuthStatus>('GET', '/auth/status'),
  localLogin: () => req<{ user: SessionUser }>('POST', '/auth/local'),
  logout: () => req('POST', '/auth/logout'),
  templates: () => req<{ id: string; name: string; desc: string }[]>('GET', '/api/templates'),
  projects: () => req<ProjectMeta[]>('GET', '/api/projects'),
  createProject: (name: string, template: string) => req<ProjectMeta>('POST', '/api/projects', { name, template }),
  importProject: (name: string, xml: string) => req<{ meta: ProjectMeta; warnings: string[] }>('POST', '/api/projects/import', { name, xml }),
  renameProject: (id: string, name: string) => req<ProjectMeta>('PATCH', `/api/projects/${id}`, { name }),
  deleteProject: (id: string) => req('DELETE', `/api/projects/${id}`),
  duplicateProject: (id: string) => req<ProjectMeta>('POST', `/api/projects/${id}/duplicate`),
  exportModel: (id: string, ids: string[]) => req<string>('POST', `/api/projects/${id}/export-model`, { ids }),
  saveThumb: (id: string, jpeg: string) => req('POST', `/api/projects/${id}/thumbnail`, { jpeg }),
  chat: (id: string) => req<ChatView>('GET', `/api/projects/${id}/chat`),
  undoAI: (id: string, tx: string) => req<{ ok: boolean; count: number }>('POST', `/api/projects/${id}/ai/undo`, { tx }),
  clearChat: (id: string) => req('DELETE', `/api/projects/${id}/chat`),
  askAI: (id: string, body: AskBody) => req<{ runId?: string; queued?: number }>('POST', `/api/projects/${id}/ai`, body),
  stopAI: (id: string) => req('POST', `/api/projects/${id}/ai/stop`),
  unqueueAI: (id: string, item: string) => req('DELETE', `/api/projects/${id}/ai/queue/${encodeURIComponent(item)}`),
  /** What each game's latest build is doing (also while no page is open). */
  jobs: () => req<{ value: Jobs | null }>('GET', '/api/kv/jobs').then((r) => r.value ?? {}),
  publish: (id: string, body: { placeId: string; universeId?: string; versionType?: string }) =>
    req<{ versionNumber?: number; universeId: string; placeId: string }>('POST', `/api/projects/${id}/publish`, body),
  askClaude: (body: OnceBody) => req<{ text: string; model: string }>('POST', '/api/claude/once', body),
  claudeStatus: (force = false) => req<ClaudeStatus>('GET', `/api/claude/status${force ? '?force=1' : ''}`),
  usage: () => req<UsageInfo>('GET', '/api/claude/usage').then((u): UsageInfo => ({ ...u, exact: true })),
  settings: () => req<AppSettings>('GET', '/api/settings'),
  saveSettings: (s: SettingsChange) => req<AppSettings>('PATCH', '/api/settings', s),
  /** Small JSON values kept for you (thumbnail designs and the like). */
  kvGet: <T = unknown>(key: string) => req<{ value: T | null }>('GET', `/api/kv/${encodeURIComponent(key)}`).then((r) => r.value),
  kvPut: (key: string, value: unknown) => req<{ ok: boolean }>('PUT', `/api/kv/${encodeURIComponent(key)}`, { value }).then((): void => undefined),
  kvDel: (key: string) => req<{ ok: boolean }>('DELETE', `/api/kv/${encodeURIComponent(key)}`).then((): void => undefined),
  kvList: (prefix: string) => req<KvEntry[]>('GET', `/api/kv?prefix=${encodeURIComponent(prefix)}`),
  connector: () => req<{ url: string; claudeCode: string; desktopConfig: unknown }>('GET', '/api/connector'),
  rotateConnector: () => req<{ url: string }>('POST', '/api/connector/rotate'),
  // Website only: linked computers and your account.
  connectInfo: () => req<ConnectInfo>('GET', '/api/connect'),
  connectLook: (code: string) => req<{ name: string; platform: string }>('POST', '/api/connect/look', { code }),
  connectApprove: (code: string) => req<{ ok: boolean; name: string }>('POST', '/api/connect/approve', { code }),
  connectDeny: (code: string) => req('POST', '/api/connect/deny', { code }),
  connectRemove: (id: string) => req('DELETE', `/api/connect/devices/${encodeURIComponent(id)}`),
  people: () => req<PeopleInfo>('GET', '/api/people'),
  addPerson: (username: string) => req<PeopleInfo>('POST', '/api/people', { username }),
  personLink: (username: string) => req<PeopleInfo>('POST', `/api/people/${encodeURIComponent(username)}/link`),
  removePerson: (username: string) => req<PeopleInfo>('DELETE', `/api/people/${encodeURIComponent(username)}`),
  account: () => req<AccountInfo>('GET', '/api/account'),
  changePassword: (old: string, password: string) => req('POST', '/api/account/password', { old, password }),
  claim: (name: string, password: string) => req('POST', '/auth/claim', { name, password }),
  signIn: (name: string, password: string) => req('POST', '/auth/password', { name, password }),
  invite: (code: string) => req<{ name: string; owner?: string; again: boolean }>('GET', `/auth/invite?code=${encodeURIComponent(code)}`),
  join: (code: string, password: string) => req('POST', '/auth/join', { code, password }),
  signOutEverywhere: () => req('POST', '/api/account/signout-everywhere'),
  deleteAccount: (username: string) => req('POST', '/api/account/delete', { username }),
  /** Your Roblox avatar (signed-in account, or any account by @username): public info only. */
  robloxPictures: (ids: string[]) => req<Record<string, string>>('POST', '/api/roblox/images', { ids }),
  robloxAvatar: (body: { username?: string; refresh?: boolean }) => req<RobloxAvatarInfo>('POST', '/api/roblox/avatar', body),
};

type SiteOnly = 'connectInfo' | 'connectLook' | 'connectApprove' | 'connectDeny' | 'connectRemove' | 'account' | 'signOutEverywhere' | 'deleteAccount' | 'people' | 'addPerson' | 'personLink' | 'removePerson' | 'changePassword' | 'claim' | 'signIn' | 'invite' | 'join';
export type ServerApi = Omit<typeof serverApi, SiteOnly>;

/** The self-hosted app talks to its server; the claude.ai artifact answers in the page. */
export const api = (__ARTIFACT__ ? localApi : serverApi) as typeof serverApi;

export function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} day${d > 1 ? 's' : ''} ago` : new Date(ts).toLocaleDateString();
}

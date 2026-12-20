import type { ChatMessage, ProjectMeta } from '@shared/types';

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && !url.startsWith('/auth/')) {
    if (location.pathname !== '/login') location.href = '/login';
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
}

export interface AuthStatus {
  user: SessionUser | null;
  robloxConfigured: boolean;
  localAllowed: boolean;
  ownerLocked: boolean;
  redirectUri: string;
}

export interface ClaudeStatus {
  installed: boolean;
  version?: string;
  loggedIn?: boolean;
  authMethod?: string;
  message?: string;
}

export interface AppSettings {
  model: string;
  effort: string;
  sendSnapshot: boolean;
  models: { id: string; label: string; hint: string }[];
  efforts: string[];
  canPublish: boolean;
  robloxConfigured: boolean;
}

export const api = {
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
  chat: (id: string) => req<{ messages: ChatMessage[]; running: boolean; undoable: string[] }>('GET', `/api/projects/${id}/chat`),
  undoAI: (id: string, tx: string) => req<{ ok: boolean; count: number }>('POST', `/api/projects/${id}/ai/undo`, { tx }),
  clearChat: (id: string) => req('DELETE', `/api/projects/${id}/chat`),
  askAI: (id: string, body: { prompt: string; model?: string; effort?: string; image?: string; selection?: string[] }) =>
    req<{ runId: string }>('POST', `/api/projects/${id}/ai`, body),
  stopAI: (id: string) => req('POST', `/api/projects/${id}/ai/stop`),
  publish: (id: string, body: { placeId: string; universeId?: string; versionType?: string }) =>
    req<{ versionNumber?: number; universeId: string; placeId: string }>('POST', `/api/projects/${id}/publish`, body),
  claudeStatus: (force = false) => req<ClaudeStatus>('GET', `/api/claude/status${force ? '?force=1' : ''}`),
  settings: () => req<AppSettings>('GET', '/api/settings'),
  saveSettings: (s: Partial<Pick<AppSettings, 'model' | 'effort' | 'sendSnapshot'>>) => req('PATCH', '/api/settings', s),
  connector: () => req<{ url: string; claudeCode: string; desktopConfig: unknown }>('GET', '/api/connector'),
  rotateConnector: () => req<{ url: string }>('POST', '/api/connector/rotate'),
};

export function downloadText(filename: string, text: string, type = 'application/xml') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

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

// The artifact build's stand-in for the Zest server: the same calls as ../api, answered in the
// page. Games are kept by ./store, Claude is reached through the page runtime (./ai).

import type { AppSettings, AskBody, AuthStatus, ClaudeStatus, ServerApi, SettingsChange } from '../api';
import type { ChatMessage, ProjectMeta } from '@shared/types';
import { normalizeSkillPrefs, type SkillPrefs } from '@shared/skills';
import { normalizeSpeed, type Speed } from '@shared/livebuild';
import { exportModel, importXml } from '@shared/rbxlx';
import { buildTemplate, TEMPLATES } from '@shared/templates';
import { ls } from '../lib/ls';
import { use, type Sample } from './runtime';
import { readLocalJobs } from './jobs';
import { kv, store } from './store';

export const LOCAL_MODELS: AppSettings['models'] = [
  { id: 'default', label: 'Claude (balanced)', hint: 'Your plan’s everyday model. Good for most building.' },
  { id: 'complex', label: 'Claude (most capable)', hint: 'Your plan’s strongest model. Best for big builds and tricky scripts, but slower.' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', hint: 'Falls back to the most capable model your plan allows.' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', hint: 'Falls back to the balanced model if your plan does not include it.' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', hint: 'Fastest. Fine for small changes.' },
];

interface LocalSettings {
  model: string;
  effort: string;
  speed: Speed;
  sendSnapshot: boolean;
  skills: SkillPrefs;
}

function normalizeSettings(raw: Partial<LocalSettings>): LocalSettings {
  return {
    model: typeof raw.model === 'string' && raw.model ? raw.model : 'default',
    effort: typeof raw.effort === 'string' ? raw.effort : '',
    speed: normalizeSpeed(raw.speed),
    sendSnapshot: raw.sendSnapshot !== false,
    skills: normalizeSkillPrefs(raw.skills),
  };
}

// Settings live with your games (your account on claude.ai, otherwise this browser). The model
// choice is also mirrored to localStorage so it is right even before the database answers.
let settingsP: Promise<LocalSettings> | undefined;
export function loadSettings(): Promise<LocalSettings> {
  settingsP ??= (async () => {
    const quick = ls.json<Partial<LocalSettings>>('zest.ai', {});
    const stored = await kv.get<Partial<LocalSettings>>('settings').catch(() => null);
    return normalizeSettings({ ...quick, ...(stored ?? {}) });
  })();
  return settingsP;
}

async function saveLocalSettings(change: SettingsChange): Promise<LocalSettings> {
  const next = normalizeSettings({ ...(await loadSettings()), ...change });
  settingsP = Promise.resolve(next);
  ls.set('zest.ai', JSON.stringify({ model: next.model, effort: next.effort, speed: next.speed, sendSnapshot: next.sendSnapshot }));
  await kv.put('settings', next);
  return next;
}

const settingsView = (s: LocalSettings): AppSettings => ({
  ...s,
  models: LOCAL_MODELS,
  efforts: ['low', 'medium', 'high'],
  canPublish: false,
  robloxConfigured: false,
});

const LOCAL_USER = { userId: 'me', username: 'you', displayName: 'You', local: true };

/** Projects whose chat is busy (AI turn running) → stop function. */
export const activeRuns = new Map<string, () => void>();

const unsupported = (what: string) => () => Promise.reject(new Error(`${what} needs the self-hosted version of Zest Studio.`));

export const localApi: ServerApi = {
  authStatus: async (): Promise<AuthStatus> => ({ user: LOCAL_USER, robloxConfigured: false, localAllowed: true, ownerLocked: false, redirectUri: '' }),
  localLogin: async () => ({ user: LOCAL_USER }),
  logout: async () => undefined,
  templates: async () => TEMPLATES,
  projects: () => store.list(),
  createProject: (name: string, template: string) => store.create(name, buildTemplate(template), template),
  importProject: async (name: string, xml: string) => {
    const { doc, warnings } = importXml(xml);
    return { meta: await store.create(name || 'Imported Game', doc, 'import'), warnings };
  },
  renameProject: (id: string, name: string) => store.updateMeta(id, { name: name.slice(0, 80) }),
  deleteProject: (id: string) => store.remove(id),
  duplicateProject: async (id: string) => {
    const p = await store.load(id);
    if (!p) throw new Error('This game no longer exists.');
    return store.create(`${p.meta.name} (copy)`, p.doc, p.meta.template);
  },
  exportModel: async (id: string, ids: string[]) => {
    const p = await store.load(id);
    if (!p) throw new Error('This game no longer exists.');
    return exportModel(p.doc, ids);
  },
  saveThumb: (id: string, jpeg: string) => store.saveThumb(id, jpeg),
  chat: async (id: string) => {
    const ai = await import('./ai');
    // While Claude builds, the conversation as it is right now; otherwise as saved (and a build
    // that was cut off when the page closed shows as paused, and picks up again).
    const live = ai.liveChats.get(id);
    const messages = live ? live() : await ai.checkCutOff(id, await store.loadChat(id));
    const { editor } = await import('../studio/editor');
    const undoable = messages.map((m) => m.tx).filter((tx): tx is string => !!tx && editor.hasUndoGroup(tx));
    return { messages, running: activeRuns.has(id), undoable, queue: ai.queueOf(id) };
  },
  undoAI: async (_id: string, tx: string) => {
    const { editor, emitAIEvent } = await import('../studio/editor');
    const ok = editor.undoGroup(tx);
    emitAIEvent({ kind: 'undoable', tx, value: false });
    if (!ok) throw new Error('Those changes can no longer be undone (the page was reloaded since). Use Undo in the toolbar or edit by hand.');
    return { ok, count: 0 };
  },
  clearChat: async (id: string) => {
    activeRuns.get(id)?.();
    await store.saveChat(id, []);
    const { emitAIEvent } = await import('../studio/editor');
    emitAIEvent({ kind: 'cleared' });
  },
  askAI: async (id: string, body: AskBody): Promise<{ runId?: string; queued?: number }> => {
    const ai = await import('./ai');
    if (!body.resume) return ai.ask(id, body);
    // Fine too when it already picked up again by itself.
    if (activeRuns.has(id) || (await ai.maybeResume(id, true)) || activeRuns.has(id)) return {};
    return ai.startRun(id, body);
  },
  stopAI: async (id: string) => {
    activeRuns.get(id)?.();
  },
  unqueueAI: async (id: string, item: string) => {
    (await import('./ai')).unqueue(id, item);
  },
  jobs: () => readLocalJobs(),
  publish: unsupported('Publishing straight to Roblox'),
  askClaude: async (body) => {
    const { askOnce } = await import('./ai');
    return askOnce(body);
  },
  claudeStatus: async (): Promise<ClaudeStatus> => {
    const sample = await use<Sample>('sample');
    return sample
      ? { installed: true, loggedIn: true, version: 'claude.ai' }
      : { installed: false, loggedIn: false, message: 'Claude can’t be reached from this view. Open the artifact on claude.ai while signed in.' };
  },
  usage: async () => (await import('./ai')).localUsage(),
  settings: async (): Promise<AppSettings> => settingsView(await loadSettings()),
  saveSettings: async (s: SettingsChange) => settingsView(await saveLocalSettings(s)),
  kvGet: <T = unknown>(key: string) => kv.get<T>(key),
  kvPut: (key: string, value: unknown) => kv.put(key, value),
  kvDel: (key: string) => kv.del(key),
  kvList: (prefix: string) => kv.list(prefix),
  connector: unsupported('The MCP connector'),
  rotateConnector: unsupported('The MCP connector'),
  robloxPictures: async (): Promise<Record<string, string>> => ({}),
  // claude.ai pages can't reach roblox.com, so the artifact links your account by name and matches
  // your look from a picture instead.
  robloxAvatar: unsupported('Loading your avatar straight from Roblox'),
};

/** Remembered between pages: the prompt typed on the dashboard, sent once the studio opens. */
let startPrompt: string | null = null;
export function setStartPrompt(p: string | null) {
  startPrompt = p;
}
export function takeStartPromptLocal(): string | null {
  const p = startPrompt;
  startPrompt = null;
  return p;
}

export type { ChatMessage, ProjectMeta };

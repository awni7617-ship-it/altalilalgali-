// The conversation in the Play view: what you asked, what the team answered, the idea chips
// Claude suggests, and Undo. Same events and API as the Studio's AI panel.

import { create } from 'zustand';
import { playContext, splitIdeas } from '@shared/agents';
import type { ChatMessage, ChatPart } from '@shared/types';
import { lastReply } from '@shared/jobs';
import { api, type ChatView, type ClaudeStatus, type QueuedAsk } from '../api';
import { markJobSeen, refreshJobs, watchedFinish } from '../lib/jobs';
import { loadSettings, useSettings } from '../lib/settings';
import { isSite } from '../lib/site';
import { onAIEvent } from '../studio/editor';
import { finishedAway, markSendFailed, markSending, restoreProgress } from '../studio/progress';

export interface PlayChat {
  projectId: string | null;
  messages: ChatMessage[];
  running: boolean;
  /** What the running build was asked for (the bots' blueprint, before Claude's answer starts). */
  asked: string;
  liveId: string | null;
  undoable: Set<string>;
  ideas: string[];
  error: string;
  status: ClaudeStatus | null;
  /** The last finished answer that changed the game (for the Done toast). */
  lastDone: { id: string; tx?: string; text: string; edits: number; at: number; away?: boolean } | null;
  limited: boolean;
  /** Messages waiting for the team to finish the current one. */
  queue: QueuedAsk[];
  /** About the build that is running (your computer dropped off, or came back). */
  note: string;
}

export const usePlayChat = create<PlayChat>(() => ({
  projectId: null,
  messages: [],
  running: false,
  asked: '',
  liveId: null,
  undoable: new Set(),
  ideas: [],
  error: '',
  status: null,
  lastDone: null,
  limited: false,
  queue: [],
  note: '',
}));

const set = usePlayChat.setState;
const get = usePlayChat.getState;

export const textOf = (m: ChatMessage | undefined) =>
  (m?.parts ?? [])
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join('\n\n');

const EDIT_TOOLS = /create|update|delete|duplicate|transform|write|edit/;
const editsOf = (m: ChatMessage) => (m.parts ?? []).filter((p) => p.type === 'tool' && EDIT_TOOLS.test(p.name)).length;

const STARTER_IDEAS = ['Build an obby with 10 stages', 'Make a lava floor that kills', 'Add coins I can collect', 'Build me a cozy house'];

/** The ideas from the latest answer (an error or a stopped answer keeps the ones before it). */
function ideasFrom(messages: ChatMessage[]): string[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    const { ideas } = splitIdeas(textOf(m));
    if (ideas.length) return ideas;
    if (m.stats?.error || /_\(stopped\)_/.test(textOf(m))) continue;
    break;
  }
  return messages.length ? [] : STARTER_IDEAS;
}

let off: (() => void) | undefined;

/** The chat as the backend has it. After coming back to the page, a build that finished meanwhile shows as done. */
function applyChat(c: ChatView, away = false) {
  const was = get();
  const last = c.messages[c.messages.length - 1];
  const reply = lastReply(c.messages);
  const finished = away && was.running && !c.running && !!reply;
  set({
    messages: c.messages,
    running: c.running,
    asked: [...c.messages].reverse().find((m) => m.role === 'user')?.text ?? '',
    undoable: new Set(c.undoable),
    queue: c.queue ?? [],
    liveId: c.running && last?.role === 'assistant' ? last.id : null,
    ideas: c.running ? [] : ideasFrom(c.messages),
    lastDone: finished ? { id: reply.id, tx: reply.tx, text: splitIdeas(textOf(reply)).text, edits: editsOf(reply), at: Date.now(), away: true } : was.lastDone,
  });
}

// A finished build while the tab is in the background: say so in the tab's title.
let titleMark = '';
function markTitle() {
  if (document.visibilityState !== 'hidden' || titleMark) return;
  titleMark = '✓ ';
  document.title = titleMark + document.title;
  const back = () => {
    if (document.visibilityState === 'hidden') return;
    document.title = document.title.replace(/^✓ /, '');
    titleMark = '';
    document.removeEventListener('visibilitychange', back);
  };
  document.addEventListener('visibilitychange', back);
}

let watchStatus: ReturnType<typeof setInterval> | undefined;

/** Load the chat for a game and follow its events (call once per game). */
export function openChat(projectId: string) {
  off?.();
  set({ projectId, messages: [], running: false, liveId: null, undoable: new Set(), ideas: STARTER_IDEAS, error: '', lastDone: null, limited: false, queue: [], note: '' });
  markJobSeen(projectId);
  void refreshJobs();
  void api.chat(projectId).then(
    (c) => {
      if (get().projectId !== projectId) return;
      applyChat(c);
      restoreProgress(c);
    },
    () => undefined,
  );
  void refreshStatus();
  // On the website your computer may connect (or drop off) while you play.
  clearInterval(watchStatus);
  if (isSite()) watchStatus = setInterval(() => document.visibilityState === 'visible' && void refreshStatus(), 8000);
  void loadSettings().catch(() => undefined);

  const patchLive = (fn: (parts: ChatPart[]) => void) => {
    const { liveId, messages } = get();
    if (!liveId) return;
    const i = messages.findIndex((m) => m.id === liveId);
    if (i < 0) return;
    const next = messages.slice();
    const parts = [...(messages[i].parts ?? [])];
    fn(parts);
    next[i] = { ...messages[i], parts };
    set({ messages: next });
  };

  off = onAIEvent((ev) => {
    switch (ev.kind) {
      case 'start':
        set((s) => ({
          liveId: ev.assistant.id,
          running: true,
          asked: ev.user.text ?? '',
          error: '',
          ideas: [],
          limited: false,
          messages: s.messages.some((m) => m.id === ev.user.id) ? s.messages : [...s.messages, ev.user, ev.assistant],
        }));
        break;
      case 'text':
        patchLive((parts) => {
          const last = parts[parts.length - 1];
          if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + ev.delta };
          else parts.push({ type: 'text', text: ev.delta });
        });
        break;
      case 'tool_pending':
        patchLive((parts) => {
          if (!parts.some((p) => p.type === 'tool' && p.id === ev.id)) parts.push({ type: 'tool', id: ev.id, name: ev.name, input: undefined });
        });
        break;
      case 'tool':
        patchLive((parts) => {
          const i = parts.findIndex((p) => p.type === 'tool' && p.id === ev.id);
          const part: ChatPart = { type: 'tool', id: ev.id, name: ev.name, input: ev.input };
          if (i >= 0) parts[i] = { ...(parts[i] as object), ...part } as ChatPart;
          else parts.push(part);
        });
        break;
      case 'tool_result':
        patchLive((parts) => {
          const i = parts.findIndex((p) => p.type === 'tool' && p.id === ev.id);
          if (i >= 0) parts[i] = { ...(parts[i] as ChatPart & { type: 'tool' }), result: ev.result, ok: ev.ok };
        });
        break;
      case 'limits':
        if (ev.info?.status === 'rejected') set({ limited: true });
        break;
      case 'notice':
        set({ note: String(ev.text ?? '') });
        setTimeout(() => get().note === ev.text && /is back/.test(ev.text) && set({ note: '' }), 3000);
        break;
      case 'queue':
        set({ queue: ev.items ?? [] });
        break;
      case 'sync':
        if (ev.chat) applyChat(ev.chat, true);
        void refreshJobs();
        break;
      case 'done': {
        const msg = ev.message as ChatMessage;
        const messages = get().messages.map((m) => (m.id === msg.id ? msg : m));
        const undoable = new Set(get().undoable);
        if (ev.undoable && msg.tx) undoable.add(msg.tx);
        const text = textOf(msg);
        const edits = editsOf(msg);
        const err = msg.stats?.error && !text.trim() ? msg.stats.error : '';
        set({
          messages,
          liveId: null,
          running: false,
          note: '',
          undoable,
          ideas: ideasFrom(messages),
          error: err,
          limited: get().limited || /usage limit|rate.?limit/i.test(msg.stats?.error ?? ''),
          lastDone: { id: msg.id, tx: msg.tx, text: splitIdeas(text).text, edits, at: Date.now(), away: !!ev.away || finishedAway() },
        });
        if (!msg.stats?.error && !msg.stats?.paused) markTitle();
        if (!__ARTIFACT__) void refreshJobs();
        watchedFinish(projectId);
        break;
      }
      case 'undoable': {
        const undoable = new Set(get().undoable);
        if (ev.value) undoable.add(ev.tx);
        else undoable.delete(ev.tx);
        set({ undoable });
        break;
      }
      case 'cleared':
        set({ messages: [], undoable: new Set(), liveId: null, running: false, ideas: STARTER_IDEAS, lastDone: null });
        break;
    }
  });
}

export function closeChat() {
  clearInterval(watchStatus);
  const id = get().projectId;
  if (id) markJobSeen(id);
  off?.();
  off = undefined;
  set({ projectId: null });
}

export async function refreshStatus(force = false) {
  try {
    set({ status: await api.claudeStatus(force) });
  } catch (e) {
    set({ status: { installed: false, message: (e as Error).message } });
  }
}

export function claudeReady(s: ClaudeStatus | null) {
  return !!s?.installed && s.loggedIn !== false;
}

/** Ask the team. `capture` takes the picture Claude sees; `where` is where you're standing. */
export async function send(prompt: string, opts: { capture?: () => string | undefined; where?: number[] | null; selection?: string[] } = {}): Promise<boolean> {
  const { projectId, running } = get();
  const text = prompt.trim();
  if (!text || !projectId) return false;
  const settings = useSettings.getState().settings ?? (await loadSettings().catch(() => null));
  if (running) {
    // The team is busy: this one goes next (self-hosted, it runs even if you close the page).
    try {
      await api.askAI(projectId, { prompt: text, model: settings?.model, effort: settings?.effort || undefined, selection: opts.selection ?? [], skills: [], context: playContext(opts.where), mode: 'play', queue: true });
      return true;
    } catch (e) {
      set({ error: (e as Error).message });
      return false;
    }
  }
  let image: string | undefined;
  if (settings?.sendSnapshot !== false) {
    try {
      image = opts.capture?.();
    } catch {
      /* ignore */
    }
  }
  set({ running: true, asked: text, error: '', ideas: [] });
  markSending();
  try {
    await api.askAI(projectId, {
      prompt: text,
      model: settings?.model,
      effort: settings?.effort || undefined,
      image,
      selection: opts.selection ?? [],
      skills: [],
      context: playContext(opts.where),
      mode: 'play',
    });
    return true;
  } catch (e) {
    markSendFailed();
    set({ running: false, error: (e as Error).message, ideas: ideasFrom(get().messages) });
    return false;
  }
}

/** Finish the build that paused (or was cut off by a restart). */
export async function resumeBuild() {
  const { projectId, running } = get();
  if (!projectId || running) return;
  markSending();
  try {
    await api.askAI(projectId, { prompt: '', resume: true, mode: 'play' });
  } catch (e) {
    markSendFailed();
    set({ error: (e as Error).message });
  }
}

export function unqueue(id: string) {
  const projectId = get().projectId;
  if (projectId) void api.unqueueAI(projectId, id).catch(() => undefined);
}

export function stop() {
  const id = get().projectId;
  if (id) void api.stopAI(id);
}

export async function undo(tx: string) {
  const id = get().projectId;
  if (!id) return false;
  try {
    const r = await api.undoAI(id, tx);
    const undoable = new Set(get().undoable);
    undoable.delete(tx);
    set({ undoable, lastDone: null });
    return r.ok;
  } catch (e) {
    set({ error: (e as Error).message });
    return false;
  }
}

export async function newChat() {
  const id = get().projectId;
  if (!id) return;
  await api.clearChat(id);
  set({ messages: [], undoable: new Set(), ideas: STARTER_IDEAS, lastDone: null, error: '' });
}

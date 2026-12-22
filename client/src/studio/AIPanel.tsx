import { isSite } from '../lib/site';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ChatMessage, ChatPart } from '@shared/types';
import { pickSkills, SKILL_CATS, enabledSkills, findSkill, type Skill, type SkillPrefs } from '@shared/skills';
import { normalizeSpeed, SPEEDS, type Speed } from '@shared/livebuild';
import { api, type ChatView, type ClaudeStatus, type QueuedAsk, type SettingsChange } from '../api';
import { markJobSeen, pauseWhy, refreshJobs, useJobs, watchedFinish } from '../lib/jobs';
import { askConfirm } from '../components/Dialogs';
import { Markdown } from '../components/Markdown';
import { loadSettings, saveSettings, useSettings } from '../lib/settings';
import { getDraft, go, setDraft, takeStartPrompt } from '../route';
import { editor, onAIEvent, useEditorUI } from './editor';
import { clock, describeProgress, isBuilding, markSendFailed, markSending, restoreProgress, trackBuildProgress, useBuildProgress, useElapsed } from './progress';
import { getScene } from './Viewport';
import { Glyph } from './icons';

// ---- tool call chips ----------------------------------------------------------------------

const TOOL_LABEL: Record<string, string> = {
  get_game_tree: 'Looked through the game',
  get_instances: 'Inspected objects',
  find_instances: 'Searched for objects',
  create_instances: 'Built',
  update_instances: 'Changed',
  delete_instances: 'Deleted',
  duplicate_instances: 'Duplicated',
  transform_instances: 'Moved',
  write_script: 'Wrote script',
  read_script: 'Read script',
  edit_script: 'Edited script',
  search_scripts: 'Searched scripts',
  get_selection: 'Checked your selection',
  view_game: 'Looked at the viewport',
  list_classes: 'Checked class reference',
  list_projects: 'Listed games',
  open_project: 'Opened game',
  read_skill: 'Read skill guide',
  list_skills: 'Listed skill guides',
};

function countSpecs(items: unknown): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((n: number, s: { children?: unknown }) => n + 1 + countSpecs(s?.children), 0);
}

function toolDetail(name: string, input: any): string {
  if (!input || typeof input !== 'object') return '';
  switch (name) {
    case 'create_instances': {
      const n = countSpecs(input.items);
      return n ? `${n} object${n === 1 ? '' : 's'}` : '';
    }
    case 'update_instances':
      return Array.isArray(input.updates) ? `${input.updates.length} object${input.updates.length === 1 ? '' : 's'}` : '';
    case 'delete_instances':
    case 'transform_instances':
      return Array.isArray(input.refs) ? `${input.refs.length} object${input.refs.length === 1 ? '' : 's'}` : '';
    case 'duplicate_instances':
      return `${input.ref ?? ''}${input.count > 1 ? ` ×${input.count}` : ''}`;
    case 'write_script':
      return `${input.parent ? input.parent + '.' : ''}${input.name ?? ''}`;
    case 'read_script':
    case 'edit_script':
      return String(input.ref ?? '');
    case 'find_instances':
      return [input.name, input.class].filter(Boolean).join(' · ');
    case 'search_scripts':
      return String(input.query ?? input.pattern ?? '');
    case 'view_game':
      return input.angle && input.angle !== 'current' ? `${input.angle} view` : '';
    case 'get_game_tree':
      return String(input.root ?? '');
    case 'read_skill':
      return String(input.id ?? input.skill ?? input.name ?? '');
    default:
      return '';
  }
}

function ToolChip({ part, pending }: { part: ChatPart & { type: 'tool' }; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const status = part.ok === false ? 'err' : part.result !== undefined ? 'ok' : pending ? 'run' : 'ok';
  const detail = toolDetail(part.name, part.input);
  return (
    <div className={`tool-chip ${status}`}>
      <button className="tool-head" onClick={() => setOpen(!open)}>
        <span className="tool-dot" />
        <span className="tool-label">{TOOL_LABEL[part.name] ?? part.name.replace(/_/g, ' ')}</span>
        {detail && <span className="tool-detail">{detail}</span>}
        <span className="grow" />
        <span className={`twisty ${open ? 'open' : ''}`}>▸</span>
      </button>
      {open && (
        <div className="tool-body">
          <div className="tool-sec">Input</div>
          <pre>{JSON.stringify(part.input, null, 2)?.slice(0, 6000)}</pre>
          {part.result !== undefined && (
            <>
              <div className="tool-sec">Result</div>
              <pre>{part.result}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Thinking({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="thinking">
      <button onClick={() => setOpen(!open)}>
        <span className={`twisty ${open ? 'open' : ''}`}>▸</span> {live ? 'Thinking…' : 'Thought process'}
      </button>
      {open && <div className="thinking-text">{text}</div>}
    </div>
  );
}

// ---- messages -----------------------------------------------------------------------------

/** Under the reply being written: what Claude is doing and for how long. */
function LiveStatus() {
  const p = useBuildProgress();
  const on = isBuilding(p.phase);
  useElapsed(p.startedAt, on);
  const v = describeProgress(p);
  return (
    <div className={`live-status ${v.slow ? 'slow' : ''}`} role="status" aria-live="polite">
      <div className="typing">
        <span />
        <span />
        <span />
      </div>
      {on && (
        <span className="live-status-text">
          <b>{v.phase === 'building' ? v.title : v.phase === 'thinking' ? 'Planning' : v.phase === 'writing' ? 'Writing' : 'Sending'}</b>
          {v.detail && <span> · {v.detail}</span>}
        </span>
      )}
      {on && <span className="live-status-time">{clock(v.elapsed)}</span>}
    </div>
  );
}

const MessageView = memo(function MessageView({ msg, live, canUndo, onUndo }: { msg: ChatMessage; live: boolean; canUndo: boolean; onUndo: () => void }) {
  if (msg.role === 'user') {
    return (
      <div className="msg user">
        <div className="bubble">
          {msg.text}
          {msg.image && <span className="msg-tag">📷 viewport</span>}
        </div>
      </div>
    );
  }
  const parts = msg.parts ?? [];
  const lastIdx = parts.length - 1;
  const edits = parts.filter((p) => p.type === 'tool' && /create|update|delete|duplicate|transform|write|edit/.test(p.name)).length;
  return (
    <div className="msg assistant">
      <div className="msg-avatar">
        <Glyph name="sparkle" size={14} />
      </div>
      <div className="msg-body">
        {parts.map((p, i) =>
          p.type === 'text' ? (
            <Markdown key={i} text={p.text} />
          ) : p.type === 'thinking' ? (
            <Thinking key={i} text={p.text} live={live && i === lastIdx} />
          ) : (
            <ToolChip key={p.id || i} part={p} pending={live} />
          ),
        )}
        {live && <LiveStatus />}
        {!live && (
          <div className="msg-foot">
            {msg.model && <span className="msg-model">{msg.model}</span>}
            {msg.stats?.durationMs !== undefined && <span>{(msg.stats.durationMs / 1000).toFixed(1)}s</span>}
            {edits > 0 && <span>{edits} edit step{edits === 1 ? '' : 's'}</span>}
            {msg.skills?.length ? (
              <span className="msg-skills" title={`Skill guides Claude followed: ${msg.skills.join(', ')}`}>
                ✦ {msg.skills.length === 1 ? msg.skills[0] : `${msg.skills.length} skills`}
              </span>
            ) : null}
            <span className="grow" />
            {canUndo && (
              <button className="mini-btn" onClick={onUndo} title="Undo everything Claude changed in this reply">
                <Glyph name="undo" size={12} /> Undo changes
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

// ---- usage limits -------------------------------------------------------------------------

interface Limits {
  status?: string;
  resetsAt?: number;
  rateLimitType?: string;
  utilization?: number;
  [k: string]: unknown;
}

function LimitBar({ info }: { info: Limits | null }) {
  if (!info) return null;
  const util = typeof info.utilization === 'number' ? info.utilization : undefined;
  const warn = info.status && info.status !== 'allowed';
  if (!warn && (util === undefined || util < 0.5)) return null;
  const reset = typeof info.resetsAt === 'number' ? new Date(info.resetsAt * (info.resetsAt < 1e12 ? 1000 : 1)) : null;
  const label = info.rateLimitType === 'seven_day' ? 'weekly' : '5-hour';
  return (
    <div className={`limit-bar ${warn ? 'warn' : ''}`}>
      <span>
        {warn ? 'Usage limit reached' : `Claude ${label} usage`}
        {util !== undefined && ` · ${Math.round(util * 100)}%`}
        {reset && ` · resets ${reset.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
      </span>
      {util !== undefined && (
        <div className="limit-track">
          <div style={{ width: `${Math.min(100, util * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

// ---- panel --------------------------------------------------------------------------------

const SUGGESTIONS = [
  'Build a 12-stage obby with moving platforms, kill bricks and checkpoints',
  'Make a coin collecting system with a leaderboard that saves',
  'Add a smooth day/night cycle',
  'Create a shop GUI with three buttons that tween when hovered',
  'Build a cozy medieval village with houses, a well and lamp posts',
  'Look at my game and suggest what to add next',
];

export function AIPanel() {
  const projectId = useEditorUI((s) => s.meta?.id);
  const selection = useEditorUI((s) => s.selection);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [input, setInputState] = useState(() => getDraft('ai'));
  const setInput = useCallback((v: string) => {
    setInputState(v);
    setDraft('ai', v);
  }, []);
  const settings = useSettings((s) => s.settings);
  const [chosen, setChosen] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [error, setError] = useState('');
  const [customModel, setCustomModel] = useState(false);
  const [undoable, setUndoable] = useState<Set<string>>(new Set());
  const [undoing, setUndoing] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedAsk[]>([]);
  const job = useJobs((s) => (projectId ? s.jobs[projectId] : undefined));
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const ta = useRef<HTMLTextAreaElement>(null);
  const liveRef = useRef<string | null>(null);

  const refreshStatus = useCallback(async (forceCheck = false) => {
    try {
      setStatus(await api.claudeStatus(forceCheck));
    } catch (e) {
      setStatus({ installed: false, message: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    void loadSettings(true).then(
      (s) => {
        if (!s.models.some((m) => m.id === s.model)) setCustomModel(true);
      },
      () => undefined,
    );
    void refreshStatus();
    trackBuildProgress();
    // On the website your computer may connect (or drop off) while the studio is open.
    if (!isSite()) return;
    const t = setInterval(() => document.visibilityState === 'visible' && void refreshStatus(), 8000);
    return () => clearInterval(t);
  }, [refreshStatus]);

  /** The chat as the backend has it (on open, and after coming back to the page). */
  const applyChat = useCallback((c: ChatView) => {
    setMessages(c.messages);
    setRunning(c.running);
    setUndoable(new Set(c.undoable));
    setQueue(c.queue ?? []);
    const last = c.messages[c.messages.length - 1];
    const live = c.running && last?.role === 'assistant' ? last.id : null;
    setLiveId(live);
    liveRef.current = live;
  }, []);

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    markJobSeen(projectId);
    void refreshJobs();
    void api.chat(projectId).then((c) => {
      if (!alive) return;
      applyChat(c);
      restoreProgress(c);
    });
    return () => {
      alive = false;
    };
  }, [projectId, applyChat]);

  // Stream events from the server.
  useEffect(() => {
    const patchLive = (fn: (m: ChatMessage) => ChatMessage) =>
      setMessages((ms) => {
        const id = liveRef.current;
        if (!id) return ms;
        const i = ms.findIndex((m) => m.id === id);
        if (i < 0) return ms;
        const next = ms.slice();
        next[i] = fn({ ...ms[i], parts: [...(ms[i].parts ?? [])] });
        return next;
      });
    return onAIEvent((ev) => {
      switch (ev.kind) {
        case 'start':
          liveRef.current = ev.assistant.id;
          setLiveId(ev.assistant.id);
          setRunning(true);
          setError('');
          stick.current = true;
          setMessages((ms) => (ms.some((m) => m.id === ev.user.id) ? ms : [...ms, ev.user, ev.assistant]));
          break;
        case 'text':
          patchLive((m) => {
            const parts = m.parts!;
            const last = parts[parts.length - 1];
            if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + ev.delta };
            else parts.push({ type: 'text', text: ev.delta });
            return m;
          });
          break;
        case 'thinking':
          patchLive((m) => {
            const parts = m.parts!;
            const last = parts[parts.length - 1];
            if (last?.type === 'thinking') parts[parts.length - 1] = { type: 'thinking', text: last.text + ev.delta };
            else parts.push({ type: 'thinking', text: ev.delta });
            return m;
          });
          break;
        case 'tool_pending':
          patchLive((m) => {
            if (!m.parts!.some((p) => p.type === 'tool' && p.id === ev.id)) m.parts!.push({ type: 'tool', id: ev.id, name: ev.name, input: undefined });
            return m;
          });
          break;
        case 'tool':
          patchLive((m) => {
            const i = m.parts!.findIndex((p) => p.type === 'tool' && p.id === ev.id);
            const part: ChatPart = { type: 'tool', id: ev.id, name: ev.name, input: ev.input };
            if (i >= 0) m.parts![i] = { ...(m.parts![i] as object), ...part } as ChatPart;
            else m.parts!.push(part);
            return m;
          });
          break;
        case 'tool_result':
          patchLive((m) => {
            const i = m.parts!.findIndex((p) => p.type === 'tool' && p.id === ev.id);
            if (i >= 0) m.parts![i] = { ...(m.parts![i] as ChatPart & { type: 'tool' }), result: ev.result, ok: ev.ok };
            return m;
          });
          break;
        case 'limits':
          setLimits(ev.info);
          break;
        case 'notice':
          useEditorUI.getState().log('warn', ev.text);
          break;
        case 'queue':
          setQueue(ev.items ?? []);
          break;
        case 'sync':
          if (ev.chat) applyChat(ev.chat);
          void refreshJobs();
          break;
        case 'done':
          setMessages((ms) => ms.map((m) => (m.id === ev.message.id ? ev.message : m)));
          liveRef.current = null;
          setLiveId(null);
          setRunning(false);
          if (ev.undoable && ev.message.tx) setUndoable((u) => new Set(u).add(ev.message.tx));
          if (!__ARTIFACT__) void refreshJobs();
          if (projectId) watchedFinish(projectId);
          break;
        case 'undoable':
          setUndoable((u) => {
            const n = new Set(u);
            if (ev.value) n.add(ev.tx);
            else n.delete(ev.tx);
            return n;
          });
          break;
        case 'cleared':
          setMessages([]);
          setUndoable(new Set());
          liveRef.current = null;
          setLiveId(null);
          setRunning(false);
          break;
      }
    });
  }, [applyChat, projectId]);

  // Auto-scroll while streaming unless the user scrolled up.
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = async (text?: string) => {
    const prompt = (text ?? input).trim();
    if (!prompt || !projectId) return;
    setError('');
    if (running) {
      // Claude is busy: this one goes next (and still runs if you close the page, self-hosted).
      setInput('');
      try {
        await api.askAI(projectId, { prompt, model: settings?.model, effort: settings?.effort || undefined, selection, skills: chosen, queue: true });
        setChosen([]);
      } catch (e) {
        setError((e as Error).message);
        setInput(prompt);
      }
      return;
    }
    let image: string | undefined;
    if (settings?.sendSnapshot !== false) {
      try {
        image = getScene()?.capture({ maxWidth: 1024, quality: 0.8 });
      } catch {
        /* ignore */
      }
    }
    setInput('');
    setRunning(true);
    const skills = chosen;
    setChosen([]);
    setPickerOpen(false);
    markSending();
    try {
      await api.askAI(projectId, { prompt, model: settings?.model, effort: settings?.effort || undefined, image, selection, skills });
    } catch (e) {
      markSendFailed();
      setRunning(false);
      setError((e as Error).message);
      setInput(prompt);
      setChosen(skills);
    }
  };
  // "Ask Claude to fix it" from Play.
  const ask = useEditorUI((s) => s.ask);
  useEffect(() => {
    if (!ask || !projectId || !settings) return;
    useEditorUI.getState().set({ ask: '' });
    void send(ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, projectId, settings]);

  const stop = () => projectId && void api.stopAI(projectId);

  const updateSettings = (p: SettingsChange) => void saveSettings(p);

  // Which skill guides will go with this message (updates as you type).
  const prefs = settings?.skills;
  const deferredInput = useDeferredValue(input);
  const preview = useMemo(() => (prefs && deferredInput.trim() ? pickSkills(deferredInput, prefs, chosen) : null), [prefs, deferredInput, chosen]);
  const autoSkills = preview?.skills.filter((s) => preview.why[s.id] !== 'chosen') ?? [];

  const newChat = async () => {
    if (!projectId) return;
    if (messages.length && !(await askConfirm('Claude will forget this conversation. Your game is not changed.', { title: 'Start a new chat?', ok: 'New chat' }))) return;
    await api.clearChat(projectId);
    setMessages([]);
  };

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(220, el.scrollHeight) + 'px';
  }, [input]);

  const ready = status?.installed && status.loggedIn !== false;
  const model = settings?.model ?? 'sonnet';

  // A prompt typed on the dashboard ("Build it") arrives as ?prompt=… — send it once the game has loaded.
  const autoSent = useRef(false);
  useEffect(() => {
    if (autoSent.current || !projectId || !settings || !status || running) return;
    autoSent.current = true;
    const q = takeStartPrompt();
    if (!q) return;
    if (!ready) {
      setInput(q);
      return;
    }
    setTimeout(() => void send(q), 900);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, settings, status, ready]);

  return (
    <div className="ai-panel">
      <div className="panel-title ai-title">
        <Glyph name="sparkle" size={14} />
        <span>Zest AI</span>
        <span
          className={`claude-dot ${ready ? 'ok' : status ? 'bad' : ''}`}
          title={status?.message || (ready ? (__ARTIFACT__ ? 'Claude · your claude.ai plan' : `Claude Code ${status?.version ?? ''} · signed in`) : 'Checking…')}
        />
        <span className="grow" />
        <button className="icon-btn" title="New chat" onClick={newChat}>
          <Glyph name="plus" size={15} />
        </button>
      </div>

      <div className="ai-controls">
        {customModel ? (
          <input
            className="model-input"
            defaultValue={model}
            placeholder="model alias or id"
            onBlur={(e) => e.target.value.trim() && updateSettings({ model: e.target.value.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <select
            value={model}
            title={settings?.models.find((m) => m.id === model)?.hint}
            onChange={(e) => {
              if (e.target.value === '__custom') setCustomModel(true);
              else updateSettings({ model: e.target.value });
            }}
          >
            {settings?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            <option value="__custom">Custom model…</option>
          </select>
        )}
        {customModel && (
          <button className="mini-btn" onClick={() => (setCustomModel(false), updateSettings({ model: 'sonnet' }))} title="Back to the list">
            ↺
          </button>
        )}
        <select
          value={normalizeSpeed(settings?.speed)}
          onChange={(e) => updateSettings({ speed: e.target.value as Speed })}
          title={SPEEDS.find((x) => x.id === normalizeSpeed(settings?.speed))?.hint ?? 'Build speed'}
          aria-label="Build speed"
        >
          {SPEEDS.map((x) => (
            <option key={x.id} value={x.id}>
              {(x.id === 'fast' ? '⚡ ' : '') + x.label}
            </option>
          ))}
        </select>
        <select value={settings?.effort ?? ''} onChange={(e) => updateSettings({ effort: e.target.value })} title="Thinking effort">
          <option value="">Effort: auto</option>
          {settings?.efforts.map((e) => (
            <option key={e} value={e}>
              Effort: {e}
            </option>
          ))}
        </select>
      </div>

      <div
        className="ai-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {status && !ready && <ClaudeHelp status={status} onRetry={() => refreshStatus(true)} />}
        {!messages.length && ready && (
          <div className="ai-empty">
            <div className="ai-hero">
              <Glyph name="sparkle" size={26} />
            </div>
            <h3>What should we build?</h3>
            <p>Describe anything — maps, mechanics, UI, scripts. Claude edits your game live, and every reply can be undone in one click.</p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <MessageView
            key={m.id}
            msg={m}
            live={m.id === liveId}
            canUndo={!!m.tx && m.id !== liveId && undoable.has(m.tx) && undoing !== m.tx}
            onUndo={async () => {
              if (!m.tx || !projectId) return;
              setUndoing(m.tx);
              try {
                await api.undoAI(projectId, m.tx);
              } catch (e) {
                setError((e as Error).message);
              }
              setUndoing(null);
            }}
          />
        ))}
      </div>

      <LimitBar info={limits} />
      {error && <div className="ai-error">{error}</div>}
      {job?.state === 'paused' && !running && (
        <div className="ai-paused">
          <span>
            ⏸ <b>Build paused</b> {pauseWhy(job.why)}
          </span>
          <button className="btn primary" disabled={!ready} onClick={() => projectId && void api.askAI(projectId, { prompt: '', resume: true }).catch((e) => setError((e as Error).message))}>
            Keep building
          </button>
        </div>
      )}
      {queue.length > 0 && (
        <div className="ai-queue">
          {queue.map((q, i) => (
            <span key={q.id} className="chip">
              {i === 0 ? 'Next' : `Then`}: {q.prompt.length > 60 ? `${q.prompt.slice(0, 57)}…` : q.prompt}
              <button title="Don’t send" onClick={() => projectId && void api.unqueueAI(projectId, q.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="ai-input">
        {chosen.length > 0 && prefs && (
          <div className="ai-context skill-chips">
            {chosen.map((id) => (
              <span key={id} className="chip skill">
                ✦ {findSkill(prefs, id)?.name ?? id}
                <button title="Remove" onClick={() => setChosen((c) => c.filter((x) => x !== id))}>
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {selection.length > 0 && (
          <div className="ai-context">
            <span className="chip">
              {selection.length === 1 ? editor.get(selection[0])?.name : `${selection.length} objects`} selected
            </span>
            <span className="muted">Claude will know about your selection</span>
          </div>
        )}
        <textarea
          ref={ta}
          value={input}
          placeholder={ready ? (running ? 'Type your next idea: it goes once this one is done…' : 'Ask Claude to build or change something…') : __ARTIFACT__ ? 'Claude isn’t available in this view' : isSite() ? 'Connect your Claude to start' : 'Connect Claude Code to start'}
          rows={2}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setPickerOpen(false);
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {autoSkills.length > 0 && (
          <div className="skill-hint" title="These skill guides match your message and go with it. Change this in Settings.">
            ✦ {autoSkills.map((s) => s.name).join(' · ')}
          </div>
        )}
        <div className="ai-input-bar">
          <div className="skill-picker-wrap">
            <button className={`toggle ${chosen.length ? 'on' : ''}`} onClick={() => setPickerOpen((o) => !o)} title="Pick skill guides for Claude to follow">
              ✦ Skills{chosen.length ? ` · ${chosen.length}` : ''}
            </button>
            {pickerOpen && prefs && (
              <SkillPicker
                prefs={prefs}
                chosen={chosen}
                onToggle={(id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= 6 ? c : [...c, id]))}
                onClose={() => setPickerOpen(false)}
              />
            )}
          </div>
          <button
            className={`toggle ${settings?.sendSnapshot !== false ? 'on' : ''}`}
            onClick={() => updateSettings({ sendSnapshot: settings?.sendSnapshot === false })}
            title="Attach a picture of the viewport so Claude can see your game"
          >
            📷 {settings?.sendSnapshot !== false ? 'Snapshot' : 'No snapshot'}
          </button>
          <span className="grow" />
          {running && input.trim() ? (
            <button className="btn primary" onClick={() => void send()} title="Claude is busy: this goes next">
              Queue ↵
            </button>
          ) : running ? (
            <button className="btn danger" onClick={stop}>
              ■ Stop
            </button>
          ) : (
            <button className="btn primary" disabled={!input.trim() || !ready} onClick={() => void send()}>
              Send ↵
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- skill picker ---------------------------------------------------------------------------

function SkillPicker({ prefs, chosen, onToggle, onClose }: { prefs: SkillPrefs; chosen: string[]; onToggle: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [onClose]);
  const all = enabledSkills(prefs);
  const needle = q.trim().toLowerCase();
  const match = (s: Skill) => !needle || `${s.name} ${s.summary} ${s.keywords.join(' ')}`.toLowerCase().includes(needle);
  return (
    <div className="skill-picker" ref={ref} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Escape' && onClose())}>
      <input autoFocus placeholder="Search skills…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="skill-picker-list">
        {SKILL_CATS.map((cat) => {
          const items = all.filter((s) => s.cat === cat.id && match(s));
          if (!items.length) return null;
          return (
            <div key={cat.id}>
              <div className="skill-picker-cat">{cat.name}</div>
              {items.map((s) => (
                <button key={s.id} className={`skill-picker-item ${chosen.includes(s.id) ? 'on' : ''}`} onClick={() => onToggle(s.id)} title={s.summary}>
                  <span className="check">{chosen.includes(s.id) ? '✓' : ''}</span>
                  <span className="name">{s.name}</span>
                  {prefs.always.includes(s.id) && <span className="pin">always</span>}
                </button>
              ))}
            </div>
          );
        })}
        {!all.some(match) && <div className="muted pad">No skills match.</div>}
      </div>
      <div className="skill-picker-foot">
        <span className="muted">Skills that match your message are added for you.</span>
        <button className="mini-btn" onClick={() => (onClose(), go('/settings/skills'))}>
          Manage
        </button>
      </div>
    </div>
  );
}

function ClaudeHelp({ status, onRetry }: { status: ClaudeStatus; onRetry: () => void }) {
  const [checking, setChecking] = useState(false);
  if (__ARTIFACT__)
    return (
      <div className="claude-help">
        <h4>Claude isn’t available here</h4>
        <p>Zest talks to Claude through your claude.ai account. Open this page on claude.ai while signed in, and allow it to use Claude when asked.</p>
        <p className="muted small">You can still build by hand, and download your game at any time.</p>
      </div>
    );
  if (isSite())
    return (
      <div className="claude-help">
        <h4>{status.app ? 'Build from the Claude app' : 'Connect your Claude'}</h4>
        <p>
          {status.app
            ? 'Ask Claude there, and this game changes here as it works. To type here instead, link a computer.'
            : (status.message ?? 'Your games are built by your own Claude, on your own Claude plan.')}
        </p>
        <a className="btn primary" href="/connect">
          Open the Connect page
        </a>
        <p className="muted small">You can still build by hand, and download your game at any time.</p>
      </div>
    );
  return (
    <div className="claude-help">
      <h4>{status.installed ? 'Sign in to Claude Code' : 'Connect your Claude account'}</h4>
      <p>Zest uses your Claude Pro/Max subscription through Claude Code on this computer — no API key.</p>
      <ol>
        {!status.installed && (
          <li>
            Install Claude Code: <code>npm install -g @anthropic-ai/claude-code</code>
          </li>
        )}
        <li>
          Sign in with your Claude account: <code>claude auth login</code>
        </li>
        <li>Come back here and press Check again.</li>
      </ol>
      {status.message && <p className="muted small">{status.message}</p>}
      <button
        className="btn primary"
        disabled={checking}
        onClick={async () => {
          setChecking(true);
          await onRetry();
          setChecking(false);
        }}
      >
        {checking ? 'Checking…' : 'Check again'}
      </button>
    </div>
  );
}

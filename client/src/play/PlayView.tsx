// Play: you join your game as a player and your AI team builds it around you. Tell them what
// you want in the box at the bottom; the bots fly off and build it while you walk around.
// Built for a phone first (joystick, jump button, keyboard-aware prompt), works with a mouse.

import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AGENTS, agentDef, describeTool, splitIdeas, type AgentId } from '@shared/agents';
import type { ChatMessage } from '@shared/types';
import type { AuthStatus } from '../api';
import { Markdown } from '../components/Markdown';
import { downloadGlb, downloadPlace } from '../studio/actions';
import { editor, useEditorUI } from '../studio/editor';
import { GuiOverlay } from '../studio/GuiOverlay';
import { Glyph } from '../studio/icons';
import { RobloxDialog } from '../studio/PublishDialogs';
import { clock, describeProgress, isBuilding, trackBuildProgress, useBuildProgress, useElapsed } from '../studio/progress';
import { getDraft, setDraft, takeStartPrompt } from '../route';
import { saveSettings, useSettings } from '../lib/settings';
import { normalizeSpeed, SPEEDS } from '@shared/livebuild';
import { claudeReady, closeChat, newChat, openChat, resumeBuild, send, stop, textOf, undo, unqueue, usePlayChat } from './chat';
import { pauseWhy, takeContinueOnOpen, useJobs } from '../lib/jobs';
import { BotFace } from './BotFace';
import { useTeam } from './team';
import { headline, resetText, usageRows, useUsage, watchUsage } from './usage';
import { input } from './player';
import { isPhone, PlayWorld, usePlaySel } from './world';
import { EMOTES } from './avatar';
import type { ClipName } from './rig';
import { tagName } from '@shared/avatar';
import { useAvatar } from '../lib/avatar';
import { buildsInApp, isSite } from '../lib/site';
import { HandOff } from '../components/HandOff';
import { YouPic } from '../components/YouPic';
import './play.css';

// The whole Luau engine and Roblox world: only loaded when someone presses Play.
const loadGame = () => import('../game/view/GameView');
const GameView = lazy(loadGame);

// ---- little pieces ---------------------------------------------------------------------------

const Dots = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <circle cx="5" cy="12" r="2.2" fill="currentColor" />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" />
    <circle cx="19" cy="12" r="2.2" fill="currentColor" />
  </svg>
);
const PlayMark = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
    <path d="M7.5 4.8v14.4a1 1 0 0 0 1.5.86l12-7.2a1 1 0 0 0 0-1.72l-12-7.2a1 1 0 0 0-1.5.86Z" fill="currentColor" />
  </svg>
);
const Back = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Up = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
    <path d="M12 19V6M6 11l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function Ring({ value, size = 44, stroke = 5, tone }: { value?: number; size?: number; stroke?: number; tone: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg className={`ring ${tone}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" strokeWidth={stroke} fill="none" />
      {value !== undefined && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="ring-fill"
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0.02, value))}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

// ---- usage card (left) ------------------------------------------------------------------------

function UsageCard() {
  const info = useUsage((s) => s.info);
  const limited = usePlayChat((s) => s.limited);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const h = headline(info);
  const status = limited ? 'out' : h.status;
  const exact = info?.exact;
  const rows = usageRows(info);
  const today = info?.today.runs ?? 0;
  let big: string;
  let small: string;
  if (status === 'out') {
    big = 'Limit hit';
    small = h.row?.resetsAt ? resetText(h.row.resetsAt) : 'try again later';
  } else if (h.left !== undefined) {
    big = `${Math.round(h.left * 100)}% left`;
    small = `${h.row?.label ?? ''}${h.row?.resetsAt ? ' · ' + resetText(h.row.resetsAt).replace('resets ', '') : ''}`;
  } else if (!exact && info) {
    big = 'Plan OK';
    small = `${today} build${today === 1 ? '' : 's'} today`;
  } else {
    big = 'Usage';
    small = 'shows after a build';
  }
  return (
    <div className={`hud-card usage-card ${status} ${open ? 'open' : ''}`}>
      <button className="usage-head" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Claude usage left">
        <span className="usage-ring">
          <Ring value={status === 'out' ? 0 : h.left ?? (info && !exact ? 1 : undefined)} tone={status === 'unknown' && info && !exact ? 'ok' : status} />
          <span className="usage-pct">{status === 'out' ? '0' : h.left !== undefined ? Math.round(h.left * 100) : '✓'}</span>
        </span>
        <span className="usage-text">
          <b>{big}</b>
          <small>{small}</small>
        </span>
      </button>
      {open && (
        <div className="usage-more">
          {rows.map((r) => (
            <div className="usage-row" key={r.key}>
              <div className="usage-row-top">
                <span>{r.label}</span>
                <span>{r.left !== undefined ? `${Math.round(r.left * 100)}% left` : r.status === 'rejected' ? 'limit hit' : 'OK'}</span>
              </div>
              {r.left !== undefined && (
                <div className="usage-bar">
                  <div style={{ width: `${Math.round(r.left * 100)}%` }} />
                </div>
              )}
              {r.resetsAt ? <small>{resetText(r.resetsAt)}</small> : null}
            </div>
          ))}
          <div className="usage-row">
            <div className="usage-row-top">
              <span>Builds today</span>
              <span>{today}</span>
            </div>
          </div>
          {!exact && (
            <p className="usage-note">
              Claude here runs on your claude.ai plan. Exact numbers are on{' '}
              <a href="https://claude.ai/settings/usage" target="_blank" rel="noreferrer">
                your usage page
              </a>
              .
            </p>
          )}
          {exact && !rows.length && <p className="usage-note">Claude Code reports your plan’s limits after each answer. Build something and they show up here.</p>}
        </div>
      )}
    </div>
  );
}

// ---- team roster (left) -------------------------------------------------------------------------

function Roster({ you, onYou }: { you: string; onYou: () => void }) {
  const bots = useTeam((s) => s.bots);
  const [open, setOpen] = useState<AgentId | null>(null);
  const avatar = useAvatar((s) => s.prefs);
  return (
    <div className="hud-card roster">
      <button className="roster-row you" onClick={onYou} title="Your avatar">
        <YouPic size={32} fallback={you} />
        <span className="roster-text">
          <b>
            {tagName(avatar, you)} <i>you</i>
          </b>
          <small>{avatar.roblox ? `@${avatar.roblox.name}` : 'Change your avatar'}</small>
        </span>
      </button>
      {AGENTS.map((a) => {
        const b = bots[a.id];
        const busy = b.status !== 'idle';
        return (
          <button key={a.id} className={`roster-row ${b.status} ${open === a.id ? 'open' : ''}`} onClick={() => setOpen(open === a.id ? null : a.id)} title={`${a.name} · ${a.role}`}>
            <BotFace id={a.id} status={b.status} size={32} />
            <span className="roster-text">
              <b>
                {a.name} <i>{a.role}</i>
              </b>
              <small>{busy ? b.text || 'Working' : b.done ? `Done ${b.done} job${b.done === 1 ? '' : 's'}` : a.blurb}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---- joystick and jump (touch) -----------------------------------------------------------------

/** Keep getting this finger's moves even when it slides off the control. */
const capture = (e: React.PointerEvent<HTMLElement>) => {
  try {
    e.currentTarget.setPointerCapture(e.pointerId);
  } catch {
    /* the pointer is already gone */
  }
};

function Joystick() {
  const [stick, setStick] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const id = useRef<number | null>(null);
  const R = 52;
  const end = () => {
    id.current = null;
    input.x = input.y = 0;
    setStick(null);
  };
  return (
    <div
      className="joy-zone"
      onPointerDown={(e) => {
        if (id.current !== null) return;
        id.current = e.pointerId;
        capture(e);
        const r = e.currentTarget.getBoundingClientRect();
        setStick({ x: e.clientX - r.left, y: e.clientY - r.top, dx: 0, dy: 0 });
      }}
      onPointerMove={(e) => {
        if (e.pointerId !== id.current || !stick) return;
        const r = e.currentTarget.getBoundingClientRect();
        let dx = e.clientX - r.left - stick.x;
        let dy = e.clientY - r.top - stick.y;
        const len = Math.hypot(dx, dy);
        if (len > R) {
          dx = (dx / len) * R;
          dy = (dy / len) * R;
        }
        input.x = dx / R;
        input.y = -dy / R;
        setStick({ ...stick, dx, dy });
      }}
      onPointerUp={(e) => e.pointerId === id.current && end()}
      onPointerCancel={(e) => e.pointerId === id.current && end()}
    >
      {stick ? (
        <div className="joy-base" style={{ left: stick.x, top: stick.y }}>
          <div className="joy-knob" style={{ transform: `translate(${stick.dx}px, ${stick.dy}px)` }} />
        </div>
      ) : (
        <div className="joy-hint">
          <div className="joy-knob" />
        </div>
      )}
    </div>
  );
}

const Smile = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.2" />
    <circle cx="9" cy="10" r="1.4" fill="currentColor" />
    <circle cx="15" cy="10" r="1.4" fill="currentColor" />
    <path d="M8 14.2c1.1 1.5 2.4 2.2 4 2.2s2.9-.7 4-2.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const EMOTE_ICONS: Record<string, string> = { Wave: '👋', Cheer: '🙌', Dance: '🕺', Point: '👉', Think: '🤔', Sit: '🪑' };

/** Emotes: tap one and your character does it (moving stops it). */
function EmoteTray({ onPick, onClose }: { onPick: (clip: ClipName) => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <>
      <div className="menu-scrim" onClick={onClose} />
      <div className="emote-tray glass" role="menu" aria-label="Emotes">
        {EMOTES.map((e) => (
          <button
            key={e.clip}
            role="menuitem"
            className="emote"
            onClick={() => {
              onPick(e.clip);
              onClose();
            }}
          >
            <span className="emote-icon">{EMOTE_ICONS[e.clip] ?? '★'}</span>
            {e.label}
          </button>
        ))}
      </div>
    </>
  );
}

function JumpButton() {
  return (
    <button
      className="jump-btn"
      aria-label="Jump"
      onPointerDown={(e) => {
        capture(e);
        input.jump = true;
      }}
      onPointerUp={() => (input.jump = false)}
      onPointerCancel={() => (input.jump = false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Up />
    </button>
  );
}

// ---- chat sheet ---------------------------------------------------------------------------------

/** "Bolt built 24 parts · Byte wrote a script" for one answer. */
function teamSteps(m: ChatMessage): { agent: AgentId; text: string }[] {
  const out: { agent: AgentId; text: string }[] = [];
  for (const p of m.parts ?? []) {
    if (p.type !== 'tool') continue;
    const d = describeTool(p.name, p.input, editor.doc);
    if (!d.edits && out.length > 3) continue;
    const last = out[out.length - 1];
    if (last && last.agent === d.agent && last.text === d.text) continue;
    out.push({ agent: d.agent, text: d.text });
  }
  return out;
}

const SheetMessage = memo(function SheetMessage({ m, live, canUndo }: { m: ChatMessage; live: boolean; canUndo: boolean }) {
  if (m.role === 'user')
    return (
      <div className="pm user">
        <div className="pm-bubble">{m.text}</div>
      </div>
    );
  const text = splitIdeas(textOf(m)).text;
  const steps = teamSteps(m);
  return (
    <div className="pm bot">
      <BotFace id="lead" size={30} />
      <div className="pm-body">
        {steps.length > 0 && (
          <div className="pm-steps">
            {steps.slice(-8).map((s, i) => (
              <span key={i} className="pm-step" style={{ ['--c' as string]: agentDef(s.agent).color }}>
                <b>{agentDef(s.agent).name}</b> {s.text}
              </span>
            ))}
          </div>
        )}
        {text.trim() ? <Markdown text={text} /> : live ? null : <p className="muted">Done.</p>}
        {live && (
          <div className="typing">
            <span />
            <span />
            <span />
          </div>
        )}
        {!live && canUndo && m.tx && (
          <button className="pm-undo" onClick={() => void undo(m.tx!)}>
            <Glyph name="undo" size={13} /> Undo this
          </button>
        )}
      </div>
    </div>
  );
});

/** Fast / Balanced / Careful: how long Claude thinks before it builds. */
function SpeedSwitch() {
  const raw = useSettings((s) => s.settings?.speed);
  const speed = normalizeSpeed(raw);
  const hint = SPEEDS.find((x) => x.id === speed)?.hint;
  if (!raw) return null;
  return (
    <div className="speed-row">
      <div className="speed-seg" role="radiogroup" aria-label="Build speed">
        {SPEEDS.map((x) => (
          <button key={x.id} role="radio" aria-checked={speed === x.id} className={speed === x.id ? 'on' : ''} onClick={() => void saveSettings({ speed: x.id })}>
            {x.id === 'fast' && '⚡ '}
            {x.label}
          </button>
        ))}
      </div>
      <small>{hint}</small>
    </div>
  );
}

function ChatSheet({ onClose }: { onClose: () => void }) {
  const messages = usePlayChat((s) => s.messages);
  const liveId = usePlayChat((s) => s.liveId);
  const undoable = usePlayChat((s) => s.undoable);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);
  return (
    <div className="sheet" role="dialog" aria-label="Team chat">
      <div className="sheet-grab" onClick={onClose} />
      <div className="sheet-head">
        <b>Team chat</b>
        <span className="grow" />
        {messages.length > 0 && (
          <button className="chip-btn" onClick={() => void newChat()}>
            <Glyph name="plus" size={13} /> New chat
          </button>
        )}
        <button className="icon-round" onClick={onClose} aria-label="Close chat">
          <Glyph name="close" size={16} />
        </button>
      </div>
      <SpeedSwitch />
      <div className="sheet-list" ref={list}>
        {messages.length === 0 && (
          <div className="sheet-empty">
            <div className="sheet-faces">
              {AGENTS.map((a) => (
                <BotFace key={a.id} id={a.id} size={40} />
              ))}
            </div>
            <p>Your team is ready. Tell them what to build and they’ll make it around you.</p>
          </div>
        )}
        {messages.map((m) => (
          <SheetMessage key={m.id} m={m} live={m.id === liveId} canUndo={!!m.tx && undoable.has(m.tx)} />
        ))}
      </div>
    </div>
  );
}

// ---- menu --------------------------------------------------------------------------------------

function Menu({ items, onClose }: { items: { icon: Parameters<typeof Glyph>[0]['name']; label: string; sub?: string; on: () => void; href?: string }[]; onClose: () => void }) {
  return (
    <>
      <div className="menu-scrim" onClick={onClose} />
      <div className="play-menu" role="menu">
        {items.map((it) =>
          it.href ? (
            <a key={it.label} className="play-menu-item" href={it.href} onClick={onClose} role="menuitem">
              <Glyph name={it.icon} size={18} />
              <span>
                {it.label}
                {it.sub && <small>{it.sub}</small>}
              </span>
            </a>
          ) : (
            <button
              key={it.label}
              className="play-menu-item"
              role="menuitem"
              onClick={() => {
                onClose();
                it.on();
              }}
            >
              <Glyph name={it.icon} size={18} />
              <span>
                {it.label}
                {it.sub && <small>{it.sub}</small>}
              </span>
            </button>
          ),
        )}
      </div>
    </>
  );
}

// ---- toasts ------------------------------------------------------------------------------------

/** What the team is doing right now: phase, time, steps. Always visible while Claude works. */
function BuildBar({ onOpen, prompt }: { onOpen: () => void; prompt?: string }) {
  const p = useBuildProgress();
  const on = isBuilding(p.phase);
  useElapsed(p.startedAt, on);
  if (!on) return null;
  const v = describeProgress(p);
  const a = agentDef(v.agent);
  return (
    <div className={`build-bar glass phase-${v.phase} ${v.slow ? 'slow' : ''}`} role="status" aria-live="polite" style={{ ['--c' as string]: a.color }}>
      <button className="bb-main" onClick={onOpen} aria-label="Open team chat">
        <BotFace id={v.agent} size={34} status={v.phase === 'building' ? 'working' : 'thinking'} />
        <span className="bb-text">
          <b>{v.title}</b>
          <small>{v.detail || (prompt ? `“${prompt}”` : '')}</small>
        </span>
        <span className="bb-time">{clock(v.elapsed)}</span>
      </button>
      {__ARTIFACT__ && v.slow && (
        <button className="bb-again" onClick={() => void pickUpAgain()} title="Stop waiting and pick up from where it is">
          Pick up again
        </button>
      )}
      <button className="bb-stop" onClick={stop} aria-label="Stop">
        <Glyph name="stop" size={14} />
      </button>
      <span className="bb-track">
        <span />
      </span>
    </div>
  );
}

/** The page slept and Claude's answer stopped coming: start a fresh pass from where the game is. */
async function pickUpAgain() {
  const id = usePlayChat.getState().projectId;
  if (id) (await import('../local/ai')).restartBuild(id);
}

/** A build that paused (the page slept, or Zest restarted on your computer). */
function PausedToast() {
  const projectId = usePlayChat((s) => s.projectId);
  const running = usePlayChat((s) => s.running);
  const job = useJobs((s) => (projectId ? s.jobs[projectId] : undefined));
  if (!job || job.state !== 'paused' || running) return null;
  return (
    <div className="toast paused" role="status">
      <span className="toast-check">❚❚</span>
      <span className="toast-text">
        <b>Build paused</b> {pauseWhy(job.why)}
        {job.steps ? ` ${job.steps} step${job.steps === 1 ? '' : 's'} done so far.` : ''}
      </span>
      <button className="toast-btn" onClick={() => void resumeBuild()}>
        Keep building
      </button>
    </div>
  );
}

function DoneToast({ onChat, onPlay }: { onChat: () => void; onPlay: () => void }) {
  const last = usePlayChat((s) => s.lastDone);
  const undoable = usePlayChat((s) => s.undoable);
  const running = usePlayChat((s) => s.running);
  const progress = useBuildProgress();
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (!last || !last.edits) return;
    setShown(last.id);
    const t = setTimeout(() => setShown(null), last.away ? 25000 : 16000);
    return () => clearTimeout(t);
  }, [last]);
  // Once the next build starts, the last one is old news.
  if (!last || running || shown !== last.id) return null;
  const can = !!last.tx && undoable.has(last.tx);
  const took = progress.phase === 'done' && progress.startedAt ? Math.round((progress.endedAt - progress.startedAt) / 1000) : 0;
  return (
    <div className="toast done" role="status">
      <span className="toast-check">✓</span>
      <span className="toast-text">
        <b>{last.away ? 'Finished while you were away' : `Done${took ? ` in ${clock(took)}` : '!'}`}</b> {last.edits} change{last.edits === 1 ? '' : 's'}
      </span>
      <button className="toast-btn play-now" onClick={onPlay}>
        <PlayMark size={15} /> Play it
      </button>
      <button className="toast-btn" onClick={onChat}>
        Chat
      </button>
      {can && (
        <button className="toast-btn" onClick={() => void undo(last.tx!)}>
          Undo
        </button>
      )}
    </div>
  );
}

// ---- prompt bar ----------------------------------------------------------------------------------

function PromptBar({ onSend, onFocus, onBlur, disabled }: { onSend: (text: string) => void; onFocus: () => void; onBlur: () => void; disabled: boolean }) {
  const running = usePlayChat((s) => s.running);
  const [text, setTextState] = useState(() => getDraft('play'));
  const setText = (v: string) => {
    setTextState(v);
    setDraft('play', v);
  };
  const sel = usePlaySel();
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(96, el.scrollHeight) + 'px';
  }, [text]);
  // A draft put back after a failed send.
  useEffect(() => {
    const on = (e: Event) => setText((e as CustomEvent<string>).detail);
    window.addEventListener('zest-play-draft', on);
    return () => window.removeEventListener('zest-play-draft', on);
  }, []);
  const go = () => {
    const t = text.trim();
    if (!t || disabled) return;
    onSend(t);
    setText('');
  };
  return (
    <div className="prompt-wrap">
      {sel.id && (
        <div className="sel-chip">
          <span className="sel-dot" />
          <span>
            Talking about <b>{sel.name}</b>
          </span>
          <button onClick={() => usePlaySel.setState({ id: null, name: '', cls: '' })} aria-label="Clear">
            <Glyph name="close" size={12} />
          </button>
        </div>
      )}
      <div className={`prompt-bar ${running ? 'running' : ''}`}>
        <textarea
          ref={ta}
          rows={1}
          value={text}
          enterKeyHint="send"
          placeholder={running ? 'Add your next idea…' : sel.id ? `What should we do with ${sel.name}?` : 'Tell your team what to build…'}
          onChange={(e) => setText(e.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              go();
            }
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
          }}
        />
        {running && !text.trim() ? (
          <button className="send-btn stop" onClick={stop} aria-label="Stop">
            <span className="stop-square" />
          </button>
        ) : (
          <button className="send-btn" onMouseDown={(e) => e.preventDefault()} onClick={go} disabled={!text.trim() || disabled} aria-label="Send">
            <Up />
          </button>
        )}
      </div>
    </div>
  );
}

// ---- the view ------------------------------------------------------------------------------------

export function PlayView({ projectId, auth, navigate }: { projectId: string; auth: AuthStatus; navigate: (to: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<PlayWorld | null>(null);
  const meta = useEditorUI((s) => s.meta);
  const conn = useEditorUI((s) => s.status);
  const saving = useEditorUI((s) => s.saving);
  const running = usePlayChat((s) => s.running);
  const ideas = usePlayChat((s) => s.ideas);
  const error = usePlayChat((s) => s.error);
  const limited = usePlayChat((s) => s.limited);
  const claude = usePlayChat((s) => s.status);
  const note = usePlayChat((s) => s.note);
  const messages = usePlayChat((s) => s.messages);
  const queue = usePlayChat((s) => s.queue);
  const settings = useSettings((s) => s.settings);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState(false);
  const [roblox, setRoblox] = useState(false);
  const [emotes, setEmotes] = useState(false);
  const [typing, setTyping] = useState(false);
  const [hint, setHint] = useState(true);
  const [game, setGame] = useState(false);
  const [errShown, setErrShown] = useState('');
  const phone = useMemo(isPhone, []);
  const name = auth.user?.displayName || auth.user?.username || 'Player';
  const ready = claudeReady(claude);
  // No computer, but the Claude app has Zest: messages are handed over to it.
  const inApp = buildsInApp(claude);
  const [handOff, setHandOff] = useState('');

  // Open the game and its chat.
  useEffect(() => {
    editor.connect(projectId);
    useEditorUI.getState().set({ tabs: [], activeTab: 'scene', selection: [], playing: false, meta: null });
    openChat(projectId);
    trackBuildProgress();
    watchUsage();
    return () => {
      editor.disconnect();
      closeChat();
    };
  }, [projectId]);

  useEffect(() => {
    document.title = meta ? `${meta.name} · Zest` : 'Zest';
  }, [meta?.name]);

  // The 3D world.
  useEffect(() => {
    const w = new PlayWorld(host.current!, { name });
    world.current = w;
    return () => {
      w.dispose();
      world.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The page never scrolls; the bottom dock rides on top of the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    document.documentElement.classList.add('play-lock');
    const on = () => {
      const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      root.current?.style.setProperty('--kb', `${Math.round(kb)}px`);
      if (window.scrollY) window.scrollTo(0, 0);
    };
    vv?.addEventListener('resize', on);
    vv?.addEventListener('scroll', on);
    on();
    return () => {
      document.documentElement.classList.remove('play-lock');
      vv?.removeEventListener('resize', on);
      vv?.removeEventListener('scroll', on);
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setHint(false), 9000);
    return () => clearTimeout(t);
  }, []);

  // While you play the game, the building world behind it holds still (and saves the battery).
  useEffect(() => {
    if (world.current) world.current.paused = game;
  }, [game]);
  // Fetch the game player quietly once the page has settled, so Play starts right away.
  useEffect(() => {
    if (!meta) return;
    const t = setTimeout(() => void loadGame().catch(() => undefined), 5000);
    return () => clearTimeout(t);
  }, [!!meta]);
  const play = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setMenu(false);
    setSheet(false);
    setEmotes(false);
    setHint(false);
    setGame(true);
  };

  const doSend = (text: string) => {
    if (inApp) return setHandOff(text);
    const w = world.current;
    const sel = usePlaySel.getState().id;
    void send(text, { capture: () => w?.capture({ maxWidth: 1024, quality: 0.8 }), where: w?.where(), selection: sel ? [sel] : [] }).then((ok) => {
      if (!ok) window.dispatchEvent(new CustomEvent('zest-play-draft', { detail: text }));
    });
    setHint(false);
  };

  // A prompt from the home screen: send it once the game and Claude are ready.
  const autoSent = useRef(false);
  useEffect(() => {
    if (autoSent.current || !meta || !claude || !settings) return;
    autoSent.current = true;
    // "Keep building" on the home screen.
    if (takeContinueOnOpen(projectId) && ready) {
      setTimeout(() => void resumeBuild(), 400);
      return;
    }
    const q = takeStartPrompt();
    if (!q) return;
    if (inApp) {
      setHandOff(q);
      return;
    }
    if (!ready) {
      setDraft('play', q);
      window.dispatchEvent(new CustomEvent('zest-play-draft', { detail: q }));
      return;
    }
    setTimeout(() => doSend(q), 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, claude, settings, ready, inApp]);

  useEffect(() => {
    if (error) setErrShown(error);
  }, [error]);

  const menuItems = [
    { icon: 'play' as const, label: 'Play your game', sub: 'Everything works: scripts, coins, shops', on: play },
    { icon: 'upload' as const, label: 'Put it on Roblox', sub: 'Download the place file or publish', on: () => setRoblox(true) },
    { icon: 'download' as const, label: 'Download game', sub: '.rbxlx for Roblox Studio', on: () => void downloadPlace() },
    { icon: 'shape' as const, label: 'Export for Blender', sub: '.glb of every part, to model and animate', on: () => void downloadGlb(world.current?.view) },
    { icon: 'image' as const, label: 'Make a thumbnail', sub: 'Titles and stickers over a shot', on: () => navigate(`/studio/${projectId}/thumbnails`) },
    { icon: 'edit' as const, label: 'Open in Studio', sub: 'Edit parts and scripts by hand', on: () => navigate(`/studio/${projectId}`) },
    { icon: 'chat' as const, label: 'Team chat', on: () => setSheet(true) },
    { icon: 'plus' as const, label: 'New chat', sub: 'The team forgets this talk; the game stays', on: () => void newChat() },
    { icon: 'focus' as const, label: 'Respawn', sub: 'Back to the spawn point', on: () => world.current?.respawn() },
    { icon: 'user' as const, label: 'Your avatar', sub: 'Your look, Roblox account and name tag', on: () => navigate('/avatar') },
    { icon: 'settings' as const, label: 'Settings', sub: 'Model, skills and more', on: () => navigate('/settings') },
    { icon: 'home' as const, label: 'All games', on: () => navigate('/') },
  ];

  const showControls = phone && !typing && !sheet && !game;
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');

  return (
    <div className={`play ${phone ? 'phone' : 'desk'} ${typing ? 'typing' : ''}`} ref={root}>
      <div className="play-world" ref={host} />
      <div className="play-gui">
        <GuiOverlay />
      </div>

      {/* top */}
      <div className="play-top">
        <button className="icon-round glass" onClick={() => navigate('/')} aria-label="All games">
          <Back />
        </button>
        <div className="play-title glass">
          <b>{meta?.name ?? 'Loading…'}</b>
          <small className={conn === 'online' ? '' : 'warn'}>{conn === 'offline' ? 'Offline · retrying' : conn === 'connecting' ? 'Joining…' : saving ? 'Saving…' : 'Saved'}</small>
        </div>
        <span className="grow" />
        <button className="pill-btn play-btn" onClick={play} disabled={!meta} aria-label="Play your game">
          <PlayMark size={16} /> Play
        </button>
        {!phone && (
          <button className="pill-btn glass" onClick={() => navigate(`/studio/${projectId}`)}>
            <Glyph name="edit" size={15} /> Studio
          </button>
        )}
        <button className={`icon-round glass ${emotes ? 'on' : ''}`} onClick={() => setEmotes(!emotes)} aria-label="Emotes" aria-expanded={emotes}>
          <Smile />
        </button>
        {!phone && (
          <button className="pill-btn glass accent" onClick={() => setRoblox(true)}>
            <Glyph name="upload" size={15} /> Put on Roblox
          </button>
        )}
        <button className="icon-round glass" onClick={() => setMenu(!menu)} aria-label="More">
          <Dots />
        </button>
      </div>

      {/* left: usage + team */}
      <div className="play-left">
        <UsageCard />
        <Roster you={name} onYou={() => navigate('/avatar')} />
      </div>

      {conn === 'connecting' && (
        <div className="play-loading">
          <div className="spinner" />
          <span>Joining your game…</span>
        </div>
      )}

      {/* bottom dock */}
      <div className="play-dock">
        {showControls && (
          <div className="play-controls">
            <Joystick />
            <JumpButton />
          </div>
        )}
        {hint && !typing && (
          <div className="play-hint glass">{phone ? 'Left thumb walks · drag to look · tap anything to point at it' : 'WASD walk · Space jump · drag to look · click anything to point at it'}</div>
        )}
        <DoneToast onChat={() => setSheet(true)} onPlay={play} />
        {errShown && (
          <div className="toast err" role="alert">
            <span className="toast-text">{limited ? 'You’ve hit your Claude usage limit. It resets soon; check the usage card.' : errShown}</span>
            <button className="toast-btn" onClick={() => setErrShown('')}>
              OK
            </button>
          </div>
        )}
        {note && running && (
          <div className="toast warn" role="status">
            <span className="toast-text">{note}</span>
          </div>
        )}
        {!ready && !inApp && claude && !(note && running) && (
          <div className="toast warn">
            <span className="toast-text">{__ARTIFACT__ ? 'Claude isn’t available in this view. Open it on claude.ai while signed in.' : claude.message || 'Connect Claude Code to start building.'}</span>
            {!__ARTIFACT__ && (
              <a className="toast-btn" href={isSite() ? '/connect' : '/settings/claude'}>
                {isSite() ? 'Connect' : 'Set up'}
              </a>
            )}
          </div>
        )}
        <PausedToast />
        {queue.map((q, i) => (
          <div key={q.id} className="queued glass">
            <span>
              {i === 0 ? 'Next' : 'Then'}: <b>{q.prompt}</b>
            </span>
            <button onClick={() => unqueue(q.id)} aria-label="Don’t send">
              <Glyph name="close" size={12} />
            </button>
          </div>
        ))}
        {!typing && !running && ideas.length > 0 && (
          <div className="ideas" role="list">
            {ideas.map((i) => (
              <button key={i} className="idea" onClick={() => doSend(i)} role="listitem">
                <Glyph name="sparkle" size={13} /> {i}
              </button>
            ))}
          </div>
        )}
        {running && !typing && <BuildBar onOpen={() => setSheet(true)} prompt={lastUser?.text} />}
        <div className="dock-row">
          <button className="icon-round chat-btn" onClick={() => setSheet(true)} aria-label="Team chat">
            <Glyph name="chat" size={18} />
            {messages.length > 0 && <span className="badge">{Math.ceil(messages.length / 2)}</span>}
          </button>
          <PromptBar onSend={doSend} onFocus={() => setTyping(true)} onBlur={() => setTimeout(() => setTyping(false), 80)} disabled={!meta || !(ready || inApp)} />
        </div>
      </div>

      {game && (
        <Suspense
          fallback={
            <div className="play-loading game">
              <div className="spinner" />
              <span>Starting your game…</span>
            </div>
          }
        >
          <GameView
            projectId={projectId}
            name={name}
            building={running}
            onStop={() => setGame(false)}
            onFix={(text) => {
              setGame(false);
              doSend(text);
            }}
          />
        </Suspense>
      )}
      {sheet && <ChatSheet onClose={() => setSheet(false)} />}
      {menu && <Menu items={menuItems} onClose={() => setMenu(false)} />}
      {emotes && <EmoteTray onPick={(c) => world.current?.player.avatar.emote(c)} onClose={() => setEmotes(false)} />}
      {roblox && <RobloxDialog onClose={() => setRoblox(false)} />}
      {handOff && meta && (
        <HandOff
          prompt={handOff}
          game={{ id: projectId, name: meta.name }}
          onClose={() => {
            // Closed without sending? The words are still in the box.
            window.dispatchEvent(new CustomEvent('zest-play-draft', { detail: handOff }));
            setHandOff('');
          }}
        />
      )}
    </div>
  );
}

export default PlayView;

import { useEffect, useRef, useState } from 'react';
import type { ProjectMeta } from '@shared/types';
import { api, timeAgo, type AuthStatus, type ClaudeStatus } from '../api';
import { AppHeader } from '../components/AppHeader';
import { ConnectHint } from '../components/ConnectHint';
import { buildsInApp, isSite, ownLogin } from '../lib/site';
import { ConnectorDialog } from '../components/Modal';
import { askConfirm, askText } from '../components/Dialogs';
import { fileBase, saveTextFile } from '../lib/files';
import { storageKind, store } from '../local/store';
import { getDraft, setDraft } from '../route';
import { Glyph } from '../studio/icons';
import { YouPic } from '../components/YouPic';
import { ls } from '../lib/ls';
import { loadAvatar, useAvatar } from '../lib/avatar';
import { tagName } from '@shared/avatar';
import { BotFace } from '../play/BotFace';
import { AGENTS } from '@shared/agents';
import { exportPlace } from '@shared/rbxlx';
import { jobsToShow, type BuildJob } from '@shared/jobs';
import { dismissJob, pauseWhy, refreshJobs, setContinueOnOpen, useJobs } from '../lib/jobs';

const TEMPLATE_ART: Record<string, string> = {
  baseplate: 'linear-gradient(160deg,#3c6e47 0%,#2b4f34 60%,#1d3524 100%)',
  obby: 'linear-gradient(160deg,#ff5f6d 0%,#ffc371 100%)',
  simulator: 'linear-gradient(160deg,#5b8cff 0%,#9b6bff 100%)',
  empty: 'linear-gradient(160deg,#3a3f4b 0%,#23262d 100%)',
};

/** Game ideas for the home screen (tap one to fill the box, or let us pick). */
const IDEAS = [
  'A lava obby with 12 stages, checkpoints and a timer',
  'A pet simulator with coins, eggs and a shop',
  'A spooky haunted house with jump scares',
  'A pizza shop tycoon with upgrades',
  'A racing track with boost pads and a lap timer',
  'Floating sky islands with waterfalls and bridges',
  'A sword fighting arena with a leaderboard',
  'A cozy town with a café, a park and a fountain',
  'A rooftop parkour city at night with neon lights',
  'A tower defense map with a winding path',
  'An underwater base with glowing coral',
  'A candy land obby with bouncy pads',
];

export function Dashboard({ auth, path, navigate }: { auth: AuthStatus; path: string; navigate: (to: string) => void }) {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string; desc: string }[]>([]);
  const [claude, setClaude] = useState<ClaudeStatus | null>(null);
  const avatar = useAvatar((s) => s.prefs);
  const avatarLoaded = useAvatar((s) => s.loaded);
  const avatarBusy = useAvatar((s) => !!s.busy);
  /** Signed in with Roblox: the avatar should have come along by itself. */
  const fromRoblox = isSite() && !ownLogin();
  const [linkHidden, setLinkHidden] = useState(() => ls.get('zest.linkHidden') === '1');
  useEffect(() => void loadAvatar(), []);
  const [prompt, setPromptState] = useState(() => getDraft('dash'));
  const setPrompt = (v: string) => {
    setPromptState(v);
    setDraft('dash', v);
  };
  const [storage, setStorage] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [connector, setConnector] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api.projects().then(setProjects).catch((e) => setError(e.message));

  useEffect(() => {
    document.title = 'Zest Studio';
    void load();
    void api.templates().then(setTemplates);
    const look = () => api.claudeStatus().then(setClaude).catch(() => setClaude({ installed: false }));
    void look();
    // On the website your computer can come and go while this page is open.
    const again = isSite() ? setInterval(() => document.visibilityState === 'visible' && void look(), 8000) : undefined;
    if (__ARTIFACT__) void storageKind().then(setStorage);
    const t = setTimeout(() => setSlow(true), 10000);
    return () => {
      clearTimeout(t);
      clearInterval(again);
    };
  }, []);

  const create = async (template: string, name?: string, initialPrompt?: string) => {
    setBusy(template);
    setError('');
    try {
      const t = templates.find((x) => x.id === template);
      const meta = await api.createProject(name || (t ? `My ${t.name}` : 'My Game'), template);
      if (initialPrompt) setPrompt('');
      navigate(`/play/${meta.id}${initialPrompt ? `?prompt=${encodeURIComponent(initialPrompt)}` : ''}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
    }
  };

  const importFile = async (file: File) => {
    if (/\.rbxl$|\.rbxm$/i.test(file.name)) {
      setError('That is a binary Roblox file. In Roblox Studio use File → Save to File As… and pick the .rbxlx (XML) format, then import that.');
      return;
    }
    setBusy('import');
    setError('');
    try {
      const xml = await file.text();
      const out = await api.importProject(file.name.replace(/\.rbx[lm]x$/i, ''), xml);
      if (out.warnings.length) console.info('Import notes:', out.warnings);
      navigate(`/play/${out.meta.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
    }
  };

  const inApp = buildsInApp(claude);
  const claudeReady = claude?.installed && claude.loggedIn !== false;
  const shown = (projects ?? []).filter((p) => !query || p.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div
      className="dash"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void importFile(f);
      }}
    >
      <AppHeader path={path} navigate={navigate}>
        <span
          className={`pill ${claudeReady || inApp ? 'ok' : 'bad'} ${isSite() ? 'link' : ''}`}
          title={claude?.message}
          role={isSite() ? 'link' : undefined}
          tabIndex={isSite() ? 0 : undefined}
          onClick={isSite() ? () => navigate('/connect') : undefined}
          onKeyDown={isSite() ? (e) => e.key === 'Enter' && navigate('/connect') : undefined}
        >
          <span className="dot" />
          {claude === null
            ? 'Checking Claude…'
            : claudeReady
              ? __ARTIFACT__
                ? 'Claude · your claude.ai plan'
                : isSite()
                  ? `Claude · ${claude.device}`
                  : `Claude connected${claude.version ? ` · ${claude.version.split(' ')[0]}` : ''}`
              : inApp
                ? 'Claude app'
              : isSite() && claude.connect === 'none'
                ? 'Connect Claude'
                : isSite() && claude.connect === 'offline'
                  ? `${claude.device} is offline`
                  : 'Claude not connected'}
        </span>
        {!__ARTIFACT__ && !isSite() && (
          <button className="top-btn" onClick={() => setConnector(true)}>
            <Glyph name="link" size={15} /> Connector
          </button>
        )}
        <div className="user-chip">
          <button className="user-me" onClick={() => navigate('/avatar')} title="Your avatar">
            <YouPic size={28} fallback={auth.user?.displayName ?? ''} />
            <span>{tagName(avatar, auth.user?.displayName ?? 'You')}</span>
          </button>
          {!__ARTIFACT__ && <button
            className="icon-btn"
            title="Sign out"
            onClick={async () => {
              await api.logout();
              location.href = '/login';
            }}
          >
            <Glyph name="logout" size={15} />
          </button>}
        </div>
      </AppHeader>

      <main className="dash-main">
        {/* First thing you see when you come back. */}
        <YourBuilds navigate={navigate} ready={!!claudeReady} />

        <section className="hero">
          <div className="hero-team" aria-hidden="true">
            {AGENTS.map((a, i) => (
              <span key={a.id} className="hero-bot" style={{ animationDelay: `${i * 0.18}s` }}>
                <BotFace id={a.id} size={38} />
              </span>
            ))}
          </div>
          <h1>
            What should we build{auth.user?.displayName && !auth.user.local ? `, ${auth.user.displayName}` : ''}?
          </h1>
          <p className="hero-sub">Describe a game. Your AI team builds it around you while you run around in it.</p>
          <form
            className="hero-prompt"
            onSubmit={(e) => {
              e.preventDefault();
              if (prompt.trim()) void create('baseplate', nameFromPrompt(prompt), prompt.trim());
            }}
          >
            <textarea
              value={prompt}
              rows={2}
              enterKeyHint="go"
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="e.g. a lava obby with 15 stages and a timer"
              aria-label="Describe your game"
            />
            <button className="btn primary build-btn" disabled={!prompt.trim() || !!busy}>
              {busy === 'baseplate' && prompt ? (
                'Creating…'
              ) : (
                <>
                  Build &amp; play <Glyph name="play" size={15} />
                </>
              )}
            </button>
          </form>
          <div className="hero-ideas">
            <button
              type="button"
              className="hero-idea surprise"
              disabled={!!busy}
              onClick={() => {
                const idea = IDEAS[Math.floor(Math.random() * IDEAS.length)];
                setPrompt(idea);
                void create('baseplate', nameFromPrompt(idea), idea);
              }}
            >
              <Glyph name="wand" size={14} /> Surprise me
            </button>
            {IDEAS.slice(0, 6).map((idea) => (
              <button type="button" key={idea} className="hero-idea" onClick={() => setPrompt(idea)}>
                {idea}
              </button>
            ))}
          </div>
          {inApp ? null : !claudeReady && claude && isSite() ? (
            <ConnectHint message={claude.connect === 'none' ? undefined : claude.message} navigate={navigate} />
          ) : !claudeReady && claude && (
            <div className="notice warn">
              {__ARTIFACT__ ? (
                <>Claude can’t be reached from this view. Open this page on claude.ai while signed in to build with Claude. You can still build by hand.</>
              ) : (
                <>
                  Claude Code isn’t connected yet. Run <code>claude auth login</code> in a terminal on this computer (it uses your Claude Pro/Max plan, no API key). You can
                  still build by hand.
                </>
              )}
            </div>
          )}
          {error && <div className="notice err">{error}</div>}
        </section>

        {avatarLoaded && !avatar.roblox && !linkHidden && !(isSite() && avatarBusy) && (
          <section className="link-card">
            <YouPic size={46} fallback={auth.user?.displayName ?? ''} />
            <div className="link-card-text">
              <b>{fromRoblox ? 'Your Roblox avatar didn’t load' : 'Play as your Roblox avatar'}</b>
              <span className="muted">{fromRoblox ? 'You can try again, or pick your own look, on the Avatar page.' : __ARTIFACT__ ? 'Your Roblox name over your head, and Claude can match your avatar from a screenshot.' : 'Type your Roblox username and your avatar walks around in your games. No password needed.'}</span>
            </div>
            <button className="btn primary" onClick={() => navigate('/avatar')}>
              {fromRoblox ? 'Avatar' : __ARTIFACT__ ? 'Link account' : 'Get my avatar'}
            </button>
            <button
              className="icon-btn"
              aria-label="Not now"
              title="Not now"
              onClick={() => {
                ls.set('zest.linkHidden', '1');
                setLinkHidden(true);
              }}
            >
              <Glyph name="close" size={14} />
            </button>
          </section>
        )}

        <section>
          <div className="sec-head">
            <h2>Your games</h2>
            <span className="grow" />
            {(projects?.length ?? 0) > 4 && <input className="search" placeholder="Search games" value={query} onChange={(e) => setQuery(e.target.value)} />}
          </div>
          {__ARTIFACT__ && storage && (
            <p className="storage-note">
              {storage === 'account' ? (
                <>
                  Saved to <b>your claude.ai account</b>, visible only to you. Download a game to open it in Roblox Studio.
                </>
              ) : storage === 'browser' ? (
                <>
                  Saved <b>in this browser only</b> (sign in on claude.ai to keep games in your account). Download games you want to keep.
                </>
              ) : (
                <>
                  <b>Not saved</b>: this view can’t store anything, so games last until you close the page. Download your work.
                </>
              )}
            </p>
          )}
          {projects === null ? (
            <div className="muted">{slow ? 'Still connecting to your saved games…' : 'Loading…'}</div>
          ) : !projects.length ? (
            <div className="empty-state">No games yet. Describe one above and your team gets building.</div>
          ) : (
            <div className="projects">
              {shown.map((p) => (
                <ProjectCard
                  key={p.id}
                  p={p}
                  onOpen={() => navigate(`/play/${p.id}`)}
                  onStudio={() => navigate(`/studio/${p.id}`)}
                  onThumbs={() => navigate(`/studio/${p.id}/thumbnails`)}
                  onChanged={load}
                />
              ))}
            </div>
          )}
        </section>
        <section>
          <h2>Or start from a template</h2>
          <div className="templates">
            {templates.map((t) => (
              <button key={t.id} className="tpl" onClick={() => create(t.id)} disabled={!!busy}>
                <div className="tpl-art" style={{ background: TEMPLATE_ART[t.id] ?? TEMPLATE_ART.empty }}>
                  <TemplateArt id={t.id} />
                </div>
                <div className="tpl-info">
                  <b>{busy === t.id ? 'Creating…' : t.name}</b>
                  <span>{t.desc}</span>
                </div>
              </button>
            ))}
            <button className="tpl import" onClick={() => fileRef.current?.click()} disabled={!!busy}>
              <div className="tpl-art">
                <Glyph name="upload" size={34} />
              </div>
              <div className="tpl-info">
                <b>{busy === 'import' ? 'Importing…' : 'Import .rbxlx'}</b>
                <span>Open a place saved from Roblox Studio (or drop it here)</span>
              </div>
            </button>
            <input ref={fileRef} type="file" accept=".rbxlx,.rbxl,.xml" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          </div>
        </section>

      </main>
      {connector && <ConnectorDialog onClose={() => setConnector(false)} />}
    </div>
  );
}

// ---- your builds: what is building, what paused, what finished while you were away -------------

function YourBuilds({ navigate, ready }: { navigate: (to: string) => void; ready: boolean }) {
  const jobs = useJobs((s) => s.jobs);
  const seen = useJobs((s) => s.seen);
  const list = jobsToShow(jobs, seen);
  const anyRunning = list.some((j) => j.state === 'running');
  const [, tick] = useState(0);

  useEffect(() => {
    void refreshJobs();
    const back = () => document.visibilityState === 'visible' && void refreshJobs();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  // While something builds: the clock ticks, and (self-hosted) the record is checked for news.
  useEffect(() => {
    if (!anyRunning) return;
    let n = 0;
    const t = setInterval(() => {
      tick((x) => x + 1);
      if (!__ARTIFACT__ && ++n % 4 === 0 && document.visibilityState === 'visible') void refreshJobs();
    }, 1000);
    return () => clearInterval(t);
  }, [anyRunning]);

  if (!list.length) return null;
  return (
    <section className="builds">
      <div className="sec-head">
        <h2>Your builds</h2>
        <span className="grow" />
        <span className="muted small">{__ARTIFACT__ ? 'Claude builds while this page is open, and picks up where it stopped when you’re back.' : 'Builds carry on while you’re away. Lock your phone; it’ll be here.'}</span>
      </div>
      <div className="build-list">
        {list.map((j) => (
          <BuildRow key={j.projectId} j={j} ready={ready} navigate={navigate} />
        ))}
      </div>
    </section>
  );
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function BuildRow({ j, ready, navigate }: { j: BuildJob; ready: boolean; navigate: (to: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const steps = j.steps ? `${j.steps} step${j.steps === 1 ? '' : 's'}` : '';
  const open = () => navigate(`/play/${j.projectId}`);
  const keepBuilding = async () => {
    setBusy(true);
    setErr('');
    if (__ARTIFACT__) {
      // Claude builds in the page, so the game opens and the build carries on there.
      setContinueOnOpen(j.projectId);
      open();
      return;
    }
    try {
      await api.askAI(j.projectId, { prompt: '', resume: true });
      await refreshJobs();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className={`build-row ${j.state}`}>
      <span className="build-icon" aria-hidden="true">
        {j.state === 'running' ? <span className="spinner small" /> : j.state === 'paused' ? '❚❚' : j.state === 'done' ? '✓' : '!'}
      </span>
      <button className="build-text" onClick={open}>
        <b>{j.name}</b>
        <span className="build-status">
          {j.state === 'running'
            ? `Building · ${[steps, mmss(Date.now() - j.startedAt)].filter(Boolean).join(' · ')}`
            : j.state === 'paused'
              ? `Paused ${pauseWhy(j.why)}${steps ? ` ${steps} done.` : ''}`
              : j.state === 'done'
                ? `Finished ${timeAgo(j.endedAt ?? j.updatedAt)}${steps ? ` · ${steps}` : ''}${j.endedAt ? ` · took ${mmss(j.endedAt - j.startedAt)}` : ''}`
                : 'Something went wrong'}
        </span>
        <span className="build-prompt">{j.state === 'done' || j.state === 'failed' ? j.summary || `“${j.prompt}”` : `“${j.prompt}”`}</span>
        {err && <span className="build-err">{err}</span>}
      </button>
      <div className="build-actions">
        {j.state === 'paused' ? (
          <button className="btn primary" disabled={busy || !ready} onClick={() => void keepBuilding()}>
            {busy ? 'Starting…' : 'Keep building'}
          </button>
        ) : (
          <button className={`btn ${j.state === 'done' ? 'primary' : ''}`} onClick={open}>
            {j.state === 'running' ? 'Watch' : j.state === 'done' ? 'Play' : 'Open'}
          </button>
        )}
        {j.state !== 'running' && (
          <button className="icon-btn" aria-label={j.state === 'paused' ? 'Don’t finish this build' : 'Dismiss'} title={j.state === 'paused' ? 'Don’t finish this build' : 'Dismiss'} onClick={() => void dismissJob(j.projectId)}>
            <Glyph name="close" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/** "build me a lava obby with 15 stages" -> "Lava Obby" */
function nameFromPrompt(text: string): string {
  const words = text
    .split(/[,.;:!?\n]/)[0]
    .replace(/[^\p{L}\p{N}\s'’-]/gu, ' ')
    .replace(/^\s*(please\s+)?(can you\s+)?(build|make|create|design|generate)\s+(me\s+)?/i, '')
    .replace(/^\s*(an?|the|my)\s+/i, '')
    // The name ends where the description starts: "Lava obby | with 12 stages".
    .replace(/^(\s*\S+\s+\S+.*?)\s+(with|where|that|which|and|in|on|at|for|using|to)\s.*$/i, '$1')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return name.slice(0, 40) || 'My Game';
}

function ProjectCard({ p, onOpen, onStudio, onThumbs, onChanged }: { p: ProjectMeta; onOpen: () => void; onStudio: () => void; onThumbs: () => void; onChanged: () => void }) {
  const [menu, setMenu] = useState(false);
  const job = useJobs((s) => s.jobs[p.id]);
  const isNew = useJobs((s) => !!job && job.state === 'done' && (job.endedAt ?? job.updatedAt) > (s.seen[p.id] ?? 0));
  const [thumbOk, setThumbOk] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const h = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [menu]);

  return (
    <div className={`proj ${menu ? 'menu-open' : ''}`} onClick={onOpen}>
      <div className="proj-thumb">
        {thumbOk && (!__ARTIFACT__ || p.thumb) ? (
          <img src={__ARTIFACT__ ? p.thumb : `/api/projects/${p.id}/thumbnail?v=${p.updatedAt}`} alt="" loading="lazy" onError={() => setThumbOk(false)} />
        ) : (
          <div className="proj-ph" style={{ background: TEMPLATE_ART[p.template ?? ''] ?? TEMPLATE_ART.empty }} />
        )}
        <span className="proj-play" aria-hidden="true">
          <Glyph name="play" size={16} />
        </span>
        {job?.state === 'running' ? (
          <span className="proj-badge building">Building…</span>
        ) : job?.state === 'paused' ? (
          <span className="proj-badge paused">Paused</span>
        ) : isNew ? (
          <span className="proj-badge fresh">New ✓</span>
        ) : null}
      </div>
      <div className="proj-info">
        <div className="proj-name">{p.name}</div>
        <div className="proj-sub">
          {timeAgo(p.updatedAt)}
          <span className="proj-counts">
            {' '}
            · {p.instanceCount ?? 0} objects · {p.scriptCount ?? 0} {p.scriptCount === 1 ? 'script' : 'scripts'}
          </span>
        </div>
      </div>
      <div className="proj-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label={`More for ${p.name}`}>
          ⋯
        </button>
        {menu && (
          <div className="dropdown right">
            <button onClick={onOpen}>Play &amp; build</button>
            <button onClick={onStudio}>Open in Studio</button>
            <button onClick={onThumbs}>Thumbnail &amp; icon</button>
            <button
              onClick={async () => {
                setMenu(false);
                const name = await askText('Rename game', p.name, 'Rename');
                if (name?.trim()) {
                  await api.renameProject(p.id, name.trim());
                  onChanged();
                }
              }}
            >
              Rename
            </button>
            <button
              onClick={async () => {
                setMenu(false);
                await api.duplicateProject(p.id);
                onChanged();
              }}
            >
              Duplicate
            </button>
            {__ARTIFACT__ ? (
              <button
                onClick={async () => {
                  setMenu(false);
                  const full = await store.load(p.id);
                  if (full) await saveTextFile(`${fileBase(p.name)}.rbxlx`, exportPlace(full.doc));
                }}
              >
                Download .rbxlx
              </button>
            ) : (
              <a href={`/api/projects/${p.id}/export.rbxlx`} onClick={() => setMenu(false)}>
                Download .rbxlx
              </a>
            )}
            <button
              className="danger"
              onClick={async () => {
                setMenu(false);
                if (!(await askConfirm(`Delete “${p.name}”? This can’t be undone.`, { title: 'Delete game', ok: 'Delete', danger: true }))) return;
                await api.deleteProject(p.id);
                // Its thumbnail designs go with it.
                void api.kvDel(`t-${p.id}`).catch(() => undefined);
                void api.kvDel(`tp-${p.id}`).catch(() => undefined);
                onChanged();
              }}
            >
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function TemplateArt({ id }: { id: string }) {
  if (id === 'obby')
    return (
      <svg viewBox="0 0 120 70" className="tpl-svg">
        <rect x="8" y="50" width="22" height="6" rx="1" fill="#fff" opacity=".9" />
        <rect x="38" y="40" width="16" height="5" rx="1" fill="#fff" opacity=".85" />
        <rect x="62" y="30" width="16" height="5" rx="1" fill="#ff2d2d" />
        <rect x="86" y="20" width="24" height="6" rx="1" fill="#ffe14d" />
      </svg>
    );
  if (id === 'simulator')
    return (
      <svg viewBox="0 0 120 70" className="tpl-svg">
        {[20, 45, 70, 95].map((x, i) => (
          <circle key={x} cx={x} cy={38 + (i % 2) * 6} r="8" fill="#ffd23f" stroke="#e0a800" strokeWidth="2" />
        ))}
        <rect x="35" y="8" width="50" height="12" rx="6" fill="#fff" opacity=".9" />
      </svg>
    );
  if (id === 'baseplate')
    return (
      <svg viewBox="0 0 120 70" className="tpl-svg">
        <path d="M10 50 60 30l50 20-50 16Z" fill="#5fa86a" />
        <path d="M60 30v-8" stroke="#fff" strokeWidth="2" />
        <rect x="52" y="34" width="16" height="6" rx="1" fill="#cfd6dd" />
      </svg>
    );
  return (
    <svg viewBox="0 0 120 70" className="tpl-svg">
      <rect x="40" y="20" width="40" height="30" rx="4" fill="none" stroke="#fff" strokeOpacity=".5" strokeDasharray="4 4" />
    </svg>
  );
}

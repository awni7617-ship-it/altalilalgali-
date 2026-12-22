// Settings: how Claude builds (model, effort, snapshot), the skills library Claude follows
// (switch guides on and off, pin them, write or import your own SKILL.md), and backups.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BUILTIN_SKILLS,
  cleanSkill,
  DEFAULT_SKILL_PREFS,
  parseSkillMarkdown,
  pickSkills,
  SKILL_CATS,
  SKILL_LIMITS,
  skillLibrary,
  skillToMarkdown,
  slugify,
  type Skill,
  type SkillCat,
  type SkillPrefs,
} from '@shared/skills';
import { normalizeSpeed, SPEEDS } from '@shared/livebuild';
import { exportPlace } from '@shared/rbxlx';
import { api, type AccountInfo, type AuthStatus, type PeopleInfo, type Person } from '../api';
import { AppHeader } from '../components/AppHeader';
import { askConfirm } from '../components/Dialogs';
import { Markdown } from '../components/Markdown';
import { Modal } from '../components/Modal';
import { fileBase, saveFile } from '../lib/files';
import { loadSettings, saveSettings, useSettings } from '../lib/settings';
import { CopyLine } from '../components/CopyLine';
import { PasswordInput } from '../components/AccountForm';
import { isPrivate, isSite, ownLogin } from '../lib/site';
import { storageKind, store } from '../local/store';
import { Glyph, type GlyphName } from '../studio/icons';

type Tab = 'skills' | 'claude' | 'storage' | 'people' | 'account' | 'about';
const TABS: { id: Tab; label: string; icon: GlyphName; desc: string }[] = [
  { id: 'skills', label: 'Skills', icon: 'book', desc: 'Expert guides Claude follows' },
  { id: 'claude', label: 'Claude', icon: 'sparkle', desc: 'Model, effort and snapshots' },
  { id: 'storage', label: 'Storage & backup', icon: 'download', desc: 'Where games live, downloads' },
  { id: 'about', label: 'About', icon: 'light', desc: 'How Zest Studio works' },
];

const PEOPLE_TAB: (typeof TABS)[number] = { id: 'people', label: 'People', icon: 'users', desc: 'Who can use this Zest' };
const ACCOUNT_TAB: (typeof TABS)[number] = { id: 'account', label: 'Account', icon: 'user', desc: 'Sign out, delete your account' };

const CAT_ICON: Record<SkillCat, string> = {
  models: '🧱',
  animation: '🎞️',
  vfx: '✨',
  ui: '🖼️',
  gameplay: '🎮',
  code: '📜',
  publish: '🚀',
  custom: '⭐',
};

export function SettingsPage({ auth, path, navigate }: { auth: AuthStatus; path: string; navigate: (to: string) => void }) {
  const tab = (/^\/settings\/(\w+)/.exec(path)?.[1] as Tab | undefined) ?? 'skills';
  const settings = useSettings((s) => s.settings);
  const error = useSettings((s) => s.error);
  const saving = useSettings((s) => s.saving);

  // On a phone the tabs are a strip that scrolls: keep the open one in view.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    // (Newer browsers return a promise here: it must not become the effect's cleanup.)
    void nav.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab]);

  useEffect(() => {
    document.title = 'Settings · Zest Studio';
    void loadSettings(true).catch(() => undefined);
  }, []);

  return (
    <div className="dash">
      <AppHeader path={path} navigate={navigate}>
        <span className={`save-state ${saving ? 'saving' : ''}`}>{saving ? 'Saving…' : settings ? 'All changes saved' : ''}</span>
        {!__ARTIFACT__ && auth.user && <span className="muted small">{auth.user.displayName}</span>}
      </AppHeader>
      <div className="settings">
        <nav className="settings-nav" ref={nav}>
          {(isSite() ? [...TABS.slice(0, 3), ...(isPrivate() ? [PEOPLE_TAB] : []), ACCOUNT_TAB, ...TABS.slice(3)] : TABS).map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => navigate(t.id === 'skills' ? '/settings' : `/settings/${t.id}`)}>
              <Glyph name={t.icon} size={17} />
              <span>
                <b>{t.label}</b>
                <small>{t.desc}</small>
              </span>
            </button>
          ))}
        </nav>
        <main className="settings-body">
          {error && <div className="notice err">{error}</div>}
          {!settings ? (
            <div className="muted pad">Loading settings…</div>
          ) : tab === 'claude' ? (
            <ClaudeSection />
          ) : tab === 'storage' ? (
            <StorageSection />
          ) : tab === 'people' && isPrivate() ? (
            <PeopleSection />
          ) : tab === 'account' && isSite() ? (
            <AccountSection />
          ) : tab === 'about' ? (
            <AboutSection />
          ) : (
            <SkillsSection prefs={settings.skills} />
          )}
        </main>
      </div>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} title={label} onClick={(e) => (e.stopPropagation(), onChange(!on))}>
      <span />
    </button>
  );
}

// ---- skills ---------------------------------------------------------------------------------

const saveSkills = (prefs: SkillPrefs) => saveSettings({ skills: prefs });

function SkillsSection({ prefs }: { prefs: SkillPrefs }) {
  const [cat, setCat] = useState<SkillCat | 'all'>('all');
  const [q, setQ] = useState('');
  const [viewing, setViewing] = useState<Skill | null>(null);
  const [editing, setEditing] = useState<Skill | 'new' | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const all = skillLibrary(prefs);
  const off = new Set(prefs.disabled);
  const needle = q.trim().toLowerCase();
  const shown = all.filter(
    (s) => (cat === 'all' || s.cat === cat) && (!needle || `${s.name} ${s.summary} ${s.keywords.join(' ')} ${s.id}`.toLowerCase().includes(needle)),
  );
  const onCount = all.filter((s) => !off.has(s.id)).length;

  const setOn = (s: Skill, on: boolean) =>
    saveSkills({
      ...prefs,
      disabled: on ? prefs.disabled.filter((x) => x !== s.id) : [...prefs.disabled, s.id],
      always: on ? prefs.always : prefs.always.filter((x) => x !== s.id),
    });
  const setAlways = (s: Skill, always: boolean) => {
    if (always && prefs.always.length >= 12) {
      setNotice({ kind: 'err', text: 'Up to 12 skills can be pinned. Unpin one first.' });
      return;
    }
    void saveSkills({
      ...prefs,
      always: always ? [...prefs.always, s.id] : prefs.always.filter((x) => x !== s.id),
      disabled: prefs.disabled.filter((x) => x !== s.id),
    });
  };

  const upsertCustom = (skill: Skill, replacing?: string) => {
    const others = prefs.custom.filter((c) => c.id !== replacing);
    let id = skill.id;
    for (let n = 2; others.some((c) => c.id === id) || (!replacing && BUILTIN_SKILLS.some((b) => b.id === id)); n++) id = `${skill.id.replace(/-\d+$/, '')}-${n}`;
    const custom = replacing ? prefs.custom.map((c) => (c.id === replacing ? { ...skill, id } : c)) : [...prefs.custom, { ...skill, id }];
    if (custom.length > SKILL_LIMITS.customCount) throw new Error(`You can have up to ${SKILL_LIMITS.customCount} skills of your own.`);
    void saveSkills({
      ...prefs,
      custom,
      always: replacing && replacing !== id ? prefs.always.map((x) => (x === replacing ? id : x)) : prefs.always,
      disabled: prefs.disabled.filter((x) => x !== replacing),
    });
    return id;
  };

  const removeCustom = async (s: Skill) => {
    if (!(await askConfirm(`Delete your skill “${s.name}”? Export it first if you may want it back.`, { title: 'Delete skill', ok: 'Delete', danger: true }))) return;
    void saveSkills({
      ...prefs,
      custom: prefs.custom.filter((c) => c.id !== s.id),
      always: prefs.always.filter((x) => x !== s.id),
      disabled: prefs.disabled.filter((x) => x !== s.id),
    });
    setViewing(null);
  };

  const importFiles = async (files: FileList) => {
    const added: string[] = [];
    const problems: string[] = [];
    let next = prefs;
    for (const f of [...files].slice(0, 40)) {
      try {
        if (f.size > 400_000) throw new Error('file too big');
        const text = await f.text();
        const list: Skill[] = [];
        if (/\.json$/i.test(f.name)) {
          // A skills export ({skills: [...]}), a settings backup, or a plain list.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const data = JSON.parse(text) as any;
          const raw: unknown[] = Array.isArray(data)
            ? data
            : Array.isArray(data?.skills)
              ? data.skills
              : Array.isArray(data?.settings?.skills?.custom)
                ? data.settings.skills.custom
                : [];
          for (const r of raw) {
            const s = cleanSkill(r);
            if (s) list.push(s);
          }
        } else {
          const s = parseSkillMarkdown(text, f.name);
          if (s) list.push(s);
        }
        if (!list.length) throw new Error('no skill found in it');
        for (const s of list) {
          let id = s.id;
          for (let n = 2; next.custom.some((c) => c.id === id); n++) id = `${s.id}-${n}`;
          if (next.custom.length >= SKILL_LIMITS.customCount) throw new Error(`you already have ${SKILL_LIMITS.customCount} skills`);
          next = { ...next, custom: [...next.custom, { ...s, id }] };
          added.push(s.name);
        }
      } catch (e) {
        problems.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    if (added.length) {
      void saveSkills(next);
      setCat('custom');
    }
    setNotice(
      problems.length
        ? { kind: 'err', text: `${added.length ? `Imported ${added.join(', ')}. ` : ''}Couldn’t import ${problems.join('; ')}.` }
        : { kind: 'ok', text: `Imported ${added.join(', ')}.` },
    );
  };

  const exportSkill = async (s: Skill) => {
    const r = await saveFile(`${s.id}.md`, skillToMarkdown(s));
    if (r.message) setNotice({ kind: 'err', text: r.message });
  };

  const exportMine = async () => {
    const r = await saveFile('zest-skills.json', JSON.stringify({ app: 'zest-studio', kind: 'skills', skills: prefs.custom }, null, 2));
    if (r.message) setNotice({ kind: 'err', text: r.message });
  };

  const reset = async () => {
    if (!(await askConfirm('Turn every skill back on, unpin all, and set auto-attach to 3? Your own skills are kept.', { title: 'Reset skills', ok: 'Reset' })))
      return;
    void saveSkills({ ...DEFAULT_SKILL_PREFS, custom: prefs.custom });
  };

  return (
    <div className="set-section">
      <div className="set-intro">
        <div>
          <h1>Skills</h1>
          <p>
            Skills are expert guides Claude reads before it builds: low-poly modeling and Blender meshes, animation, particles and lighting, modern UI, game systems and
            more. Claude always sees the list. The full guides that match your message are attached to it automatically, and Claude can open any other one it needs.
          </p>
        </div>
        <div className="set-stats">
          <div>
            <b>{all.length}</b>
            <span>skills</span>
          </div>
          <div>
            <b>{onCount}</b>
            <span>on</span>
          </div>
          <div>
            <b>{prefs.always.length}</b>
            <span>pinned</span>
          </div>
        </div>
      </div>

      <div className="set-card auto-card">
        <div className="set-row">
          <div className="set-label">
            <b>Attach matching skills automatically</b>
            <small>How many of the best-matching guides go with each message. 0 sends only the skills you pick or pin.</small>
          </div>
          <div className="auto-picker">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={prefs.auto === n ? 'on' : ''} onClick={() => void saveSkills({ ...prefs, auto: n })}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <TryIt prefs={prefs} />
      </div>

      <div className="skills-toolbar">
        <div className="search-box">
          <Glyph name="search" size={15} />
          <input placeholder="Search skills" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <span className="grow" />
        <button className="btn" onClick={() => fileRef.current?.click()} title="Import SKILL.md, Markdown or a skills .json export">
          <Glyph name="upload" size={15} /> Import
        </button>
        {prefs.custom.length > 0 && (
          <button className="btn" onClick={exportMine} title="Download all your own skills as one file">
            <Glyph name="download" size={15} /> Export mine
          </button>
        )}
        <button className="btn primary" onClick={() => setEditing('new')}>
          <Glyph name="plus" size={15} /> New skill
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".md,.markdown,.txt,.json"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      <div className="cat-chips">
        <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>
          All <span>{all.length}</span>
        </button>
        {SKILL_CATS.map((c) => {
          const n = all.filter((s) => s.cat === c.id).length;
          if (!n && c.id !== 'custom') return null;
          return (
            <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)} title={c.desc}>
              {CAT_ICON[c.id]} {c.name} <span>{n}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className={`notice ${notice.kind}`} onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}

      {cat === 'custom' && !prefs.custom.length ? (
        <div className="empty-state">
          <p>
            <b>Write your own skills</b>
          </p>
          <p>Teach Claude your style: a color palette, how you name things, a game system you reuse. Or import a SKILL.md file.</p>
          <button className="btn primary" onClick={() => setEditing('new')}>
            <Glyph name="plus" size={15} /> New skill
          </button>
        </div>
      ) : !shown.length ? (
        <div className="empty-state">No skills match “{q}”.</div>
      ) : (
        <div className="skill-grid">
          {shown.map((s) => (
            <SkillCard key={s.id} s={s} on={!off.has(s.id)} pinned={prefs.always.includes(s.id)} onOpen={() => setViewing(s)} onOn={(v) => void setOn(s, v)} onPin={(v) => setAlways(s, v)} />
          ))}
        </div>
      )}

      <div className="set-foot">
        <button className="link-btn" onClick={reset}>
          Reset skills to defaults
        </button>
      </div>

      {viewing && (
        <SkillViewer
          s={viewing}
          on={!off.has(viewing.id)}
          pinned={prefs.always.includes(viewing.id)}
          onClose={() => setViewing(null)}
          onOn={(v) => void setOn(viewing, v)}
          onPin={(v) => setAlways(viewing, v)}
          onExport={() => void exportSkill(viewing)}
          onEdit={() => {
            setEditing(viewing.custom ? viewing : { ...viewing, id: `custom-${viewing.id}`, name: `${viewing.name} (my version)`, custom: true, cat: 'custom' });
            setViewing(null);
          }}
          onDelete={viewing.custom ? () => void removeCustom(viewing) : undefined}
        />
      )}
      {editing && (
        <SkillEditor
          initial={editing === 'new' ? undefined : editing}
          isNew={editing === 'new' || !prefs.custom.some((c) => c.id === editing.id)}
          onClose={() => setEditing(null)}
          onSave={(skill, replacing) => {
            const id = upsertCustom(skill, replacing);
            setEditing(null);
            setCat('custom');
            setNotice({ kind: 'ok', text: `Saved “${skill.name}”. Claude will use it when a message matches its keywords${prefs.always.includes(id) ? '' : ', or when you pick it'}.` });
          }}
        />
      )}
    </div>
  );
}

function SkillCard({ s, on, pinned, onOpen, onOn, onPin }: { s: Skill; on: boolean; pinned: boolean; onOpen: () => void; onOn: (v: boolean) => void; onPin: (v: boolean) => void }) {
  const cat = SKILL_CATS.find((c) => c.id === s.cat);
  return (
    <div className={`skill-card ${on ? '' : 'off'} cat-${s.cat}`} onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <div className="skill-card-top">
        <span className="skill-emoji">{CAT_ICON[s.cat]}</span>
        <span className="skill-cat">{cat?.name}</span>
        <span className="grow" />
        <button className={`pin-btn ${pinned ? 'on' : ''}`} title={pinned ? 'Pinned: sent with every message. Click to unpin.' : 'Pin: send with every message'} onClick={(e) => (e.stopPropagation(), onPin(!pinned))}>
          <Glyph name="pin" size={14} />
        </button>
        <Switch on={on} onChange={onOn} label={on ? 'On' : 'Off'} />
      </div>
      <h3>{s.name}</h3>
      <p>{s.summary}</p>
      <div className="skill-card-foot">
        {s.custom && <span className="tag mine">yours</span>}
        {pinned && <span className="tag pinned">always</span>}
        <span className="muted small">{Math.max(1, Math.round(s.body.length / 900))} min read</span>
      </div>
    </div>
  );
}

function SkillViewer(props: {
  s: Skill;
  on: boolean;
  pinned: boolean;
  onClose: () => void;
  onOn: (v: boolean) => void;
  onPin: (v: boolean) => void;
  onExport: () => void;
  onEdit: () => void;
  onDelete?: () => void;
}) {
  const { s } = props;
  return (
    <Modal title={s.name} onClose={props.onClose} width={820}>
      <div className="skill-view">
        <div className="skill-view-bar">
          <span className="skill-emoji">{CAT_ICON[s.cat]}</span>
          <span className="muted">{SKILL_CATS.find((c) => c.id === s.cat)?.name}</span>
          <code className="skill-id">{s.id}</code>
          <span className="grow" />
          <label className="inline-switch">
            <Switch on={props.on} onChange={props.onOn} label="On" /> On
          </label>
          <label className="inline-switch">
            <Switch on={props.pinned} onChange={props.onPin} label="Always" /> Always
          </label>
        </div>
        <p className="skill-view-summary">{s.summary}</p>
        {s.keywords.length > 0 && (
          <div className="kw-list">
            <span className="muted small">Attached when you mention:</span>
            {s.keywords.slice(0, 24).map((k) => (
              <span key={k} className="kw">
                {k}
              </span>
            ))}
          </div>
        )}
        <div className="skill-view-body">
          <Markdown text={s.body} />
        </div>
        <div className="skill-view-actions">
          <button className="btn" onClick={props.onExport}>
            <Glyph name="download" size={15} /> Export .md
          </button>
          <button className="btn" onClick={props.onEdit}>
            <Glyph name="edit" size={15} /> {s.custom ? 'Edit' : 'Make my own version'}
          </button>
          <span className="grow" />
          {props.onDelete && (
            <button className="btn danger" onClick={props.onDelete}>
              <Glyph name="trash" size={15} /> Delete
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function SkillEditor({ initial, isNew, onClose, onSave }: { initial?: Skill; isNew: boolean; onClose: () => void; onSave: (s: Skill, replacing?: string) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [summary, setSummary] = useState(initial?.summary ?? '');
  const [keywords, setKeywords] = useState(initial?.keywords.join(', ') ?? '');
  const [body, setBody] = useState(initial?.body ?? '# My skill\n\nWhen building …, always:\n- \n- \n');
  const [preview, setPreview] = useState(false);
  const [err, setErr] = useState('');

  const save = () => {
    if (!name.trim()) return setErr('Give the skill a name.');
    if (body.trim().length < 20) return setErr('Write the guide: what Claude should do.');
    const s = cleanSkill({ id: isNew ? `custom-${slugify(name)}` : initial?.id, name, summary, keywords, body });
    if (!s) return setErr('This skill can’t be saved. Check the name and the guide.');
    try {
      onSave(s, isNew ? undefined : initial?.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Modal title={isNew ? 'New skill' : `Edit “${initial?.name}”`} onClose={onClose} width={820}>
      <div className="skill-editor" onKeyDown={(e) => e.stopPropagation()}>
        <div className="form-grid">
          <label>
            <span>Name</span>
            <input value={name} maxLength={SKILL_LIMITS.nameChars} onChange={(e) => setName(e.target.value)} placeholder="e.g. My pastel art style" autoFocus />
          </label>
          <label>
            <span>Keywords (comma separated)</span>
            <input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="pastel, cute, cozy, kawaii" />
          </label>
          <label className="wide">
            <span>One-line summary (Claude sees this in its skill list)</span>
            <input value={summary} maxLength={SKILL_LIMITS.summaryChars} onChange={(e) => setSummary(e.target.value)} placeholder="My cozy pastel style: colors, materials and shapes" />
          </label>
        </div>
        <div className="editor-tabs">
          <button className={!preview ? 'on' : ''} onClick={() => setPreview(false)}>
            Write
          </button>
          <button className={preview ? 'on' : ''} onClick={() => setPreview(true)}>
            Preview
          </button>
          <span className="grow" />
          <span className="muted small">
            Markdown · {body.length.toLocaleString()} / {SKILL_LIMITS.bodyChars.toLocaleString()}
          </span>
        </div>
        {preview ? (
          <div className="skill-view-body editor-preview">
            <Markdown text={body} />
          </div>
        ) : (
          <textarea className="skill-body-input" value={body} maxLength={SKILL_LIMITS.bodyChars} onChange={(e) => setBody(e.target.value)} spellCheck={false} />
        )}
        {err && <div className="notice err">{err}</div>}
        <div className="skill-view-actions">
          <span className="muted small">Tip: be specific. Exact colors, sizes, names and example code work best.</span>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save skill
          </button>
        </div>
      </div>
    </Modal>
  );
}

function TryIt({ prefs }: { prefs: SkillPrefs }) {
  const [text, setText] = useState('');
  const picked = useMemo(() => (text.trim() ? pickSkills(text, prefs) : null), [text, prefs]);
  return (
    <div className="try-it">
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Try a message, e.g. “make a campfire with smoke and a cozy cabin”" />
      <div className="try-result">
        {!picked ? (
          <span className="muted small">See which skills would be attached.</span>
        ) : picked.skills.length ? (
          picked.skills.map((s) => (
            <span key={s.id} className={`kw ${picked.why[s.id]}`}>
              {CAT_ICON[s.cat]} {s.name}
              {picked.why[s.id] === 'always' ? ' · always' : ''}
            </span>
          ))
        ) : (
          <span className="muted small">No skill matches. Claude still sees the list and can open one itself.</span>
        )}
      </div>
    </div>
  );
}

// ---- Claude ---------------------------------------------------------------------------------

function ClaudeSection() {
  const s = useSettings((st) => st.settings)!;
  const [custom, setCustom] = useState(!s.models.some((m) => m.id === s.model));
  return (
    <div className="set-section">
      <div className="set-intro">
        <div>
          <h1>Claude</h1>
          <p>
            {__ARTIFACT__
              ? 'Claude runs on your own claude.ai plan through this page. No API key is used.'
              : isSite()
                ? 'Claude runs in Claude Code on the computer you linked, on your own Claude plan. No API key is needed.'
                : 'Claude runs through the Claude Code app signed in on this computer, on your Claude Pro or Max plan. No API key is used.'}{' '}
            {isSite() && <a href="/connect">Your linked computers</a>}
          </p>
        </div>
      </div>
      <div className="set-card">
        <div className="set-row">
          <div className="set-label">
            <b>Build speed</b>
            <small>{SPEEDS.find((x) => x.id === normalizeSpeed(s.speed))?.hint}</small>
          </div>
          <div className="speed-pick" role="radiogroup" aria-label="Build speed">
            {SPEEDS.map((x) => (
              <button key={x.id} role="radio" aria-checked={normalizeSpeed(s.speed) === x.id} className={normalizeSpeed(s.speed) === x.id ? 'on' : ''} onClick={() => void saveSettings({ speed: x.id })}>
                {x.id === 'fast' && '⚡ '}
                {x.label}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <div className="set-label">
            <b>Model</b>
            <small>{s.models.find((m) => m.id === s.model)?.hint ?? 'A model name or id your plan can use.'}</small>
          </div>
          {custom ? (
            <div className="row-gap">
              <input
                className="wide-input"
                defaultValue={s.model}
                placeholder="model alias or id"
                onBlur={(e) => e.target.value.trim() && void saveSettings({ model: e.target.value.trim() })}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
              <button className="mini-btn" onClick={() => (setCustom(false), void saveSettings({ model: s.models[0]?.id ?? 'default' }))}>
                Use the list
              </button>
            </div>
          ) : (
            <select value={s.model} onChange={(e) => (e.target.value === '__custom' ? setCustom(true) : void saveSettings({ model: e.target.value }))}>
              {s.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <option value="__custom">Custom model…</option>
            </select>
          )}
        </div>
        <div className="set-row">
          <div className="set-label">
            <b>Thinking effort</b>
            <small>How hard Claude thinks before it builds. Auto follows the build speed (Fast thinks briefly). Higher effort takes longer and uses more of your limits.</small>
          </div>
          <select value={s.effort} onChange={(e) => void saveSettings({ effort: e.target.value })}>
            <option value="">Auto</option>
            {s.efforts.map((e) => (
              <option key={e} value={e}>
                {e[0].toUpperCase() + e.slice(1)}
              </option>
            ))}
          </select>
        </div>
        <div className="set-row">
          <div className="set-label">
            <b>Send a viewport snapshot</b>
            <small>Attach a picture of the 3D view to each message so Claude can see what you see.</small>
          </div>
          <Switch on={s.sendSnapshot} onChange={(v) => void saveSettings({ sendSnapshot: v })} label="Snapshot" />
        </div>
        <div className="set-row">
          <div className="set-label">
            <b>Skills per message</b>
            <small>Best-matching skill guides attached to each message (manage them under Skills).</small>
          </div>
          <div className="auto-picker">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={s.skills.auto === n ? 'on' : ''} onClick={() => void saveSettings({ skills: { ...s.skills, auto: n } })}>
                {n}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="set-card tips">
        <h3>Getting great results</h3>
        <ul>
          <li>Describe the look and the feel: “cozy pastel bakery with warm lights” beats “a shop”.</li>
          <li>Build in steps: map first, then mechanics, then UI and effects. Say “continue” if Claude stops early.</li>
          <li>Select objects before asking about “this” — Claude knows your selection.</li>
          <li>Pick skills with ✦ Skills in the chat box to make Claude follow a specific guide.</li>
          <li>Every reply can be undone in one click.</li>
        </ul>
      </div>
    </div>
  );
}

// ---- storage & backup --------------------------------------------------------------------------

function StorageSection() {
  const settings = useSettings((s) => s.settings)!;
  const [kind, setKind] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const restoreRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (__ARTIFACT__) void storageKind().then(setKind);
  }, []);

  const downloadAll = async () => {
    setBusy('games');
    setMsg(null);
    try {
      const projects = await api.projects();
      if (!projects.length) throw new Error('You have no games yet.');
      const { makeZip } = await import('../local/zip');
      const used = new Set<string>();
      const files: { name: string; data: string }[] = [];
      for (const p of projects) {
        let xml: string;
        if (__ARTIFACT__) {
          const full = await store.load(p.id);
          if (!full) continue;
          xml = exportPlace(full.doc);
        } else {
          const res = await fetch(`/api/projects/${p.id}/export.rbxlx`, { credentials: 'same-origin' });
          if (!res.ok) continue;
          xml = await res.text();
        }
        let name = fileBase(p.name);
        for (let n = 2; used.has(name); n++) name = `${fileBase(p.name)} (${n})`;
        used.add(name);
        files.push({ name: `${name}.rbxlx`, data: xml });
      }
      const r = await saveFile(`zest-games-${new Date().toISOString().slice(0, 10)}.zip`, await makeZip(files));
      setMsg(r.outcome === 'saved' ? { kind: 'ok', text: `Downloaded ${files.length} game${files.length === 1 ? '' : 's'} as .rbxlx files in a .zip.` } : r.message ? { kind: 'err', text: r.message } : null);
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message });
    }
    setBusy('');
  };

  const backupSettings = async () => {
    const data = { app: 'zest-studio', kind: 'settings', version: 1, savedAt: new Date().toISOString(), settings: { model: settings.model, effort: settings.effort, speed: settings.speed, sendSnapshot: settings.sendSnapshot, skills: settings.skills } };
    const r = await saveFile('zest-settings.json', JSON.stringify(data, null, 2));
    if (r.message) setMsg({ kind: 'err', text: r.message });
  };

  const restore = async (f: File) => {
    try {
      const data = JSON.parse(await f.text()) as { app?: string; settings?: Record<string, unknown> };
      if (data.app !== 'zest-studio' || !data.settings) throw new Error('That isn’t a Zest Studio settings backup.');
      const s = data.settings;
      if (!(await askConfirm('Replace your current settings and skills with the ones in this backup?', { title: 'Restore settings', ok: 'Restore' }))) return;
      await saveSettings({
        ...(typeof s.model === 'string' ? { model: s.model } : {}),
        ...(typeof s.effort === 'string' ? { effort: s.effort } : {}),
        ...(typeof s.speed === 'string' ? { speed: normalizeSpeed(s.speed) } : {}),
        ...(typeof s.sendSnapshot === 'boolean' ? { sendSnapshot: s.sendSnapshot } : {}),
        ...(s.skills ? { skills: s.skills as SkillPrefs } : {}),
      });
      await loadSettings(true);
      setMsg({ kind: 'ok', text: 'Settings restored.' });
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message });
    }
  };

  return (
    <div className="set-section">
      <div className="set-intro">
        <div>
          <h1>Storage & backup</h1>
          <p>
            {__ARTIFACT__
              ? kind === 'account'
                ? 'Your games, settings and thumbnail designs are saved to your claude.ai account. Only you can see them, and they follow you to any device.'
                : kind === 'browser'
                  ? 'Your games are saved in this browser only. Sign in on claude.ai to keep them in your account, and download games you want to keep.'
                  : kind === 'memory'
                    ? 'This view can’t store anything: games last until you close the page. Download your work.'
                    : 'Checking where your games are saved…'
              : isSite()
                ? 'Your games are saved to your account on this website. Only you can open them, on any device where you sign in. Download the ones you care about.'
                : 'Your games are saved on this computer, in the data folder of Zest Studio. Copy that folder to back everything up.'}
          </p>
        </div>
      </div>
      {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
      <div className="set-card">
        <div className="set-row">
          <div className="set-label">
            <b>Download all games</b>
            <small>Every game as a .rbxlx file (open them in Roblox Studio), packed in one .zip.</small>
          </div>
          <button className="btn" disabled={!!busy} onClick={downloadAll}>
            <Glyph name="download" size={15} /> {busy === 'games' ? 'Packing…' : 'Download .zip'}
          </button>
        </div>
        <div className="set-row">
          <div className="set-label">
            <b>Back up settings & skills</b>
            <small>Your model choice, which skills are on, and every skill you wrote.</small>
          </div>
          <div className="row-gap">
            <button className="btn" onClick={backupSettings}>
              <Glyph name="download" size={15} /> Backup
            </button>
            <button className="btn" onClick={() => restoreRef.current?.click()}>
              <Glyph name="upload" size={15} /> Restore
            </button>
            <input
              ref={restoreRef}
              type="file"
              accept=".json"
              hidden
              onChange={(e) => {
                if (e.target.files?.[0]) void restore(e.target.files[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---- about ----------------------------------------------------------------------------------------

// ---- account (website only) -----------------------------------------------------------------

const mb = (n: number) => (n < 1024 * 1024 ? 'under 1 MB' : `${Math.round(n / 1024 / 1024)} MB`);

/** A private site: the owner invites friends with a link (or, with Roblox sign-in, adds them by Roblox username). */
function PeopleSection() {
  const [info, setInfo] = useState<PeopleInfo | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [added, setAdded] = useState('');
  const [copied, setCopied] = useState(false);
  /** Own accounts: the invite link that was just made, and for whom. */
  const [link, setLink] = useState<{ for: string; url: string; again: boolean } | null>(null);
  useEffect(() => void api.people().then(setInfo, (e) => setErr((e as Error).message)), []);
  const change = async (f: () => Promise<PeopleInfo>) => {
    setBusy(true);
    setErr('');
    setAdded('');
    setLink(null);
    try {
      const now = await f();
      setInfo(now);
      return now;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const row = (p: Person, note: string, end?: ReactNode) => (
    <div className="set-row device" key={p.username}>
      <span className="person-face" aria-hidden="true">
        {(p.displayName || p.username)[0].toUpperCase()}
      </span>
      <div className="set-label">
        <b>{p.displayName || p.username}</b>
        <small>{ownLogin() ? note : `@${p.username} · ${note}`}</small>
      </div>
      {end}
    </div>
  );
  return (
    <div className="set-section">
      <div className="set-intro">
        <div>
          <h1>People</h1>
          <p>Only the people on this list can sign in. Everyone has their own games and their own Claude; nobody sees yours.</p>
        </div>
      </div>
      {err && (
        <div className="notice err" role="alert">
          {err}
        </div>
      )}
      {added && (
        <div className="notice ok" role="status">
          @{added} can sign in now. Send them the link: {location.host}{' '}
          <button
            className="mini-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(location.origin);
              setCopied(true);
            }}
          >
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      )}
      {link && (
        <div className="set-card invite-card" role="status">
          <h3>{link.again ? `A new link for ${link.for}` : `Invite ${link.for}`}</h3>
          <p className="muted">
            Send this link to {link.for}. They pick {link.again ? 'a new' : 'their own'} password and {link.again ? 'they’re back in' : 'they’re in'}. It works once, for a week.
          </p>
          <CopyLine text={link.url} />
          {'share' in navigator && (
            <button className="btn primary" onClick={() => void navigator.share({ title: 'Zest Studio', text: `${link.for}, here’s your way into Zest:`, url: link.url }).catch(() => undefined)}>
              Send the link
            </button>
          )}
        </div>
      )}
      {info?.mine && (
        <div className="set-card">
          <h3>Add a friend</h3>
          <form
            className="people-add"
            onSubmit={async (e) => {
              e.preventDefault();
              const who = name.trim().replace(/^@/, '');
              const now = who && (await change(() => api.addPerson(who)));
              if (now) {
                if (now.link) setLink({ for: who, url: now.link, again: false });
                else setAdded(who);
                setCopied(false);
                setName('');
              }
            }}
          >
            <input className="wide-input" value={name} placeholder={ownLogin() ? 'Their name' : 'Roblox username'} aria-label={ownLogin() ? 'Their name' : 'Roblox username'} autoComplete="off" autoCapitalize={ownLogin() ? 'words' : 'none'} spellCheck={false} onChange={(e) => setName(e.target.value)} />
            <button className="btn primary" disabled={busy || !name.trim()}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </form>
        </div>
      )}
      <div className="set-card">
        {!info && !err && <p className="muted">Loading…</p>}
        {info?.owner && row(info.owner, 'owner')}
        {info?.players.map((p) =>
          row(
            p,
            p.joined ? 'has joined' : ownLogin() ? 'hasn’t used the link yet' : 'hasn’t signed in yet',
            info.mine && (
              <>
              {ownLogin() && (
                <button className="btn" disabled={busy} onClick={() => void change(() => api.personLink(p.username)).then((now) => now?.link && setLink({ for: p.username, url: now.link, again: !!p.joined }))}>
                  New link
                </button>
              )}
              <button
                className="btn"
                disabled={busy}
                onClick={async () => {
                  if (await askConfirm(`Remove ${ownLogin() ? '' : '@'}${p.username}? They’re signed out at once. Their games stay saved in case you add them again.`, { ok: 'Remove', danger: true })) void change(() => api.removePerson(p.username));
                }}
              >
                Remove
              </button>
              </>
            ),
          ),
        )}
        {info && !info.players.length && <p className="muted">{info.mine ? 'Just you so far.' : 'Nobody else yet.'}</p>}
      </div>
    </div>
  );
}

function NewPassword() {
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="set-card acc-change"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await api.changePassword(old, next);
          setMsg({ kind: 'ok', text: 'Your password is changed. Other devices have to sign in again.' });
          setOld('');
          setNext('');
        } catch (x) {
          setMsg({ kind: 'err', text: (x as Error).message });
        }
        setBusy(false);
      }}
    >
      <h3>Change password</h3>
      {msg && (
        <div className={`notice ${msg.kind}`} role="status">
          {msg.text}
        </div>
      )}
      <PasswordInput value={old} set={setOld} label="Your password now" />
      <PasswordInput value={next} set={setNext} label="New password" fresh />
      <button className="btn" disabled={busy || !old || next.length < 8}>
        Change password
      </button>
    </form>
  );
}

function AccountSection() {
  const [me, setMe] = useState<AccountInfo | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => void api.account().then(setMe, (e) => setErr((e as Error).message)), []);
  const leave = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await f();
      location.href = '/';
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="set-section">
      <div className="set-intro">
        <div>
          <h1>Account</h1>
          <p>{me ? `Signed in as ${me.displayName}${ownLogin() ? '' : ` (@${me.username})`}. ${me.games} of ${me.maxGames} games, using ${mb(me.usedBytes)} of ${mb(me.maxBytes)}.` : 'Loading…'}</p>
        </div>
      </div>
      {err && <div className="notice err">{err}</div>}
      <div className="set-card">
        <div className="set-row">
          <div className="set-label">
            <b>Sign out</b>
            <small>On this device only. Your games stay in your account.</small>
          </div>
          <button className="btn" disabled={busy} onClick={() => void leave(() => api.logout())}>
            Sign out
          </button>
        </div>
        <div className="set-row">
          <div className="set-label">
            <b>Sign out everywhere</b>
            <small>Ends every session, for example if you used a shared phone or computer.</small>
          </div>
          <button className="btn" disabled={busy} onClick={() => void leave(() => api.signOutEverywhere())}>
            Sign out everywhere
          </button>
        </div>
      </div>
      {ownLogin() && <NewPassword />}
      <div className="set-card danger-card">
        <h3>Delete account</h3>
        <p className="muted">
          Erases your games, chats, thumbnails, settings and linked computers from this website. It can’t be undone. Download your games first (Storage &amp; backup).
          {ownLogin() && ' If this is your own Zest, you stay its owner and can sign in again to start fresh.'}
        </p>
        <div className="set-row">
          <input className="wide-input" value={typed} placeholder={me ? `Type ${me.username} to confirm` : ''} aria-label={ownLogin() ? 'Your name' : 'Your Roblox username'} autoComplete="off" autoCapitalize="none" onChange={(e) => setTyped(e.target.value)} />
          <button className="btn danger" disabled={busy || !me || typed.trim().replace(/^@/, '').toLowerCase() !== me.username.toLowerCase()} onClick={() => void leave(() => api.deleteAccount(typed))}>
            Delete my account
          </button>
        </div>
      </div>
    </div>
  );
}

function AboutSection() {
  return (
    <div className="set-section">
      <div className="set-intro">
        <div>
          <h1>About Zest Studio</h1>
          <p>A Roblox-style game editor in your browser, with Claude as your builder. Make a game anywhere, then download the .rbxlx and open it in Roblox Studio.</p>
        </div>
      </div>
      <div className="set-card about">
        <h3>How it fits together</h3>
        <ul>
          <li>
            <b>Build</b> in the studio: Explorer, Properties, a live 3D view, a script editor and Claude in the side panel.
          </li>
          <li>
            <b>Claude</b> edits your game with real tools (create parts, write Luau, change lighting) and follows the skill guides you keep on.
          </li>
          <li>
            <b>Thumbnails</b>: pose a shot of your game and design the thumbnail and icon on the Thumbnails page, or let Claude design one.
          </li>
          <li>
            <b>Ship</b>: download the .rbxlx, open it in Roblox Studio, test with Play, then File → Publish to Roblox.
          </li>
        </ul>
        <h3>Good to know</h3>
        <ul>
          <li>Press the green Play button to really play your game here: scripts, shops, coins and saves all run. Test with friends in Roblox Studio before you publish.</li>
          <li>Meshes, decals and sounds need asset ids from Roblox; Claude won’t invent ids.</li>
          <li>Zest Studio is an independent tool. It is not made by or affiliated with Roblox.</li>
        </ul>
      </div>
    </div>
  );
}

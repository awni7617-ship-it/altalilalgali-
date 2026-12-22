// The game, running: everything around the picture (leaderboard, health, tools, jump button, menu)
// and what happens when a script goes wrong. The game itself is in stage.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tagName } from '@shared/avatar';
import { loadAvatarParts } from '../../play/avatarModel';
import { lookFor } from '../../play/avatar';
import { isPhone } from '../../play/world';
import { loadAvatar, useAvatar } from '../../lib/avatar';
import { ls } from '../../lib/ls';
import { editor, useEditorUI } from '../../studio/editor';
import type { LogLine, Store } from '../index';
import { pictures } from './pictures';
import { type Hud, type Question, Stage } from './stage';
import '../../play/play.css';
import './game.css';

const SAVE = (id: string) => `zest.save.${id}`;
const store = (id: string): Store => ({
  load: () => ls.json<Record<string, unknown>>(SAVE(id), {}),
  save: (all) => ls.set(SAVE(id), JSON.stringify(all)),
});

interface Line extends LogLine {
  id: number;
  times: number;
}
interface Toast {
  id: number;
  title: string;
  text: string;
}

const Ico = ({ d, fill, size = 20 }: { d: string; fill?: boolean; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
    <path d={d} fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const I = {
  stop: 'M7 7h10v10H7z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  up: 'M12 19V6M6 11l6-6 6 6',
  warn: 'M12 4 2.8 20h18.4ZM12 10v4.5M12 17.2v.1',
  again: 'M20 12a8 8 0 1 1-2.4-5.7M20 3.6v4.2h-4.2',
  man: 'M12 11a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2ZM5 20.2c.6-4 3.4-6 7-6s6.4 2 7 6',
  loud: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4ZM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4ZM16 9.5l5 5M21 9.5l-5 5',
  play: 'M8 5.5v13l10.5-6.5Z',
  bin: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7',
  list: 'M5 6h14M5 12h14M5 18h9',
};

/** "Shop, line 12" */
const where = (l: LogLine) => (l.scriptName ? `${l.scriptName}${l.line ? `, line ${l.line}` : ''}` : 'The game');

export function GameView({ projectId, name, building, onStop, onFix, embedded }: {
  projectId: string;
  /** Your name when no Roblox account is linked. */
  name: string;
  /** Claude is changing the game right now. */
  building: boolean;
  onStop: () => void;
  /** Send this to Claude (the page closes the game first). */
  onFix: (text: string) => void;
  /** Inside Studio's window rather than the whole page. */
  embedded?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const phone = useMemo(isPhone, []);
  const [round, setRound] = useState(0);
  const [hud, setHud] = useState<Hud | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [asks, setAsks] = useState<Question[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [menu, setMenu] = useState<'' | 'menu' | 'log'>('');
  const [muted, setMuted] = useState(() => ls.get('zest.mute') === '1');
  const [newer, setNewer] = useState(false);
  const [broke, setBroke] = useState('');
  const [hint, setHint] = useState(true);
  const [erase, setErase] = useState(false);
  const ids = useRef(0);
  const avatar = useAvatar((s) => s.prefs);
  const loaded = useAvatar((s) => s.loaded);
  const saved = useAvatar((s) => s.saved);
  const meta = useEditorUI((s) => s.meta);
  const phase = useRef('');
  phase.current = menu;

  useEffect(() => void loadAvatar(), []);

  // One run of the game. "Restart" is simply another one, from the game as it is now.
  useEffect(() => {
    if (!host.current || !loaded || !meta) return;
    setHud(null);
    setToasts([]);
    setAsks([]);
    setLines([]);
    setNewer(false);
    setBroke('');
    const { prefs } = useAvatar.getState();
    const shown = tagName(prefs, name);
    const waiting: LogLine[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A script can print thousands of lines: they reach the page a few times a second.
    const pour = () => {
      timer = undefined;
      const batch = waiting.splice(0);
      if (embedded) for (const l of batch.slice(-40)) useEditorUI.getState().log(l.kind === 'print' ? 'info' : l.kind, l.scriptName ? `${l.scriptName}${l.line ? `:${l.line}` : ''}: ${l.text}` : l.text);
      setLines((old) => {
        const all = old.slice();
        for (const l of batch) {
          const same = all.findIndex((o) => o.text === l.text && o.kind === l.kind && o.script === l.script && o.line === l.line);
          if (same >= 0) all[same] = { ...all[same], times: all[same].times + 1 };
          else all.push({ ...l, id: ++ids.current, times: 1 });
        }
        return all.slice(-200);
      });
    };
    let s: Stage;
    try {
      s = new Stage(host.current, {
        doc: editor.doc,
        player: { name: (prefs.roblox?.name ?? shown).replace(/[^A-Za-z0-9_]/g, '') || 'Player', displayName: shown, userId: Number(prefs.roblox?.userId) || 1 },
        look: useAvatar.getState().saved ? prefs.look : lookFor(name),
        phone,
        store: store(projectId),
        pictures: pictures(prefs.picture),
        onHud: setHud,
        onLog: (l) => {
          if (waiting.length < 400) waiting.push(l);
          timer ??= setTimeout(pour, 250);
        },
        onToast: (title, text, sec) => {
          const id = ++ids.current;
          setToasts((t) => [...t.slice(-2), { id, title, text }]);
          setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), Math.max(1.5, Math.min(15, sec)) * 1000);
        },
        onAsk: (q) => setAsks((a) => [...a, q]),
        onMenu: () => setMenu(phase.current ? '' : 'menu'),
      });
    } catch (e) {
      console.error('Zest Play:', e);
      setBroke((e as Error).message);
      return;
    }
    s.sounds.wake();
    s.sounds.mute(ls.get('zest.mute') === '1');
    stage.current = s;
    return () => {
      clearTimeout(timer);
      stage.current = null;
      s.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round, loaded, !!meta, projectId]);

  useEffect(() => {
    if (!loaded) return;
    const model = avatar.use3d ? avatar.model : null;
    stage.current?.setLook(saved ? avatar.look : lookFor(name), model ? () => loadAvatarParts(model) : null);
  }, [avatar, loaded, saved, name, round]);

  useEffect(() => stage.current?.pause(!!menu), [menu]);
  useEffect(() => {
    const off = editor.on((_ids, source) => {
      if (source !== 'init') setNewer(true);
    });
    return () => void off();
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setHint(false), 7000);
    return () => clearTimeout(t);
  }, []);

  const restart = useCallback(() => {
    setMenu('');
    setErase(false);
    setRound((n) => n + 1);
  }, []);
  const sound = () => {
    setMuted(!muted);
    ls.set('zest.mute', muted ? '0' : '1');
    stage.current?.sounds.mute(!muted);
  };
  const reset = () => {
    setMenu('');
    stage.current?.reset();
  };
  const errors = lines.filter((l) => l.kind === 'error');
  const fix = () => {
    const seen = errors.slice(0, 8).map((l) => `- ${where(l)}: ${l.text}`);
    onFix(`I pressed Play and these script errors came up. Find what causes them and fix them:\n${seen.join('\n')}`);
  };
  const { g } = stage.current ?? {};
  const act = (n: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* the finger is already gone */
      }
      g?.m.input.press(n, true);
    },
    onPointerUp: () => g?.m.input.press(n, false),
    onPointerCancel: () => g?.m.input.press(n, false),
  });
  const low = !!hud && hud.health < hud.max && !hud.hide.includes('Health');

  return (
    <div className={`gs ${phone ? 'phone' : 'desk'} ${embedded ? 'embedded' : ''}`}>
      <div className="gs-world" ref={host} key={round} />

      <div className="gs-top">
        <button className="gs-pill stop" onClick={onStop} aria-label="Stop playing">
          <Ico d={I.stop} fill size={18} /> Stop
        </button>
        <button className="gs-round" onClick={() => setMenu('menu')} aria-label="Game menu">
          <Ico d={I.menu} />
        </button>
        {phone && hud && hud.board.length > 0 && (
          <div className="gs-stats" aria-label="Your stats">
            {hud.board.slice(0, 3).map((b) => (
              <span key={b.name}>
                <small>{b.name}</small> {b.value}
              </span>
            ))}
          </div>
        )}
        <span className="grow" />
        {low && (
          <div className="gs-health" role="meter" aria-label="Health" aria-valuenow={hud.health} aria-valuemax={hud.max}>
            <i style={{ width: `${Math.max(0, Math.min(100, (hud.health / hud.max) * 100))}%` }} className={hud.health / hud.max < 0.3 ? 'low' : ''} />
          </div>
        )}
        {errors.length > 0 && (
          <button className="gs-pill warn" onClick={() => setMenu('log')} aria-label={`${errors.length} script problem${errors.length === 1 ? '' : 's'}`}>
            <Ico d={I.warn} size={17} /> {errors.length}
          </button>
        )}
      </div>

      {!phone && hud && (hud.board.length > 0 || hud.team) && (
        <table className="gs-board">
          <thead>
            <tr>
              <th>People</th>
              {hud.board.map((b) => (
                <th key={b.name}>{b.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                {hud.team && <i style={{ background: hud.team.color }} title={hud.team.name} />}
                {tagName(avatar, name)}
              </td>
              {hud.board.map((b) => (
                <td key={b.name}>{b.value}</td>
              ))}
            </tr>
          </tbody>
        </table>
      )}

      {phone && !hud?.kicked && (
        <div className="gs-pad">
          <button
            className="gs-jump"
            aria-label="Jump"
            onPointerDown={(e) => {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* the finger is already gone */
              }
              stage.current?.sounds.wake();
              g?.guard(() => g.m.input.jump(true));
            }}
            onPointerUp={() => g?.guard(() => g.m.input.jump(false))}
            onPointerCancel={() => g?.guard(() => g.m.input.jump(false))}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Ico d={I.up} size={30} />
          </button>
          {hud?.actions.map((a, n) => (
            <button key={a.name} className={`gs-act ${a.at ? 'at' : `n${n}`}`} style={a.at ?? undefined} {...act(a.name)}>
              {a.title || a.name.slice(0, 8)}
            </button>
          ))}
        </div>
      )}

      {hud && hud.tools.length > 0 && (
        <div className="gs-tools" role="toolbar" aria-label="Tools">
          {hud.tools.slice(0, 10).map((t, n) => (
            <button key={n} className={t.held ? 'on' : ''} aria-pressed={t.held} title={t.tip || t.name} onClick={() => g?.guard(() => g.m.input.pick(n))}>
              {!phone && <small>{(n + 1) % 10}</small>}
              {t.name}
            </button>
          ))}
        </div>
      )}

      <div className="gs-toasts" role="status">
        {newer && !building && (
          <div className="gs-toast new">
            <span>
              <b>Your game changed</b> Play the new version?
            </span>
            <button onClick={restart}>Restart</button>
          </div>
        )}
        {toasts.map((t) => (
          <div key={t.id} className="gs-toast">
            <span>
              <b>{t.title}</b> {t.text}
            </span>
          </div>
        ))}
      </div>

      {hint && hud && !hud.kicked && (
        <div className="gs-hint">{phone ? 'Left thumb walks · drag to look around' : 'WASD to walk · Space to jump · drag to look · Esc for the menu'}</div>
      )}

      {(!loaded || !meta) && (
        <div className="play-loading">
          <div className="spinner" />
          <span>Starting your game…</span>
        </div>
      )}

      {asks[0] && !menu && (
        <div className="gs-shade">
          <div className="gs-card" role="dialog" aria-label={asks[0].title}>
            <h3>{asks[0].title}</h3>
            <p>{asks[0].text}</p>
            <div className="gs-row">
              {[false, true].map((yes) => (
                <button
                  key={String(yes)}
                  className={yes ? 'go' : ''}
                  onClick={() => {
                    asks[0].done(yes);
                    setAsks((a) => a.slice(1));
                  }}
                >
                  {yes ? asks[0].yes : asks[0].no}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {(hud?.kicked || broke) && !menu && (
        <div className="gs-shade">
          <div className="gs-card" role="alertdialog" aria-label="Game stopped">
            <h3>{broke ? 'The game couldn’t start' : 'You left the game'}</h3>
            <p>{broke || hud?.kicked}</p>
            <div className="gs-row">
              <button onClick={onStop}>Stop</button>
              <button className="go" onClick={restart}>
                Play again
              </button>
            </div>
          </div>
        </div>
      )}

      {menu === 'menu' && (
        <div className="gs-shade" onClick={(e) => e.target === e.currentTarget && setMenu('')}>
          <div className="gs-card menu" role="dialog" aria-label="Game menu">
            <h3>{meta?.name ?? 'Paused'}</h3>
            <button className="gs-item go" onClick={() => setMenu('')}>
              <Ico d={I.play} fill /> Keep playing
            </button>
            <button className="gs-item" onClick={restart}>
              <Ico d={I.again} /> Restart the game
            </button>
            {!g?.m.input.off.has('ResetButton') && (
              <button className="gs-item" onClick={reset}>
                <Ico d={I.man} /> Reset character
              </button>
            )}
            <button className="gs-item" onClick={sound}>
              <Ico d={muted ? I.mute : I.loud} /> Sound: {muted ? 'off' : 'on'}
            </button>
            <button className="gs-item" onClick={() => setMenu('log')}>
              <Ico d={I.list} /> Script messages{lines.length ? ` (${lines.length})` : ''}
            </button>
            <button
              className={`gs-item ${erase ? 'sure' : ''}`}
              onClick={() => {
                if (!erase) return setErase(true);
                // The running game saves when it stops, so it is told to forget first.
                stage.current?.g.forget();
                ls.remove(SAVE(projectId));
                restart();
              }}
            >
              <Ico d={I.bin} /> {erase ? 'Tap again to erase your saved progress' : 'Erase saved progress'}
            </button>
            <button className="gs-item" onClick={onStop}>
              <Ico d={I.stop} fill /> Stop playing
            </button>
            <small>Play runs a copy: nothing you do here changes your game.</small>
          </div>
        </div>
      )}

      {menu === 'log' && (
        <div className="gs-shade" onClick={(e) => e.target === e.currentTarget && setMenu('')}>
          <div className="gs-card log" role="dialog" aria-label="Script messages">
            <h3>{errors.length ? `${errors.length} script problem${errors.length === 1 ? '' : 's'}` : 'Script messages'}</h3>
            <div className="gs-lines">
              {lines.length === 0 && <p>Nothing yet. What scripts print and any errors show up here.</p>}
              {[...errors, ...lines.filter((l) => l.kind !== 'error').reverse()].map((l) => (
                <div key={l.id} className={`gs-line ${l.kind}`}>
                  <small>
                    {where(l)}
                    {l.times > 1 ? ` · ${l.times}×` : ''}
                  </small>
                  {l.text}
                </div>
              ))}
            </div>
            <div className="gs-row">
              <button onClick={() => setMenu('')}>Keep playing</button>
              {errors.length > 0 && (
                <button className="go" onClick={fix}>
                  Ask Claude to fix it
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default GameView;

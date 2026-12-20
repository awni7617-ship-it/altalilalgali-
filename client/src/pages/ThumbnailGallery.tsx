// The Thumbnails page: every game's thumbnail and icon designs at a glance, with a way into the
// designer for each game, and what Roblox expects.

import { useEffect, useMemo, useState } from 'react';
import type { ProjectMeta } from '@shared/types';
import type { ThumbPreviews } from '@shared/thumbs';
import { api, timeAgo } from '../api';
import { AppHeader } from '../components/AppHeader';
import { Glyph } from '../studio/icons';

interface Row {
  project: ProjectMeta;
  previews: ThumbPreviews['items'];
}

export function ThumbnailGallery({ path, navigate }: { path: string; navigate: (to: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'designed' | 'todo'>('all');

  useEffect(() => {
    document.title = 'Thumbnails · Zest Studio';
    let live = true;
    (async () => {
      try {
        const [projects, keys] = await Promise.all([api.projects(), api.kvList('tp-')]);
        const have = new Set(keys.map((k) => k.key));
        const previews = await Promise.all(
          projects.map((p) => (have.has(`tp-${p.id}`) ? api.kvGet<ThumbPreviews>(`tp-${p.id}`).catch(() => null) : Promise.resolve(null))),
        );
        if (!live) return;
        setRows(
          projects
            .map((project, i) => ({ project, previews: (previews[i]?.items ?? []).filter((it) => typeof it.preview === 'string' && it.preview.startsWith('data:image/')) }))
            .sort((a, b) => Number(b.previews.length > 0) - Number(a.previews.length > 0) || b.project.updatedAt - a.project.updatedAt),
        );
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const shown = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (!query || r.project.name.toLowerCase().includes(query.toLowerCase())) &&
          (filter === 'all' || (filter === 'designed' ? r.previews.length > 0 : r.previews.length === 0)),
      ),
    [rows, query, filter],
  );
  const designed = rows?.filter((r) => r.previews.length).length ?? 0;
  const total = rows?.reduce((n, r) => n + r.previews.length, 0) ?? 0;

  return (
    <div className="dash">
      <AppHeader path={path} navigate={navigate} />
      <main className="dash-main gallery">
        <section className="gallery-hero">
          <div>
            <h1>Thumbnails &amp; icons</h1>
            <p className="muted">
              Pose a shot of your game, add a big title and stickers — or let Claude design it — then download PNGs at Roblox’s sizes. {rows && total > 0 && `${total} design${total === 1 ? '' : 's'} across ${designed} game${designed === 1 ? '' : 's'}.`}
            </p>
          </div>
          <div className="gallery-specs">
            <div>
              <b>Thumbnail</b>
              <span>1920 × 1080 · 16:9 · up to 10 per game</span>
            </div>
            <div>
              <b>Icon</b>
              <span>512 × 512 · shown small and rounded</span>
            </div>
            <p className="muted small">Upload them in the Roblox Creator Dashboard, in your experience’s settings (Icon and Thumbnails).</p>
          </div>
        </section>

        <div className="sec-head">
          <h2>Your games</h2>
          <div className="tf-seg small">
            {(
              [
                ['all', 'All'],
                ['designed', 'Designed'],
                ['todo', 'No thumbnail yet'],
              ] as const
            ).map(([id, label]) => (
              <button key={id} className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          <span className="grow" />
          {(rows?.length ?? 0) > 4 && <input className="search" placeholder="Search games" value={query} onChange={(e) => setQuery(e.target.value)} />}
        </div>

        {error && <div className="notice err">Couldn’t load your games: {error}</div>}
        {rows === null && !error ? (
          <div className="muted">Loading…</div>
        ) : rows && !rows.length ? (
          <div className="empty-state">
            No games yet. <a href="/">Make a game</a> first, then design its thumbnail here.
          </div>
        ) : (
          <div className="gallery-list">
            {shown.map((r) => (
              <GameRow key={r.project.id} row={r} onOpen={() => navigate(`/studio/${r.project.id}/thumbnails`)} />
            ))}
            {!shown.length && <div className="muted">No games match.</div>}
          </div>
        )}
      </main>
    </div>
  );
}

function GameRow({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const { project: p, previews } = row;
  const thumbs = previews.filter((x) => x.kind === 'thumbnail');
  const icons = previews.filter((x) => x.kind === 'icon');
  const [gameThumbOk, setGameThumbOk] = useState(true);
  return (
    <div className="g-row">
      <div className="g-head">
        <div className="g-game">
          <div className="g-game-pic">
            {gameThumbOk && (!__ARTIFACT__ || p.thumb) ? (
              <img src={__ARTIFACT__ ? p.thumb : `/api/projects/${p.id}/thumbnail?v=${p.updatedAt}`} alt="" loading="lazy" onError={() => setGameThumbOk(false)} />
            ) : (
              <Glyph name="part" size={18} />
            )}
          </div>
          <div>
            <b>{p.name}</b>
            <span className="muted small">
              {previews.length ? `${thumbs.length} thumbnail${thumbs.length === 1 ? '' : 's'} · ${icons.length} icon${icons.length === 1 ? '' : 's'}` : 'No designs yet'} · edited {timeAgo(p.updatedAt)}
            </span>
          </div>
        </div>
        <span className="grow" />
        <button className={`btn ${previews.length ? '' : 'primary'}`} onClick={onOpen}>
          <Glyph name={previews.length ? 'edit' : 'wand'} size={15} /> {previews.length ? 'Open designer' : 'Design a thumbnail'}
        </button>
      </div>
      {previews.length > 0 ? (
        <div className="g-strip">
          {[...thumbs, ...icons].map((it) => (
            <button key={it.id} className={`g-item kind-${it.kind}`} onClick={onOpen} title={`${it.name} · ${it.kind === 'icon' ? '512 × 512' : '1920 × 1080'}`}>
              <img src={it.preview} alt={it.name} loading="lazy" />
              <span>{it.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <button className="g-empty" onClick={onOpen}>
          <Glyph name="image" size={22} />
          <span>Make a click-worthy thumbnail and icon for {p.name}</span>
        </button>
      )}
    </div>
  );
}

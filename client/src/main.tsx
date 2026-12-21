import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { runtime } from './local/runtime';
import { allDrafts, restoreDrafts } from './route';
import './styles.css';
import './pages.css';
import './site.css';

function start(saved: Record<string, unknown> = {}) {
  if (__ARTIFACT__) {
    // A new version of the artifact reloads the page: come back to the same game and drafts.
    if (!location.hash && typeof saved.hash === 'string' && /^#(?:(?:play|game|thumbs)-[\w-]+|prefs(?:-[a-z]+)?|thumbnails)$/.test(saved.hash)) location.hash = saved.hash;
    restoreDrafts(saved.drafts);
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

const hot = __ARTIFACT__ ? runtime()?.hot : undefined;
if (hot) {
  hot.snapshot(() => ({ hash: location.hash, drafts: allDrafts() }));
  if (hot.ready) hot.ready(start);
  else start(hot.data ?? {});
} else start();

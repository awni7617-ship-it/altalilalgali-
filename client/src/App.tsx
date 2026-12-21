import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { api, type AuthStatus } from './api';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { DialogHost } from './components/Dialogs';
import { currentPath, go, ROUTE_EVENT } from './route';
import { autoLinkRoblox } from './lib/avatar';

// The studio pulls in three.js and CodeMirror — load it only when a game is opened.
const Studio = lazy(() => import('./studio/Studio').then((m) => ({ default: m.Studio })));
const PlayView = lazy(() => import('./play/PlayView').then((m) => ({ default: m.PlayView })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })));
const ThumbnailGallery = lazy(() => import('./pages/ThumbnailGallery').then((m) => ({ default: m.ThumbnailGallery })));
const AvatarPage = lazy(() => import('./pages/AvatarPage').then((m) => ({ default: m.AvatarPage })));

const Loading = ({ text }: { text?: string }) => (
  <div className="boot">
    <div className="spinner" />
    {text && <span>{text}</span>}
  </div>
);

function usePath() {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const on = () => setPath(currentPath());
    window.addEventListener(ROUTE_EVENT, on);
    return () => window.removeEventListener(ROUTE_EVENT, on);
  }, []);
  const navigate = useCallback((to: string) => {
    go(to);
    setPath(currentPath());
  }, []);
  return [path, navigate] as const;
}

export function App() {
  return (
    <>
      <Routes />
      <DialogHost />
    </>
  );
}

function Routes() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [failed, setFailed] = useState('');
  const [path, navigate] = usePath();

  const refresh = useCallback(() => {
    api
      .authStatus()
      .then(setAuth)
      .catch((e) => setFailed((e as Error).message));
  }, []);
  useEffect(refresh, [refresh]);

  // Plain <a href="/..."> links inside the app navigate without a reload.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest?.('a');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.hasAttribute('download')) return;
      if (__ARTIFACT__) {
        // In-app links are written as paths; the artifact routes on the hash instead.
        const raw = a.getAttribute('href') ?? '';
        if (!raw.startsWith('/')) return;
        e.preventDefault();
        navigate(raw);
        return;
      }
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;
      e.preventDefault();
      navigate(url.pathname + url.search);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [navigate]);

  // Signed in with Roblox: your avatar comes along (once; the Avatar page can refresh it).
  useEffect(() => {
    if (auth?.user) void autoLinkRoblox(auth.user);
  }, [auth?.user]);

  useEffect(() => {
    if (!auth) return;
    if (!auth.user && path !== '/login') navigate('/login');
    if (auth.user && path === '/login') navigate('/');
  }, [auth, path, navigate]);

  if (failed)
    return (
      <div className="boot">
        <div className="notice err">Can’t reach the Zest server: {failed}</div>
      </div>
    );
  if (!auth) return <div className="boot"><div className="spinner" /></div>;
  if (!auth.user) return <Login auth={auth} onLocal={refresh} />;

  const play = /^\/play\/([\w-]+)/.exec(path);
  if (play)
    return (
      <Suspense fallback={<Loading text="Joining your game…" />}>
        <PlayView key={play[1]} projectId={play[1]} auth={auth} navigate={navigate} />
      </Suspense>
    );
  const studio = /^\/studio\/([\w-]+)(\/thumbnails)?/.exec(path);
  if (studio)
    return (
      <Suspense fallback={<Loading text="Opening studio…" />}>
        <Studio key={studio[1]} projectId={studio[1]} auth={auth} view={studio[2] ? 'thumbs' : 'build'} navigate={navigate} />
      </Suspense>
    );
  if (path.startsWith('/settings'))
    return (
      <Suspense fallback={<Loading />}>
        <SettingsPage auth={auth} path={path} navigate={navigate} />
      </Suspense>
    );
  if (path.startsWith('/avatar'))
    return (
      <Suspense fallback={<Loading text="Getting your avatar…" />}>
        <AvatarPage auth={auth} path={path} navigate={navigate} />
      </Suspense>
    );
  if (path.startsWith('/thumbnails'))
    return (
      <Suspense fallback={<Loading />}>
        <ThumbnailGallery path={path} navigate={navigate} />
      </Suspense>
    );
  return <Dashboard auth={auth} path={path} navigate={navigate} />;
}

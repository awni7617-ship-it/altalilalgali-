// The header of the app's pages (not the studio): brand, page tabs, and whatever the page adds
// on the right (Claude status, account…).

import type { ReactNode } from 'react';
import { Glyph } from '../studio/icons';

const TABS = [
  { to: '/', label: 'Games', icon: 'home' as const, match: (p: string) => p === '/' },
  { to: '/avatar', label: 'Avatar', icon: 'user' as const, match: (p: string) => p.startsWith('/avatar') },
  { to: '/thumbnails', label: 'Thumbnails', icon: 'image' as const, match: (p: string) => p.startsWith('/thumbnails') },
  { to: '/settings', label: 'Settings', icon: 'settings' as const, match: (p: string) => p.startsWith('/settings') },
];

export function AppHeader({ path, navigate, children }: { path: string; navigate: (to: string) => void; children?: ReactNode }) {
  return (
    <>
    <header className="dash-head">
      <button className="brand" onClick={() => navigate('/')} title="Home">
        <span className="logo">Z</span>
        <span className="brand-name">Zest Studio</span>
      </button>
      <nav className="page-tabs">
        {TABS.map((t) => (
          <button key={t.to} className={t.match(path) ? 'on' : ''} onClick={() => navigate(t.to)}>
            <Glyph name={t.icon} size={15} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <span className="grow" />
      {children}
    </header>
    {/* Phones: the page tabs live at the bottom, under your thumb. */}
    <nav className="tabbar" aria-label="Pages">
      {TABS.map((t) => (
        <button key={t.to} className={t.match(path) ? 'on' : ''} onClick={() => navigate(t.to)}>
          <Glyph name={t.icon} size={21} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
    </>
  );
}

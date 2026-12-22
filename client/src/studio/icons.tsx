// Original, hand-made icon set for classes and tools.

import { CLASSES, type IconKey } from '@shared/classes';
import type { ReactElement, ReactNode } from 'react';

const S = (children: ReactNode, vb = '0 0 16 16') => (
  <svg viewBox={vb} width="16" height="16" aria-hidden="true">
    {children}
  </svg>
);

const cube = (top: string, left: string, right: string) => (
  <>
    <path d="M8 1.8 14 5 8 8.2 2 5Z" fill={top} />
    <path d="M2 5v6.2l6 3V8.2Z" fill={left} />
    <path d="M14 5v6.2l-6 3V8.2Z" fill={right} />
  </>
);

const doc = (fill: string, mark?: ReactNode) => (
  <>
    <path d="M3.5 1.5h6l3 3v10h-9Z" fill="#e8eef5" stroke="#9aa7b4" strokeWidth=".8" />
    <path d="M9.5 1.5v3h3" fill="none" stroke="#9aa7b4" strokeWidth=".8" />
    <rect x="5" y="7" width="6" height="1.2" rx=".5" fill={fill} />
    <rect x="5" y="9.4" width="4.5" height="1.2" rx=".5" fill={fill} />
    <rect x="5" y="11.8" width="5.5" height="1.2" rx=".5" fill={fill} />
    {mark}
  </>
);

const ICONS: Record<IconKey, ReactNode> = {
  game: S(<><circle cx="8" cy="8" r="6.5" fill="#3b82f6" /><path d="M4 8h8M8 4v8" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" /></>),
  workspace: S(<><circle cx="8" cy="8" r="6.3" fill="#2f9ee8" /><path d="M2.5 7.2c2 .9 4 .5 5.4-.6s3.6-1.4 5.6-.2M3.4 11c2.2-.8 3.8-.2 5.4.8 1.4.8 3 .6 4-.2" stroke="#9fe39a" strokeWidth="1.5" fill="none" /></>),
  players: S(<><circle cx="5.5" cy="5.5" r="2.3" fill="#7fb8ff" /><circle cx="10.8" cy="6" r="2" fill="#4f93e8" /><path d="M1.5 13.5c.4-3 2-4.3 4-4.3s3.6 1.3 4 4.3ZM8.5 13.5c.3-2.4 1.5-3.6 2.3-3.6 1.6 0 2.9 1.2 3.2 3.6Z" fill="#7fb8ff" /></>),
  lighting: S(<><circle cx="8" cy="8" r="3.3" fill="#ffc531" /><g stroke="#ffc531" strokeWidth="1.4" strokeLinecap="round"><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6 13 13M3 13l1.4-1.4M11.6 4.4 13 3" /></g></>),
  replicated: S(<><rect x="1.5" y="3" width="13" height="10" rx="1.6" fill="#36b37e" /><path d="M5 8h6M9 6l2 2-2 2" stroke="#fff" strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></>),
  server: S(<><rect x="2" y="1.8" width="12" height="5.4" rx="1.2" fill="#5b6b7f" /><rect x="2" y="8.8" width="12" height="5.4" rx="1.2" fill="#5b6b7f" /><circle cx="4.6" cy="4.5" r=".9" fill="#5ef0a0" /><circle cx="4.6" cy="11.5" r=".9" fill="#5ef0a0" /></>),
  storage: S(<><path d="M2 5.5 8 2.5l6 3v6l-6 3-6-3Z" fill="#a27b4f" /><path d="M2 5.5l6 3 6-3M8 8.5v6" stroke="#6e5232" strokeWidth=".9" fill="none" /></>),
  gui: S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="#2b3746" stroke="#6c8bb0" /><rect x="3.3" y="4.5" width="4.5" height="3" rx=".6" fill="#ffb84d" /><rect x="3.3" y="9" width="9.4" height="2.4" rx=".6" fill="#4fa3ff" /></>),
  pack: S(<><path d="M3 5.5h10l-1 8.5H4Z" fill="#c98b4a" /><path d="M5.5 5.5V4a2.5 2.5 0 0 1 5 0v1.5" stroke="#8f5c28" strokeWidth="1.3" fill="none" /></>),
  player: S(<><circle cx="8" cy="4.6" r="2.7" fill="#ffcf9a" /><path d="M3 14.5c.4-3.8 2.4-5.6 5-5.6s4.6 1.8 5 5.6Z" fill="#4f93e8" /></>),
  sound: S(<><path d="M2 6h3l4-3.2v10.4L5 10H2Z" fill="#a78bfa" /><path d="M11 5.2a4 4 0 0 1 0 5.6M12.8 3.6a6.3 6.3 0 0 1 0 8.8" stroke="#a78bfa" strokeWidth="1.3" fill="none" strokeLinecap="round" /></>),
  teams: S(<><path d="M3 2v12" stroke="#cfd8e3" strokeWidth="1.3" /><path d="M3.6 2.5h9l-2 3 2 3h-9Z" fill="#ef5350" /></>),
  camera: S(<><rect x="1.5" y="4.5" width="9.5" height="7" rx="1.3" fill="#8fa3b8" /><path d="m11 7 3.5-2v6L11 9Z" fill="#8fa3b8" /></>),
  part: S(cube('#c6ccd4', '#8d96a1', '#a9b1bb')),
  wedge: S(<><path d="M2 12.5 8 15l6-2.5L8 3.5Z" fill="#a9b1bb" /><path d="M2 12.5 8 3.5V15Z" fill="#8d96a1" /></>),
  cornerwedge: S(<><path d="M2 11.5 8 14.5l6-3L12 3Z" fill="#a9b1bb" /><path d="M2 11.5 12 3 8 14.5Z" fill="#c6ccd4" /></>),
  sphere: S(<><circle cx="8" cy="8" r="6" fill="#a9b1bb" /><circle cx="6" cy="6" r="2.2" fill="#d8dde3" /></>),
  cylinder: S(<><path d="M3 4v8c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V4" fill="#8d96a1" /><ellipse cx="8" cy="4" rx="5" ry="2.2" fill="#c6ccd4" /></>),
  spawn: S(<><path d="M8 1.8 14 5 8 8.2 2 5Z" fill="#9aa3ad" /><path d="M2 5v3l6 3.2V8.2ZM14 5v3l-6 3.2V8.2Z" fill="#6f7882" /><path d="M8 3.2v3.4M6.3 4.9h3.4" stroke="#ffe066" strokeWidth="1.3" /></>),
  seat: S(<><path d="M3 9h10v2H3Z" fill="#b07a45" /><path d="M10.5 3h2v6h-2Z" fill="#c98b4a" /><path d="M4 11v3M12 11v3" stroke="#7a5230" strokeWidth="1.4" /></>),
  model: S(<><path d="M5 1.8 9 4 5 6.2 1 4Z" fill="#c6ccd4" /><path d="M1 4v4l4 2.2V6.2ZM9 4v4l-4 2.2V6.2Z" fill="#8d96a1" /><path d="M11 6.8 15 9l-4 2.2L7 9Z" fill="#c6ccd4" /><path d="M7 9v4l4 2.2v-4ZM15 9v4l-4 2.2v-4Z" fill="#8d96a1" /></>),
  folder: S(<><path d="M1.5 4a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z" fill="#e7b74c" /><path d="M1.5 6h13v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z" fill="#f4cd63" /></>),
  config: S(<><circle cx="8" cy="8" r="2.4" fill="none" stroke="#9fb0c3" strokeWidth="1.6" /><path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2M3.4 3.4 5 5M11 11l1.6 1.6M3.4 12.6 5 11M11 5l1.6-1.6" stroke="#9fb0c3" strokeWidth="1.6" strokeLinecap="round" /></>),
  script: S(doc('#4a9bf0', <circle cx="12" cy="12.5" r="2.6" fill="#4a9bf0" stroke="#fff" strokeWidth=".8" />)),
  localscript: S(doc('#45c486', <circle cx="12" cy="12.5" r="2.6" fill="#45c486" stroke="#fff" strokeWidth=".8" />)),
  modulescript: S(doc('#b07cf0', <rect x="9.6" y="10.1" width="4.8" height="4.8" rx="1" fill="#b07cf0" stroke="#fff" strokeWidth=".8" />)),
  remote: S(<><path d="M2 5.5h9M8.5 3l2.5 2.5L8.5 8M14 10.5H5M7.5 8 5 10.5 7.5 13" stroke="#f5a623" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></>),
  remotefn: S(<><path d="M2 5.5h9M8.5 3l2.5 2.5L8.5 8M14 10.5H5M7.5 8 5 10.5 7.5 13" stroke="#e05cad" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></>),
  bindable: S(<><circle cx="4.5" cy="8" r="2.5" fill="none" stroke="#8fd16a" strokeWidth="1.6" /><circle cx="11.5" cy="8" r="2.5" fill="none" stroke="#8fd16a" strokeWidth="1.6" /><path d="M7 8h2" stroke="#8fd16a" strokeWidth="1.6" /></>),
  value: S(<><rect x="1.5" y="4" width="13" height="8" rx="2" fill="#3c4a5c" stroke="#6f8aa8" /><text x="8" y="10.6" fontSize="6.5" textAnchor="middle" fill="#cfe3ff" fontFamily="monospace" fontWeight="bold">123</text></>),
  light: S(<><path d="M8 1.5a4.5 4.5 0 0 0-2.6 8.2V11.5h5.2V9.7A4.5 4.5 0 0 0 8 1.5Z" fill="#ffe066" /><rect x="5.6" y="12.3" width="4.8" height="2.2" rx=".7" fill="#9aa3ad" /></>),
  particles: S(<><circle cx="4" cy="11" r="1.6" fill="#ff9f43" /><circle cx="8" cy="7" r="1.3" fill="#ffd166" /><circle cx="11.5" cy="4" r="1.1" fill="#ffe8a3" /><circle cx="11" cy="10" r="1" fill="#ffd166" /><circle cx="5.5" cy="4.5" r=".8" fill="#ffe8a3" /></>),
  prompt: S(<><rect x="2" y="2" width="12" height="12" rx="3" fill="#1f2937" stroke="#e5e7eb" /><text x="8" y="11.2" fontSize="8" textAnchor="middle" fill="#fff" fontFamily="sans-serif" fontWeight="bold">E</text></>),
  click: S(<><path d="M5 2.5v9l2.3-2.1 1.6 3.8 1.7-.7-1.6-3.7 3.1-.2Z" fill="#fff" stroke="#333" strokeWidth=".8" strokeLinejoin="round" /></>),
  decal: S(<><rect x="2" y="2" width="12" height="12" rx="1.5" fill="#4b5d73" /><circle cx="6" cy="6" r="1.6" fill="#ffe066" /><path d="m2.5 13 4-4.5 3 3 2-2 2.5 3.5" fill="#76c893" /></>),
  screengui: S(<><rect x="1.5" y="2.5" width="13" height="9" rx="1.2" fill="#3a7bd5" /><rect x="6" y="12" width="4" height="1.8" fill="#8fa3b8" /><rect x="4" y="13.5" width="8" height="1" rx=".5" fill="#8fa3b8" /></>),
  billboard: S(<><rect x="2" y="2" width="12" height="7" rx="1.2" fill="#3a7bd5" /><path d="M8 9v5" stroke="#8fa3b8" strokeWidth="1.5" /><path d="M4.5 5.5h7" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" /></>),
  frame: S(<rect x="2" y="3" width="12" height="10" rx="1.2" fill="none" stroke="#6fb1ff" strokeWidth="1.6" />),
  text: S(<><rect x="1.5" y="3" width="13" height="10" rx="1.2" fill="#2b3746" /><text x="8" y="11.3" fontSize="8" textAnchor="middle" fill="#cfe3ff" fontFamily="serif" fontWeight="bold">T</text></>),
  button: S(<><rect x="1.5" y="4" width="13" height="8" rx="3" fill="#4fa3ff" /><path d="M5 8h6" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" /></>),
  textbox: S(<><rect x="1.5" y="4" width="13" height="8" rx="1.2" fill="#1d2633" stroke="#6f8aa8" /><path d="M5 6v4" stroke="#cfe3ff" strokeWidth="1.2" /></>),
  image: S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.3" fill="#2b3746" /><circle cx="5.5" cy="6" r="1.5" fill="#ffd166" /><path d="m2 13 4.3-4.6 2.9 3 2.1-2 3.2 3.6" fill="#76c893" /></>),
  scroll: S(<><rect x="1.5" y="2" width="13" height="12" rx="1.2" fill="none" stroke="#6fb1ff" strokeWidth="1.4" /><rect x="11" y="4" width="2" height="5" rx="1" fill="#6fb1ff" /></>),
  uimod: S(<><path d="M2.5 13.5V6a3.5 3.5 0 0 1 3.5-3.5h7.5" fill="none" stroke="#b39ddb" strokeWidth="1.8" strokeLinecap="round" /><circle cx="12" cy="12" r="2" fill="#b39ddb" /></>),
  tool: S(<><path d="M3 13 10 6" stroke="#9aa3ad" strokeWidth="2.2" strokeLinecap="round" /><path d="M9 3.5 12.5 7 14 2Z" fill="#cfd8e3" /><path d="M2.4 13.6 4 15l1.2-1.2-1.6-1.4Z" fill="#8f5c28" /></>),
  sky: S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="#5aa9e6" /><circle cx="11" cy="6" r="1.8" fill="#ffe066" /><path d="M3 10.5a2 2 0 0 1 3.4-1.4 2.3 2.3 0 0 1 4.1 1.4Z" fill="#fff" /></>),
  atmosphere: S(<><path d="M2 6h9a2 2 0 1 0-2-2M2 9.5h11a2 2 0 1 1-2 2M2 13h6" stroke="#9fd3ff" strokeWidth="1.5" fill="none" strokeLinecap="round" /></>),
  fire: S(<path d="M8 1.5c.5 2.5 3.5 3.8 3.5 7.4A3.6 3.6 0 0 1 8 14.5a3.6 3.6 0 0 1-3.5-3.6c0-2 1.2-2.8 1.6-4.4.9 1 1 2 1 2.6C8.6 7.6 7.4 4.2 8 1.5Z" fill="#ff8c42" />),
  attachment: S(<><circle cx="8" cy="8" r="3" fill="#58d68d" stroke="#1e8449" strokeWidth="1" /><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" stroke="#58d68d" strokeWidth="1.3" strokeLinecap="round" /></>),
  beam: S(<><circle cx="3" cy="12.5" r="1.8" fill="#58d68d" /><circle cx="13" cy="3.5" r="1.8" fill="#58d68d" /><path d="M3.6 11.4c3-1.4 4.5-4.6 8.8-6.8" stroke="#7fd4ff" strokeWidth="2.6" strokeLinecap="round" opacity=".85" /></>),
  effect: S(<><rect x="1.5" y="3" width="13" height="10" rx="1.6" fill="#2d3748" /><circle cx="8" cy="8" r="3.2" fill="#ffe8a3" /><circle cx="8" cy="8" r="4.8" fill="none" stroke="#ffd166" strokeOpacity=".45" strokeWidth="1.4" /></>),
  humanoid: S(<><circle cx="8" cy="3.6" r="2.1" fill="#ffd27f" /><rect x="5.3" y="6.2" width="5.4" height="4.6" rx=".8" fill="#4f93e8" /><path d="M5.3 11h2.2v3.5H5.3ZM8.5 11h2.2v3.5H8.5Z" fill="#3a6fb5" /><path d="M3.4 6.6h1.6v3.6H3.4ZM11 6.6h1.6v3.6H11Z" fill="#ffd27f" /></>),
  weld: S(<><rect x="1.5" y="5" width="6" height="6" rx="1" fill="#a9b1bb" /><rect x="8.5" y="5" width="6" height="6" rx="1" fill="#8d96a1" /><path d="M6.5 8h3" stroke="#ffb84d" strokeWidth="2.2" strokeLinecap="round" /></>),
  anim: S(<><rect x="1.5" y="3" width="13" height="10" rx="1.6" fill="#3b3f58" /><path d="M6.3 5.6v4.8L10.4 8Z" fill="#9b8cff" /></>),
  highlight: S(<><rect x="3" y="3" width="10" height="10" rx="1.5" fill="#ff5d5d" fillOpacity=".35" stroke="#fff" strokeWidth="1.4" /><rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="none" stroke="#ff8a8a" strokeOpacity=".5" /></>),
};

export function ClassIcon({ cls }: { cls: string }) {
  const key = CLASSES[cls]?.icon;
  if (key) return ICONS[key] as ReactElement;
  if (/Part|Operation|Union/.test(cls)) return ICONS.part as ReactElement;
  return ICONS.folder as ReactElement;
}

export function Icon({ name }: { name: IconKey }) {
  return ICONS[name] as ReactElement;
}

// ---- toolbar glyphs (larger, line style) ---------------------------------------------------

const T = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const ToolGlyph = {
  select: T(<path d="M6 3.5v14l3.6-3.3 2.6 5.8 2.4-1-2.6-5.7 4.9-.3Z" fill="currentColor" fillOpacity=".15" />),
  move: T(<><path d="M12 3v18M3 12h18" /><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></>),
  scale: T(<><rect x="4" y="9" width="11" height="11" rx="1" /><path d="M13 4h7v7M20 4l-8 8" /></>),
  rotate: T(<><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v4.5h-4.5" /></>),
  play: T(<path d="M8 5.5v13l10-6.5Z" fill="currentColor" />),
  stop: T(<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" />),
  part: T(<><path d="M12 3 20 7.5 12 12 4 7.5Z" /><path d="M4 7.5v9L12 21V12M20 7.5v9L12 21" /></>),
  script: T(<><path d="M6 3h9l4 4v14H6Z" /><path d="M9 11h7M9 14.5h7M9 18h4" /></>),
  gui: T(<><rect x="3" y="4" width="18" height="14" rx="2" /><path d="M7 9h6M7 13h10" /></>),
  download: T(<><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M4 18v2h16v-2" /></>),
  upload: T(<><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" /><path d="M4 18v2h16v-2" /></>),
  group: T(<><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="13" width="8" height="8" rx="1" /><path d="M7 15v3h3M17 9V6h-3" /></>),
  ungroup: T(<><rect x="3" y="3" width="8" height="8" rx="1" strokeDasharray="2 2" /><rect x="13" y="13" width="8" height="8" rx="1" /></>),
  anchor: T(<><circle cx="12" cy="5" r="2" /><path d="M12 7v14M5 13a7 7 0 0 0 14 0M8 10h8" /></>),
  lock: T(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  color: T(<><path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.2-1-1.5-1-2.5 0-.8.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4c0-4.6-4-8.3-9-8.3Z" /><circle cx="7.5" cy="11" r="1" fill="currentColor" /><circle cx="10" cy="7" r="1" fill="currentColor" /><circle cx="15" cy="7.5" r="1" fill="currentColor" /></>),
  material: T(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v6M15 9v6M9 15v6" /></>),
  copy: T(<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>),
  paste: T(<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h6" /></>),
  cut: T(<><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M7.8 16.2 18 4M16.2 16.2 6 4" /></>),
  duplicate: T(<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M14 11v6M11 14h6M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>),
  undo: T(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>),
  redo: T(<><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>),
  publish: T(<><path d="M12 3c3 2.5 4.5 5.5 4.5 9l-2 3h-5l-2-3c0-3.5 1.5-6.5 4.5-9Z" /><circle cx="12" cy="10" r="1.5" /><path d="M9.5 15 8 20l4-2 4 2-1.5-5" /></>),
  sparkle: T(<><path d="M12 3c.6 4 2 5.4 6 6-4 .6-5.4 2-6 6-.6-4-2-5.4-6-6 4-.6 5.4-2 6-6Z" fill="currentColor" fillOpacity=".2" /><path d="M19 15c.3 1.8.9 2.4 2.5 2.7-1.6.3-2.2.9-2.5 2.6-.3-1.7-.9-2.3-2.5-2.6 1.6-.3 2.2-.9 2.5-2.7Z" /></>),
  explorer: T(<><path d="M4 4h6v4H4zM10 14h6v4h-6zM14 6h6v4h-6z" /><path d="M7 8v8h3M10 8h4" /></>),
  properties: T(<><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="1.7" fill="currentColor" /><circle cx="15" cy="12" r="1.7" fill="currentColor" /><circle cx="7" cy="18" r="1.7" fill="currentColor" /></>),
  output: T(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3M12 15h5" /></>),
  grid: T(<><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /><rect x="3" y="3" width="18" height="18" rx="1" /></>),
  focus: T(<><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><circle cx="12" cy="12" r="3" /></>),
  insert: T(<><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>),
  link: T(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  home: T(<><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /></>),
  plus: T(<path d="M12 5v14M5 12h14" />),
  close: T(<path d="M6 6l12 12M18 6 6 18" />),
  camera: T(<><path d="M4 8h3l2-2.5h6L17 8h3v11H4Z" /><circle cx="12" cy="13" r="3.5" /></>),
  chat: T(<path d="M5 5h14v10H10l-4 4v-4H5Z" />),
  screen: T(<><rect x="3" y="4" width="18" height="12.5" rx="2" /><path d="M8.5 20.5h7M12 16.5v4" /></>),
  users: T(<><rect x="5.5" y="4" width="7" height="6" rx="1.5" /><path d="M3 20v-4a3.5 3.5 0 0 1 3.5-3.5h5A3.5 3.5 0 0 1 15 16v4M15.5 4.5h2A1.5 1.5 0 0 1 19 6v2.5A1.5 1.5 0 0 1 17.5 10h-2M18 13a3 3 0 0 1 3 3v4" /></>),
  settings: T(<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>),
  logout: T(<><path d="M14 4h5v16h-5" /><path d="M10 8l-4 4 4 4M6 12h10" /></>),
  trash: T(<><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></>),
  edit: T(<><path d="M4 20h4L19 9l-4-4L4 16Z" /><path d="M13 7l4 4" /></>),
  send: T(<path d="M4 12 20 4l-6 16-2.5-6.5Z" />),
  terrain: T(<><path d="M3 18 9 9l4 5 3-3 5 7Z" /><circle cx="17" cy="6" r="2" /></>),
  light: T(<><path d="M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3Z" /><path d="M9.5 20.5h5" /></>),
  check: T(<path d="m5 12.5 4.5 4.5L19 7" />),
  image: T(<><rect x="3" y="4.5" width="18" height="15" rx="2" /><circle cx="8.5" cy="9.5" r="1.8" /><path d="m3.5 17 5-5 4 4 3-3 5 5" /></>),
  book: T(<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5Z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M8 7.5h8M8 11h6" /></>),
  star: T(<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8Z" />),
  pin: T(<><path d="M9 3h6l-1 6 3 3H7l3-3Z" /><path d="M12 12v9" /></>),
  search: T(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>),
  layers: T(<><path d="M12 3 21 8l-9 5-9-5Z" /><path d="m3 12.5 9 5 9-5M3 17l9 5 9-5" /></>),
  text: T(<><path d="M5 6V4h14v2M12 4v16M9 20h6" /></>),
  shape: T(<><path d="m12 3 2.4 5 5.6.6-4.2 3.8 1.2 5.6L12 15.2 7 18l1.2-5.6L4 8.6 9.6 8Z" fill="currentColor" fillOpacity=".15" /></>),
  file: T(<><path d="M6 3h8l4 4v14H6Z" /><path d="M14 3v4h4" /></>),
  eye: T(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>),
  eyeOff: T(<><path d="M4 4l16 16M10 6a9 9 0 0 1 2-.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-2.6 3.3M6.6 7.6A16 16 0 0 0 2.5 12S6 18.5 12 18.5c1.7 0 3.2-.5 4.4-1.2" /></>),
  up: T(<path d="m6 15 6-6 6 6" />),
  down: T(<path d="m6 9 6 6 6-6" />),
  wand: T(<><path d="m4 20 11-11M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1ZM19 11l.6 1.2 1.2.6-1.2.6L19 15l-.6-1.6-1.2-.6 1.2-.6Z" /></>),
  user: T(<><rect x="8" y="3" width="8" height="7" rx="1.6" /><path d="M5 21v-5.5A3.5 3.5 0 0 1 8.5 12h7a3.5 3.5 0 0 1 3.5 3.5V21" /></>),
};

export type GlyphName = keyof typeof ToolGlyph;

export function Glyph({ name, size = 18, className }: { name: GlyphName; size?: number; className?: string }) {
  return (
    <span className={`glyph ${className ?? ''}`} style={{ width: size, height: size }}>
      {ToolGlyph[name]}
    </span>
  );
}

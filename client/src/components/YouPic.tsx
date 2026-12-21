// Your little picture: the headshot from Roblox, or your initial on your skin color.

import { useAvatar } from '../lib/avatar';

export function YouPic({ size, fallback = '' }: { size: number; fallback?: string }) {
  const prefs = useAvatar((s) => s.prefs);
  const name = prefs.tag || prefs.roblox?.displayName || fallback;
  if (prefs.picture) return <img className="you-pic" src={prefs.picture} width={size} height={size} alt="" />;
  return (
    <span className="you-pic" style={{ width: size, height: size, background: prefs.look.skin, fontSize: size * 0.45 }} aria-hidden="true">
      {(name.trim()[0] || '☺').toUpperCase()}
    </span>
  );
}

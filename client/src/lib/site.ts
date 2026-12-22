// Website or personal studio? Set once, from the sign-in status, before anything else is shown.

import type { ClaudeStatus } from '../api';

let site = false;
let priv = false;
let own = false;
let contactLine = '';

export function setSite(o: { site?: boolean; private?: boolean; ownLogin?: boolean; contact?: string }) {
  site = !!o.site;
  priv = !!o.private;
  own = !!o.ownLogin;
  contactLine = o.contact ?? '';
}
/** True on the website, where Claude runs on each person's own computer (or in their Claude app). */
export const isSite = () => site;
/** Only the owner and the people they add can sign in. */
export const isPrivate = () => priv;
/** People here have a name and a password of this site instead of a Roblox sign-in. */
export const ownLogin = () => own;
/** How to reach whoever runs this website (an email or a link), '' when they haven't said. */
export const siteContact = () => contactLine;
/** No computer is linked, but the Claude app has this account's Zest connector: messages are handed over to it. */
export const buildsInApp = (s: ClaudeStatus | null) => site && !!s?.app && s.connect === 'none';

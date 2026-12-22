// A private site: one owner (the first to sign in, or OWNER_ROBLOX_USER) and the people the owner adds
// in Settings. Nobody else can come in. They sign in with a name and password (server/accounts.ts), or
// with Roblox when the site has a Roblox app.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, OWN_LOGIN, PRIVATE, ROBLOX } from './config';

export interface Player {
  /** Known from the start when Roblox could be asked, otherwise from their first sign-in. */
  userId?: string;
  username: string;
  displayName?: string;
  /** Own accounts only: the scrambled password, and the scrambled code of an invite link that is still open. */
  password?: string;
  invite?: string;
  inviteUntil?: number;
}
interface People {
  owner?: Player;
  players: Player[];
  /** Own accounts only: people who were removed. Added again under the same name, they get their games back. */
  former?: Player[];
}
type Info = { userId: string; username: string; displayName?: string };

export const MAX_PLAYERS = 20;
const FILE = path.join(DATA_DIR, OWN_LOGIN ? 'members.json' : 'people.json');
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isThem = (p: Player, who: Info) => (p.userId ? p.userId === who.userId : same(p.username, who.username));

let cache: People | undefined;
export function people(): People {
  if (!cache) {
    try {
      cache = JSON.parse(fs.readFileSync(FILE, 'utf8')) as People;
    } catch {
      cache = { players: [] };
    }
    // The owner was changed in the site's settings: the old one makes room.
    const want = OWN_LOGIN ? '' : ROBLOX.owner;
    if (want && cache.owner && cache.owner.userId !== want && !same(cache.owner.username, want)) cache.owner = undefined;
  }
  return cache;
}
function save(p: People) {
  cache = p;
  const tmp = `${FILE}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(p, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/** Someone signs in: may they come in? Remembers their Roblox id, so a new username changes nothing. */
export function admit(who: Info): boolean {
  if (!PRIVATE) return true;
  const p = people();
  const me: Player = { userId: who.userId, username: who.username, displayName: who.displayName };
  if (!p.owner ? !ROBLOX.owner || ROBLOX.owner === who.userId || same(ROBLOX.owner, who.username) : isThem(p.owner, who)) {
    save({ owner: me, players: p.players.filter((x) => !isThem(x, who)) });
    return true;
  }
  if (!p.players.some((x) => isThem(x, who))) return false;
  save({ ...p, players: p.players.map((x) => (isThem(x, who) ? me : x)) });
  return true;
}

/** Checked on every request: removing someone ends their sessions, links and keys at once. */
export function mayUse(userId: string): boolean {
  return !PRIVATE || isOwner(userId) || people().players.some((p) => p.userId === userId);
}
export const isOwner = (userId: string) => PRIVATE && people().owner?.userId === userId;

export function addPlayer(who: Player) {
  const p = people();
  const them = (x: Player) => (x.userId && who.userId ? x.userId === who.userId : same(x.username, who.username));
  if ((p.owner && them(p.owner)) || p.players.some(them)) throw new Error(`@${who.username} can already use this Zest.`);
  if (p.players.length >= MAX_PLAYERS) throw new Error(`You can add up to ${MAX_PLAYERS} people.`);
  save({ ...p, players: [...p.players, { userId: who.userId, username: who.username, displayName: who.displayName }] });
}

/** `forget`: they deleted their account, so there is nothing to come back to. */
export function removePlayer(username: string, forget = false): Player | undefined {
  const p = people();
  const gone = p.players.find((x) => same(x.username, username));
  if (!gone) return undefined;
  const former = OWN_LOGIN && !forget ? [...(p.former ?? []), { userId: gone.userId, username: gone.username }].slice(-50) : p.former;
  save({ ...p, players: p.players.filter((x) => x !== gone), former });
  return gone;
}

// ---- own accounts ------------------------------------------------------------------------------

export const NAME_RULE = 'Type a name of 2 to 20 letters or numbers.';
/** A name as it is kept ('' when it isn't one). Any language's letters; spaces, dots, dashes and underscores inside. */
export function cleanName(v: unknown): string {
  const name = typeof v === 'string' ? v.normalize('NFKC').trim().replace(/^@/, '').replace(/\s+/g, ' ') : '';
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{1,19}$/u.test(name) ? name : '';
}
/** Accounts are numbered, like Roblox's: the number is the folder their games are in. */
const newId = () => String(crypto.randomInt(1e13, 9e13));
const everyone = () => (people().owner ? [people().owner!, ...people().players] : people().players);

export const findPlayer = (name: string) => everyone().find((p) => same(p.username, name));
export const invited = (hash: string) => everyone().find((p) => p.invite === hash && (p.inviteUntil ?? 0) > Date.now());

export function newOwner(username: string, password: string): Player {
  const owner: Player = { userId: newId(), username, displayName: username, password };
  save({ ...people(), owner });
  return owner;
}

export function inviteByName(username: string): Player {
  if (findPlayer(username)) throw new Error(`${username} is already on the list.`);
  const before = people().former?.find((p) => same(p.username, username));
  addPlayer({ userId: before?.userId ?? newId(), username, displayName: username });
  const p = people();
  save({ ...p, former: p.former?.filter((x) => x !== before) });
  return findPlayer(username)!;
}

export function updatePlayer(userId: string, change: Partial<Player>): Player | undefined {
  const p = people();
  const next = (x: Player) => (x.userId === userId ? { ...x, ...change } : x);
  save({ ...p, owner: p.owner && next(p.owner), players: p.players.map(next) });
  return everyone().find((x) => x.userId === userId);
}

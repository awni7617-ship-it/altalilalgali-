// A private site: one owner (OWNER_ROBLOX_USER, or else the first Roblox account that signs in) and
// the people the owner adds in Settings. Nobody else can sign in.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PRIVATE, ROBLOX } from './config';

export interface Player {
  /** Known from the start when Roblox could be asked, otherwise from their first sign-in. */
  userId?: string;
  username: string;
  displayName?: string;
}
interface People {
  owner?: Player;
  players: Player[];
}
type Info = { userId: string; username: string; displayName?: string };

export const MAX_PLAYERS = 20;
const FILE = path.join(DATA_DIR, 'people.json');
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
    const want = ROBLOX.owner;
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

export function removePlayer(username: string): Player | undefined {
  const p = people();
  const gone = p.players.find((x) => same(x.username, username));
  if (gone) save({ ...p, players: p.players.filter((x) => x !== gone) });
  return gone;
}

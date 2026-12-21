// Your avatar: how your character looks in Play, and the Roblox account it comes from.
// Kept as one small JSON value (key "avatar") so the self-hosted app and the artifact share it.

/** The rig's 15 body parts (like Roblox's R15), each on its own bone. */
export const BODY_PARTS = [
  'Head',
  'UpperTorso',
  'LowerTorso',
  'LeftUpperArm',
  'LeftLowerArm',
  'LeftHand',
  'RightUpperArm',
  'RightLowerArm',
  'RightHand',
  'LeftUpperLeg',
  'LeftLowerLeg',
  'LeftFoot',
  'RightUpperLeg',
  'RightLowerLeg',
  'RightFoot',
] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

export const HAIRS = ['HairShort', 'HairSpiky', 'HairLong', 'HairBun'] as const;
export const HATS = ['Cap', 'HardHat', 'WizardHat', 'Beret', 'Beanie', 'Crown', 'Headset'] as const;
export const FACES = ['smile', 'grin', 'happy', 'wink', 'focus', 'cool', 'surprised'] as const;
export type Hair = (typeof HAIRS)[number];
export type Hat = (typeof HATS)[number];
export type Face = (typeof FACES)[number];
export type Sleeves = 'short' | 'long' | 'none';

/** Body colors, like a Roblox avatar's: one per region. */
export interface BodyColors {
  head: string;
  torso: string;
  leftArm: string;
  rightArm: string;
  leftLeg: string;
  rightLeg: string;
}
export const BODY_REGIONS: (keyof BodyColors)[] = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

/** How a character looks. Clothes are solid colors over the body colors. */
export interface Look {
  skin: string;
  shirt?: string | null;
  pants?: string | null;
  shoes?: string | null;
  sleeves?: Sleeves;
  hair?: Hair | null;
  hairColor?: string;
  hat?: Hat | null;
  hatColor?: string;
  face?: Face;
  glasses?: boolean;
  /** Per-region body colors (from Roblox); skin fills in the rest. */
  body?: Partial<BodyColors>;
}

export const DEFAULT_LOOK: Look = { skin: '#f5cd9b', shirt: '#2f7de1', pants: '#2b2f3a', shoes: '#1d1f26', sleeves: 'short', hair: 'HairShort', hairColor: '#3b2a20', face: 'smile' };

/** The Roblox account your avatar is linked to. */
export interface RobloxLink {
  userId?: string;
  /** @username */
  name: string;
  displayName: string;
  /** How it was linked: signed in with Roblox, looked up by name, or typed in (the artifact can't reach Roblox). */
  source: 'signin' | 'lookup' | 'typed';
  at: number;
}

/** Your real 3D avatar's files (from Roblox through the self-hosted app, or imported). */
export interface AvatarModel {
  /** Where the files are: a folder URL ending in /, or blank when every name below is a full URL. */
  base: string;
  obj: string;
  mtl?: string;
  /** File name in the .mtl → URL (when the files are not all under base). */
  files?: Record<string, string>;
  /** Which way the avatar faces in the file, on the ground plane (x, z). Roblox characters face -Z. */
  front?: [number, number];
  from: 'roblox' | 'import';
  at: number;
}

export interface AvatarPrefs {
  look: Look;
  roblox: RobloxLink | null;
  /** A small square picture of you (data: URL), for the home screen and player list. */
  picture?: string;
  /** Wear the real 3D avatar in Play when there is one. */
  use3d: boolean;
  model?: AvatarModel | null;
  /** Name over your head (blank: your Roblox display name, then your sign-in name). */
  tag?: string;
}

export const AVATAR_KEY = 'avatar';

/** What the self-hosted app finds out about a Roblox account (public avatar info, no password). */
export interface RobloxAvatarInfo {
  link: RobloxLink;
  /** Body colors from the avatar. */
  body: Partial<BodyColors>;
  /** Small headshot (data: URL). */
  picture?: string;
  /** Full-body picture (data: URL), for Claude to match clothes and hair. */
  full?: string;
  /** The 3D avatar's files, served by the app. */
  model?: AvatarModel | null;
  avatarType?: string;
  /** What went wrong with the optional parts (the 3D model, pictures). */
  notes: string[];
}

export const DEFAULT_AVATAR: AvatarPrefs = { look: DEFAULT_LOOK, roblox: null, use3d: true, model: null };

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, fallback?: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback);
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T | null | undefined) => (list.includes(v as T) ? (v as T) : fallback);

/** A look from untrusted JSON (saved data, Claude's answer): bad fields fall back to the defaults. */
export function normalizeLook(v: unknown, base: Look = DEFAULT_LOOK): Look {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const body: Partial<BodyColors> = {};
  const b = (o.body && typeof o.body === 'object' ? o.body : {}) as Record<string, unknown>;
  for (const r of BODY_REGIONS) {
    const c = hex(b[r]);
    if (c) body[r] = c;
  }
  const nullable = (key: string, list: readonly string[] | null, fallback: string | null | undefined) => {
    if (o[key] === null || o[key] === 'none' || o[key] === '') return null;
    if (o[key] === undefined) return fallback;
    return list ? oneOf(list, o[key], fallback) : hex(o[key], fallback ?? undefined);
  };
  return {
    skin: hex(o.skin, base.skin)!,
    shirt: nullable('shirt', null, base.shirt),
    pants: nullable('pants', null, base.pants),
    shoes: nullable('shoes', null, base.shoes),
    sleeves: oneOf(['short', 'long', 'none'] as const, o.sleeves, base.sleeves ?? 'short') ?? 'short',
    hair: nullable('hair', HAIRS, base.hair) as Hair | null | undefined,
    hairColor: hex(o.hairColor, base.hairColor),
    hat: nullable('hat', HATS, base.hat) as Hat | null | undefined,
    hatColor: hex(o.hatColor, base.hatColor),
    face: oneOf(FACES, o.face, base.face ?? 'smile') ?? 'smile',
    glasses: typeof o.glasses === 'boolean' ? o.glasses : !!base.glasses,
    ...(Object.keys(body).length ? { body } : {}),
  };
}

export function normalizeAvatar(v: unknown): AvatarPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const r = o.roblox as Record<string, unknown> | null | undefined;
  const roblox: RobloxLink | null =
    r && typeof r === 'object' && typeof r.name === 'string' && r.name
      ? {
          userId: typeof r.userId === 'string' || typeof r.userId === 'number' ? String(r.userId) : undefined,
          name: r.name.slice(0, 40),
          displayName: String(r.displayName || r.name).slice(0, 40),
          source: oneOf(['signin', 'lookup', 'typed'] as const, r.source, 'typed') ?? 'typed',
          at: Number(r.at) || Date.now(),
        }
      : null;
  const m = o.model as Record<string, unknown> | null | undefined;
  const model: AvatarModel | null =
    m && typeof m === 'object' && typeof m.obj === 'string'
      ? {
          base: typeof m.base === 'string' ? m.base : '',
          obj: m.obj,
          mtl: typeof m.mtl === 'string' ? m.mtl : undefined,
          files: m.files && typeof m.files === 'object' ? (m.files as Record<string, string>) : undefined,
          front: Array.isArray(m.front) && m.front.length === 2 && m.front.every((n) => Number.isFinite(n)) ? [Number(m.front[0]), Number(m.front[1])] : undefined,
          from: m.from === 'import' ? 'import' : 'roblox',
          at: Number(m.at) || Date.now(),
        }
      : null;
  return {
    look: normalizeLook(o.look),
    roblox,
    picture: typeof o.picture === 'string' && o.picture.startsWith('data:image/') && o.picture.length < 200_000 ? o.picture : undefined,
    use3d: o.use3d !== false,
    model,
    tag: typeof o.tag === 'string' ? o.tag.slice(0, 30) : undefined,
  };
}

/** The name shown over your head. */
export function tagName(a: AvatarPrefs | null | undefined, fallback: string): string {
  return a?.tag?.trim() || a?.roblox?.displayName || fallback;
}

/** Roblox body colors (hex like "F8F8F8", from avatar.roblox.com v2) into ours. */
export function bodyFromColor3s(c: Record<string, string | undefined>): Partial<BodyColors> {
  const pick = (k: string) => hex(c[k] ? `#${String(c[k]).replace(/^#/, '')}` : undefined);
  const out: Partial<BodyColors> = {};
  const map: [keyof BodyColors, string][] = [
    ['head', 'headColor3'],
    ['torso', 'torsoColor3'],
    ['leftArm', 'leftArmColor3'],
    ['rightArm', 'rightArmColor3'],
    ['leftLeg', 'leftLegColor3'],
    ['rightLeg', 'rightLegColor3'],
  ];
  for (const [k, src] of map) {
    const v = pick(src);
    if (v) out[k] = v;
  }
  return out;
}

/** A few common BrickColor ids (avatar.roblox.com v1 body colors) → hex. Unknown ids are skipped. */
export const BRICK_COLORS: Record<number, string> = {
  1: '#f2f3f3', 5: '#d7c59a', 18: '#cc8e69', 21: '#c4281c', 23: '#0d69ac', 24: '#f5cd30', 26: '#1b2a35', 28: '#287f47',
  37: '#4b974b', 38: '#a05f35', 45: '#b4d2e4', 101: '#da867a', 102: '#6e99ca', 104: '#6b327c', 105: '#e29b40', 106: '#da8541',
  107: '#008f9c', 119: '#a4bd47', 125: '#eac5b9', 141: '#27462d', 151: '#789082', 153: '#957977', 192: '#694028', 194: '#a3a2a5',
  199: '#635f62', 208: '#e5e4df', 217: '#7c5c46', 226: '#fdea8d', 1001: '#f8f8f8', 1002: '#cdcdcd', 1003: '#111111', 1004: '#ff0000',
  1006: '#b480ff', 1007: '#a34b4b', 1008: '#c1be42', 1009: '#ffff00', 1010: '#0000ff', 1011: '#002060', 1012: '#2154b9', 1013: '#04afec',
  1014: '#aa5500', 1015: '#aa00aa', 1016: '#ff66cc', 1017: '#ffaf00', 1018: '#12eed4', 1019: '#00ffff', 1020: '#00ff00', 1021: '#3a7d15',
  1022: '#7f8e64', 1023: '#8c5b9f', 1024: '#afddff', 1025: '#ffc9c9', 1026: '#b1a7ff', 1027: '#9fe0c9', 1028: '#ccffcc', 1029: '#ffffcc',
  1030: '#ffcc99', 1031: '#6225d1', 1032: '#ff00bf', 359: '#af9483', 364: '#5a4c42', 351: '#bc9b5d', 352: '#c7ac78', 361: '#564236',
  365: '#6a3909',
};

export function bodyFromBrickIds(c: Record<string, number | undefined>): Partial<BodyColors> {
  const out: Partial<BodyColors> = {};
  const map: [keyof BodyColors, string][] = [
    ['head', 'headColorId'],
    ['torso', 'torsoColorId'],
    ['leftArm', 'leftArmColorId'],
    ['rightArm', 'rightArmColorId'],
    ['leftLeg', 'leftLegColorId'],
    ['rightLeg', 'rightLegColorId'],
  ];
  for (const [k, src] of map) {
    const v = c[src] !== undefined ? BRICK_COLORS[c[src]!] : undefined;
    if (v) out[k] = v;
  }
  return out;
}

/** Skin from body colors: the head's color, which is what most avatars keep as skin. */
export function lookWithBody(look: Look, body: Partial<BodyColors>): Look {
  return { ...look, skin: body.head ?? look.skin, body };
}

/**
 * What Claude is asked when you upload a picture of your avatar: answer with a look as JSON, from
 * the choices we have. Used by the artifact (it can't reach Roblox) and as a quick option anywhere.
 */
export const LOOK_FROM_PICTURE_PROMPT = `This is a picture of someone's blocky game avatar (for example a screenshot of their Roblox avatar).
Describe it as our character options so we can dress their character the same way. Answer with ONLY a JSON object, no other text:
{"skin":"#rrggbb","shirt":"#rrggbb or null","pants":"#rrggbb or null","shoes":"#rrggbb or null","sleeves":"short|long|none",
"hair":"${HAIRS.join('|')}|null","hairColor":"#rrggbb","hat":"${HATS.join('|')}|null","hatColor":"#rrggbb","face":"${FACES.join('|')}","glasses":true|false,
"body":{"head":"#rrggbb","torso":"#rrggbb","leftArm":"#rrggbb","rightArm":"#rrggbb","leftLeg":"#rrggbb","rightLeg":"#rrggbb"}}
Rules: skin is the color of the face/head. shirt is the main color of the top (null when the torso is bare skin); pants the main color of the legs.
Pick the closest hair and hat from the lists (null when there is none; a hood or helmet → the closest hat). Leave out "body" unless arms or legs are
clearly different colors from the clothes and skin. If the picture is not an avatar, answer {"error":"not an avatar"}.`;

/** Claude's answer to LOOK_FROM_PICTURE_PROMPT → a look, or an error message. */
export function parseLookAnswer(text: string, base: Look = DEFAULT_LOOK): { look?: Look; error?: string } {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return { error: 'Claude didn’t describe the avatar. Try a clearer picture.' };
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>;
    if (typeof o.error === 'string') return { error: 'That picture doesn’t look like an avatar. Try a screenshot of your character.' };
    return { look: normalizeLook(o, base) };
  } catch {
    return { error: 'Claude’s answer couldn’t be read. Try again.' };
  }
}

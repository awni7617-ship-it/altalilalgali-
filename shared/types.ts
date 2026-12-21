// Core data types shared by the browser editor, the server and the AI tools.

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
/** RGB, each channel 0..1 */
export type Color = [number, number, number];
/** [XScale, XOffset, YScale, YOffset] */
export type UDim2V = [number, number, number, number];
/** [Scale, Offset] */
export type UDimV = [number, number];

export type PropValue = number | string | boolean | number[] | null;

/** One Roblox instance in the place. */
export interface Inst {
  id: string;
  cls: string;
  name: string;
  parent: string | null;
  children: string[];
  p: Record<string, PropValue>;
}

/** The whole place (DataModel). */
export interface Doc {
  root: string;
  inst: Record<string, Inst>;
}

/** A full before/after snapshot of one instance. null = does not exist. */
export interface Change {
  id: string;
  before: Inst | null;
  after: Inst | null;
}

export interface Patch {
  /** Transaction id. Consecutive patches with the same tx undo together. */
  tx: string;
  label: string;
  /** Who made it: a browser client id, "ai", "server". */
  origin: string;
  changes: Change[];
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  template?: string;
  instanceCount?: number;
  scriptCount?: number;
  /** Small JPEG data URL for the dashboard (browser build only). */
  thumb?: string;
  /** Roblox place this project publishes to, if set. */
  publish?: { universeId: string; placeId: string; lastVersion?: number; lastPublishedAt?: number };
}

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; id: string; name: string; input: unknown; result?: string; ok?: boolean };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  ts: number;
  text?: string;
  parts?: ChatPart[];
  model?: string;
  image?: boolean;
  /** Undo group (patch tx) produced by this assistant turn. */
  tx?: string;
  /** Skill guides attached to this turn (names). */
  skills?: string[];
  stats?: { durationMs?: number; turns?: number; costUsd?: number; error?: string; paused?: boolean };
  /** Saved while Claude was still building (artifact): if the page closed, the build stopped here. */
  pending?: boolean;
}

// The messages between the website and zest-connect, the small program people run on their own
// computer so the website can use the Claude Code they are signed in to there.
// zest-connect opens the connection (nothing on the computer listens), and the website can only
// ask it for one thing: run Claude Code on a message with the website's own game tools.

export const PROTOCOL = 1;
export const CONNECT_VERSION = '1.1.0';

export interface ConnectClaude {
  installed: boolean;
  version?: string;
  loggedIn?: boolean;
  authMethod?: string;
  message?: string;
}

/** The same shape as server/claudecode's RunSpec; checked again on the computer that runs it. */
export interface ConnectRun {
  id: string;
  model: string;
  effort?: string;
  resume?: string;
  system: string;
  content: unknown[];
  build: boolean;
}

export type ToComputer =
  | { t: 'welcome'; user: { username: string; displayName: string }; latest: string }
  | { t: 'run'; run: ConnectRun; token?: string; label: string }
  | { t: 'stop'; id: string; force?: boolean }
  /** Send this run's lines again from here (after a dropped connection). */
  | { t: 'from'; id: string; seq: number }
  | { t: 'ack'; id: string; seq: number }
  /** Look at Claude Code again. */
  | { t: 'check' }
  /** Still there? (Only from websites that can't ping the usual way.) */
  | { t: 'ping' }
  | { t: 'bye'; why: string; unlinked?: boolean };

export type FromComputer =
  | { t: 'hello'; protocol: number; version: string; claude: ConnectClaude; runs: { id: string; seq: number }[] }
  | { t: 'claude'; claude: ConnectClaude }
  | { t: 'pong' }
  | { t: 'line'; id: string; seq: number; line: string }
  | { t: 'end'; id: string; seq: number; code: number | null; stderr: string; error?: string };

/** Pairing codes: easy to read out and type, no vowels (no words), nothing that looks alike. */
const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
export const CODE_LENGTH = 8;
export function makeCode(random: (max: number) => number): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[random(CODE_LETTERS.length)]).join('');
}
/** What someone typed → the code ("bcdf-ghjk" → "BCDFGHJK"), or '' when it can't be one. */
export function readCode(typed: string): string {
  const c = typed.toUpperCase().replace(/[^A-Z]/g, '');
  return c.length === CODE_LENGTH && [...c].every((l) => CODE_LETTERS.includes(l)) ? c : '';
}
export const showCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** zest-connect's check on what the website asks for. Anything unexpected is refused. */
export function validRun(v: unknown): v is ConnectRun {
  if (!obj(v)) return false;
  return (
    text(v.id, 80) && /^[a-z0-9-]+$/.test(v.id) &&
    text(v.model, 100) && /^[A-Za-z0-9][\w.:@/[\]-]*$/.test(v.model) &&
    (v.effort === undefined || (text(v.effort, 10) && /^[a-z]+$/.test(v.effort))) &&
    (v.resume === undefined || (text(v.resume, 80) && /^[A-Za-z0-9][\w-]*$/.test(v.resume))) &&
    text(v.system, 1_000_000) &&
    typeof v.build === 'boolean' &&
    Array.isArray(v.content) && v.content.length > 0 && v.content.length <= 10 &&
    v.content.every(
      (c) =>
        obj(c) &&
        ((c.type === 'text' && text(c.text, 5_000_000)) ||
          (c.type === 'image' && obj(c.source) && c.source.type === 'base64' && (c.source.media_type === 'image/jpeg' || c.source.media_type === 'image/png') && text(c.source.data, 20_000_000))),
    )
  );
}

/** Pictures Claude looked at came from the website: no need to send them back. */
export function lighten(line: string): string {
  if (line.length < 20_000 || !line.includes('"image"')) return line;
  try {
    const m = JSON.parse(line) as { type?: string; message?: { content?: unknown[] } };
    if (m.type !== 'user') return line;
    for (const b of m.message?.content ?? []) {
      if (!obj(b) || !Array.isArray(b.content)) continue;
      b.content = b.content.map((c) => (obj(c) && c.type === 'image' ? { type: 'image' } : c));
    }
    delete (m as Record<string, unknown>).tool_use_result;
    return JSON.stringify(m);
  } catch {
    return line;
  }
}

/**
 * The line people run. npx keeps what it downloaded and reuses it for the same address, so an update
 * needs an address of its own. (No "?" in it: Mac terminals trip over one that isn't in quotes.)
 */
export const cliLine = (site: string, version?: string) => `npx -y ${site}/cli${version ? `/${version}` : ''}`;

// The claude.ai artifact runtime (window.claude). Every capability may be missing: use()
// resolves null then, and the page works without it.

interface Hot {
  snapshot(fn: () => unknown): void;
  ready?(fn: (data: Record<string, unknown>) => void): void;
  data?: Record<string, unknown>;
}
interface ClaudeRuntime {
  use(name: string): Promise<unknown>;
  hot?: Hot;
}

export function runtime(): ClaudeRuntime | undefined {
  return (globalThis as { claude?: ClaudeRuntime }).claude;
}

const memo = new Map<string, Promise<unknown>>();

export function use<T>(name: string): Promise<T | null> {
  let p = memo.get(name);
  if (!p) {
    const c = runtime();
    p = c?.use ? Promise.resolve(c.use(name)).catch(() => null) : Promise.resolve(null);
    memo.set(name, p);
  }
  return p as Promise<T | null>;
}

// ---- capability shapes we use (see the runtime's type definitions) -------------------------

export interface SampleTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  execute(input: Record<string, unknown>, ctx: { signal: AbortSignal }): unknown;
}
export interface SampleOptions {
  onText?: (u: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  tools?: SampleTool[];
  images?: Blob[];
  modelTier?: 'default' | 'complex' | 'quick';
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  cache?: boolean;
}
export interface SampleResult {
  text: string;
  truncated: boolean;
  modelTierApplied?: string;
  modelApplied?: string;
}
export interface SampleLimits {
  maxPromptBytes: number;
  images?: { maxCount: number; maxInputBytes: number; mediaTypes: string[] };
  tools?: { maxCount: number };
}
export type Turn = { role: 'user' | 'assistant'; content: string };
export interface Sample {
  (input: string | Turn[], opts?: SampleOptions): Promise<SampleResult>;
  json<T = unknown>(input: string | Turn[], opts?: SampleOptions): Promise<T>;
  limits(): Promise<SampleLimits>;
}
export interface SampleError {
  code: string;
  message: string;
  text?: string;
  reason?: string;
}

export interface Downloads {
  save(req: { filename: string; data: string | Blob | ArrayBuffer | ArrayBufferView }): Promise<{ status: 'saved' | 'delivered' }>;
}

export interface DocSnap {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}
export interface DocRef {
  id: string;
  path: string;
  get(): Promise<DocSnap>;
  set(data: Record<string, unknown>): Promise<void>;
  update(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  collection(path: string): CollRef;
}
export interface CollRef {
  path: string;
  doc(id?: string): DocRef;
  get(): Promise<{ docs: DocSnap[]; metadata: { fromCache: boolean } }>;
}
export interface DB {
  doc(path: string): DocRef;
  collection(path: string): CollRef;
}
export interface User {
  id(): Promise<string | null>;
}

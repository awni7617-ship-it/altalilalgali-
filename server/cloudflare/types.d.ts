// The parts of Cloudflare's runtime Zest uses.

declare module 'cloudflare:workers' {
  export interface DurableStorage {
    sql: { exec<T = Record<string, unknown>>(query: string, ...values: (string | number | null | ArrayBuffer)[]): Iterable<T> & { one(): T } };
    transactionSync<T>(f: () => T): T;
  }
  export class DurableObject<Env = unknown> {
    protected ctx: { storage: DurableStorage };
    protected env: Env;
    constructor(ctx: { storage: DurableStorage }, env: Env);
  }
}
declare module 'cloudflare:node' {
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}
/** Zest's whole server as one function (made by scripts/build-cloudflare.mjs): each call is a fresh start. */
declare module 'zest:server' {
  import type { Server } from 'node:http';
  export default function start(require: (name: string) => unknown): { server: Server };
}
/** Node's own modules the server uses. */
declare module 'zest:node' {
  const modules: Record<string, unknown>;
  export default modules;
}
declare module 'zest:connect' {
  const source: string;
  export default source;
}

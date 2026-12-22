// The few file calls Zest's server makes, kept in a Durable Object's own database instead of on a
// disk (Cloudflare has none). Same names and same synchronous behaviour as node:fs, so the rest of
// the server doesn't know the difference.

import type { DurableStorage } from 'cloudflare:workers';

/** One database row holds at most 2 MB; bigger files continue in more rows. */
const PART = 1_500_000;

interface Entry {
  size: number;
  at: number;
}

const missing = (what: string, p: string) => Object.assign(new Error(`ENOENT: no such file or directory, ${what} '${p}'`), { code: 'ENOENT' });
const clean = (p: string) => p.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
const bytes = (b: Buffer, from: number, to: number) => b.buffer.slice(b.byteOffset + from, b.byteOffset + Math.min(to, b.length)) as ArrayBuffer;

/** `shipped`: files that came with the website itself (read only). */
export function databaseFiles(storage: DurableStorage, shipped: Record<string, string> = {}) {
  const { sql } = storage;
  sql.exec('CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL, data BLOB NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS parts (path TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, n))');

  // What there is, in memory: looking something up costs no reads (this object is the only writer).
  const list = new Map<string, Entry>();
  for (const r of sql.exec<{ path: string; size: number; at: number }>('SELECT path, size, at FROM files')) list.set(r.path, { size: r.size, at: r.at });
  /** Half-written files ("….tmp"): nobody reads them before they get their real name. */
  const drafts = new Map<string, Buffer>();

  const put = (p: string, data: Buffer) => {
    const at = Date.now();
    const parts = Math.max(0, Math.ceil(data.length / PART) - 1);
    const before = Math.max(0, Math.ceil((list.get(p)?.size ?? 0) / PART) - 1);
    storage.transactionSync(() => {
      sql.exec(
        'INSERT INTO files (path, size, at, data) VALUES (?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET size = excluded.size, at = excluded.at, data = excluded.data',
        p, data.length, at, bytes(data, 0, PART),
      );
      for (let n = 1; n <= parts; n++)
        sql.exec('INSERT INTO parts (path, n, data) VALUES (?, ?, ?) ON CONFLICT (path, n) DO UPDATE SET data = excluded.data', p, n, bytes(data, n * PART, (n + 1) * PART));
      if (before > parts) sql.exec('DELETE FROM parts WHERE path = ? AND n > ?', p, parts);
    });
    list.set(p, { size: data.length, at });
  };

  const get = (p: string): Buffer => {
    const draft = drafts.get(p);
    if (draft) return draft;
    if (p in shipped) return Buffer.from(shipped[p]);
    const e = list.get(p);
    if (!e) throw missing('open', p);
    const first = Buffer.from(sql.exec<{ data: ArrayBuffer }>('SELECT data FROM files WHERE path = ?', p).one().data);
    if (e.size <= PART) return first;
    return Buffer.concat([first, ...[...sql.exec<{ data: ArrayBuffer }>('SELECT data FROM parts WHERE path = ? ORDER BY n', p)].map((r) => Buffer.from(r.data))], e.size);
  };

  const remove = (p: string) => {
    if (drafts.delete(p)) return;
    if (!list.has(p)) return;
    storage.transactionSync(() => {
      sql.exec('DELETE FROM files WHERE path = ?', p);
      sql.exec('DELETE FROM parts WHERE path = ?', p);
    });
    list.delete(p);
  };
  const inside = (dir: string) => [...list.keys()].filter((p) => p.startsWith(dir + '/'));

  return {
    /** Folders exist as soon as something is in them. */
    mkdirSync(_p: string, _o?: unknown) {},
    existsSync(path: string) {
      const p = clean(path);
      return list.has(p) || drafts.has(p) || p in shipped || inside(p).length > 0;
    },
    readFileSync(path: string, how?: string | { encoding?: string }): string | Buffer {
      const b = get(clean(path));
      const enc = typeof how === 'string' ? how : how?.encoding;
      return enc ? b.toString(enc as BufferEncoding) : b;
    },
    writeFileSync(path: string, data: string | Buffer, _o?: unknown) {
      const p = clean(path);
      const b = Buffer.from(data as string);
      if (p.endsWith('.tmp')) drafts.set(p, b);
      else put(p, b);
    },
    renameSync(from: string, to: string) {
      const a = clean(from);
      const data = get(a);
      put(clean(to), data);
      remove(a);
    },
    rmSync(path: string, o: { force?: boolean; recursive?: boolean } = {}) {
      const p = clean(path);
      const all = o.recursive ? inside(p) : [];
      if (list.has(p) || drafts.has(p)) all.push(p);
      if (!all.length && !o.force) throw missing('rm', p);
      for (const f of all) remove(f);
    },
    readdirSync(path: string): string[] {
      const dir = clean(path);
      return [...new Set(inside(dir).map((p) => p.slice(dir.length + 1).split('/')[0]))];
    },
    statSync(path: string, o: { throwIfNoEntry?: boolean } = {}) {
      const p = clean(path);
      const e = list.get(p);
      if (e) return { size: e.size, mtimeMs: e.at, isFile: () => true, isDirectory: () => false };
      if (inside(p).length) return { size: 0, mtimeMs: 0, isFile: () => false, isDirectory: () => true };
      if (o.throwIfNoEntry === false) return undefined;
      throw missing('stat', p);
    },
  };
}

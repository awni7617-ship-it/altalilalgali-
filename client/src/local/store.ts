// Where games live in the artifact build. Signed in on claude.ai, each game is saved to the
// artifact's database under your own private path (data/users/<you>/…), so it follows you to
// any device and nobody else, the artifact owner included, can read it. Otherwise games stay in
// this browser (localStorage), or only in memory for this visit when even that is blocked.
//
// A game is stored as a small record (name, dates, counts, thumbnail) plus its place, gzipped
// and split into pieces that fit the database's document size limit. Each save writes a new
// generation of pieces and then points the record at it, so a save that dies half way never
// leaves a broken game behind.

import type { ChatMessage, Doc, ProjectMeta } from '@shared/types';
import { countScripts, newId, repairAll, sortServices, Tx } from '@shared/doc';
import { ensureServices } from '@shared/rbxlx';
import { buildTemplate } from '@shared/templates';
import { ls } from '../lib/ls';
import { use, type DB, type DocRef, type User } from './runtime';

interface Rec {
  meta: ProjectMeta;
  /** Generation of the stored pieces ('' before the first save). */
  gen: string;
  parts: number;
  enc: 'gz' | 'raw';
  thumb?: string;
}

interface Backend {
  kind: 'account' | 'browser' | 'memory';
  listRecs(): Promise<Rec[]>;
  getRec(id: string): Promise<Rec | null>;
  putRec(rec: Rec): Promise<void>;
  delRec(id: string): Promise<void>;
  getPart(id: string, gen: string, i: number): Promise<string | null>;
  putPart(id: string, gen: string, i: number, s: string): Promise<void>;
  delPart(id: string, gen: string, i: number): Promise<void>;
  getChat(id: string): Promise<ChatMessage[]>;
  putChat(id: string, messages: ChatMessage[]): Promise<void>;
  delChat(id: string): Promise<void>;
  /** Small values (settings, thumbnail designs): a head record plus pieces. */
  getKvHead(key: string): Promise<KvHead | null>;
  putKvHead(key: string, head: KvHead): Promise<void>;
  delKvHead(key: string): Promise<void>;
  listKvHeads(prefix: string): Promise<KvHead[]>;
  getKvPart(key: string, gen: string, i: number): Promise<string | null>;
  putKvPart(key: string, gen: string, i: number, s: string): Promise<void>;
  delKvPart(key: string, gen: string, i: number): Promise<void>;
}

interface KvHead {
  key: string;
  updatedAt: number;
  size: number;
  /** The value itself when it is small; otherwise it is in `parts` pieces of generation `gen`. */
  v?: string;
  gen?: string;
  parts?: number;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---- claude.ai database ---------------------------------------------------------------------

class DbBackend implements Backend {
  kind = 'account' as const;
  constructor(
    private db: DB,
    private uid: string,
  ) {}
  private rec(id: string): DocRef {
    return this.db.collection(`data/users/${this.uid}`).doc(`p-${id}`);
  }
  private part(id: string, gen: string, i: number) {
    return this.rec(id).collection('doc').doc(`${gen}-${i}`);
  }
  private chat(id: string) {
    return this.rec(id).collection('chat').doc('main');
  }
  async listRecs() {
    const snap = await this.db.collection(`data/users/${this.uid}`).get();
    return snap.docs.filter((d) => d.exists && d.id.startsWith('p-')).map((d) => clone(d.data() as unknown as Rec)).filter((r) => r?.meta?.id);
  }
  async getRec(id: string) {
    const s = await this.rec(id).get();
    return s.exists ? clone(s.data() as unknown as Rec) : null;
  }
  putRec(rec: Rec) {
    return this.rec(rec.meta.id).set(rec as unknown as Record<string, unknown>);
  }
  delRec(id: string) {
    return this.rec(id).delete();
  }
  async getPart(id: string, gen: string, i: number) {
    const s = await this.part(id, gen, i).get();
    return s.exists ? String(s.data()?.s ?? '') : null;
  }
  putPart(id: string, gen: string, i: number, s: string) {
    return this.part(id, gen, i).set({ s });
  }
  delPart(id: string, gen: string, i: number) {
    return this.part(id, gen, i).delete();
  }
  async getChat(id: string) {
    const s = await this.chat(id).get();
    return s.exists ? (clone(s.data()?.messages) as ChatMessage[]) ?? [] : [];
  }
  putChat(id: string, messages: ChatMessage[]) {
    return this.chat(id).set({ messages });
  }
  delChat(id: string) {
    return this.chat(id).delete();
  }
  private kv(key: string): DocRef {
    return this.db.collection(`data/users/${this.uid}`).doc(`k-${key}`);
  }
  async getKvHead(key: string) {
    const s = await this.kv(key).get();
    return s.exists ? clone(s.data() as unknown as KvHead) : null;
  }
  putKvHead(key: string, head: KvHead) {
    return this.kv(key).set(head as unknown as Record<string, unknown>);
  }
  delKvHead(key: string) {
    return this.kv(key).delete();
  }
  async listKvHeads(prefix: string) {
    const snap = await this.db.collection(`data/users/${this.uid}`).get();
    return snap.docs
      .filter((d) => d.exists && d.id.startsWith(`k-${prefix}`))
      .map((d) => {
        const h = clone(d.data() as unknown as KvHead);
        delete h.v;
        return h;
      });
  }
  async getKvPart(key: string, gen: string, i: number) {
    const s = await this.kv(key).collection('v').doc(`${gen}-${i}`).get();
    return s.exists ? String(s.data()?.s ?? '') : null;
  }
  putKvPart(key: string, gen: string, i: number, s: string) {
    return this.kv(key).collection('v').doc(`${gen}-${i}`).set({ s });
  }
  delKvPart(key: string, gen: string, i: number) {
    return this.kv(key).collection('v').doc(`${gen}-${i}`).delete();
  }
}

// ---- this browser ---------------------------------------------------------------------------

class LocalBackend implements Backend {
  kind: 'browser' | 'memory' = ls.available() ? 'browser' : 'memory';
  private ids(): string[] {
    return ls.json<string[]>('zest.recs', []);
  }
  async listRecs() {
    return this.ids()
      .map((id) => ls.json<Rec | null>(`zest.rec.${id}`, null))
      .filter((r): r is Rec => !!r);
  }
  async getRec(id: string) {
    return ls.json<Rec | null>(`zest.rec.${id}`, null);
  }
  async putRec(rec: Rec) {
    ls.set(`zest.rec.${rec.meta.id}`, JSON.stringify(rec));
    const ids = this.ids();
    if (!ids.includes(rec.meta.id)) ls.set('zest.recs', JSON.stringify([...ids, rec.meta.id]));
  }
  async delRec(id: string) {
    ls.remove(`zest.rec.${id}`);
    ls.set('zest.recs', JSON.stringify(this.ids().filter((x) => x !== id)));
  }
  async getPart(id: string, gen: string, i: number) {
    return ls.get(`zest.part.${id}.${gen}.${i}`);
  }
  async putPart(id: string, gen: string, i: number, s: string) {
    ls.set(`zest.part.${id}.${gen}.${i}`, s);
  }
  async delPart(id: string, gen: string, i: number) {
    ls.remove(`zest.part.${id}.${gen}.${i}`);
  }
  async getChat(id: string) {
    return ls.json<ChatMessage[]>(`zest.chat.${id}`, []);
  }
  async putChat(id: string, messages: ChatMessage[]) {
    ls.set(`zest.chat.${id}`, JSON.stringify(messages));
  }
  async delChat(id: string) {
    ls.remove(`zest.chat.${id}`);
  }
  // In this browser a value is kept whole: localStorage has no per-entry size limit.
  private kvKeys(): string[] {
    return ls.json<string[]>('zest.kvkeys', []);
  }
  async getKvHead(key: string) {
    return ls.json<KvHead | null>(`zest.kv.${key}`, null);
  }
  async putKvHead(key: string, head: KvHead) {
    ls.set(`zest.kv.${key}`, JSON.stringify(head));
    const keys = this.kvKeys();
    if (!keys.includes(key)) ls.set('zest.kvkeys', JSON.stringify([...keys, key]));
  }
  async delKvHead(key: string) {
    ls.remove(`zest.kv.${key}`);
    ls.set('zest.kvkeys', JSON.stringify(this.kvKeys().filter((k) => k !== key)));
  }
  async listKvHeads(prefix: string) {
    return this.kvKeys()
      .filter((k) => k.startsWith(prefix))
      .map((k) => ls.json<KvHead | null>(`zest.kv.${k}`, null))
      .filter((h): h is KvHead => !!h)
      .map(({ v: _v, ...h }) => h);
  }
  async getKvPart(key: string, gen: string, i: number) {
    return ls.get(`zest.kvp.${key}.${gen}.${i}`);
  }
  async putKvPart(key: string, gen: string, i: number, s: string) {
    ls.set(`zest.kvp.${key}.${gen}.${i}`, s);
  }
  async delKvPart(key: string, gen: string, i: number) {
    ls.remove(`zest.kvp.${key}.${gen}.${i}`);
  }
}

// ---- choosing one -----------------------------------------------------------------------------

let backendP: Promise<Backend> | undefined;
function backend(): Promise<Backend> {
  backendP ??= (async () => {
    if (__ARTIFACT__) {
      const [db, user] = await Promise.all([use<DB>('db'), use<User>('user')]);
      const uid = user ? await user.id().catch(() => null) : null;
      if (db && uid) return new DbBackend(db, uid);
    }
    return new LocalBackend();
  })();
  return backendP;
}

export async function storageKind(): Promise<Backend['kind']> {
  return (await backend()).kind;
}

// ---- encoding -----------------------------------------------------------------------------------

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function encode(json: string): Promise<{ enc: Rec['enc']; data: string }> {
  if (typeof CompressionStream === 'function') {
    try {
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
      return { enc: 'gz', data: toB64(new Uint8Array(await new Response(stream).arrayBuffer())) };
    } catch {
      /* fall through */
    }
  }
  return { enc: 'raw', data: json };
}

async function decode(enc: Rec['enc'], data: string): Promise<string> {
  if (enc === 'raw') return data;
  if (typeof DecompressionStream !== 'function') throw new Error('This browser can’t open compressed games. Try a current Chrome, Edge, Safari or Firefox.');
  const stream = new Blob([fromB64(data) as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

// ---- the store ------------------------------------------------------------------------------------

const recs = new Map<string, Rec>();
const queues = new Map<string, Promise<unknown>>();

/** Run writes for one key strictly one after another. */
function queue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  queues.set(key, next);
  return next;
}

async function rec(id: string): Promise<Rec> {
  const cached = recs.get(id);
  if (cached) return cached;
  const r = await (await backend()).getRec(id);
  if (!r) throw new Error('This game no longer exists.');
  recs.set(id, r);
  return r;
}

function withThumb(r: Rec): ProjectMeta {
  return { ...r.meta, thumb: r.thumb };
}

async function writeDoc(id: string, doc: Doc): Promise<ProjectMeta> {
  const be = await backend();
  const r = await rec(id);
  const { enc, data } = await encode(JSON.stringify(doc));
  // Base64 needs no escaping, so a piece's stored size is its length; raw JSON can double.
  const size = enc === 'gz' ? 240_000 : 60_000;
  const pieces: string[] = [];
  for (let i = 0; i < data.length; i += size) pieces.push(data.slice(i, i + size));
  if (!pieces.length) pieces.push('');
  const gen = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await Promise.all(pieces.map((s, i) => be.putPart(id, gen, i, s)));
  const next: Rec = {
    ...r,
    gen,
    parts: pieces.length,
    enc,
    meta: { ...r.meta, updatedAt: Date.now(), instanceCount: Object.keys(doc.inst).length - 1, scriptCount: countScripts(doc) },
  };
  await be.putRec(next);
  recs.set(id, next);
  if (r.gen && r.gen !== gen) for (let i = 0; i < r.parts; i++) void be.delPart(id, r.gen, i).catch(() => undefined);
  return withThumb(next);
}

export const store = {
  async list(): Promise<ProjectMeta[]> {
    const all = await (await backend()).listRecs();
    for (const r of all) if (!recs.has(r.meta.id) || (recs.get(r.meta.id)!.meta.updatedAt ?? 0) <= r.meta.updatedAt) recs.set(r.meta.id, r);
    return [...recs.values()].map(withThumb).sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async load(id: string): Promise<{ meta: ProjectMeta; doc: Doc } | null> {
    // Let saves still running for this game finish first (e.g. right after leaving Play for Studio).
    await queues.get(id)?.catch(() => undefined);
    const be = await backend();
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await be.getRec(id);
      if (!r) return null;
      const cached = recs.get(id);
      const cur = cached && cached.gen && cached.meta.updatedAt > r.meta.updatedAt ? cached : r;
      recs.set(id, cur);
      if (!cur.gen) return { meta: withThumb(cur), doc: buildTemplate('empty') };
      const pieces = await Promise.all(Array.from({ length: cur.parts }, (_, i) => be.getPart(id, cur.gen, i)));
      if (pieces.every((p) => p !== null)) {
        const doc = JSON.parse(await decode(cur.enc, pieces.join(''))) as Doc;
        repairAll(doc);
        return { meta: withThumb(cur), doc };
      }
      // A save from another device may have just replaced these pieces: read again.
      recs.delete(id);
      await new Promise((r) => setTimeout(r, 1500));
    }
    throw new Error('Part of this game could not be read. Try again in a moment.');
  },

  async create(name: string, doc: Doc, template?: string): Promise<ProjectMeta> {
    ensureServices(doc, (cls, parent) => new Tx(doc).create(cls, parent, { name: cls }));
    sortServices(doc);
    const now = Date.now();
    const id = newId();
    const r: Rec = { meta: { id, name: name.slice(0, 80) || 'Untitled Game', createdAt: now, updatedAt: now, template }, gen: '', parts: 0, enc: 'raw' };
    recs.set(id, r);
    return queue(id, () => writeDoc(id, doc));
  },

  /** Save the place. Calls for one game run in order; the doc is read when its turn comes. */
  saveDoc(id: string, getDoc: () => Doc): Promise<ProjectMeta> {
    return queue(id, () => writeDoc(id, getDoc()));
  },

  updateMeta(id: string, changes: Partial<ProjectMeta>): Promise<ProjectMeta> {
    return queue(id, async () => {
      const r = await rec(id);
      const next: Rec = { ...r, meta: { ...r.meta, ...changes, id } };
      await (await backend()).putRec(next);
      recs.set(id, next);
      return withThumb(next);
    });
  },

  saveThumb(id: string, jpegBase64: string): Promise<void> {
    return queue(id, async () => {
      const r = await rec(id);
      const thumb = `data:image/jpeg;base64,${jpegBase64}`;
      if (r.thumb === thumb || !r.gen) return;
      const next = { ...r, thumb };
      await (await backend()).putRec(next);
      recs.set(id, next);
    });
  },

  remove(id: string): Promise<void> {
    return queue(id, async () => {
      const be = await backend();
      const r = recs.get(id) ?? (await be.getRec(id));
      recs.delete(id);
      if (r?.gen) await Promise.all(Array.from({ length: r.parts }, (_, i) => be.delPart(id, r.gen, i).catch(() => undefined)));
      await be.delChat(id).catch(() => undefined);
      await be.delRec(id);
    });
  },

  async loadChat(id: string): Promise<ChatMessage[]> {
    try {
      return await (await backend()).getChat(id);
    } catch {
      return [];
    }
  },

  saveChat(id: string, messages: ChatMessage[]): Promise<void> {
    return queue(`chat:${id}`, async () => (await backend()).putChat(id, slimChat(messages)));
  },
};

// ---- small values ---------------------------------------------------------------------------------

const KV_INLINE = 60_000;
const KV_PIECE = 200_000;

export const kv = {
  async get<T = unknown>(key: string): Promise<T | null> {
    const be = await backend();
    const h = await be.getKvHead(key);
    if (!h) return null;
    if (h.v !== undefined) return JSON.parse(h.v) as T;
    if (!h.gen || !h.parts) return null;
    const pieces = await Promise.all(Array.from({ length: h.parts }, (_, i) => be.getKvPart(key, h.gen!, i)));
    if (pieces.some((p) => p === null)) throw new Error('Part of this item could not be read. Try again in a moment.');
    return JSON.parse(pieces.join('')) as T;
  },

  put(key: string, value: unknown): Promise<void> {
    return queue(`kv:${key}`, async () => {
      const be = await backend();
      const json = JSON.stringify(value);
      const old = await be.getKvHead(key).catch(() => null);
      let head: KvHead;
      if (json.length <= KV_INLINE) head = { key, updatedAt: Date.now(), size: json.length, v: json };
      else {
        const gen = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const pieces: string[] = [];
        for (let i = 0; i < json.length; i += KV_PIECE) pieces.push(json.slice(i, i + KV_PIECE));
        await Promise.all(pieces.map((p, i) => be.putKvPart(key, gen, i, p)));
        head = { key, updatedAt: Date.now(), size: json.length, gen, parts: pieces.length };
      }
      await be.putKvHead(key, head);
      if (old?.gen && old.parts && old.gen !== head.gen) for (let i = 0; i < old.parts; i++) void be.delKvPart(key, old.gen, i).catch(() => undefined);
    });
  },

  del(key: string): Promise<void> {
    return queue(`kv:${key}`, async () => {
      const be = await backend();
      const old = await be.getKvHead(key).catch(() => null);
      await be.delKvHead(key);
      if (old?.gen && old.parts) for (let i = 0; i < old.parts; i++) void be.delKvPart(key, old.gen, i).catch(() => undefined);
    });
  },

  async list(prefix: string): Promise<{ key: string; updatedAt: number; size: number }[]> {
    const heads = await (await backend()).listKvHeads(prefix);
    return heads.map((h) => ({ key: h.key, updatedAt: h.updatedAt, size: h.size })).sort((a, b) => b.updatedAt - a.updatedAt);
  },
};

/** Keep the stored chat well under the database's document limit. */
function slimChat(messages: ChatMessage[]): ChatMessage[] {
  const slim = messages.slice(-60).map((m) => ({
    ...m,
    parts: m.parts?.map((p) => {
      if (p.type !== 'tool') return p;
      const input = JSON.stringify(p.input ?? null);
      return {
        ...p,
        input: input.length > 3000 ? { _summary: summarizeInput(p.input) } : p.input,
        result: p.result && p.result.length > 1500 ? p.result.slice(0, 1500) + '…' : p.result,
      };
    }),
  }));
  while (slim.length > 2 && JSON.stringify(slim).length > 200_000) slim.shift();
  return slim;
}

function summarizeInput(input: unknown): string {
  const a = (input ?? {}) as Record<string, unknown>;
  const count = (items: unknown): number => (Array.isArray(items) ? items.reduce((n: number, s) => n + 1 + count((s as { children?: unknown })?.children), 0) : 0);
  if (Array.isArray(a.items)) return `${count(a.items)} objects`;
  if (Array.isArray(a.updates)) return `${a.updates.length} objects`;
  if (typeof a.source === 'string') return `${a.parent ?? ''}.${a.name ?? ''} (${a.source.split('\n').length} lines)`;
  return 'large input';
}

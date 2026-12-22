// Runs real Blender (compiled for the browser) in this page: a Python script goes in, a .glb comes out.
// Needs a page served "cross-origin isolated", because Blender uses threads: see /blender in
// server/index.ts and scripts/build-cloudflare.mjs.

import { unpacker } from './unpack';

interface Current {
  dir: string;
  wasm: { packed: number; full: number };
  data: { packed: number; full: number };
}
export interface Step {
  phase: 'download' | 'start' | 'work';
  /** 0..1 of the download. */
  fraction?: number;
  text?: string;
}
export interface Made {
  glb: Uint8Array<ArrayBuffer>;
  /** What Blender itself used, in MB. */
  heapMb: number;
  ms: number;
}
export class BlenderError extends Error {
  constructor(
    message: string,
    readonly lines: string[] = [],
  ) {
    super(message);
  }
}

const HOME = '/blender-runtime/';
/** Give up when Blender has said nothing for this long. */
const QUIET_MS = 120_000;

export const canRun = (): boolean => typeof WebAssembly === 'object' && typeof SharedArrayBuffer === 'function' && globalThis.crossOriginIsolated === true;
export const downloadMb = 34;

let ready: Promise<{ now: Current; module: WebAssembly.Module; unpack: () => TransformStream<Uint8Array, Uint8Array> }> | null = null;

async function file(url: string, seen?: (bytes: number) => void): Promise<ReadableStream<Uint8Array>> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new BlenderError(`Couldn’t download Blender (${r.status}).`);
  if (!seen) return r.body;
  return r.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform: (c, out) => (seen(c.length), out.enqueue(c)) }));
}

/** Downloads and prepares Blender once; the phone keeps the files for next time. */
function load(tell: (s: Step) => void) {
  ready ??= (async () => {
    const r = await fetch(`${HOME}current.json`, { cache: 'no-cache' });
    if (!r.ok) throw new BlenderError('Blender isn’t on this website.');
    const now = (await r.json()) as Current;
    const unpack = await unpacker(`${HOME}${now.dir}/brotli-decode.wasm`);
    let got = 0;
    const seen = (n: number) => tell({ phase: 'download', fraction: Math.min(1, (got += n) / (now.wasm.packed + now.data.packed)) });
    const packed = await file(`${HOME}${now.dir}/blender.wasm.br`, seen);
    const module = await WebAssembly.compileStreaming(new Response(packed.pipeThrough(unpack()), { headers: { 'Content-Type': 'application/wasm' } }));
    // Only so the phone has it: one copy at a time in memory, read again at each run.
    await (await file(`${HOME}${now.dir}/blender.data.br`, seen)).pipeTo(new WritableStream());
    return { now, module, unpack };
  })();
  ready.catch(() => (ready = null));
  return ready;
}

/** Blender's own files, unpacked straight into place so there is never a second copy. */
async function dataFor(now: Current, unpack: () => TransformStream<Uint8Array, Uint8Array>): Promise<ArrayBuffer> {
  const all = new Uint8Array(now.data.full);
  let at = 0;
  await (await file(`${HOME}${now.dir}/blender.data.br`)).pipeThrough(unpack()).pipeTo(new WritableStream({ write: (c) => (all.set(c, at), void (at += c.length)) }));
  if (at !== all.length) throw new BlenderError('Blender didn’t download completely. Try again.');
  return all.buffer;
}

function once(module: WebAssembly.Module, data: ArrayBuffer, url: string, script: string, maxMb: number, tell: (s: Step) => void): Promise<Made> {
  const t = performance.now();
  return new Promise((ok, no) => {
    const w = new Worker(url);
    let quiet = 0;
    const end = (f: () => void) => {
      clearTimeout(quiet);
      w.terminate();
      f();
    };
    const wait = () => {
      clearTimeout(quiet);
      quiet = window.setTimeout(() => end(() => no(new BlenderError('Blender stopped answering.'))), QUIET_MS);
    };
    wait();
    w.onerror = (e) => end(() => no(new BlenderError(e.message || 'Blender couldn’t start.')));
    w.onmessage = (e: MessageEvent<{ line?: string; done?: boolean; glb?: Uint8Array<ArrayBuffer>; failed?: string; lines?: string[]; heapMb?: number }>) => {
      const m = e.data;
      wait();
      if (m.line?.startsWith('@@STEP ')) tell({ phase: 'work', text: m.line.slice(7) });
      if (m.done && m.glb) end(() => ok({ glb: m.glb!, heapMb: m.heapMb ?? 0, ms: Math.round(performance.now() - t) }));
      else if (m.failed) end(() => no(new BlenderError(m.failed!, m.lines)));
    };
    w.postMessage({ module, data, script, maxMb }, [data]);
  });
}

/** Runs one script. It must write /out/model.glb, print @@DONE at the end, and may print "@@STEP words". */
export async function runBlender(script: string, tell: (s: Step) => void): Promise<Made> {
  if (!canRun()) throw new BlenderError('This browser can’t run Blender here.');
  const { now, module, unpack } = await load(tell);
  tell({ phase: 'start' });
  const url = `${HOME}${now.dir}/worker.js`;
  try {
    return await once(module, await dataFor(now, unpack), url, script, 1024, tell);
  } catch (e) {
    // Some phones won't set aside a gigabyte even when it isn't used.
    if (!/memory/i.test((e as Error).message)) throw e;
    return once(module, await dataFor(now, unpack), url, script, 512, tell);
  }
}

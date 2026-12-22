// Brotli in the page. Browsers only unpack brotli when the server labels the file that way, which
// Cloudflare's free file hosting doesn't let us do, so this drives brotli's own decoder
// (brotli-decode.wasm, MIT) from the Blender package.

interface Decoder {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  bd_create(): number;
  bd_destroy(state: number): void;
  bd_step(state: number, input: number, inSize: number, output: number, outSize: number): number;
  bd_in_used(): number;
  bd_out_len(): number;
  bd_malloc(size: number): number;
  bd_free(at: number): void;
}
const BROKEN = 0;
const DONE = 1;
const MORE_IN = 2;
const IN = 1 << 16;
const OUT = 1 << 20;

export async function unpacker(url: string): Promise<() => TransformStream<Uint8Array, Uint8Array>> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Couldn’t download Blender (${r.status}).`);
  const { instance } = await WebAssembly.instantiate(await r.arrayBuffer(), { env: { emscripten_notify_memory_growth: () => {} } });
  const d = instance.exports as unknown as Decoder;
  d._initialize?.();
  return () => {
    const state = d.bd_create();
    const input = d.bd_malloc(IN);
    const output = d.bd_malloc(OUT);
    let said = MORE_IN;
    const free = () => {
      d.bd_free(input);
      d.bd_free(output);
      d.bd_destroy(state);
    };
    return new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        for (let at = 0; at < chunk.length && said !== DONE; at += IN) {
          const size = Math.min(IN, chunk.length - at);
          new Uint8Array(d.memory.buffer, input, size).set(chunk.subarray(at, at + size));
          let used = 0;
          do {
            said = d.bd_step(state, input + used, size - used, output, OUT);
            if (said === BROKEN) {
              free();
              throw new Error('Blender didn’t download properly. Try again.');
            }
            used += d.bd_in_used();
            const made = d.bd_out_len();
            // A copy, because the decoder writes its next piece in the same place.
            if (made) out.enqueue(new Uint8Array(d.memory.buffer, output, made).slice());
          } while (said !== DONE && (used < size || said !== MORE_IN));
        }
      },
      flush() {
        free();
        if (said !== DONE) throw new Error('Blender didn’t download completely. Try again.');
      },
    });
  };
}

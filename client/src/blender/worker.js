/* One Blender run. Started by runtime.ts; copied next to Blender's own files by
 * scripts/blender-runtime.mjs. It is served with rules that keep Blender off the network, so a
 * script in it can only answer the page that started it.
 *
 * in:  { module, data, script, maxMb }
 * out: { line } ... then { done, glb, heapMb } or { failed, lines, heapMb } */
self.onmessage = (event) => {
  const { module: compiled, data, script, maxMb } = event.data;
  const base = new URL('.', self.location.href).href;
  const lines = [];
  let blender;
  let over = false;
  let memory;
  const heapMb = () => (memory ? Math.round(memory.buffer.byteLength / 1048576) : 0);
  const fail = (why) => {
    if (over) return;
    over = true;
    self.postMessage({ failed: String((why && why.message) || why), lines: lines.slice(-30), heapMb: heapMb() });
  };
  const print = (text) => {
    if (over) return;
    lines.push(text);
    self.postMessage({ line: text });
    if (text === '@@FAILED') return fail('The script stopped with an error');
    if (text !== '@@DONE') return;
    try {
      const glb = blender.FS.readFile('/out/model.glb');
      over = true;
      self.postMessage({ done: true, glb, heapMb: heapMb() }, [glb.buffer]);
    } catch (e) {
      fail(e);
    }
  };
  try {
    // Asking for less than Blender's usual 4 GB ceiling: iPhones refuse that outright.
    memory = new WebAssembly.Memory({ initial: 256 * 16, maximum: maxMb * 16, shared: true });
    importScripts(`${base}blender.js`);
    // eslint-disable-next-line no-undef
    createBlenderModule({
      wasmMemory: memory,
      arguments: ['--background', '--factory-startup', '-t', '2', '--python', '/in/job.py'],
      mainScriptUrlOrBlob: `${base}blender.js`,
      locateFile: (p) => base + p,
      instantiateWasm(imports, ready) {
        WebAssembly.instantiate(compiled, imports).then((i) => ready(i, compiled), fail);
        return {};
      },
      getPreloadedPackage: () => data,
      print,
      printErr: print,
      preRun: [
        (m) => {
          blender = m;
          m.ENV.BLENDER_SYSTEM_RESOURCES = '/5.3';
          m.ENV.HOME = '/tmp';
          m.FS.mkdir('/in');
          m.FS.mkdir('/out');
          m.FS.writeFile('/in/job.py', script);
        },
      ],
      onAbort: (why) => fail(`Blender stopped: ${why}`),
    }).catch(fail);
  } catch (e) {
    fail(e);
  }
};

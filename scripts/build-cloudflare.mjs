// Builds dist/cloudflare/worker.js: Zest's server for Cloudflare (npm run build:cloudflare).
// The whole server becomes one function, so an object that wakes up again starts with nothing left
// over from before (see server/cloudflare/worker.ts).

import { build } from 'esbuild';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist', 'cloudflare');
const replaced = ['ws', 'cross-spawn', 'dotenv/config', 'fs', 'child_process', 'vm'];

const app = await build({
  absWorkingDir: root,
  entryPoints: ['server/index.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  target: 'es2022',
  minify: true,
  keepNames: true,
  external: [...replaced, 'vite'],
  supported: { 'dynamic-import': false },
  logOverride: { 'empty-import-meta': 'silent' },
  metafile: true,
});
const used = new Set(Object.values(app.metafile.outputs).flatMap((o) => o.imports.map((i) => i.path.replace(/^node:/, ''))));
const node = [...used].filter((n) => builtinModules.includes(n) && !replaced.includes(n)).sort();
const strange = [...used].filter((n) => !node.includes(n) && !replaced.includes(n) && n !== 'vite');
if (strange.length) throw new Error(`Not in the bundle: ${strange.join(', ')}`);

const made = {
  'zest:server': `export default function start(require) { const module = { exports: {} }; const exports = module.exports;\n${app.outputFiles[0].text}\nreturn module.exports; }`,
  'zest:node': `${node.map((n, i) => `import * as m${i} from 'node:${n}';`).join('\n')}\nexport default { ${node.map((n, i) => `${JSON.stringify(n)}: m${i}.default ?? m${i}`).join(', ')} };`,
  'zest:connect': `export default ${JSON.stringify(fs.readFileSync(path.join(root, 'dist', 'connect', 'zest-connect.cjs'), 'utf8'))};`,
};

await build({
  absWorkingDir: root,
  entryPoints: ['server/cloudflare/worker.ts'],
  bundle: true,
  outfile: path.join(out, 'worker.js'),
  platform: 'neutral',
  format: 'esm',
  target: 'es2022',
  external: ['cloudflare:*', 'node:*'],
  plugins: [
    {
      name: 'zest',
      setup(b) {
        b.onResolve({ filter: /^zest:/ }, (a) => ({ path: a.path, namespace: 'zest' }));
        b.onLoad({ filter: /.*/, namespace: 'zest' }, (a) => ({ contents: made[a.path], loader: 'js' }));
      },
    },
  ],
});
// Cloudflare sends the pages itself, so the rules for them travel as a file next to them.
const rules = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.rbxcdn.com",
  "media-src 'self' data: blob:",
  "connect-src 'self' wss: data: blob: https://fonts.googleapis.com https://fonts.gstatic.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
// Blender (see server/blender.ts, which says the same for Zest on a normal server): threads need a page
// that is cut off from other websites, and Blender's own code gets no network at all.
const blenderPage = rules.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");
const blenderCode = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'none'";
fs.writeFileSync(
  path.join(root, 'dist', 'client', '_headers'),
  `/*
  Content-Security-Policy: ${rules}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: same-origin
  Strict-Transport-Security: max-age=31536000
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/blender
  ! Content-Security-Policy
  Content-Security-Policy: ${blenderPage}
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
/blender-runtime/*
  ! Content-Security-Policy
  Content-Security-Policy: ${blenderCode}
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin
/blender-runtime/:build/*
  Cache-Control: public, max-age=31536000, immutable
`,
);
console.log(`dist/cloudflare/worker.js  ${Math.round(fs.statSync(path.join(out, 'worker.js')).size / 1024)} kB  (Node parts: ${node.join(', ')})`);

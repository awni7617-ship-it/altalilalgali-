// Puts Blender for the browser next to the built pages (dist/client/blender-runtime).
// It comes from the npm package @knervous/blender-web (GPL-3.0-or-later, licence files copied along),
// pinned to one version in package.json. The big files stay compressed: Cloudflare takes files up to
// 25 MB, and the page unpacks them itself.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = path.join(root, 'node_modules', '@knervous', 'blender-web');
const out = path.join(root, 'dist', 'client', 'blender-runtime');
const { version } = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
const made = JSON.parse(fs.readFileSync(path.join(pkg, 'runtime', 'mt', 'manifest.json'), 'utf8'));
const worker = fs.readFileSync(path.join(root, 'client', 'src', 'blender', 'worker.js'));

// The name changes when anything in it does, so phones can keep the files for good.
const dir = `${version}-${createHash('sha256').update(worker).update(JSON.stringify(made)).digest('hex').slice(0, 8)}`;
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, dir), { recursive: true });
for (const f of ['blender.js', 'blender.wasm.br', 'blender.data.br']) {
  const data = fs.readFileSync(path.join(pkg, 'runtime', 'mt', f));
  if (createHash('sha256').update(data).digest('hex') !== made.files[f].sha256) throw new Error(`${f} isn’t the file its maker listed. Run npm ci again.`);
  if (data.length > 25 * 1024 * 1024) throw new Error(`${f} is too big for Cloudflare’s free plan.`);
  fs.writeFileSync(path.join(out, dir, f), data);
}
fs.copyFileSync(path.join(pkg, 'runtime', 'brotli-decode.wasm'), path.join(out, dir, 'brotli-decode.wasm'));
for (const f of ['LICENSE', 'THIRD-PARTY-LICENSES.md']) fs.copyFileSync(path.join(pkg, f), path.join(out, dir, f));
fs.writeFileSync(path.join(out, dir, 'worker.js'), worker);
const size = (f) => ({ packed: made.files[`${f}.br`].bytes, full: made.raw[f].bytes });
fs.writeFileSync(path.join(out, 'current.json'), JSON.stringify({ dir, wasm: size('blender.wasm'), data: size('blender.data') }));
console.log(`dist/client/blender-runtime/${dir}  ${Math.round((made.files['blender.wasm.br'].bytes + made.files['blender.data.br'].bytes) / 1e6)} MB`);

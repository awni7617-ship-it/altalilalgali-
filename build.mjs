import esbuild from 'esbuild'; import fs from 'fs'; import crypto from 'crypto'; import http from 'http'; import path from 'path';
const out = process.env.OUT || 'dist', used = new Set(); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out + '/fonts', { recursive: true });
fs.cpSync('public', out, { recursive: true });
const srcText = fs.readdirSync('src').map(f => fs.readFileSync('src/' + f, 'utf8')).join('\n');
for (const f of fs.readdirSync('node_modules/lucide-static/icons')) { const n = f.replace('.svg', ''); if (srcText.includes(`'${n}'`) || srcText.includes(`data-i="${n}"`)) used.add(n); }
const icons = Object.fromEntries([...used].map(n => [n, fs.readFileSync(`node_modules/lucide-static/icons/${n}.svg`, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace('</svg>', '').replace(/\s+/g, ' ').trim()]));
const sha = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 10);
const worldFiles = ['/world/map.bin', '/world/places.bin'], worldBuf = worldFiles.map(f => fs.readFileSync('public' + f));
// file names carry their contents' fingerprint, so an update can never mix old and new map data
const named = worldFiles.map((f, i) => f.replace('.bin', '.' + sha(worldBuf[i]) + '.bin')); worldFiles.forEach((f, i) => fs.renameSync(out + f, out + named[i])); worldFiles.splice(0, 2, ...named);
const fill = s => s.replaceAll('__APPV__', JSON.parse(fs.readFileSync('package.json')).version).replaceAll('__MAP__', named[0]).replaceAll('__PLACES__', named[1]).replaceAll('__OLD__', '42ebb51f4e').replaceAll('__SAMEMAP__', sha(worldBuf[0]) === '543d1916ee' ? 'yes' : 'no').replaceAll('__WORLD_FILES__', JSON.stringify(worldFiles)).replaceAll('__WORLD_BYTES__', String(worldBuf.reduce((a, b) => a + b.length, 0)));
await esbuild.build({ entryPoints: ['src/app.js', 'src/worker-save.js', 'src/worker-query.js', 'src/worker-tiles.js'], bundle: true, minify: true, format: 'esm', target: 'safari16.4', outdir: out, external: ['/maplibre-gl.mjs'], legalComments: 'none', logLevel: 'warning', plugins: [{ name: 'nb', setup(b) {
  b.onResolve({ filter: /^virtual:icons$/ }, () => ({ path: 'icons', namespace: 'nb' })); b.onLoad({ filter: /.*/, namespace: 'nb' }, () => ({ contents: 'export default ' + JSON.stringify(icons) }));
  b.onResolve({ filter: /^maplibre-gl$/ }, () => ({ path: '/maplibre-gl.mjs', external: true }));
  b.onLoad({ filter: /src\/(app|worker-\w+)\.js$/ }, a => ({ contents: fill(fs.readFileSync(a.path, 'utf8')) })); } }] });
// tests can point the app at a stand-in for the map server
if (process.env.BUCKET) for (const f of fs.readdirSync(out)) if (f.endsWith('.js')) fs.writeFileSync(`${out}/${f}`, fs.readFileSync(`${out}/${f}`, 'utf8').replaceAll('https://overturemaps-extras-us-west-2.s3.amazonaws.com/', process.env.BUCKET));
const ml = 'node_modules/maplibre-gl/dist/'; for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) fs.writeFileSync(`${out}/${f}`, fs.readFileSync(ml + f, 'utf8').replace(/\n?\/\/# sourceMappingURL=.*$/m, ''));
for (const w of [400, 500, 600]) fs.copyFileSync(`node_modules/@fontsource/barlow/files/barlow-latin-${w}-normal.woff2`, `${out}/fonts/barlow-${w}.woff2`); for (const w of [500, 600]) fs.copyFileSync(`node_modules/@fontsource/chakra-petch/files/chakra-petch-latin-${w}-normal.woff2`, `${out}/fonts/chakra-${w}.woff2`);
for (const f of ['index.html', 'style.css']) fs.copyFileSync('src/' + f, `${out}/${f}`);
const list = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const p = d + '/' + f; if (fs.statSync(p).isDirectory()) walk(p); else list.push(p.slice(out.length)); } })(out);
const shell = list.filter(f => !worldFiles.includes(f) && !['/_headers', '/sw.js'].includes(f)), files = shell.map(f => f === '/index.html' ? '/' : f);
fs.writeFileSync(out + '/sw.js', fill(fs.readFileSync('src/sw.js', 'utf8')).replace('__VERSION__', sha(Buffer.concat(shell.map(f => fs.readFileSync(out + f))))).replace('__FILES__', JSON.stringify(files)));
console.log('built', list.length, 'files,', (list.reduce((s, f) => s + fs.statSync(out + f).size, 0) / 1e6).toFixed(1), 'MB,', used.size, 'icons');
if (process.argv.includes('--serve')) { const T = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json', woff2: 'font/woff2' }; http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(out, path.normalize(p)); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('Not found'); } r.writeHead(200, { 'Content-Type': T[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(r); }).listen(+process.env.PORT || 8787, '127.0.0.1', () => console.log('http://localhost:' + (process.env.PORT || 8787))); }

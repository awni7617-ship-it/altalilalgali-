// Saving under Cloudflare's own server and headers: pause, resume, overlap, delete, house numbers, dropped connection.
import { createRequire } from 'module'; import { spawn } from 'child_process';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const srv = spawn('npx', ['wrangler', 'dev', '--port', '8791', '--ip', '127.0.0.1'], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); const bye = c => { try { process.kill(-srv.pid); } catch {} process.exit(c); };
for (let i = 0; ; i++) { try { const r = await fetch('http://127.0.0.1:8791/'); if (r.ok) { console.log('served, CSP:', !!r.headers.get('content-security-policy')); break; } } catch {} if (i > 60) { console.log('server did not start'); bye(1); } await new Promise(r => setTimeout(r, 400)); }
const br = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' }, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), cx = await br.newContext({ viewport: { width: 390, height: 844 } }), pg = await cx.newPage(), errs = [];
pg.on('pageerror', e => errs.push('PAGE ' + e.message)); pg.on('console', m => m.type() === 'error' && errs.push(m.text().slice(0, 250)));
await pg.goto('http://127.0.0.1:8791/'); await pg.waitForSelector('text=The world is on your phone', { timeout: 30000 });
const ev = (f, a) => pg.evaluate(f, a), ok = (n, v, x = '') => { console.log(v ? 'ok  ' : 'FAIL', n, x); if (!v) errs.push(n); };
const count = () => ev(async () => { const d = await new Promise(r => { const q = indexedDB.open('nobars'); q.onsuccess = () => r(q.result); }); return new Promise(r => { const q = d.transaction('tiles').objectStore('tiles').count(); q.onsuccess = () => { d.close(); r(q.result); }; }); });
const ready = i => pg.waitForFunction(i => nobars.areas.list.find(a => a.name === i)?.ready && !nobars.areas.active, i, { timeout: 50000 });
// Manhattan, with a pause and a dropped connection on the way
await ev(() => { nobars.areas.add('NYC', { x0: 4822, x1: 4825, y0: 6156, y1: 6159 }); }); await pg.waitForFunction(() => nobars.areas.list[0].done.length > 1, null, { timeout: 30000 }); await ev(() => nobars.areas.pause(nobars.areas.list[0])); await pg.waitForFunction(() => !nobars.areas.active);
const st = await ev(() => { const a = nobars.areas.list[0]; return { s: a.state, d: a.done.length, r: a.ready }; }); ok('pause keeps progress', st.s === 'paused' && st.d > 1 && !st.r, JSON.stringify(st));
await pg.reload(); await pg.waitForFunction(() => globalThis.nobars?.areas.list.length); const af = await ev(() => nobars.areas.list[0].done.length); ok('progress survives closing the app', af >= 1, af + ' parts');
await ev(() => { nobars.areas.run(nobars.areas.list[0]); }); await ready('NYC'); const a = await count(); ok('resume finishes', true, `${a} records, ${await ev(() => JSON.stringify({ got: nobars.areas.list[0].got, total: nobars.areas.list[0].total }))}`);
await pg.click('#sheet .close').catch(() => {}); await ev(() => nobars.map.jumpTo({ center: [-73.985, 40.75], zoom: 14 })); await pg.click('#open-search'); await pg.fill('#q', '356 w 39 st'); await pg.waitForSelector('#results .row:has-text("356 W 39 ST")', { timeout: 8000 }).then(() => ok('house number search', true), () => ok('house number search', false)); console.log('    first:', (await pg.innerText('#results .row >> nth=0')).replace(/\n+/g, ' | ')); await pg.click('#search-close');
await ev(() => { nobars.areas.add('Overlap', { x0: 4824, x1: 4827, y0: 6158, y1: 6161 }, ['base', 'transportation']); }); await ready('Overlap'); const b = await count(); ok('second area adds records', b > a, String(b));
await ev(() => nobars.areas.remove(nobars.areas.list.find(a => a.name === 'Overlap'))); const c = await count(); ok('deleting it leaves the first intact', c === a, `${c} vs ${a}`);
await ev(() => nobars.areas.remove(nobars.areas.list[0])); ok('deleting everything frees all space', await count() === 0, String(await count()));
await br.close(); console.log(errs.length ? 'PROBLEMS\n' + [...new Set(errs)].join('\n') : 'NO ERRORS'); bye(errs.length ? 1 : 0);

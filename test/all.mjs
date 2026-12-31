// Every check, a few at a time. Each has its own port and build folder, so they cannot disturb each other. node test/all.mjs [how many at once]
import { spawn } from 'child_process';
const todo = [['app', '.shots'], ['nearest', '.shots/nearest'], ['trip', '.shots/trip'], ['trouble', 'net'], ['places', '.shots/places'], ['trouble', 'phone'], ['ios', '.shots'], ['update'], ['areas'], ['search'], ['motion']], T0 = Date.now(), secs = t => ((Date.now() - t) / 1e3).toFixed(0) + ' s'; let bad = 0;
const open = new Set(), run = ([n, a]) => new Promise(done => { // a test that breaks off can leave its server and browser behind: they go with it
  const t = Date.now(), p = spawn('node', [`test/${n}.mjs`, ...(a ? [a] : [])], { stdio: ['ignore', 'pipe', 'pipe'], detached: true }), stop = () => { open.delete(stop); try { process.kill(-p.pid, 'SIGKILL'); } catch {} }; let out = ''; open.add(stop);
  const slow = setTimeout(() => { out += '\nstopped: still not done after five minutes'; stop(); }, 3e5); for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d; });
  p.on('exit', code => setTimeout(() => { clearTimeout(slow); stop(); code ??= 1; if (code) bad++; console.log(code ? 'FAILED' : 'passed', n, a && !a.startsWith('.') ? a : '', secs(t)); if (code) console.log(out.split('\n').slice(-40).join('\n')); done(); }, 200)); });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { for (const stop of open) stop(); process.exit(1); });
await Promise.all(Array.from({ length: +process.argv[2] || 3 }, async () => { while (todo.length) await run(todo.shift()); })); console.log(bad ? `${bad} FAILED` : 'ALL PASSED', secs(T0)); process.exit(bad ? 1 : 0);

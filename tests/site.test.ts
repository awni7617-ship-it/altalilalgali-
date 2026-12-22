// The website end to end: people sign in, see only their own games, link their own computer, and
// their own Claude Code builds there.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { CONNECT_VERSION, PROTOCOL, readCode, validRun } from '../shared/connect';
import { startConnect, startSite, startWire, until, type Person, type Site } from './site/helpers';

let site: Site;
let wire: Awaited<ReturnType<typeof startWire>>;
let ann: Person;
let bob: Person;
const programs: ReturnType<typeof startConnect>[] = [];
const connect = (env?: Record<string, string>) => {
  const c = startConnect(wire.url, env);
  programs.push(c);
  return c;
};

before(async () => {
  site = await startSite({ ZEST_LOST_MS: '12000', ZEST_MAX_GAMES: '4' });
  wire = await startWire(site.url);
  [ann, bob] = await Promise.all([site.signIn('101'), site.signIn('202')]);
});
after(async () => {
  await Promise.all(programs.map((p) => p.quit()));
  wire.stop();
  site.stop();
});

const job = async (who: Person, id: string) => (await who.get('/api/kv/jobs')).value?.[id];
const treeOf = (who: Person, id: string) => who.get(`/api/projects/${id}/export.rbxlx`) as Promise<string>;

test('codes and requests are checked', () => {
  assert.equal(readCode('bcdf-ghjk'), 'BCDFGHJK');
  assert.equal(readCode('abcd-efgh'), '');
  const ok = { id: 'ai-1', model: 'sonnet', system: 's', content: [{ type: 'text', text: 'hi' }], build: true };
  assert.ok(validRun(ok));
  assert.ok(!validRun({ ...ok, model: '--dangerously-skip-permissions' }));
  assert.ok(!validRun({ ...ok, resume: '-x' }));
  assert.ok(!validRun({ ...ok, content: [{ type: 'document' }] }));
});

test('each person sees only their own games', async () => {
  assert.equal((await fetch(`${site.url}/api/projects`)).status, 401);
  const game = await ann.post('/api/projects', { name: 'Ann’s obby' });
  assert.deepEqual((await ann.get('/api/projects')).map((p: { name: string }) => p.name), ['Ann’s obby']);
  assert.deepEqual(await bob.get('/api/projects'), []);
  for (const [method, p] of [['GET', ''], ['PATCH', ''], ['DELETE', ''], ['GET', '/chat'], ['DELETE', '/chat'], ['GET', '/export.rbxlx'], ['GET', '/thumbnail'], ['POST', '/duplicate'], ['POST', '/ai'], ['POST', '/ai/stop'], ['POST', '/ai/undo'], ['DELETE', '/ai/queue/x']])
    assert.equal((await bob.req(method, `/api/projects/${game.id}${p}`, method === 'GET' ? undefined : { name: 'mine', prompt: 'x' })).status, 404, `${method} ${p}`);
  await ann.req('PUT', '/api/kv/thing', { value: 1 });
  assert.equal((await bob.get('/api/kv/thing')).value, null);
  await ann.req('PATCH', '/api/settings', { model: 'opus' });
  assert.equal((await bob.get('/api/settings')).model, 'sonnet');

  // The live connection too, and never from another website.
  const open = (who: Person, headers = {}) =>
    new Promise<string>((resolve) => {
      const ws = new WebSocket(`${site.url.replace('http', 'ws')}/ws?project=${game.id}`, { headers: { Cookie: who.cookie, ...headers } });
      ws.on('message', () => (resolve('open'), ws.close()));
      ws.on('error', () => resolve('refused'));
    });
  assert.equal(await open(ann), 'open');
  assert.equal(await open(bob), 'refused');
  assert.equal(await open(ann, { Origin: 'https://evil.example' }), 'refused');
  const cross = await fetch(`${site.url}/api/projects`, { method: 'POST', headers: { Cookie: ann.cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(cross.status, 403);
});

test('connector links open only their owner’s games', async () => {
  const list = async (url: string) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }) });
    return r.ok ? ((await r.json()) as any).result.content[0].text : r.status;
  };
  const { url } = await ann.get('/api/connector');
  assert.match(await list(url), /Ann’s obby/);
  assert.equal(await list((await bob.get('/api/connector')).url), 'No games yet.');
  assert.equal(await list(url.replace('/101-', '/202-')), 401);
  assert.equal(await list(`${site.url}/mcp/202-${'0'.repeat(40)}`), 401);
  assert.equal((await fetch(`${site.url}/.well-known/oauth-protected-resource`)).status, 404);
});

test('building from the Claude app shows in the open game, and only there', async () => {
  const [game] = await ann.get('/api/projects');
  const seen: string[] = [];
  const ws = new WebSocket(`${site.url.replace('http', 'ws')}/ws?project=${game.id}`, { headers: { Cookie: ann.cookie } });
  let step = () => {};
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.t === 'init') step();
    if (m.t !== 'ai') return;
    seen.push(`${m.ev.kind}:${m.ev.name}`);
    step();
  });
  const next = () => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('nothing arrived')), 8000);
    step = () => (clearTimeout(timer), resolve());
  });
  await next();
  const use = async (who: Person, name: string) => {
    const { url } = await who.get('/api/connector');
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) });
    assert.equal(r.status, 200);
  };
  await use(bob, 'get_game_tree');
  const arrived = next();
  await use(ann, 'get_game_tree');
  await arrived;
  assert.deepEqual(seen, ['outside:get_game_tree']);
  ws.close();
});

test('limits: only so many games', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await bob.req('POST', '/api/projects', { name: `g${i}` })).status, 200);
  const fifth = await bob.req('POST', '/api/projects', { name: 'too many' });
  assert.equal(fifth.status, 400);
  assert.match(fifth.data.error, /4 games/);
});

test('link a computer, and your own Claude Code builds there', async () => {
  const [game] = await ann.get('/api/projects');
  const refused = await ann.req('POST', `/api/projects/${game.id}/ai`, { prompt: 'a part' });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /Connect your Claude/);

  const pc = connect();
  const code = await pc.code();
  assert.equal((await ann.req('POST', '/api/connect/approve', { code: 'BBBB-BBBB' })).status, 404);
  assert.ok((await ann.post('/api/connect/look', { code })).name);
  assert.ok((await ann.post('/api/connect/approve', { code })).ok);
  assert.equal((await bob.req('POST', '/api/connect/approve', { code })).status, 404, 'a code works once');
  await until('the computer to connect', async () => (await ann.get('/api/claude/status')).connect === 'ready');
  assert.equal((await bob.get('/api/claude/status')).connect, 'none');

  await ann.post(`/api/projects/${game.id}/ai`, { prompt: 'a part', model: 'sonnet' });
  const done = await until('the build', async () => ((await job(ann, game.id))?.state === 'done' ? job(ann, game.id) : undefined));
  assert.equal(done.steps, 1);
  assert.match(await treeOf(ann, game.id), /Built0/);
  assert.equal(((await ann.get('/api/claude/usage')).windows.five_hour as { utilization: number }).utilization, 0.2);
  assert.deepEqual((await bob.get('/api/claude/usage')).windows, {});

  // On the computer: only the game tools, nothing of the person's own setup, key not on the command line.
  const [call] = pc.calls();
  const after = (flag: string) => call.args[call.args.indexOf(flag) + 1];
  assert.equal(after('--tools'), '');
  assert.equal(after('--setting-sources'), '');
  assert.equal(after('--allowedTools'), 'mcp__studio');
  assert.ok(call.args.includes('--strict-mcp-config'));
  assert.ok(!call.args.join(' ').includes('run-'));
  assert.equal(new URL(call.cfg.mcpServers.studio.url).origin, wire.url, 'the key goes only to the website it was linked to');
  assert.ok(!fs.existsSync(after('--mcp-config')), 'the key file is gone afterwards');
  // The build's key stopped working with the build.
  const late = await fetch(call.cfg.mcpServers.studio.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...call.cfg.mcpServers.studio.headers }, body: '{}' });
  assert.equal(late.status, 401);

  // Single answers (the thumbnail designer) go the same way, with no tools.
  assert.equal((await ann.post('/api/claude/once', { prompt: 'json please' })).text, '{"ok":true}');
  assert.ok(!pc.calls()[1].cfg.mcpServers.studio);
});

test('stop, a closed program and a site restart each leave the build in a sensible place', async () => {
  const [game] = await ann.get('/api/projects');
  const ai = (body: object) => ann.req('POST', `/api/projects/${game.id}/ai`, body);
  const running = () => until('the build to be going', async () => ((await job(ann, game.id))?.state === 'running' && (await job(ann, game.id)).steps > 0 ? true : undefined));
  const state = (s: string) => until(`the build to be ${s}`, async () => ((await job(ann, game.id))?.state === s ? job(ann, game.id) : undefined));

  await ai({ prompt: 'slow one' });
  await running();
  await ann.post(`/api/projects/${game.id}/ai/stop`);
  await state('stopped');

  // zest-connect closed: put aside at once, and it can be continued when the computer is back.
  const pc = programs[0];
  await ai({ prompt: 'slow two' });
  await running();
  await pc.quit();
  assert.equal((await state('paused')).why, 'offline');
  assert.equal((await ann.get('/api/claude/status')).connect, 'offline');
  const again = connect({ ZEST_CONNECT_HOME: pc.home });
  await until('the computer to be back without a new code', async () => (await ann.get('/api/claude/status')).connect === 'ready');
  assert.doesNotMatch(again.log(), /code:/);

  // The website restarts in the middle: the computer reconnects by itself and the build can go on.
  await ai({ resume: true });
  await running();
  await site.restart();
  const cut = await until('the build record', async () => ((await job(ann, game.id))?.state === 'paused' ? job(ann, game.id) : undefined));
  assert.equal(cut.why, 'restart');
  await until('the computer to reconnect', async () => (await ann.get('/api/claude/status')).connect === 'ready');
  await ai({ resume: true });
  const done = await state('done');
  assert.match(done.prompt, /slow two/);
});

test('a short network drop does not lose anything', async () => {
  const [game] = await ann.get('/api/projects');
  await ann.post(`/api/projects/${game.id}/ai`, { prompt: 'slow three' });
  await until('steps', async () => (await job(ann, game.id)).steps > 1);
  // Every connection breaks, and nothing gets through for a while. Claude carries on meanwhile.
  const pc = programs[1];
  const lost = () => pc.log().split('Lost the connection').length;
  const before = lost();
  assert.ok((await wire.cut(1500)) >= 2);
  const done = await until('the build', async () => ((await job(ann, game.id)).state === 'done' ? job(ann, game.id) : undefined));
  assert.equal(lost(), before + 1, 'it noticed the drop');
  assert.equal(done.steps, 12);
  // Every line arrived, once and in order.
  const { messages } = await ann.get(`/api/projects/${game.id}/chat`);
  const names = messages.at(-1).parts.filter((p: any) => p.type === 'tool').map((p: any) => /Built(\d+)/.exec(JSON.stringify(p))?.[1]);
  assert.deepEqual(names, Array.from({ length: 12 }, (_, i) => String(i)));
});

test('an old zest-connect still works, and is shown how to update', async () => {
  assert.match((await ann.get('/api/connect')).command, /\/cli$/);
  const pc = programs[1];
  await pc.quit();
  const [{ token }] = Object.values(JSON.parse(fs.readFileSync(path.join(pc.home, 'config.json'), 'utf8')).sites) as { token: string }[];
  const old = new WebSocket(`${site.url.replace('http', 'ws')}/connect/ws`, { headers: { Authorization: `Bearer ${token}` } });
  old.on('open', () => old.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL, version: '0.0.1', claude: { installed: true, loggedIn: true }, runs: [] })));
  const view = await until('the old one to connect', async () => {
    const v = await ann.get('/api/connect');
    return v.devices[0].online ? v : undefined;
  });
  assert.equal(view.claude.connect, 'ready');
  assert.equal(view.devices[0].outdated, true);
  assert.ok(view.command.endsWith(`/cli/${CONNECT_VERSION}`), 'its own address, so npx doesn’t reuse the old download');
  assert.doesNotMatch(String((await fetch(view.command.split(' ').pop()!)).headers.get('content-type')), /html/);
  old.close();
  connect({ ZEST_CONNECT_HOME: pc.home });
  await until('the new one', async () => (await ann.get('/api/connect')).devices[0].outdated === false);
});

test('removing a computer, signing out everywhere, and deleting the account', async () => {
  const { devices } = await ann.get('/api/connect');
  assert.equal(devices.length, 1);
  assert.equal((await bob.req('DELETE', `/api/connect/devices/${devices[0].id}`)).status, 404);
  await ann.req('DELETE', `/api/connect/devices/${devices[0].id}`);
  await until('the program to end', () => programs.at(-1)!.child.exitCode !== null);
  assert.equal((await ann.get('/api/claude/status')).connect, 'none');

  await bob.post('/api/account/signout-everywhere');
  assert.equal((await bob.req('GET', '/api/projects')).status, 401);
  bob = await site.signIn('202');
  assert.equal((await bob.get('/api/projects')).length, 4);

  assert.equal((await ann.req('POST', '/api/account/delete', { username: 'someone' })).status, 400);
  assert.equal((await ann.req('POST', '/api/account/delete', { username: '@Player101' })).status, 200);
  assert.equal((await ann.req('GET', '/api/projects')).status, 401);
  await new Promise((r) => setTimeout(r, 1500)); // nothing written late
  assert.deepEqual(site.accountsKept(), ['202']);
});

test('the Blender page may use threads, and Blender’s own code gets no network', async (t) => {
  if (!fs.existsSync(path.join(import.meta.dirname, '..', 'dist', 'client', 'blender.html'))) return t.skip('needs npm run build');
  const rules = async (at: string) => {
    const r = await fetch(site.url + at);
    assert.equal(r.status, 200, at);
    const h = (n: string) => r.headers.get(n) ?? '';
    return { csp: h('content-security-policy'), opener: h('cross-origin-opener-policy'), embedder: h('cross-origin-embedder-policy'), cache: h('cache-control'), body: await r.text() };
  };
  const page = await rules('/blender');
  assert.match(page.body, /Blender test/);
  assert.deepEqual([page.opener, page.embedder], ['same-origin', 'require-corp']);
  assert.match(page.csp, /script-src 'self' 'wasm-unsafe-eval';/);
  const now = await rules('/blender-runtime/current.json');
  assert.doesNotMatch(now.cache, /immutable/, 'a new Blender is noticed');
  const { dir } = JSON.parse(now.body);
  for (const f of ['worker.js', 'blender.js']) {
    const code = await rules(`/blender-runtime/${dir}/${f}`);
    assert.match(code.csp, /^default-src 'none';.*connect-src 'none'$/, `${f} has one set of rules, with no network`);
    assert.equal(code.embedder, 'require-corp');
    assert.match(code.cache, /immutable/);
  }
  const front = await rules('/');
  assert.equal(front.opener + front.embedder, '', 'the rest of the site is as it was');
  assert.match(front.csp, /script-src 'self';/);
});

test('nothing went wrong on the server along the way', () => {
  assert.doesNotMatch(site.log(), /Error|\[storage\]|\[live\]|\[connect\]/);
});

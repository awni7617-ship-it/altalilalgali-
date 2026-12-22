// A private site: the owner, the friends they add, and nobody else.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { ON_CLOUDFLARE, startSite, wait, type Site } from './site/helpers';

let site: Site;
before(async () => {
  site = await startSite({ ZEST_PRIVATE: '1', OWNER_ROBLOX_USER: 'Player101' });
});
after(() => site.stop());

test('only the owner and the people they add can use it', async () => {
  assert.equal((await (await fetch(`${site.url}/auth/status`)).json()).private, true);
  await assert.rejects(site.signIn('303'), /private/i, 'a stranger, before the owner ever came');
  const ann = await site.signIn('101');
  await assert.rejects(site.signIn('202'), /player202/i);
  assert.equal((await ann.get('/api/people')).mine, true);

  assert.equal((await ann.req('POST', '/api/people', { username: 'not a name!' })).status, 400);
  const added = await ann.req('POST', '/api/people', { username: '@Player202' });
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.equal((await ann.req('POST', '/api/people', { username: 'player202' })).status, 400, 'already there');

  const bob = await site.signIn('202');
  const list = await bob.get('/api/people');
  assert.equal(list.mine, false);
  assert.deepEqual([list.owner.username, ...list.players.map((p: { username: string }) => p.username)], ['player101', 'player202']);
  assert.equal((await bob.req('POST', '/api/people', { username: 'player303' })).status, 403);
  assert.equal((await bob.req('DELETE', '/api/people/player202')).status, 403);
  await assert.rejects(site.signIn('303'), /private/i);

  // Removing someone ends everything they had open, keys included. Their games are kept.
  const game = await bob.post('/api/projects', { name: 'Bob’s game' });
  const { url } = await bob.get('/api/connector');
  const live = new WebSocket(`${site.url.replace('http', 'ws')}/ws?project=${game.id}`, { headers: { Cookie: bob.cookie } });
  await new Promise((r) => live.once('message', r));
  const closed = new Promise((r) => live.once('close', r));
  await ann.req('DELETE', '/api/people/player202');
  await closed;
  assert.equal((await bob.req('GET', '/api/projects')).status, 401);
  assert.equal((await fetch(url, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })).status, 401);
  await assert.rejects(site.signIn('202'), /private/i);

  await ann.req('POST', '/api/people', { username: 'player202' });
  assert.equal((await bob.req('GET', '/api/projects')).status, 401, 'the old session stays closed');
  assert.deepEqual((await (await site.signIn('202')).get('/api/projects')).map((p: { name: string }) => p.name), ['Bob’s game']);

  // It is all still so after a restart.
  await site.restart();
  assert.equal((await ann.get('/api/people')).players.length, 1);
  await assert.rejects(site.signIn('303'), /private/i);
});

// Cloudflare puts a quiet site to sleep and wakes it in the same process: nothing old may be left over.
test('it sleeps and wakes up with everything working', { skip: !ON_CLOUDFLARE && 'only on Cloudflare' }, async () => {
  const ann = await site.signIn('101');
  const started = async () => ((await (await fetch(`${site.url}/healthz`)).json()) as { startedAt: number }).startedAt;
  const game = await ann.post('/api/projects', { name: 'Sleepy' });
  const { url } = await ann.get('/api/connector');
  const add = async (name: string) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_instances', arguments: { project: game.id, items: [{ class: 'Part', name, parent: 'Workspace' }] } } }),
    });
    assert.equal(((await r.json()) as { result: { isError?: boolean } }).result.isError ?? false, false);
  };
  const nap = async () => ((await (await fetch(`${site.url}/healthz/nap`)).json()) as { naps: number }).naps;
  for (const n of [1, 2]) {
    await add(`Before${n}`); // …and asleep before the timer that saves it has run its course
    await wait(n === 1 ? 2500 : 0);
    const first = await started();
    assert.equal(await nap(), n, 'the same process as before');
    await wait(300);
    assert.notEqual(await started(), first, 'a fresh start');
  }
  await add('After');
  const live = new WebSocket(`${site.url.replace('http', 'ws')}/ws?project=${game.id}`, { headers: { Cookie: ann.cookie } });
  const init = JSON.parse(String(await new Promise((r) => live.once('message', r)))) as { doc: { inst: Record<string, { name: string }> } };
  const names = Object.values(init.doc.inst).map((i) => i.name);
  assert.ok(names.includes('Before1') && names.includes('After'));
  live.close();
  // What changed after waking reaches the database too (a stale timer from before would swallow it).
  await wait(3000);
  await site.restart();
  assert.match(await ann.get(`/api/projects/${game.id}/export.rbxlx`), /After/);
});

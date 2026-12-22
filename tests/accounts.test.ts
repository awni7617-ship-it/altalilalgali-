// A private site without Roblox: names, passwords and invite links.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { Person, startSite, type Site } from './site/helpers';

let site: Site;
before(async () => {
  site = await startSite({ ZEST_PRIVATE: '1', ROBLOX_CLIENT_ID: '', ROBLOX_CLIENT_SECRET: '' });
});
after(() => site.stop());

const post = (path: string, body: unknown, headers = {}) => fetch(site.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const errorOf = async (r: Response) => `${r.status} ${((await r.json()) as { error?: string }).error ?? ''}`;
async function enter(path: string, body: unknown): Promise<Person> {
  const r = await post(path, body);
  if (!r.ok) throw new Error(await errorOf(r));
  return new Person(site.url, r.headers.getSetCookie().find((c) => c.startsWith('zest_session='))!.split(';')[0]);
}
const status = async (cookie = '') => (await fetch(`${site.url}/auth/status`, { headers: { Cookie: cookie } })).json() as Promise<Record<string, any>>;
const signIn = (name: string, password: string) => enter('/auth/password', { name, password });
const codeIn = (link: string) => new URL(link).searchParams.get('code')!;
const names = async (p: Person) => ((await p.get('/api/projects')) as { name: string }[]).map((g) => g.name);

test('the first one in owns it, friends need an invite, strangers stay out', async () => {
  assert.deepEqual([(await status()).ownLogin, (await status()).fresh, (await status()).private], [true, true, true]);
  assert.match(await errorOf(await post('/auth/claim', { name: 'x', password: 'long enough' })), /^400 .*2 to 20/);
  assert.match(await errorOf(await post('/auth/claim', { name: 'Ann', password: 'short' })), /^400 .*8 characters/);
  assert.equal((await post('/auth/claim', { name: 'Ann', password: 'ann’s password' }, { Origin: 'https://evil.example' })).status, 403, 'not from another website');
  const ann = await enter('/auth/claim', { name: '  Ann  B ', password: 'ann’s password' });
  const st = await status(ann.cookie);
  assert.deepEqual([st.user.displayName, st.user.own, st.fresh], ['Ann B', true, undefined]);
  assert.match(await errorOf(await post('/auth/claim', { name: 'Eve', password: 'eve’s password' })), /^409/, 'it can’t be taken twice');

  // A friend, from the invite link to their own empty studio.
  await ann.post('/api/projects', { name: 'Ann’s game' });
  const added = await ann.req('POST', '/api/people', { username: 'سارة' });
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.ok(added.data.link.startsWith(`${site.url}/join?code=`));
  assert.equal((await ann.req('POST', '/api/people', { username: 'ann b' })).status, 400, 'that name is taken');
  assert.equal((await ann.req('POST', '/api/people', { username: '<script>' })).status, 400);
  await assert.rejects(signIn('سارة', ''), /403/, 'no password yet, no way in');
  const code = codeIn(added.data.link);
  assert.deepEqual(await (await fetch(`${site.url}/auth/invite?code=${code}`)).json(), { name: 'سارة', owner: 'Ann B', again: false });
  assert.match(await errorOf(await post('/auth/join', { code, password: 'short' })), /^400/);
  const sara = await enter('/auth/join', { code, password: 'sara’s password' });
  assert.match(await errorOf(await post('/auth/join', { code, password: 'someone else’s' })), /^404/, 'a link works once');
  assert.match(await errorOf(await post('/auth/join', { password: 'someone else’s' })), /^404/);
  assert.deepEqual(await names(sara), []);

  // She sees who is here, without anything secret, and can’t change it.
  const list = await sara.get('/api/people');
  assert.deepEqual(list, { owner: { username: 'Ann B', displayName: 'Ann B', joined: true }, players: [{ username: 'سارة', displayName: 'سارة', joined: true }], mine: false, max: 20 });
  const her = encodeURIComponent('سارة');
  assert.equal((await sara.req('POST', '/api/people', { username: 'Eve' })).status, 403);
  assert.equal((await sara.req('POST', `/api/people/${her}/link`)).status, 403);
  assert.equal((await sara.req('DELETE', `/api/people/${her}`)).status, 403);

  // Removed: everything of hers closes at once. Added again: her games are back.
  const game = await sara.post('/api/projects', { name: 'Sara’s game' });
  const { url } = await sara.get('/api/connector');
  const live = new WebSocket(`${site.url.replace('http', 'ws')}/ws?project=${game.id}`, { headers: { Cookie: sara.cookie } });
  await new Promise((r) => live.once('message', r));
  const closed = new Promise((r) => live.once('close', r));
  await ann.req('DELETE', `/api/people/${her}`);
  await closed;
  assert.equal((await sara.req('GET', '/api/projects')).status, 401);
  assert.equal((await fetch(url, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })).status, 401);
  await assert.rejects(signIn('سارة', 'sara’s password'), /403/);
  const again = (await ann.post('/api/people', { username: 'سارة' })).link;
  await assert.rejects(signIn('سارة', 'sara’s password'), /403/, 'the old password is gone');
  const back = await enter('/auth/join', { code: codeIn(again), password: 'sara’s second' });
  assert.deepEqual(await names(back), ['Sara’s game']);
  assert.equal((await sara.req('GET', '/api/projects')).status, 401, 'the old session stays closed');

  // It is all still so after a restart.
  await site.restart();
  assert.equal((await status()).fresh, undefined);
  assert.deepEqual(await names(ann), ['Ann’s game']);
  assert.deepEqual(await names(await signIn('سارة', 'sara’s second')), ['Sara’s game']);
});

test('passwords can be changed, reset with a link, and nobody can keep guessing', async () => {
  const ann = await signIn('ANN b', 'ann’s password');
  const phone = await signIn('Ann B', 'ann’s password');
  assert.equal((await ann.req('POST', '/api/account/password', { old: 'wrong one', password: 'ann’s new one' })).status, 400);
  const changed = await fetch(`${site.url}/api/account/password`, { method: 'POST', headers: { Cookie: ann.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ old: 'ann’s password', password: 'ann’s new one' }) });
  assert.equal(changed.status, 200);
  const here = new Person(site.url, changed.headers.getSetCookie()[0].split(';')[0]);
  assert.deepEqual(await names(here), ['Ann’s game'], 'this device stays signed in');
  assert.equal((await phone.req('GET', '/api/projects')).status, 401, 'the others don’t');

  // Sara forgot hers: a new link, and the old password works until it is used.
  const her = encodeURIComponent('سارة');
  const sara = await signIn('سارة', 'sara’s second');
  const { link } = await here.post(`/api/people/${her}/link`);
  assert.equal(((await (await fetch(`${site.url}/auth/invite?code=${codeIn(link)}`)).json()) as { again: boolean }).again, true);
  const reset = await enter('/auth/join', { code: codeIn(link), password: 'sara’s third' });
  assert.deepEqual(await names(reset), ['Sara’s game']);
  assert.equal((await sara.req('GET', '/api/projects')).status, 401);

  // Deleting an account erases it. The owner’s place stays theirs.
  assert.equal((await reset.req('POST', '/api/account/delete', { username: 'someone' })).status, 400);
  assert.equal((await reset.req('POST', '/api/account/delete', { username: 'سارة' })).status, 200);
  assert.deepEqual((await here.get('/api/people')).players, []);
  const fresh = await enter('/auth/join', { code: codeIn((await here.post('/api/people', { username: 'سارة' })).link), password: 'a new sara' });
  assert.deepEqual(await names(fresh), []);
  assert.equal((await here.req('POST', '/api/account/delete', { username: 'Ann B' })).status, 200);
  assert.equal((await status()).fresh, undefined, 'not free for the next one to take');
  assert.equal((await here.req('GET', '/api/projects')).status, 401);
  const anew = await signIn('Ann B', 'ann’s new one');
  assert.deepEqual(await names(anew), []);
  assert.equal((await anew.get('/api/people')).mine, true);

  // The owner forgot theirs: one set where the site is hosted works, for the owner only.
  await site.restart({ ZEST_OWNER_PASSWORD: 'from the hosting page' });
  assert.equal((await (await signIn('Ann B', 'from the hosting page')).get('/api/people')).mine, true);
  await assert.rejects(signIn('سارة', 'from the hosting page'), /403/);

  let last = 0;
  for (let i = 0; i < 12 && last !== 429; i++) last = (await post('/auth/password', { name: 'Ann B', password: `guess number ${i}` })).status;
  assert.equal(last, 429);
});

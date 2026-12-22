import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import {
  bodyFromBrickIds,
  bodyFromColor3s,
  DEFAULT_LOOK,
  normalizeAvatar,
  normalizeLook,
  parseLookAnswer,
  tagName,
} from '../shared/avatar';
import { cdnUrl, RobloxAvatars } from '../server/roblox';
import { partAt, splitIntoParts } from '../client/src/play/fit';

test('looks from untrusted JSON keep only valid fields', () => {
  const l = normalizeLook({ skin: '#FFCC99', shirt: 'red', pants: null, hair: 'Mohawk', hat: 'Cap', face: 'cool', glasses: 'yes', body: { head: '#123456', torso: 'x' } });
  assert.equal(l.skin, '#ffcc99');
  assert.equal(l.shirt, DEFAULT_LOOK.shirt, 'bad color falls back');
  assert.equal(l.pants, null, 'null clears pants');
  assert.equal(l.hair, DEFAULT_LOOK.hair, 'unknown hair falls back');
  assert.equal(l.hat, 'Cap');
  assert.equal(l.face, 'cool');
  assert.equal(l.glasses, false);
  assert.deepEqual(l.body, { head: '#123456' });
});

test('avatar prefs: link, model and picture are checked', () => {
  const a = normalizeAvatar({
    roblox: { userId: 123, name: 'Builder_1', displayName: '', source: 'evil' },
    model: { base: '/api/roblox/file/123/', obj: 'a.obj', front: [0, 1] },
    picture: 'javascript:alert(1)',
    use3d: false,
    tag: 'x'.repeat(50),
  });
  assert.equal(a.roblox?.userId, '123');
  assert.equal(a.roblox?.displayName, 'Builder_1');
  assert.equal(a.roblox?.source, 'typed');
  assert.deepEqual(a.model?.front, [0, 1]);
  assert.equal(a.picture, undefined);
  assert.equal(a.use3d, false);
  assert.equal(a.tag?.length, 30);
  assert.equal(normalizeAvatar(null).roblox, null);
  assert.equal(tagName(a, 'Me'), 'x'.repeat(30));
  assert.equal(tagName({ ...a, tag: '' }, 'Me'), 'Builder_1');
  assert.equal(tagName(null, 'Me'), 'Me');
});

test('Roblox body colors (v2 hex and v1 BrickColor ids)', () => {
  assert.deepEqual(bodyFromColor3s({ headColor3: 'F8F8F8', torsoColor3: '#0D69AC', leftLegColor3: 'zz' }), { head: '#f8f8f8', torso: '#0d69ac' });
  assert.deepEqual(bodyFromBrickIds({ headColorId: 1001, torsoColorId: 23, rightLegColorId: 99999 }), { head: '#f8f8f8', torso: '#0d69ac' });
});

test('Claude’s picture answer becomes a look', () => {
  const r = parseLookAnswer('Sure! {"skin":"#ffcc99","shirt":"#e5484d","hair":"HairSpiky","hat":null,"face":"grin"}');
  assert.equal(r.look?.shirt, '#e5484d');
  assert.equal(r.look?.hat, null);
  assert.equal(r.look?.hair, 'HairSpiky');
  assert.ok(parseLookAnswer('{"error":"not an avatar"}').error);
  assert.ok(parseLookAnswer('no json here').error);
});

test('CDN hash → host', () => {
  assert.match(cdnUrl('abc123'), /^https:\/\/t[0-7]\.rbxcdn\.com\/abc123$/);
  assert.equal(cdnUrl('https://example.test/x'), 'https://example.test/x');
});

function fakeRoblox() {
  const calls: string[] = [];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
  let threeD = 0;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (url === 'https://users.roblox.com/v1/usernames/users') {
      const body = JSON.parse(String(init?.body));
      return json({ data: body.usernames[0].toLowerCase() === 'blocky' ? [{ id: 42, name: 'Blocky', displayName: 'Blocky B' }] : [] });
    }
    if (url === 'https://users.roblox.com/v1/users/42') return json({ id: 42, name: 'Blocky', displayName: 'Blocky B' });
    if (url.startsWith('https://avatar.roblox.com/v2/avatar/users/42/avatar')) return json({ bodyColor3s: { headColor3: 'F8D9A0', torsoColor3: '0D69AC' }, playerAvatarType: 'R15' });
    if (url.startsWith('https://thumbnails.roblox.com/v1/users/avatar-headshot')) return json({ data: [{ state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/head.png' }] });
    if (url.startsWith('https://thumbnails.roblox.com/v1/users/avatar?')) return json({ data: [{ state: 'Blocked' }] });
    if (url.startsWith('https://thumbnails.roblox.com/v1/users/avatar-3d')) {
      threeD++;
      return json(threeD === 1 ? { state: 'Pending' } : { state: 'Completed', imageUrl: 'https://t1.rbxcdn.com/desc' });
    }
    if (url === 'https://t1.rbxcdn.com/desc')
      return json({ obj: 'objhash', mtl: 'mtlhash', textures: ['texhash'], camera: { position: { x: 0, y: 3, z: -10 } }, aabb: { min: { x: -2, y: 0, z: -1 }, max: { x: 2, y: 5, z: 1 } } });
    if (url.endsWith('/objhash')) return new Response('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    if (url.endsWith('/mtlhash')) return new Response('newmtl a\nmap_Kd texhash\n');
    if (url.endsWith('/texhash') || url.endsWith('head.png')) return new Response(png);
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

test('Roblox avatar: lookup, colors, headshot, 3D files cached and served', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zest-avatar-'));
  const { f, calls } = fakeRoblox();
  const r = new RobloxAvatars({ dir, fileBase: '/api/roblox/file/', fetch: f, pollMs: 1 });
  await assert.rejects(r.lookup('no such user!'), /3–20/);
  await assert.rejects(r.lookup('nobody'), /No Roblox account/);
  const link = await r.lookup('@blocky');
  assert.deepEqual([link.userId, link.name, link.displayName, link.source], ['42', 'Blocky', 'Blocky B', 'lookup']);
  const info = await r.avatar(link);
  assert.deepEqual(info.body, { head: '#f8d9a0', torso: '#0d69ac' });
  assert.equal(info.avatarType, 'R15');
  assert.match(info.picture ?? '', /^data:image\/png;base64,/);
  assert.equal(info.full, undefined);
  assert.ok(info.notes.some((n) => /hidden/.test(n)), 'blocked picture is noted, not fatal');
  assert.equal(info.model?.base, '/api/roblox/file/42/');
  assert.equal(info.model?.obj, 'objhash.obj');
  assert.equal(info.model?.mtl, 'mtlhash.mtl');
  assert.deepEqual(info.model?.front, [0, -1]);
  assert.ok(fs.existsSync(path.join(dir, '42', 'texhash')), 'texture kept under its hash name');
  // Served with the right type; no escaping the folder.
  assert.equal(r.file('42', 'objhash.obj')?.type, 'text/plain; charset=utf-8');
  assert.equal(r.file('42', 'texhash')?.type, 'image/png');
  assert.equal(r.file('42', '../42/objhash.obj'), undefined);
  assert.equal(r.file('42', 'model.json'), undefined);
  assert.equal(r.file('4x', 'objhash.obj'), undefined);
  // Second time: the 3D files come from the cache.
  const before = calls.filter((c) => c.endsWith('/objhash')).length;
  await r.avatar(await r.user('42', 'signin'));
  assert.equal(calls.filter((c) => c.endsWith('/objhash')).length, before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('body part of a point on an R15-sized avatar', () => {
  assert.equal(partAt(0, 4.6, 0), 'Head');
  assert.equal(partAt(0, 3.2, 0), 'UpperTorso');
  assert.equal(partAt(0, 2.2, 0), 'LowerTorso');
  assert.equal(partAt(-1.5, 3.4, 0), 'LeftUpperArm');
  assert.equal(partAt(1.5, 2.7, 0), 'RightLowerArm');
  assert.equal(partAt(1.5, 2.0, 0), 'RightHand');
  assert.equal(partAt(-0.5, 1.5, 0), 'LeftUpperLeg');
  assert.equal(partAt(0.5, 0.7, 0), 'RightLowerLeg');
  assert.equal(partAt(-0.5, 0.1, 0), 'LeftFoot');
  assert.equal(partAt(1.5, 3.0, 1.5), 'UpperTorso', 'wings behind the back stay on the torso');
});

/** A blocky avatar as an .obj: boxes for each part, standing at (100, 50, 0) and facing +Z. */
function blockyObj(): string {
  const boxes: [number, number, number, number, number, number][] = [
    [0, 4.6, 0, 1.2, 1.2, 1.2], // head
    [0, 3.2, 0, 2, 1.6, 1], // upper torso
    [0, 2.2, 0, 2, 0.4, 1], // lower torso
    [-1.5, 3.1, 0, 1, 1.8, 1], // left arm
    [1.5, 3.1, 0, 1, 1.8, 1], // right arm
    [-0.5, 1, 0, 1, 2, 1], // left leg
    [0.5, 1, 0, 1, 2, 1], // right leg
    [0, 5.5, 0.2, 1.4, 0.6, 1.4], // hat, pushed toward the face
  ];
  let out = '';
  let n = 0;
  for (const [x, y, z, w, h, d] of boxes) {
    const g = new THREE.BoxGeometry(w, h, d, 1, 4, 1).toNonIndexed();
    // Face +Z: turn it around, then move it away from the origin.
    g.rotateY(Math.PI);
    g.translate(100 - x, 50 + y, z);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) out += `v ${p.getX(i)} ${p.getY(i)} ${p.getZ(i)}\n`;
    for (let i = 0; i < p.count; i += 3) out += `f ${n + i + 1} ${n + i + 2} ${n + i + 3}\n`;
    n += p.count;
  }
  return out;
}

test('an avatar file is stood up, turned to face -Z and cut into parts', () => {
  const group = new OBJLoader().parse(blockyObj());
  const parts = splitIntoParts(group, [0, 1]);
  for (const p of ['Head', 'UpperTorso', 'LowerTorso', 'LeftUpperArm', 'RightHand', 'LeftUpperLeg', 'RightFoot'] as const) assert.ok(parts[p], `has ${p}`);
  const box = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);
  const head = box(parts.Head!);
  assert.ok(head.max.y > 5.7 && head.min.y > 3.9, 'head and hat sit on top');
  const foot = box(parts.LeftFoot!);
  assert.ok(Math.abs(foot.min.y) < 0.01, 'feet on the ground');
  // Facing -Z after the turn: the left arm (its own left) is on -X.
  assert.ok(box(parts.LeftUpperArm!).max.x < -0.9, 'left arm on -X');
  assert.ok(box(parts.RightUpperArm!).min.x > 0.9, 'right arm on +X');
  // The hat sat toward the face (+Z, the front when facing +Z): it's still at the front, now -Z.
  assert.ok(head.min.z < -0.85 && head.max.z < 0.61, 'the front stays the front');
});

test('pictures by asset id: asked for once, and only shown from Roblox’s own picture servers', async () => {
  const asked: string[] = [];
  const f = (async (u: string | URL) => {
    asked.push(String(u));
    return Response.json({ data: [{ targetId: 11, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/a.png' }, { targetId: 12, state: 'Completed', imageUrl: 'https://evil.example/b.png' }, { targetId: 13, state: 'Blocked' }] });
  }) as typeof fetch;
  const r = new RobloxAvatars({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'zest-pics-')), fileBase: '/x/', fetch: f, pollMs: 1 });
  assert.deepEqual(await r.images(['11', '12', '13']), { 11: 'https://tr.rbxcdn.com/a.png' });
  assert.deepEqual(await r.images(['11']), { 11: 'https://tr.rbxcdn.com/a.png' });
  assert.equal(asked.length, 1);
});

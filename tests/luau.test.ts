import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installLib } from '../shared/luau/lualib';
import { VM } from '../shared/luau/vm';

function run(src: string): string[] {
  const out: string[] = [];
  const vm = new VM({ onError: (_t, e) => out.push('ERR ' + String(e.value)) });
  installLib(vm, { print: (_k, t) => out.push(t) });
  vm.run(vm.thread(vm.load(src, 'T')));
  return out;
}

// tests/luau/N.out is what the real Luau (its own command-line build) prints for N.luau.
for (const n of [1, 2, 3])
  test(`script ${n} prints what real Luau prints`, () => {
    const dir = new URL('./luau/', import.meta.url);
    const got = run(fs.readFileSync(new URL(`${n}.luau`, dir), 'utf8')).join('\n').replace(/0x[0-9a-f]{12,}/g, 'ADDR');
    assert.deepEqual(got.split('\n'), fs.readFileSync(new URL(`${n}.out`, dir), 'utf8').trimEnd().split('\n'));
  });

test('a mistake in a script says where it is', () => {
  assert.deepEqual(run('local t = nil\nprint(t.x)'), ['ERR T:2: attempt to index nil with \'x\'']);
  assert.throws(() => run('local x = = 2'), /1/);
});

test('a script that never waits is stopped instead of freezing the page', () => {
  let err = '';
  const vm = new VM({ timeLimit: 200, onError: (_t, e) => void (err = String(e.value)) });
  installLib(vm, {});
  vm.run(vm.thread(vm.load('while true do end', 'Loop')));
  assert.match(err, /exhausted/i);
});

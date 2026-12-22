// The pieces that stand in for Node on Cloudflare (npm run test:cloudflare runs the whole website there).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { databaseFiles } from '../server/cloudflare/files';
import { canExplode, carefulGrep } from '../server/tools';

/** A Durable Object's database, as far as files.ts sees it. */
function storage(db: DatabaseSync, count: { writes: number }) {
  return {
    sql: {
      exec(q: string, ...v: any[]) {
        const st = db.prepare(q);
        const args = v.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x));
        if (!/^SELECT/.test(q)) {
          if (/^INSERT|^DELETE/.test(q)) count.writes++;
          st.run(...args);
          return [] as any;
        }
        const rows = st.all(...args).map((r: any) => ({ ...r, ...(r.data ? { data: r.data.slice().buffer } : {}) }));
        return Object.assign(rows, { one: () => rows[0] }) as any;
      },
    },
    transactionSync: <T>(f: () => T) => f(),
  };
}

test('files kept in a database behave like files', () => {
  const db = new DatabaseSync(':memory:');
  const count = { writes: 0 };
  let fs = databaseFiles(storage(db, count), { '/app/cli.cjs': 'hello' });
  assert.equal(fs.existsSync('/data/a.json'), false);
  assert.throws(() => fs.readFileSync('/data/a.json', 'utf8'), { code: 'ENOENT' });
  assert.equal(fs.statSync('/data/a.json', { throwIfNoEntry: false }), undefined);

  fs.writeFileSync('/data/users/1/x.tmp', 'draft');
  fs.renameSync('/data/users/1/x.tmp', '/data/users/1/a.json');
  assert.equal(count.writes, 1, 'saving a small file is one write');
  const big = crypto.randomBytes(4_000_001);
  fs.writeFileSync('/data/users/2/big.bin', big);
  fs.writeFileSync('/data/users/2/big.bin', big);
  fs = databaseFiles(storage(db, count), { '/app/cli.cjs': 'hello' }); // woken up again
  assert.equal(fs.readFileSync('/data/users/1/a.json', 'utf8'), 'draft');
  assert.ok(big.equals(fs.readFileSync('/data/users/2/big.bin') as Buffer));
  assert.equal(fs.statSync('/data/users/2/big.bin')!.size, big.length);
  fs.writeFileSync('/data/users/2/big.bin', big.subarray(0, 1_600_000));
  assert.ok(big.subarray(0, 1_600_000).equals(fs.readFileSync('/data/users/2/big.bin') as Buffer), 'shorter now');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM parts').get() as { n: number }).n, 1);

  assert.deepEqual(fs.readdirSync('/data/users').sort(), ['1', '2']);
  assert.equal(fs.existsSync('/data/users/1'), true);
  assert.equal(String(fs.readFileSync('/app/cli.cjs')), 'hello');
  fs.rmSync('/data/users/2', { recursive: true, force: true });
  assert.deepEqual(fs.readdirSync('/data/users'), ['1']);
  assert.throws(() => fs.rmSync('/data/none'), { code: 'ENOENT' });
});

test('searches that could hang a server without a stopwatch are refused', () => {
  for (const bad of ['(a+)+$', '(a|aa)*b', '((x*)y)*', '(a{2,})+', '.*.*.*.*x', '(a)\\1']) assert.ok(canExplode(bad), bad);
  for (const ok of ['Lava', 'game\\.Workspace', 'function \\w+\\(', 'Damage.*=', '(foo|bar)', '[+*(]+', '^\\s*local (\\w+) =', '\\d{3}']) assert.ok(!canExplode(ok), ok);
  assert.deepEqual(carefulGrep(/lava/i, ['Lava', 'water']), [true, false]);
  assert.throws(() => carefulGrep(/(a+)+$/, ['aaaa']), /simpler/);
});

// Serves zest-connect as an npm package made for this website, so linking a computer is one line:
// npx -y https://<this site>/cli

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CONNECT_VERSION } from '../shared/connect';
import { PUBLIC_URL, ROOT_DIR } from './config';

/** One file in a tar archive (ustar). */
function tarFile(name: string, data: Buffer, mode = 0o644): Buffer {
  const h = Buffer.alloc(512);
  const octal = (n: number, len: number) => n.toString(8).padStart(len - 1, '0') + '\0';
  h.write(name, 0, 100);
  h.write(octal(mode, 8), 100);
  h.write(octal(0, 8), 108);
  h.write(octal(0, 8), 116);
  h.write(octal(data.length, 12), 124);
  h.write(octal(0, 12), 136);
  h.write('        ', 148);
  h.write('0', 156);
  h.write('ustar\0' + '00', 257);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

export function packTar(files: { name: string; data: string | Buffer; mode?: number }[]): Buffer {
  return zlib.gzipSync(Buffer.concat([...files.map((f) => tarFile(f.name, Buffer.from(f.data), f.mode)), Buffer.alloc(1024)]), { level: 9 });
}

let packed: Buffer | undefined;

export function connectPackage(): Buffer | undefined {
  if (packed) return packed;
  const file = path.join(ROOT_DIR, 'dist', 'connect', 'zest-connect.cjs');
  if (!fs.existsSync(file)) return undefined;
  const pkg = {
    name: 'zest-connect',
    version: CONNECT_VERSION,
    description: `Links this computer's Claude Code to ${PUBLIC_URL}`,
    bin: { 'zest-connect': 'zest-connect.cjs' },
    engines: { node: '>=18' },
    zestSite: PUBLIC_URL,
  };
  packed = packTar([
    { name: 'package/package.json', data: JSON.stringify(pkg, null, 2) },
    { name: 'package/zest-connect.cjs', data: fs.readFileSync(file), mode: 0o755 },
  ]);
  return packed;
}

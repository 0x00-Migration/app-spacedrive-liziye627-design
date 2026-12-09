import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as tar from 'tar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = path.join(root, 'assets');
const prefix = 'spacedrive-bundle';
const entries = (await fs.readdir(assets)).filter((name) => name.startsWith(`${prefix}.tar.gz.part`)).sort();
const files = entries.length
  ? entries.map((name) => path.join(assets, name))
  : [path.join(assets, `${prefix}.tar.gz`)];
assert.ok(files.length, 'missing Spacedrive bundle');
for (const entry of entries) {
  const stat = await fs.stat(path.join(assets, entry));
  assert.ok(stat.size <= 50 * 1024 * 1024, `${entry} exceeds 50 MB`);
}
async function* concat() {
  for (const file of files) for await (const chunk of createReadStream(file)) yield chunk;
}
const paths = [];
const maps = [];
await pipeline(
  Readable.from(concat()),
  zlib.createGunzip(),
  tar.t({ strict: true, onentry: (entry) => {
    const normalized = entry.path.replace(/^\.\//, '');
    paths.push(normalized);
    if (normalized.endsWith('.map')) maps.push(normalized);
  } }),
);
for (const required of ['bin/sd-server', 'LICENSE']) assert.ok(paths.includes(required), `missing ${required}`);
assert.deepEqual(maps, [], 'unexpected source maps');
console.log(`spacedrive-bundle: ${files.length} file(s), ${paths.length} entries`);
console.log('bundle verification passed');

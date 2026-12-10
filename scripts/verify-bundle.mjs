import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import * as tar from 'tar';
import { inspectNativeBinaryHeader } from '../src/runtime-process.js';

const prefix = 'spacedrive-bundle';

export async function verifyBundle(assetsDir) {
  const names = (await fs.readdir(assetsDir)).filter((name) => name.startsWith(`${prefix}.tar.gz.part`)).sort();
  const single = path.join(assetsDir, `${prefix}.tar.gz`);
  const files = names.length > 0
    ? names.map((name) => path.join(assetsDir, name))
    : await fs.access(single).then(() => [single], () => []);
  assert.ok(files.length > 0, 'missing Spacedrive bundle');
  for (const name of names) {
    const stat = await fs.stat(path.join(assetsDir, name));
    assert.ok(stat.size <= 50 * 1024 * 1024, `${name} exceeds 50 MB`);
  }

  async function* concat() {
    for (const file of files) for await (const chunk of createReadStream(file)) yield chunk;
  }

  const records = new Map();
  const maps = [];
  const binaryChunks = [];
  await pipeline(
    Readable.from(concat()),
    zlib.createGunzip(),
    tar.t({ strict: true, onentry: (entry) => {
      const normalized = entry.path.replace(/^\.\//, '');
      if ((normalized === '' || normalized === '.') && entry.type === 'Directory') return;
      assert.ok(normalized.length > 0, 'bundle contains an empty path');
      assert.ok(!normalized.startsWith('/') && !/^[A-Za-z]:/.test(normalized), `unsafe absolute bundle path: ${normalized}`);
      assert.ok(!normalized.split('/').includes('..'), `unsafe parent bundle path: ${normalized}`);
      assert.ok(['File', 'Directory'].includes(entry.type), `unsupported bundle entry type for ${normalized}: ${entry.type}`);
      records.set(normalized, { type: entry.type, mode: entry.mode, size: entry.size });
      if (normalized.endsWith('.map')) maps.push(normalized);
      if (normalized === 'bin/sd-server' && entry.type === 'File') {
        entry.on('data', (chunk) => {
          if (binaryChunks.length < 256) binaryChunks.push(Buffer.from(chunk));
        });
      }
    } }),
  );

  for (const required of ['bin/sd-server', 'LICENSE']) {
    assert.ok(records.has(required), `missing ${required}`);
  }
  const binary = records.get('bin/sd-server');
  assert.equal(binary.type, 'File', 'bin/sd-server must be a regular file');
  assert.ok(binary.size > 0, 'bin/sd-server must not be empty');
  assert.ok((binary.mode & 0o111) !== 0, 'bin/sd-server must be executable');
  assert.equal(records.get('LICENSE').type, 'File', 'LICENSE must be a regular file');
  const header = inspectNativeBinaryHeader(Buffer.concat(binaryChunks).subarray(0, 256));
  assert.ok(header?.format === 'elf' && header.arch === 'x64' && header.bits === 64, 'native sd-server must be a Linux x64 ELF binary');
  assert.deepEqual(maps, [], 'unexpected source maps');
  return { files: files.length, entries: records.size };
}

const invokedDirectly = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = await verifyBundle(path.join(root, 'assets'));
  console.log(`spacedrive-bundle: ${result.files} file(s), ${result.entries} entries`);
  console.log('bundle verification passed');
}

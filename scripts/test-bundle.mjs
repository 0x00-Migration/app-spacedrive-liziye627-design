import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as tar from 'tar';
import { verifyBundle } from './verify-bundle.mjs';

function elfX64Header() {
  const header = Buffer.alloc(256);
  header.writeUInt32LE(0x464c457f, 0);
  header[4] = 2;
  header[5] = 1;
  header[6] = 1;
  header.writeUInt16LE(62, 18);
  return header;
}

async function withBundle(run, { binary = elfX64Header(), mode = 0o755, includeLicense = true } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-bundle-test-'));
  const assets = path.join(directory, 'assets');
  const staging = path.join(directory, 'staging');
  try {
    await fs.mkdir(assets);
    await fs.mkdir(path.join(staging, 'bin'), { recursive: true });
    await fs.mkdir(path.join(staging, 'lib'));
    await fs.writeFile(path.join(staging, 'bin', 'sd-server'), binary);
    await fs.chmod(path.join(staging, 'bin', 'sd-server'), mode);
    if (includeLicense) await fs.writeFile(path.join(staging, 'LICENSE'), 'license');
    await tar.c({
      cwd: staging,
      file: path.join(assets, 'spacedrive-bundle.tar.gz'),
      gzip: true,
      portable: true,
      onWriteEntry(entry) {
        if (entry.path.replace(/^\.\//, '') === 'bin/sd-server') entry.stat.mode = mode;
      },
    }, ['.']);
    await run(assets);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test('bundle verification accepts an executable Linux x64 server', async () => {
  await withBundle(async (assets) => {
    const result = await verifyBundle(assets);
    assert.equal(result.files, 1);
    assert.ok(result.entries >= 4);
  });
});

test('bundle verification rejects a corrupt native binary', async () => {
  await withBundle(async (assets) => {
    await assert.rejects(() => verifyBundle(assets), /native sd-server|ELF|x64/i);
  }, { binary: 'not a native binary' });
});

test('bundle verification rejects a non-executable server', async () => {
  await withBundle(async (assets) => {
    await assert.rejects(() => verifyBundle(assets), /executable/i);
  }, { mode: 0o644 });
});

test('bundle verification rejects a missing license', async () => {
  await withBundle(async (assets) => {
    await assert.rejects(() => verifyBundle(assets), /LICENSE/);
  }, { includeLicense: false });
});

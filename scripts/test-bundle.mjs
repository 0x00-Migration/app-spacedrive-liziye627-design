import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as tar from 'tar';
import { bundleIsCurrent, extractedBundleMatches, extractBundle } from '../src/runtime-bundle.js';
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

test('bundle cache invalidates when asset content changes with the same size and mtime', async () => {
  await withBundle(async (assets) => {
    const bundleDir = path.join(path.dirname(assets), 'extracted');
    const asset = path.join(assets, 'spacedrive-bundle.tar.gz');
    const fixedTime = new Date('2026-01-01T00:00:00Z');
    await fs.utimes(asset, fixedTime, fixedTime);
    await extractBundle(assets, bundleDir);
    const before = await fs.stat(asset);
    const changed = await fs.readFile(asset);
    changed[0] ^= 0xff;
    await fs.writeFile(asset, changed);
    await fs.utimes(asset, before.atime, before.mtime);
    assert.equal(await bundleIsCurrent(assets, bundleDir), false, 'cache identity must include asset bytes, not only stat metadata');
  });
});

test('bundle cache rejects a truncated extracted executable with a valid ELF header', async () => {
  await withBundle(async (assets) => {
    const bundleDir = path.join(path.dirname(assets), 'extracted');
    await extractBundle(assets, bundleDir);
    await fs.truncate(path.join(bundleDir, 'bin', 'sd-server'), 64);
    assert.equal(await bundleIsCurrent(assets, bundleDir), false, 'a valid ELF prefix must not hide truncation');
  });
});

test('bundle marker is trusted only when the extracted server exists and matches its hash', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-bundle-marker-'));
  const bundleDir = path.join(directory, 'spacedrive');
  const marker = path.join(bundleDir, '.extracted');
  try {
    await fs.mkdir(path.join(bundleDir, 'bin'), { recursive: true });
    await fs.writeFile(marker, 'fingerprint\n');
    assert.equal(await extractedBundleMatches(marker, bundleDir, 'fingerprint'), false);
    await fs.writeFile(path.join(bundleDir, 'bin', 'sd-server'), 'binary');
    assert.equal(await extractedBundleMatches(marker, bundleDir, 'fingerprint'), false);
    const binary = path.join(bundleDir, 'bin', 'sd-server');
    await fs.writeFile(binary, elfX64Header());
    assert.equal(await extractedBundleMatches(marker, bundleDir, 'fingerprint'), false, 'legacy markers must force re-extraction');
    const binarySha256 = crypto.createHash('sha256').update(await fs.readFile(binary)).digest('hex');
    await fs.writeFile(marker, `${JSON.stringify({ version: 1, fingerprint: 'fingerprint', binarySha256 })}\n`);
    assert.equal(await extractedBundleMatches(marker, bundleDir, 'fingerprint'), true);
    assert.equal(await extractedBundleMatches(marker, bundleDir, 'different'), false);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

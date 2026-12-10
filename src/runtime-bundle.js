import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import * as tar from 'tar';
import { validateNativeBinary } from './runtime-process.js';

async function* concatFiles(files) {
  for (const file of files) {
    for await (const chunk of createReadStream(file)) yield chunk;
  }
}

async function hashFile(file, hash) {
  for await (const chunk of createReadStream(file)) hash.update(chunk);
}

async function bundleFingerprint(files) {
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(path.basename(file));
    hash.update('\0');
    await hashFile(file, hash);
    hash.update('\0');
  }
  return hash.digest('hex');
}

async function binaryFingerprint(file) {
  const hash = crypto.createHash('sha256');
  await hashFile(file, hash);
  return hash.digest('hex');
}

async function bundleFiles(assetsDir) {
  const entries = await fs.readdir(assetsDir);
  const parts = entries.filter((name) => name.startsWith('spacedrive-bundle.tar.gz.part')).sort();
  const single = 'spacedrive-bundle.tar.gz';
  return parts.length > 0
    ? parts.map((name) => path.join(assetsDir, name))
    : entries.includes(single)
      ? [path.join(assetsDir, single)]
      : [];
}

export async function extractedBundleMatches(marker, extractedDir, fingerprint) {
  const text = await fs.readFile(marker, 'utf8').then((value) => value.trim(), () => null);
  let value;
  try {
    value = JSON.parse(text ?? '');
  } catch {
    return false;
  }
  if (value?.version !== 1 || value.fingerprint !== fingerprint || typeof value.binarySha256 !== 'string') return false;
  try {
    const binary = path.join(extractedDir, 'bin', 'sd-server');
    await validateNativeBinary(binary, 'linux', 'x64');
    return await binaryFingerprint(binary) === value.binarySha256;
  } catch {
    return false;
  }
}

export async function bundleIsCurrent(assetsDir, bundleDir) {
  const files = await bundleFiles(assetsDir);
  if (files.length === 0) return false;
  return extractedBundleMatches(path.join(bundleDir, '.extracted'), bundleDir, await bundleFingerprint(files));
}

export async function extractBundle(assetsDir, bundleDir) {
  const marker = path.join(bundleDir, '.extracted');
  const files = await bundleFiles(assetsDir);
  if (files.length === 0) throw new Error('Missing bundled asset: spacedrive-bundle');
  const fingerprint = await bundleFingerprint(files);
  if (await extractedBundleMatches(marker, bundleDir, fingerprint)) return;
  await fs.rm(bundleDir, { recursive: true, force: true });
  await fs.mkdir(bundleDir, { recursive: true });
  await pipeline(
    Readable.from(concatFiles(files)),
    zlib.createGunzip(),
    tar.x({ cwd: bundleDir, strict: true }),
  );
  const binary = path.join(bundleDir, 'bin', 'sd-server');
  await validateNativeBinary(binary, 'linux', 'x64');
  const binarySha256 = await binaryFingerprint(binary);
  await fs.writeFile(marker, `${JSON.stringify({ version: 1, fingerprint, binarySha256 })}\n`);
}

export async function removeStaleLibraryLocks(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await removeStaleLibraryLocks(fullPath);
    else if (entry.name.endsWith('.sdlibrary.lock')) await fs.rm(fullPath, { force: true });
  }
}

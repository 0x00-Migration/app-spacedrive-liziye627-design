import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as tar from 'tar';
import { beginPhase, endPhase, markReady } from './status.js';
import { appendLog } from './logs.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = [
  path.join(moduleDir, 'assets'),
  path.join(moduleDir, '..', 'assets'),
  path.join(moduleDir, '..', 'backend', 'assets'),
].find((candidate) => existsSync(candidate)) ?? path.join(moduleDir, 'assets');
const dataDir = process.env.ACDE_APP_DATA || path.join(os.homedir(), '.local', 'share', 'acde', 'apps', 'spacedrive');
const runtimeDir = path.join(dataDir, 'runtime');
const bundleDir = path.join(runtimeDir, 'spacedrive');
const serverPort = 3200 + (process.pid % 1000);

let serverProcess = null;
let stopping = false;

async function* concatFiles(files) {
  for (const file of files) {
    for await (const chunk of createReadStream(file)) yield chunk;
  }
}

async function bundleFingerprint(files) {
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    const stat = await fs.stat(file);
    hash.update(path.basename(file));
    hash.update(String(stat.size));
    hash.update(String(stat.mtimeMs));
  }
  return hash.digest('hex');
}

async function extractBundle() {
  const marker = path.join(bundleDir, '.extracted');
  const entries = await fs.readdir(assetsDir);
  const parts = entries.filter((name) => name.startsWith('spacedrive-bundle.tar.gz.part')).sort();
  const single = 'spacedrive-bundle.tar.gz';
  const files = parts.length > 0
    ? parts.map((name) => path.join(assetsDir, name))
    : entries.includes(single)
      ? [path.join(assetsDir, single)]
      : [];
  if (files.length === 0) throw new Error('Missing bundled asset: spacedrive-bundle');
  const fingerprint = await bundleFingerprint(files);
  if (await fs.readFile(marker, 'utf8').then((value) => value.trim() === fingerprint, () => false)) return;
  await fs.rm(bundleDir, { recursive: true, force: true });
  await fs.mkdir(bundleDir, { recursive: true });
  await pipeline(
    Readable.from(concatFiles(files)),
    zlib.createGunzip(),
    tar.x({ cwd: bundleDir, strict: true }),
  );
  await fs.writeFile(marker, `${fingerprint}\n`);
}

async function removeStaleLibraryLocks(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await removeStaleLibraryLocks(fullPath);
    else if (entry.name.endsWith('.sdlibrary.lock')) await fs.rm(fullPath, { force: true });
  }
}

async function waitForExit(child, timeoutMs = 10_000) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForHealth() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${serverPort}/health`);
      if (response.ok) return;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Spacedrive server did not become ready within 60 seconds');
}

export async function startRuntime() {
  if (stopping) throw new Error('Runtime is shutting down');
  await fs.mkdir(dataDir, { recursive: true });
  beginPhase('extract-bundle');
  await extractBundle();
  endPhase();
  beginPhase('prepare-server');
  const binary = path.join(bundleDir, 'bin', 'sd-server');
  const libDir = path.join(bundleDir, 'lib');
  await fs.access(binary);
  await fs.chmod(binary, 0o755);
  const librariesDir = path.join(dataDir, 'libraries');
  if (await fs.access(librariesDir).then(() => true, () => false)) {
    await removeStaleLibraryLocks(librariesDir);
  }
  const spawnServer = () => spawn(binary, ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', String(serverPort)], {
    cwd: dataDir,
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      SD_HOST: '127.0.0.1',
      PORT: String(serverPort),
      SD_AUTH: 'disabled',
      SD_P2P: 'false',
      RUST_LOG: 'info,sd_core=info',
      LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let attempts = 0;
  const launch = () => {
    if (stopping) return;
    serverProcess = spawnServer();
    serverProcess.stdout?.on('data', (chunk) => { appendLog('sd-server', chunk); process.stdout.write(chunk); });
    serverProcess.stderr?.on('data', (chunk) => { appendLog('sd-server', chunk); process.stderr.write(chunk); });
    serverProcess.on('exit', (code, signal) => {
      if (stopping) return;
      if (attempts >= 3) {
        appendLog('sd-server', `exited (${code ?? signal}); automatic restart limit reached`);
        return;
      }
      const delay = [1500, 3000, 4500][attempts++];
      appendLog('sd-server', `exited (${code ?? signal}); restarting in ${delay}ms`);
      setTimeout(launch, delay);
    });
  };
  launch();
  endPhase();
  beginPhase('start-server');
  await waitForHealth();
  endPhase();
  markReady();
  return { serverPort, bundleDir, dataDir };
}

export async function stopRuntime() {
  if (stopping) return;
  stopping = true;
  if (serverProcess && serverProcess.exitCode === null) serverProcess.kill('SIGTERM');
  await waitForExit(serverProcess);
}

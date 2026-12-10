import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beginPhase, endPhase, markNotReady, markReady } from './status.js';
import { appendLog } from './logs.js';
import { bundleIsCurrent, extractBundle, removeStaleLibraryLocks } from './runtime-bundle.js';
import { chooseServerPort, probeRuntimeHealth } from './runtime-utils.js';
import {
  argsMatchRuntime,
  findRuntimeProcesses,
  isProcessAlive,
  nativeBinaryName,
  nativeLibraryEnvironment,
  readProcessArgs,
  readRuntimeRecord,
  removeRuntimeRecord,
  stopChildProcess,
  terminateProcesses,
  validateNativeBinary,
  writeRuntimeRecord,
} from './runtime-process.js';

export { extractedBundleMatches } from './runtime-bundle.js';
export { chooseServerPort, probeRuntimeHealth } from './runtime-utils.js';
export { findRuntimeProcesses, parseRuntimeRecord, terminateProcesses } from './runtime-process.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = [
  path.join(moduleDir, 'assets'),
  path.join(moduleDir, '..', 'assets'),
  path.join(moduleDir, '..', 'backend', 'assets'),
].find((candidate) => existsSync(candidate)) ?? path.join(moduleDir, 'assets');
const dataDir = path.resolve(process.env.ACDE_APP_DATA || path.join(os.homedir(), '.local', 'share', 'acde', 'apps', 'spacedrive'));
const runtimeDir = path.join(dataDir, 'runtime');
const bundleDir = path.join(runtimeDir, 'spacedrive');
const runtimeRecord = path.join(runtimeDir, 'runtime.json');

let serverPort = null;
let serverProcess = null;
let restartTimer = null;
let stopping = false;
let startPromise = null;
let stopPromise = null;
let runtimeInfo = null;
let adoptedPid = null;

async function waitForHealth(child) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.runtimeError) throw child.runtimeError;
    if (stopping) throw new Error('Runtime is shutting down');
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Spacedrive server exited before becoming ready (${child.exitCode ?? child.signalCode})`);
    }
    if (await probeRuntimeHealth({ serverPort }, 1_000)) {
      if (child.runtimeError) throw child.runtimeError;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Spacedrive server exited before becoming ready (${child.exitCode ?? child.signalCode})`);
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Spacedrive server did not become ready within 60 seconds');
}

async function canAdoptRuntime(previous) {
  if (!previous || previous.dataDir !== dataDir || !isProcessAlive(previous.pid)) return false;
  const args = await readProcessArgs(previous.pid);
  if (!args || !argsMatchRuntime(args, dataDir)) return false;
  return bundleIsCurrent(assetsDir, bundleDir)
    && probeRuntimeHealth({ serverPort: previous.port }, 1_000);
}

async function startRuntimeOnce(options) {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  if (platform !== 'linux' || arch !== 'x64') {
    throw new Error(`Bundled Spacedrive runtime supports linux x64 only (host ${platform} ${arch})`);
  }
  if (stopping) throw new Error('Runtime is shutting down');
  await fs.mkdir(dataDir, { recursive: true });
  const previous = await readRuntimeRecord(runtimeRecord);
  beginPhase('reconcile-runtime');
  if (await canAdoptRuntime(previous)) {
    serverPort = previous.port;
    adoptedPid = previous.pid;
    const reused = { serverPort, serverPid: previous.pid, bundleDir, dataDir, reused: true };
    runtimeInfo = reused;
    endPhase();
    markReady();
    return reused;
  }
  const runtimePids = await findRuntimeProcesses(dataDir);
  if (runtimePids.length > 0) {
    appendLog('sd-server', `stopping stale runtime process: ${runtimePids.join(', ')}`);
    await terminateProcesses(runtimePids);
  }
  if (previous?.dataDir === dataDir) await removeRuntimeRecord(runtimeRecord);
  endPhase();
  beginPhase('extract-bundle');
  await extractBundle(assetsDir, bundleDir);
  endPhase();
  beginPhase('prepare-server');
  const binary = path.join(bundleDir, 'bin', nativeBinaryName(platform));
  const libDir = path.join(bundleDir, 'lib');
  await validateNativeBinary(binary, platform, arch);
  await fs.chmod(binary, 0o755);
  const librariesDir = path.join(dataDir, 'libraries');
  if (await fs.access(librariesDir).then(() => true, () => false)) {
    await removeStaleLibraryLocks(librariesDir);
  }
  serverPort = await chooseServerPort(previous?.dataDir === dataDir ? previous.port : null);
  const spawnServer = () => spawn(binary, ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', String(serverPort)], {
    cwd: dataDir,
    env: {
      ...process.env,
      ...nativeLibraryEnvironment(platform, libDir, process.env),
      DATA_DIR: dataDir,
      SD_HOST: '127.0.0.1',
      PORT: String(serverPort),
      SD_AUTH: 'disabled',
      SD_P2P: 'false',
      RUST_LOG: 'info,sd_core=info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let attempts = 0;
  let ready = false;
  const recordChild = async (child) => {
    if (!child.pid) return;
    await writeRuntimeRecord(runtimeRecord, { pid: child.pid, port: serverPort, dataDir, binary });
  };
  const launch = () => {
    if (stopping) return null;
    const child = spawnServer();
    serverProcess = child;
    child.stdout?.on('data', (chunk) => { appendLog('sd-server', chunk); process.stdout.write(chunk); });
    child.stderr?.on('data', (chunk) => { appendLog('sd-server', chunk); process.stderr.write(chunk); });
    let exitHandled = false;
    const onExit = (code, signal) => {
      if (exitHandled) return;
      exitHandled = true;
      if (serverProcess === child) serverProcess = null;
      if (stopping) return;
      markNotReady();
      void removeRuntimeRecord(runtimeRecord, { pid: child.pid, port: serverPort, dataDir })
        .catch((error) => appendLog('sd-server', `failed to clear runtime record: ${error.message}`));
      if (child.runtimeError || !ready) {
        appendLog('sd-server', `exited (${code ?? signal}); automatic restart stopped`);
        return;
      }
      if (attempts >= 3) {
        appendLog('sd-server', `exited (${code ?? signal}); automatic restart limit reached`);
        return;
      }
      const delay = [1500, 3000, 4500][attempts++];
      appendLog('sd-server', `exited (${code ?? signal}); restarting in ${delay}ms`);
      restartTimer = setTimeout(async () => {
        restartTimer = null;
        const restarted = launch();
        if (!restarted) return;
        try {
          await waitForHealth(restarted);
          ready = true;
          await recordChild(restarted);
          if (runtimeInfo) {
            runtimeInfo.serverPid = restarted.pid;
            runtimeInfo.serverPort = serverPort;
          }
          markReady();
        } catch (error) {
          appendLog('sd-server', error.message);
          await stopChildProcess(restarted);
        }
      }, delay);
    };
    child.once('exit', onExit);
    child.once('error', (error) => {
      child.runtimeError = error;
      appendLog('sd-server', error.message);
      onExit(null, `spawn error: ${error.message}`);
    });
    return child;
  };
  const child = launch();
  endPhase();
  beginPhase('start-server');
  try {
    await waitForHealth(child);
    ready = true;
    await recordChild(child);
  } catch (error) {
    await stopChildProcess(child);
    serverProcess = null;
    await removeRuntimeRecord(runtimeRecord, { pid: child.pid, port: serverPort, dataDir });
    throw error;
  }
  endPhase();
  markReady();
  return { serverPort, serverPid: child.pid, bundleDir, dataDir, reused: false };
}

export async function startRuntime(options = {}) {
  if (stopPromise) await stopPromise;
  if (runtimeInfo) return runtimeInfo;
  if (startPromise) return startPromise;
  startPromise = startRuntimeOnce(options)
    .then((value) => {
      runtimeInfo = value;
      return value;
    })
    .finally(() => { startPromise = null; });
  return startPromise;
}

export async function stopRuntime() {
  if (stopPromise) return stopPromise;
  stopPromise = (async () => {
    stopping = true;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    if (startPromise) await startPromise.catch(() => {});
    const expected = runtimeInfo
      ? { pid: runtimeInfo.serverPid, port: runtimeInfo.serverPort, dataDir: runtimeInfo.dataDir }
      : serverProcess?.pid ? { pid: serverProcess.pid, port: serverPort, dataDir } : null;
    try {
      if (serverProcess) await stopChildProcess(serverProcess);
      else if (adoptedPid) await terminateProcesses([adoptedPid]);
    } finally {
      serverProcess = null;
      adoptedPid = null;
      runtimeInfo = null;
      serverPort = null;
      await removeRuntimeRecord(runtimeRecord, expected).catch((error) => {
        appendLog('sd-server', `failed to remove runtime record: ${error.message}`);
      });
      stopping = false;
      markNotReady();
    }
  })().finally(() => { stopPromise = null; });
  return stopPromise;
}

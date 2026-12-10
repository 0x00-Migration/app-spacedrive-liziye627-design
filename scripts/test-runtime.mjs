import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runtime from '../src/runtime.js';
import * as runtimeProcess from '../src/runtime-process.js';

const realSpawn = childProcess.spawn;

async function temporaryDirectory(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-runtime-test-'));
  try {
    await run(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

function elfX64Header() {
  const header = Buffer.alloc(256);
  header.writeUInt32LE(0x464c457f, 0);
  header[4] = 2;
  header[5] = 1;
  header[6] = 1;
  header.writeUInt16LE(62, 18);
  return header;
}

function fakeChild(pid, { exitDelayMs = 20, spawnError = null } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = (signal) => {
    child.signalCode = signal;
    setTimeout(() => {
      child.exitCode = 0;
      child.emit('exit', 0, signal);
    }, exitDelayMs);
    return true;
  };
  if (spawnError) queueMicrotask(() => child.emit('error', spawnError));
  return child;
}

async function withMockedRuntime(run, options = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-runtime-lifecycle-'));
  const bundleDir = path.join(dataDir, 'runtime', 'spacedrive');
  const marker = path.join(bundleDir, '.extracted');
  const binary = path.join(bundleDir, 'bin', 'sd-server');
  const assetsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
  const previousDataDir = process.env.ACDE_APP_DATA;
  process.env.ACDE_APP_DATA = dataDir;
  await fs.mkdir(path.dirname(binary), { recursive: true });
  await fs.writeFile(binary, elfX64Header());
  const entries = (await fs.readdir(assetsDir))
    .filter((name) => name.startsWith('spacedrive-bundle.tar.gz.part'))
    .sort();
  const hash = crypto.createHash('sha256');
  for (const entry of entries) {
    const stat = await fs.stat(path.join(assetsDir, entry));
    hash.update(entry);
    hash.update(String(stat.size));
    hash.update(String(stat.mtimeMs));
  }
  await fs.writeFile(marker, `${hash.digest('hex')}\n`);
  const children = [];
  const spawnMock = mock.method(childProcess, 'spawn', options.spawn ?? (() => {
    const child = fakeChild(43000 + children.length);
    children.push(child);
    return child;
  }));
  syncBuiltinESMExports();
  const fetchMock = mock.method(globalThis, 'fetch', options.fetch ?? (async () => new Response('', { status: 200 })));
  let runtimeModule;
  try {
    runtimeModule = await import(`../src/runtime.js?lifecycle=${Date.now()}-${Math.random()}`);
    await run({ runtime: runtimeModule, dataDir, bundleDir, children, runtimeRecord: path.join(dataDir, 'runtime', 'runtime.json') });
  } finally {
    await runtimeModule?.stopRuntime().catch(() => {});
    mock.restoreAll();
    syncBuiltinESMExports();
    if (previousDataDir === undefined) delete process.env.ACDE_APP_DATA;
    else process.env.ACDE_APP_DATA = previousDataDir;
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

test('runtime record parsing rejects malformed PID and port values', () => {
  assert.equal(runtime.parseRuntimeRecord('{'), null);
  assert.equal(runtime.parseRuntimeRecord(JSON.stringify({ pid: 0, port: 70000, dataDir: '/data' })), null);
  assert.deepEqual(runtime.parseRuntimeRecord(JSON.stringify({ pid: 42, port: 3210, dataDir: '/data' })), {
    pid: 42,
    port: 3210,
    dataDir: '/data',
  });
});

test('process discovery only matches sd-server using the same data directory', async () => {
  await temporaryDirectory(async (procRoot) => {
    const dataDir = path.join(procRoot, 'data');
    for (const [pid, args] of [
      [101, ['/data/runtime/spacedrive/bin/sd-server', '--data-dir', dataDir, '--port', '3200']],
      [102, ['/data/runtime/spacedrive/bin/sd-server', '--data-dir', '/other', '--port', '3201']],
      [103, ['/usr/bin/node', '--data-dir', dataDir]],
    ]) {
      const directory = path.join(procRoot, String(pid));
      await fs.mkdir(directory);
      await fs.writeFile(path.join(directory, 'cmdline'), `${args.join('\0')}\0`);
    }
    assert.deepEqual(await runtime.findRuntimeProcesses(dataDir, procRoot), [101]);
  });
});

test('runtime reconciliation terminates a live matching process', async () => {
  const child = realSpawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(child, 'spawn');
  const exited = once(child, 'exit');
  try {
    const stopped = await runtime.terminateProcesses([child.pid], { timeoutMs: 500, pollMs: 20 });
    assert.deepEqual(stopped, [child.pid]);
    await exited;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
});

test('server port selection avoids an occupied preferred port', async () => {
  const occupied = net.createServer();
  await new Promise((resolve) => occupied.listen(0, '127.0.0.1', resolve));
  const preferred = occupied.address().port;
  try {
    const selected = await runtime.chooseServerPort(preferred);
    assert.notEqual(selected, preferred);
    assert.ok(selected > 0);
  } finally {
    await new Promise((resolve) => occupied.close(resolve));
  }
});

test('runtime health reflects the live backend rather than cached readiness', async () => {
  const server = http.createServer((request, response) => {
    response.writeHead(request.url === '/health' ? 200 : 404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const runtimeInfo = { serverPort: server.address().port };
  try {
    assert.equal(await runtime.probeRuntimeHealth(runtimeInfo, 200), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await runtime.probeRuntimeHealth(runtimeInfo, 100), false);
});

test('bundle marker is trusted only when the extracted server exists', async () => {
  await temporaryDirectory(async (directory) => {
    const bundleDir = path.join(directory, 'spacedrive');
    const marker = path.join(bundleDir, '.extracted');
    await fs.mkdir(path.join(bundleDir, 'bin'), { recursive: true });
    await fs.writeFile(marker, 'fingerprint\n');
    assert.equal(await runtime.extractedBundleMatches(marker, bundleDir, 'fingerprint'), false);
    await fs.writeFile(path.join(bundleDir, 'bin', 'sd-server'), 'binary');
    assert.equal(await runtime.extractedBundleMatches(marker, bundleDir, 'fingerprint'), false, 'a corrupt native binary must invalidate the marker');
    await fs.writeFile(path.join(bundleDir, 'bin', 'sd-server'), elfX64Header());
    assert.equal(await runtime.extractedBundleMatches(marker, bundleDir, 'fingerprint'), true);
    assert.equal(await runtime.extractedBundleMatches(marker, bundleDir, 'different'), false);
  });
});

test('concurrent runtime starts share one child and one result', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule, children }) => {
    const [first, second] = await Promise.all([
      runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' }),
      runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' }),
    ]);
    assert.equal(children.length, 1, 'concurrent starts must not spawn duplicate sd-server processes');
    assert.strictEqual(first, second, 'concurrent starts must resolve the same runtime record');
  });
});

test('runtime can restart after a complete stop', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule, children }) => {
    await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
    await runtimeModule.stopRuntime();
    await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
    assert.equal(children.length, 2, 'a stopped runtime must be startable again');
  });
});

test('concurrent runtime stops wait for the same child exit', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule }) => {
    await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
    let secondResolved = false;
    const first = runtimeModule.stopRuntime();
    const second = runtimeModule.stopRuntime().then(() => { secondResolved = true; });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(secondResolved, false, 'a second stop caller must wait for shutdown');
    await Promise.all([first, second]);
  });
});

test('spawn errors reject startup instead of accepting another health endpoint', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule }) => {
    await assert.rejects(
      () => runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' }),
      /spawn sd-server ENOENT/,
    );
  }, {
    spawn: () => fakeChild(43999, { spawnError: new Error('spawn sd-server ENOENT') }),
  });
});

test('stopping removes the runtime PID record', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule, runtimeRecord }) => {
    await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
    await fs.access(runtimeRecord);
    await runtimeModule.stopRuntime();
    await assert.rejects(() => fs.access(runtimeRecord), { code: 'ENOENT' });
  });
});

test('native library environments use the platform loader variable and delimiter', () => {
  assert.deepEqual(
    runtimeProcess.nativeLibraryEnvironment('win32', 'C:/bundle/lib', { Path: 'C:/Windows' }),
    { Path: 'C:/bundle/lib;C:/Windows' },
  );
  assert.deepEqual(
    runtimeProcess.nativeLibraryEnvironment('darwin', '/bundle/lib', { DYLD_LIBRARY_PATH: '/opt/lib' }),
    { DYLD_LIBRARY_PATH: '/bundle/lib:/opt/lib' },
  );
  assert.deepEqual(
    runtimeProcess.nativeLibraryEnvironment('linux', '/bundle/lib', { LD_LIBRARY_PATH: '/opt/lib' }),
    { LD_LIBRARY_PATH: '/bundle/lib:/opt/lib' },
  );
});

test('runtime records are replaced atomically', async () => {
  await temporaryDirectory(async (directory) => {
    const recordFile = path.join(directory, 'runtime.json');
    const renames = [];
    mock.method(fs, 'rename', async (from, to) => { renames.push([from, to]); });
    try {
      await runtimeProcess.writeRuntimeRecord(recordFile, { pid: 42, port: 3210, dataDir: directory });
      assert.equal(renames.length, 1, 'runtime record updates must publish with rename');
      assert.notEqual(renames[0][0], recordFile);
      assert.equal(renames[0][1], recordFile);
    } finally {
      mock.restoreAll();
    }
  });
});

test('process termination refuses to kill the current process', async () => {
  let aliveChecks = 0;
  await assert.rejects(
    () => runtime.terminateProcesses([process.pid], {
      alive: () => aliveChecks++ === 0,
      kill: () => {},
    }),
    /current process/,
  );
});

test('a healthy recorded runtime is reused instead of spawning a duplicate', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule, dataDir, runtimeRecord, children }) => {
    const existing = realSpawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)', '--', '--data-dir', dataDir],
      { stdio: 'ignore', argv0: 'sd-server' },
    );
    await once(existing, 'spawn');
    try {
      await fs.writeFile(runtimeRecord, `${JSON.stringify({ pid: existing.pid, port: 32123, dataDir })}\n`);
      const result = await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
      assert.equal(children.length, 0, 'an existing healthy sd-server must be adopted');
      assert.equal(result.serverPid, existing.pid);
      assert.equal(result.reused, true);
    } finally {
      const exited = once(existing, 'exit');
      existing.kill('SIGKILL');
      await exited;
    }
  });
});

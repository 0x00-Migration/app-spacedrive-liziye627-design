import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createReadStream, promises as fs } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

const realSpawn = childProcess.spawn;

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

function mockProcessArgs(pid, args) {
  const readFile = fs.readFile;
  return mock.method(fs, 'readFile', async (file, ...options) => {
    if (String(file).endsWith('cmdline') && String(file).includes(String(pid))) {
      if (args === null) throw Object.assign(new Error('process arguments unavailable'), { code: 'ENOENT' });
      return Buffer.from(`${args.join('\0')}\0`);
    }
    return readFile(file, ...options);
  });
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
    const file = path.join(assetsDir, entry);
    hash.update(entry);
    hash.update('\0');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    hash.update('\0');
  }
  const binaryHash = crypto.createHash('sha256').update(await fs.readFile(binary)).digest('hex');
  await fs.writeFile(marker, `${JSON.stringify({ version: 1, fingerprint: hash.digest('hex'), binarySha256: binaryHash })}\n`);
  const children = [];
  mock.method(childProcess, 'spawn', options.spawn ?? (() => {
    const child = fakeChild(43000 + children.length);
    children.push(child);
    return child;
  }));
  syncBuiltinESMExports();
  mock.method(globalThis, 'fetch', options.fetch ?? (async () => new Response('', { status: 200 })));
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
      const argsMock = mockProcessArgs(existing.pid, [
        path.join(dataDir, 'runtime', 'spacedrive', 'bin', 'sd-server'),
        '--data-dir',
        dataDir,
      ]);
      try {
        const result = await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
        assert.equal(children.length, 0, 'an existing healthy sd-server must be adopted');
        assert.equal(result.serverPid, existing.pid);
        assert.equal(result.reused, true);
      } finally {
        argsMock.mock.restore();
      }
    } finally {
      const exited = once(existing, 'exit');
      existing.kill('SIGKILL');
      await exited;
    }
  });
});

test('runtime adoption rejects a recorded PID when process arguments are unavailable', async () => {
  await withMockedRuntime(async ({ runtime: runtimeModule, dataDir, runtimeRecord, children }) => {
    const existing = realSpawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    await once(existing, 'spawn');
    try {
      await fs.writeFile(runtimeRecord, `${JSON.stringify({ pid: existing.pid, port: 32123, dataDir })}\n`);
      const argsMock = mockProcessArgs(existing.pid, null);
      try {
        const result = await runtimeModule.startRuntime({ platform: 'linux', arch: 'x64' });
        assert.equal(result.reused, false, 'a PID without matching sd-server arguments must not be adopted');
        assert.equal(children.length, 1, 'an unverified recorded PID must cause a fresh supervised child');
      } finally {
        argsMock.mock.restore();
      }
    } finally {
      const exited = once(existing, 'exit');
      existing.kill('SIGKILL');
      await exited;
    }
  });
});

import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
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

test('server port selection survives acdev Unix-socket listen patching', async () => {
  const runtimeUtilsUrl = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'runtime-utils.js')).href;
  const script = `
    import net from 'node:net';
    net.Server.prototype.listen = function (port, _host, callback) {
      Object.defineProperties(this, {
        address: { value: () => ({ port }) },
        listening: { value: true },
        close: { value: (done) => { done?.(); return this; } },
      });
      queueMicrotask(callback);
      return this;
    };
    const { chooseServerPort } = await import(${JSON.stringify(runtimeUtilsUrl)});
    const port = await chooseServerPort(null);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error('expected a real nonzero TCP port, received ' + port);
    }
    console.log(port);
  `;
  const { stdout } = await promisify(childProcess.execFile)(
    process.execPath,
    ['--input-type=module', '-e', script],
    { timeout: 5_000 },
  );
  assert.ok(Number(stdout.trim()) > 0);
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

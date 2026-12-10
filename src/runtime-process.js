import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function parseRuntimeRecord(text) {
  try {
    const value = JSON.parse(text);
    if (!Number.isInteger(value.pid) || value.pid <= 0) return null;
    if (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535) return null;
    if (typeof value.dataDir !== 'string' || value.dataDir.length === 0) return null;
    const record = { pid: value.pid, port: value.port, dataDir: value.dataDir };
    if (typeof value.startedAt === 'string') record.startedAt = value.startedAt;
    if (typeof value.binary === 'string') record.binary = value.binary;
    return record;
  } catch {
    return null;
  }
}

export async function readRuntimeRecord(file) {
  try {
    return parseRuntimeRecord(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

export async function writeRuntimeRecord(file, record) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const value = { ...record, startedAt: record.startedAt ?? new Date().toISOString() };
  try {
    await fs.writeFile(temporary, `${JSON.stringify(value)}\n`, { flag: 'wx' });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export async function removeRuntimeRecord(file, expected = null) {
  const current = await readRuntimeRecord(file);
  if (!current) return;
  if (expected && (current.pid !== expected.pid || current.port !== expected.port || current.dataDir !== expected.dataDir)) return;
  await fs.rm(file, { force: true });
}

export function nativeLibraryEnvironment(platform, libDir, env = process.env) {
  if (typeof libDir !== 'string' || libDir.length === 0) throw new TypeError('libDir is required');
  if (platform === 'win32') {
    const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH';
    return { [key]: [libDir, env[key]].filter(Boolean).join(';') };
  }
  const key = platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH';
  return { [key]: [libDir, env[key]].filter(Boolean).join(':') };
}

export function nativeBinaryName(platform) {
  return platform === 'win32' ? 'sd-server.exe' : 'sd-server';
}

export function inspectNativeBinaryHeader(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  if (bytes.length >= 20 && bytes.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
    const littleEndian = bytes[5] !== 2;
    const machine = littleEndian ? bytes.readUInt16LE(18) : bytes.readUInt16BE(18);
    return {
      format: 'elf',
      arch: machine === 62 ? 'x64' : machine === 183 ? 'arm64' : machine === 3 ? 'x86' : 'unknown',
      bits: bytes[4] === 2 ? 64 : bytes[4] === 1 ? 32 : null,
    };
  }
  if (bytes.length >= 64 && bytes[0] === 0x4d && bytes[1] === 0x5a) {
    const offset = bytes.readUInt32LE(0x3c);
    if (offset + 24 <= bytes.length && bytes.subarray(offset, offset + 4).toString('ascii') === 'PE\0\0') {
      const machine = bytes.readUInt16LE(offset + 4);
      const magic = bytes.readUInt16LE(offset + 24);
      return {
        format: 'pe',
        arch: machine === 0x8664 ? 'x64' : machine === 0xaa64 ? 'arm64' : machine === 0x14c ? 'x86' : 'unknown',
        bits: magic === 0x20b ? 64 : magic === 0x10b ? 32 : null,
      };
    }
  }
  if (bytes.length >= 8) {
    const magic = bytes.readUInt32LE(0);
    if ([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe].includes(magic)) {
      const littleEndian = magic === 0xfeedface || magic === 0xfeedfacf;
      const cpu = littleEndian ? bytes.readUInt32LE(4) : bytes.readUInt32BE(4);
      return {
        format: 'macho',
        arch: cpu === 0x01000007 ? 'x64' : cpu === 0x0100000c ? 'arm64' : 'unknown',
        bits: magic === 0xfeedfacf || magic === 0xcffaedfe ? 64 : 32,
      };
    }
  }
  return null;
}

export async function readNativeBinaryHeader(file) {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(256);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return inspectNativeBinaryHeader(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

export async function validateNativeBinary(file, platform = process.platform, arch = process.arch) {
  const header = await readNativeBinaryHeader(file);
  const format = platform === 'win32' ? 'pe' : platform === 'darwin' ? 'macho' : 'elf';
  if (!header || header.format !== format || header.arch !== arch) {
    throw new Error(`Native sd-server does not match ${platform} ${arch}: ${header ? `${header.format} ${header.arch}` : 'unrecognized binary'}`);
  }
  return header;
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export async function readProcessArgs(pid, procRoot = '/proc') {
  try {
    const value = await fs.readFile(path.join(procRoot, String(pid), 'cmdline'));
    return value.toString('utf8').split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

export function argsMatchRuntime(args, dataDir) {
  if (!Array.isArray(args) || args.length === 0 || !['sd-server', 'sd-server.exe'].includes(path.basename(args[0]))) return false;
  const index = args.indexOf('--data-dir');
  if (index < 0 || typeof args[index + 1] !== 'string') return false;
  return path.resolve(args[index + 1]) === path.resolve(dataDir);
}

export async function findRuntimeProcesses(dataDir, procRoot = '/proc') {
  let entries;
  try {
    entries = await fs.readdir(procRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const matches = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    const args = await readProcessArgs(Number(entry.name), procRoot);
    if (argsMatchRuntime(args, dataDir)) matches.push(Number(entry.name));
  }
  return matches.sort((left, right) => left - right);
}

async function waitForExit(pids, alive, timeoutMs, pollMs) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (pids.every((pid) => !alive(pid))) return true;
    await sleep(pollMs);
  } while (Date.now() < deadline);
  return pids.every((pid) => !alive(pid));
}

async function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true;
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    child.once('exit', onExit);
  });
}

export async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const terminated = waitForChildExit(child, 10_000);
  child.kill('SIGTERM');
  if (await terminated) return;
  const killed = waitForChildExit(child, 2_000);
  child.kill('SIGKILL');
  if (!await killed) throw new Error('Spacedrive server did not stop after SIGKILL');
}

export async function terminateProcesses(pids, options = {}) {
  if (pids.includes(process.pid)) throw new Error('Refusing to terminate the current process');
  const alive = options.alive ?? isProcessAlive;
  const kill = options.kill ?? ((pid, signal) => process.kill(pid, signal));
  const timeoutMs = options.timeoutMs ?? 10_000;
  const pollMs = options.pollMs ?? 50;
  const targets = [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))].filter(alive);
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    for (const pid of targets) {
      if (!alive(pid)) continue;
      try {
        kill(pid, signal);
      } catch (error) {
        if (error?.code !== 'ESRCH') throw error;
      }
    }
    if (await waitForExit(targets, alive, signal === 'SIGTERM' ? timeoutMs : 2_000, pollMs)) break;
  }
  if (targets.some((pid) => alive(pid))) throw new Error(`Unable to stop Spacedrive runtime process: ${targets.join(', ')}`);
  return targets;
}

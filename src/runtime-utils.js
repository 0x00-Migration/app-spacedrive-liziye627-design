import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const portProbe = String.raw`
const net = require('node:net');
const preferred = Number(process.argv[1]);
const candidates = Number.isInteger(preferred) && preferred > 0 && preferred <= 65535 ? [preferred, 0] : [0];
(async () => {
  for (const candidate of candidates) {
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, '127.0.0.1', resolve);
      });
      const port = server.address().port;
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      process.stdout.write(String(port));
      return;
    } catch (error) {
      if (candidate !== 0 && error?.code === 'EADDRINUSE') continue;
      throw error;
    }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
`;

export async function chooseServerPort(preferredPort) {
  const { stdout } = await execFileAsync(
    process.execPath,
    ['--input-type=commonjs', '-e', portProbe, String(preferredPort ?? '')],
    { timeout: 5_000, windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' } },
  );
  const port = Number(stdout.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Spacedrive port probe returned an invalid port: ${stdout.trim()}`);
  }
  return port;
}

export async function probeRuntimeHealth(runtimeInfo, timeoutMs = 1_500) {
  if (!runtimeInfo?.serverPort) return false;
  try {
    const response = await fetch(`http://127.0.0.1:${runtimeInfo.serverPort}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

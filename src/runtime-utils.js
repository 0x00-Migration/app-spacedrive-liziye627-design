import net from 'node:net';

export async function chooseServerPort(preferredPort) {
  const candidates = Number.isInteger(preferredPort) ? [preferredPort, 0] : [0];
  for (const candidate of candidates) {
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, '127.0.0.1', resolve);
      });
      return server.address().port;
    } catch (error) {
      if (candidate !== 0 && error?.code === 'EADDRINUSE') continue;
      throw error;
    } finally {
      if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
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

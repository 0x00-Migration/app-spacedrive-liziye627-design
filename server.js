import { proxyRequest } from './src/proxy.js';
import { probeRuntimeHealth, startRuntime, stopRuntime } from './src/runtime.js';
import { toolbarScript } from './src/toolbar.js';
import { acceptancePage, statusPage } from './src/pages.js';
import { getStartupStatus } from './src/status.js';
import { previewContent, previewFile } from './src/preview.js';
import { logsText } from './src/logs.js';

let runtime = null;
let runtimeError = null;
const runtimePromise = startRuntime().then((value) => {
  runtime = value;
  return value;
}).catch((error) => {
  runtimeError = error instanceof Error ? error.message : String(error);
  console.error('[spacedrive] runtime startup failed:', runtimeError);
});

process.once('SIGTERM', () => { void stopRuntime().finally(() => process.exit(0)); });
process.once('SIGINT', () => { void stopRuntime().finally(() => process.exit(0)); });

function bootPage(message = '') {
  const safeMessage = String(message ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spacedrive — Starting</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui;background:#f6f7fb;color:#172033}main{max-width:520px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{opacity:.75}pre{text-align:left;white-space:pre-wrap;background:#fff;padding:16px;border-radius:12px}</style>
</head><body><main role="status" aria-live="polite"><h1>Starting Spacedrive…</h1><p>Initializing the local file index and library service.</p>${safeMessage ? `<pre>${safeMessage}</pre>` : ''}
<script>async function poll(){try{const r=await fetch('/api/dopame/health',{cache:'no-store'});const d=await r.json();if(d.ready){location.reload();return}if(d.error){document.querySelector('p').textContent=d.error;return}}catch{}setTimeout(poll,750)}setTimeout(poll,500)</script>
</main></body></html>`, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/__dopame.js') return new Response(toolbarScript(), { headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' } });
    if (url.pathname === '/__status') return new Response(statusPage(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    if (url.pathname === '/__acceptance') return new Response(acceptancePage(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    if (url.pathname === '/__logs') return new Response(logsText(), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    if (url.pathname === '/api/dopame/status') return Response.json(getStartupStatus(), { headers: { 'cache-control': 'no-store' } });
    if ((url.pathname === '/__spacedrive/preview' || url.pathname === '/__spacedrive/preview/content') && request.method === 'GET') {
      const filePath = url.searchParams.get('path');
      if (!filePath) return Response.json({ error: 'path is required' }, { status: 400 });
      if (!runtime) return Response.json({ error: 'Spacedrive is starting' }, { status: 503 });
      try {
        if (url.pathname === '/__spacedrive/preview/content') return await previewContent(runtime, filePath, request);
        return Response.json(await previewFile(runtime, filePath), { headers: { 'cache-control': 'no-store' } });
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
      }
    }
    if (url.pathname === '/api/dopame/health') {
      if (runtimeError) return Response.json({ ready: false, error: runtimeError }, { status: 503 });
      if (runtime && await probeRuntimeHealth(runtime)) {
        return Response.json({ ready: true, serverPort: runtime.serverPort, serverPid: runtime.serverPid });
      }
      return Response.json({ ready: false, status: runtime ? 'unavailable' : 'starting' }, { status: 503 });
    }
    if (!runtime) {
      const accept = request.headers.get('accept') || '';
      const isHtml = request.method === 'GET' && (accept.includes('text/html') || url.pathname === '/');
      if (isHtml) {
        await Promise.race([
          runtimePromise.catch(() => null),
          new Promise((resolve) => setTimeout(resolve, 20_000)),
        ]);
        if (runtime) return proxyRequest(request, runtime.serverPort);
        return bootPage(runtimeError);
      }
      return Response.json({ error: 'Spacedrive is starting' }, { status: 503, headers: { 'retry-after': '1' } });
    }
    return proxyRequest(request, runtime.serverPort);
  },
};

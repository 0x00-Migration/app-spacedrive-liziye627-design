export async function previewFile(runtime, filePath) {
  const statusResponse = await fetch(`http://127.0.0.1:${runtime.serverPort}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ Query: { method: 'query:core.status', library_id: null, payload: null } }),
  });
  const status = await statusResponse.json();
  const deviceSlug = status?.JsonOk?.device_info?.slug;
  if (!deviceSlug) throw new Error(`device status failed: ${JSON.stringify(status)}`);
  const rpcResponse = await fetch(`http://127.0.0.1:${runtime.serverPort}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      Query: {
        method: 'query:files.stream_url',
        library_id: null,
        payload: { path: { Physical: { device_slug: deviceSlug, path: filePath } } },
      },
    }),
  });
  const rpc = await rpcResponse.json();
  const url = rpc?.JsonOk?.url;
  if (!url) throw new Error(`preview URL failed: ${JSON.stringify(rpc)}`);
  const response = await fetch(url);
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  let text = null;
  if (contentType.startsWith('text/') || /\.(txt|md|json|csv|log|ya?ml|toml|ini)$/i.test(filePath)) {
    text = (await response.text()).slice(0, 64 * 1024);
  }
  return { url, status: response.status, contentType, text };
}

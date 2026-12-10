const previewContentPath = (filePath) => `/__spacedrive/preview/content?path=${encodeURIComponent(filePath)}`;

async function rpc(runtime, method, payload) {
  const response = await fetch(`http://127.0.0.1:${runtime.serverPort}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ Query: { method, library_id: null, payload } }),
  });
  if (!response.ok) throw new Error(`Spacedrive RPC failed: ${response.status}`);
  const data = await response.json();
  if (data?.JsonErr || !Object.hasOwn(data ?? {}, 'JsonOk')) {
    throw new Error(`Spacedrive RPC ${method} failed: ${JSON.stringify(data)}`);
  }
  return data.JsonOk;
}

async function resolvePreviewUrl(runtime, filePath) {
  const status = await rpc(runtime, 'query:core.status', null);
  const deviceSlug = status?.device_info?.slug;
  if (!deviceSlug) throw new Error(`device status failed: ${JSON.stringify(status)}`);
  const result = await rpc(runtime, 'query:files.stream_url', {
    path: { Physical: { device_slug: deviceSlug, path: filePath } },
  });
  if (!result?.url) throw new Error(`preview URL failed: ${JSON.stringify(result)}`);
  return new URL(result.url, `http://127.0.0.1:${runtime.serverPort}`);
}

async function fetchPreview(runtime, filePath, request) {
  const url = await resolvePreviewUrl(runtime, filePath);
  const headers = { 'accept-encoding': 'identity' };
  for (const name of ['range', 'if-none-match', 'if-modified-since', 'if-range']) {
    const value = request?.headers?.get(name);
    if (value) headers[name] = value;
  }
  const response = await fetch(url, { headers, redirect: 'manual' });
  if (!response.ok && response.status !== 304) {
    throw new Error(`preview stream failed: ${response.status}`);
  }
  return response;
}

export async function previewFile(runtime, filePath) {
  const response = await fetchPreview(runtime, filePath);
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  let text = null;
  if (contentType.startsWith('text/') || /\.(txt|md|json|csv|log|ya?ml|toml|ini)$/i.test(filePath)) {
    text = (await response.text()).slice(0, 64 * 1024);
  } else {
    await response.body?.cancel();
  }
  return { url: previewContentPath(filePath), status: response.status, contentType, text };
}

export async function previewContent(runtime, filePath, request) {
  const response = await fetchPreview(runtime, filePath, request);
  const headers = new Headers();
  for (const name of ['content-type', 'content-length', 'content-disposition', 'accept-ranges', 'content-range', 'etag', 'last-modified']) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('cache-control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

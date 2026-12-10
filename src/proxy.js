function stripSecureFromCookie(cookie) {
  return cookie.replace(/;\s*Secure(?=\s*;|\s*$)/gi, '');
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

export async function proxyRequest(request, upstreamPort) {
  const incomingUrl = new URL(request.url);
  const targetUrl = `http://127.0.0.1:${upstreamPort}${incomingUrl.pathname}${incomingUrl.search}`;
  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'host' || lower === 'accept-encoding') return;
    headers.append(key, value);
  });
  headers.set('accept-encoding', 'identity');
  headers.set('host', incomingUrl.host || 'localhost:3000');
  headers.set('x-forwarded-host', incomingUrl.host || 'localhost:3000');
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', '') || 'http');
  headers.set('x-forwarded-for', '127.0.0.1');

  let upstream;
  try {
    upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody ? request.body : undefined,
      duplex: 'half',
      redirect: 'manual',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return Response.json({ error: 'Spacedrive backend is unavailable', detail }, { status: 502 });
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      HOP_BY_HOP_HEADERS.has(lower) ||
      lower === 'set-cookie' ||
      lower === 'content-encoding' ||
      lower === 'content-length'
    ) return;
    if (lower === 'location') {
      try {
        const target = new URL(value, `http://127.0.0.1:${upstreamPort}`);
        const backendOrigins = new Set([`http://127.0.0.1:${upstreamPort}`, 'http://acde.local']);
        responseHeaders.set(
          'location',
          backendOrigins.has(target.origin)
            ? `${incomingUrl.origin}${target.pathname}${target.search}${target.hash}`
            : value,
        );
      } catch {
        responseHeaders.set('location', value);
      }
      return;
    }
    responseHeaders.append(key, value);
  });
  const cookies = typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
  for (const cookie of cookies) {
    responseHeaders.append('set-cookie', incomingUrl.protocol === 'http:' ? stripSecureFromCookie(cookie) : cookie);
  }
  if (method !== 'HEAD' && (upstream.headers.get('content-type') || '').includes('text/html')) {
    let html = await upstream.text();
    html = html.includes('</body>')
      ? html.replace('</body>', '<script src="/__dopame.js"></script></body>')
      : `${html}<script src="/__dopame.js"></script>`;
    return new Response(html, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  }

  return new Response(method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

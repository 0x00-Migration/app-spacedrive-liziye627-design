import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import * as preview from '../src/preview.js';

async function withBackend(run) {
  let streamUrl = '';
  let lastRange = null;
  let lastIfNoneMatch = null;
  const server = http.createServer((request, response) => {
    if (request.url === '/rpc') {
      let body = '';
      request.on('data', (chunk) => { body += chunk; });
      request.on('end', () => {
        const rpc = JSON.parse(body);
        if (rpc.Query.method === 'query:core.status') {
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ JsonOk: { device_info: { slug: 'device' } } }));
          return;
        }
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ JsonOk: { url: streamUrl } }));
      });
      return;
    }
    if (request.url === '/stream') {
      lastRange = request.headers.range || null;
      lastIfNoneMatch = request.headers['if-none-match'] || null;
      if (lastIfNoneMatch === '"dopame"') {
        response.writeHead(304, { etag: '"dopame"' });
        response.end();
        return;
      }
      if (lastRange) {
        response.writeHead(206, { 'content-type': 'text/plain', 'content-range': 'bytes 0-6/14' });
        response.end('dopame');
        return;
      }
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('dopame preview');
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const runtime = { serverPort: server.address().port };
  try {
    await run(runtime, (value) => { streamUrl = value; }, () => lastRange, () => lastIfNoneMatch);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('preview metadata returns a stable same-origin content URL', async () => {
  await withBackend(async (runtime, setStreamUrl) => {
    setStreamUrl(`http://127.0.0.1:${runtime.serverPort}/stream`);
    const result = await preview.previewFile(runtime, '/tmp/dopame.txt');
    assert.equal(result.url, '/__spacedrive/preview/content?path=%2Ftmp%2Fdopame.txt');
    assert.equal(result.text, 'dopame preview');
    assert.equal(result.url.includes('127.0.0.1'), false);
  });
});

test('relative backend stream URLs resolve against the current runtime port', async () => {
  await withBackend(async (runtime, setStreamUrl) => {
    setStreamUrl('/stream');
    const result = await preview.previewFile(runtime, '/tmp/dopame.txt');
    assert.equal(result.status, 200);
    assert.equal(result.text, 'dopame preview');
  });
});

test('same-origin preview content streams the backend response and range headers', async () => {
  await withBackend(async (runtime, setStreamUrl, getRange) => {
    setStreamUrl(`http://127.0.0.1:${runtime.serverPort}/stream`);
    assert.equal(typeof preview.previewContent, 'function');
    const response = await preview.previewContent(runtime, '/tmp/dopame.txt', new Request('http://acde.local/preview', {
      headers: { range: 'bytes=0-6' },
    }));
    assert.equal(getRange(), 'bytes=0-6');
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-type'), 'text/plain');
    assert.equal(response.headers.get('content-range'), 'bytes 0-6/14');
    assert.equal(await response.text(), 'dopame');
  });
});

test('preview content forwards conditional validators to the backend', async () => {
  await withBackend(async (runtime, setStreamUrl, _getRange, getIfNoneMatch) => {
    setStreamUrl(`http://127.0.0.1:${runtime.serverPort}/stream`);
    const response = await preview.previewContent(runtime, '/tmp/dopame.txt', new Request('http://acde.local/preview', {
      headers: { 'if-none-match': '"dopame"' },
    }));
    assert.equal(getIfNoneMatch(), '"dopame"');
    assert.equal(response.status, 304);
    assert.equal(response.headers.get('etag'), '"dopame"');
    assert.equal(await response.text(), '');
  });
});

test('preview RPC failures are surfaced instead of returning partial metadata', async () => {
  await withBackend(async (runtime, setStreamUrl) => {
    setStreamUrl('');
    await assert.rejects(() => preview.previewFile(runtime, '/tmp/dopame.txt'), /preview URL failed/);
  });
});

import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { proxyRequest } from '../src/proxy.js';

const upstream = http.createServer((request, response) => {
  if (request.url === '/redirect') {
    response.writeHead(302, { location: `http://127.0.0.1:${upstream.address().port}/target` });
    response.end();
    return;
  }
  if (request.url === '/redirect-prefix') {
    response.writeHead(302, { location: `http://127.0.0.1:${upstream.address().port}.example.com/target` });
    response.end();
    return;
  }
  if (request.url === '/redirect-relative') {
    response.writeHead(302, { location: '/target' });
    response.end();
    return;
  }
  if (request.url === '/redirect-protocol-relative') {
    response.writeHead(302, { location: `//127.0.0.1:${upstream.address().port}/target` });
    response.end();
    return;
  }
  if (request.url === '/cookie') {
    response.writeHead(200, { 'set-cookie': 'session=abc; Path=/; Secure; HttpOnly' });
    response.end('ok');
    return;
  }
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      method: request.method,
      url: request.url,
      testHeader: request.headers['x-test'],
      body: Buffer.concat(chunks).toString(),
    }));
  });
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
const port = upstream.address().port;

try {
  let controller;
  let firstChunkReceived;
  const receivedFirst = new Promise((resolve) => { firstChunkReceived = resolve; });
  const originalData = upstream.listeners('request')[0];
  upstream.removeAllListeners('request');
  upstream.on('request', (request, response) => {
    if (request.url === '/stream') {
      request.once('data', () => firstChunkReceived());
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end(Buffer.concat(chunks).toString());
      });
      return;
    }
    originalData(request, response);
  });

  const stream = new ReadableStream({
    start(value) {
      controller = value;
      value.enqueue(new TextEncoder().encode('first'));
    },
  });
  const request = new Request('http://acde.local/stream', {
    method: 'POST',
    headers: { 'content-type': 'text/plain', 'x-test': 'yes' },
    body: stream,
    duplex: 'half',
  });
  const responsePromise = proxyRequest(request, port);
  const early = await Promise.race([
    receivedFirst.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 500)),
  ]);
  controller.enqueue(new TextEncoder().encode('second'));
  controller.close();
  const streamed = await responsePromise;
  assert.equal(early, true, 'upstream should receive the first chunk before the request stream closes');
  assert.equal(await streamed.text(), 'firstsecond');

  const echoed = await proxyRequest(new Request('http://acde.local/echo?x=1', {
    method: 'POST',
    headers: { 'x-test': 'yes' },
    body: 'payload',
  }), port);
  assert.deepEqual(await echoed.json(), {
    method: 'POST',
    url: '/echo?x=1',
    testHeader: 'yes',
    body: 'payload',
  });

  const redirect = await proxyRequest(new Request('http://acde.local/redirect'), port);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), 'http://acde.local/target');

  const prefixRedirect = await proxyRequest(new Request('http://acde.local/redirect-prefix'), port);
  assert.equal(
    prefixRedirect.headers.get('location'),
    `http://127.0.0.1:${port}.example.com/target`,
    'lookalike hosts must not be treated as the backend origin',
  );

  const relativeRedirect = await proxyRequest(new Request('http://acde.local/redirect-relative'), port);
  assert.equal(relativeRedirect.headers.get('location'), 'http://acde.local/target');

  const protocolRelativeRedirect = await proxyRequest(new Request('http://acde.local/redirect-protocol-relative'), port);
  assert.equal(protocolRelativeRedirect.headers.get('location'), 'http://acde.local/target');

  const cookie = await proxyRequest(new Request('http://acde.local/cookie'), port);
  assert.equal(cookie.headers.get('set-cookie'), 'session=abc; Path=/; HttpOnly');
  console.log('proxy tests passed');
} finally {
  upstream.close();
}

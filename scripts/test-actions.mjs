import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { toolbarScript } from '../src/toolbar.js';

function createElement(tagName = 'div') {
  return {
    tagName,
    style: {},
    children: [],
    appendChild(child) { this.children.push(child); },
    append(...children) { this.children.push(...children); },
    querySelectorAll(selector) {
      return selector === 'button' ? this.children.filter((child) => child.tagName === 'button') : [];
    },
  };
}

async function withActions(fetch, run) {
  const body = createElement('body');
  const context = {
    window: {},
    document: { createElement, body },
    fetch,
    prompt: () => null,
    console,
    Response,
    URL,
  };
  vm.runInNewContext(toolbarScript(), context);
  await run(context.window.__dopameActions);
}

test('list_libraries returns the RPC JsonOk payload', async () => {
  await withActions(async (url, options) => {
    assert.equal(url, '/rpc');
    assert.equal(JSON.parse(options.body).Query.method, 'query:libraries.list');
    return new Response(JSON.stringify({ JsonOk: [{ id: 'library' }] }), { status: 200 });
  }, async (actions) => {
    const result = await actions.list_libraries();
    assert.equal(result.ok, true);
    assert.equal(result.output.JsonOk[0].id, 'library');
  });
});

test('Manager actions reject RPC JsonErr responses', async () => {
  await withActions(async () => new Response(JSON.stringify({ JsonErr: 'library unavailable' }), { status: 200 }), async (actions) => {
    await assert.rejects(() => actions.list_libraries(), /library unavailable/);
  });
});

test('preview_file uses the same-origin preview endpoint', async () => {
  await withActions(async (url) => {
    assert.equal(url, '/__spacedrive/preview?path=%2Ftmp%2Fdopame.txt');
    return new Response(JSON.stringify({ url: '/__spacedrive/preview/content?path=%2Ftmp%2Fdopame.txt', text: 'ok' }), { status: 200 });
  }, async (actions) => {
    const result = await actions.preview_file({ path: '/tmp/dopame.txt' });
    assert.equal(result.ok, true);
    assert.equal(result.output.text, 'ok');
  });
});

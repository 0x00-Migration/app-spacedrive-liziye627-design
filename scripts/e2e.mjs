import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const sourcePath = process.env.E2E_PATH;
const query = process.env.E2E_QUERY || 'dopame';
if (!sourcePath) throw new Error('E2E_PATH is required and must be visible to the Spacedrive runtime');
let passed = 0;

async function request(pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: { host: 'acde.local', ...(options.headers || {}) },
  });
  const text = await response.text();
  const contentType = response.headers.get('content-type') || '';
  return { status: response.status, text, json: contentType.includes('application/json') && text ? JSON.parse(text) : null };
}

async function rpc(kind, method, libraryId, payload) {
  const response = await request('/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ [kind]: { method, library_id: libraryId || null, payload } }),
  });
  assert.equal(response.status, 200, `${method} HTTP ${response.status}`);
  assert.ok(response.json.JsonOk, `${method} failed: ${response.text}`);
  return response.json.JsonOk;
}

function pass(label) {
  passed++;
  console.log(`PASS ${label}`);
}

const health = await request('/api/dopame/health');
assert.equal(health.status, 200);
assert.equal(health.json.ready, true);
assert.ok(Number.isInteger(health.json.serverPid) && health.json.serverPid > 0);
pass('runtime ready');

const startup = await request('/api/dopame/status');
assert.equal(startup.json.ready, true);
assert.ok(startup.json.phases.some((phase) => phase.name === 'start-server'));
pass('startup phases');

assert.equal((await request('/__acceptance')).status, 200);
assert.equal((await request('/__status')).status, 200);
const logs = await request('/__logs');
assert.equal(logs.status, 200);
assert.ok(logs.text.length > 0);
pass('built-in acceptance, status and logs pages');

const before = await rpc('Query', 'query:libraries.list', null, { include_stats: false });
let libraryId = before.find((library) => library.name.startsWith('E2E Library'))?.id;
if (!libraryId) {
  const suffix = crypto.randomUUID().slice(0, 8);
  const created = await rpc('Action', 'action:libraries.create.input', null, { name: `E2E Library ${suffix}` });
  assert.ok(created.library_id);
  libraryId = created.library_id;
  pass('library creation and listing');
} else {
  pass('library persistence after restart');
}
const after = await rpc('Query', 'query:libraries.list', null, { include_stats: false });
assert.ok(after.some((library) => library.id === libraryId));

const tracked = await rpc('Action', 'action:sources.track.input', libraryId, {
  path: sourcePath,
  name: 'E2E Location',
  overrides: { unfiltered: true },
});
assert.ok(tracked.id);
pass('location tracking');

let found = false;
for (let attempt = 0; attempt < 60; attempt++) {
  const result = await rpc('Query', 'query:search.files', libraryId, {
    query,
    scope: 'Library',
    mode: 'Fast',
    filters: {},
    sort: { field: 'Relevance', direction: 'Desc' },
    pagination: { limit: 50, offset: 0 },
  });
  if (result.total_found > 0) {
    found = true;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
assert.equal(found, true, `indexed search did not find ${query}`);
pass('indexed search');

const status = await rpc('Query', 'query:core.status', null, null);
const deviceSlug = status.device_info.slug;
let listing = null;
for (let attempt = 0; attempt < 60; attempt++) {
  listing = await rpc('Query', 'query:files.directory_listing', libraryId, {
    path: { Physical: { device_slug: deviceSlug, path: sourcePath } },
    limit: 50,
    include_hidden: false,
    sort_by: 'name',
    folders_first: true,
  });
  if (listing.files.some((file) => file.name.toLowerCase().includes(query.toLowerCase()))) break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}
assert.ok(Array.isArray(listing.files));
assert.ok(listing.files.some((file) => file.name.toLowerCase().includes(query.toLowerCase())));
pass('directory browsing');

const matchedFile = listing.files.find((file) => file.name.toLowerCase().includes(query.toLowerCase()));
const filePath = matchedFile.sd_path.Physical.path;
const details = await rpc('Query', 'query:files.by_path', libraryId, { path: filePath });
assert.ok(details?.id || details?.file_id || details?.sd_path);
pass('file details');

const preview = await request(`/__spacedrive/preview?path=${encodeURIComponent(filePath)}`);
assert.equal(preview.status, 200, `preview HTTP ${preview.status}: ${preview.text}`);
assert.match(preview.json.text || '', new RegExp(query, 'i'));
assert.equal(preview.json.url, `/__spacedrive/preview/content?path=${encodeURIComponent(filePath)}`);
const previewContent = await request(preview.json.url);
assert.equal(previewContent.status, 200, `preview content HTTP ${previewContent.status}: ${previewContent.text}`);
assert.match(previewContent.text, new RegExp(query, 'i'));
pass('quick preview');

console.log(`E2E passed: ${passed} checks`);

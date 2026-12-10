import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = await fs.readFile(path.join(root, 'acde.config.jsonc'), 'utf8');
const start = config.indexOf('"actions"');
assert.ok(start >= 0, 'missing actions declaration');
const block = config.slice(start, config.indexOf('\n  ]', start));
const names = [...block.matchAll(/\{\s*"name"\s*:\s*"([^"]+)"/g)].map((match) => match[1]);
assert.ok(names.length > 0, 'no actions declared');
const toolbar = await fs.readFile(path.join(root, 'src', 'toolbar.js'), 'utf8');
const actionNames = toolbar.match(/const actionNames = \[([^\]]+)\]/)?.[1];
assert.ok(actionNames, 'missing toolbar action registration list');
const toolbarNames = [...actionNames.matchAll(/'([^']+)'/g)].map((match) => match[1]);
assert.deepEqual([...names].sort(), [...toolbarNames].sort(), 'declared actions and toolbar handlers differ');
const built = await fs.readFile(path.join(root, '.acde', 'backend', 'server.js'), 'utf8');
for (const name of names) {
  assert.ok(['\'', '"', '`'].some((quote) => built.includes(`${quote}${name}${quote}`)), `built backend does not name action ${name}`);
}
console.log(`action guard passed (${names.length} actions)`);

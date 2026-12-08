import { createReadStream, createWriteStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(name);
  if (index === -1 || !args[index + 1]) throw new Error(`Missing ${name}`);
  return path.resolve(args[index + 1]);
};
const binary = value('--binary');
const libDir = value('--lib');
const staging = path.join(root, '.bundle-staging');
const assets = path.join(root, 'assets');
const archive = path.join(assets, 'spacedrive-bundle.tar.gz');
const chunkSize = 50 * 1024 * 1024;

await fs.rm(staging, { recursive: true, force: true });
await fs.mkdir(path.join(staging, 'bin'), { recursive: true });
await fs.mkdir(assets, { recursive: true });
await fs.copyFile(binary, path.join(staging, 'bin', 'sd-server'));
await fs.chmod(path.join(staging, 'bin', 'sd-server'), 0o755);
await fs.cp(libDir, path.join(staging, 'lib'), { recursive: true, dereference: true });
await fs.copyFile(path.join(root, 'LICENSE'), path.join(staging, 'LICENSE'));
await fs.rm(archive, { force: true });
await tar.c({ cwd: staging, file: archive, gzip: true, portable: true }, ['.']);

const entries = (await fs.readdir(assets)).filter((name) => name.startsWith('spacedrive-bundle.tar.gz.part'));
await Promise.all(entries.map((name) => fs.rm(path.join(assets, name), { force: true })));
const stat = await fs.stat(archive);
let index = 0;
for (let offset = 0; offset < stat.size; offset += chunkSize) {
  const part = `${archive}.part${String(index++).padStart(3, '0')}`;
  await pipeline(
    createReadStream(archive, { start: offset, end: Math.min(offset + chunkSize, stat.size) - 1 }),
    createWriteStream(part),
  );
}
await fs.rm(archive, { force: true });
await fs.rm(staging, { recursive: true, force: true });
console.log(JSON.stringify({ chunks: index, bytes: stat.size, chunkSize }, null, 2));

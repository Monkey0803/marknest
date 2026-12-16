import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const read = file => readFile(join('dist', file));
const manifest = JSON.parse(await read('manifest.json'));
const { version } = JSON.parse(await readFile('package.json'));
assert.equal(manifest.version, version, '扩展版本与 package.json 不一致');
assert.equal(manifest.manifest_version, 3);
const files = new Set([
  'manifest.json', manifest.background.service_worker,
  ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
]);
for (const page of [manifest.side_panel.default_path, manifest.options_page]) {
  files.add(page);
  const html = (await read(page)).toString();
  const assets = [...html.matchAll(/(?:src|href)="\/?(assets\/[\w.-]+)"/g)].map(m => m[1]);
  for (const suffix of ['.js', '.css']) {
    assert(assets.some(file => file.endsWith(suffix)), `${page} 缺少 ${suffix} 资源`);
  }
  for (const asset of assets) files.add(asset);
}
const paths = [...files].sort();
for (const file of paths) {
  assert.match(file, /^(?:[\w-]+\/)*[\w-]+\.(?:html|json|js|css|png)$/);
  assert((await read(file)).length, `${file} 是空文件`);
}
const built = await readdir('dist', { recursive: true, withFileTypes: true });
assert(!built.some(entry => entry.isSymbolicLink()), '构建产物包含符号链接');
assert.equal(built.filter(entry => entry.isFile()).length, paths.length, 'dist 中存在未列入清单的文件');

const output = resolve('artifacts');
await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(output, 'package-'));
const name = `marknest-v${version}.zip`;
try {
  const archive = join(temp, name);
  execFileSync('zip', ['-q', '-X', archive, ...paths], { cwd: 'dist' });
  execFileSync('unzip', ['-tq', archive]);
  const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(entries.sort(), paths);
  await rename(archive, join(output, name));
  console.log(`已校验 artifacts/${name}，共 ${paths.length} 个文件`);
} finally {
  await rm(temp, { recursive: true, force: true });
}

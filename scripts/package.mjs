import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const read = file => readFile(join('dist', file));
const manifest = JSON.parse(await read('manifest.json'));
const { version } = JSON.parse(await readFile('package.json'));
const lock = JSON.parse(await readFile('package-lock.json'));
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(lock.version, version, '锁文件版本不一致');
assert.equal(lock.packages[''].version, version, '锁文件根项目版本不一致');
assert.deepEqual(manifest, JSON.parse(await readFile('public/manifest.json')), '构建清单与源码不一致，请重新构建');
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, `v${version}`, '发布标签与版本号不一致');
}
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
  // 固定 ZIP 中的文件时间和权限，让相同构建重复打包时得到相同的校验值。
  const epoch = new Date('1980-01-01T00:00:00Z');
  for (const file of paths) {
    const staged = join(temp, file);
    await mkdir(dirname(staged), { recursive: true });
    await writeFile(staged, await read(file));
    await chmod(staged, 0o644);
    await utimes(staged, epoch, epoch);
  }
  execFileSync('zip', ['-q', '-X', archive, ...paths], { cwd: temp, env: { ...process.env, TZ: 'UTC' } });
  execFileSync('unzip', ['-tq', archive]);
  const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(entries.sort(), paths);
  for (const file of paths) {
    assert.deepEqual(execFileSync('unzip', ['-p', archive, file]), await read(file), `压缩包内容不一致：${file}`);
  }
  const sha256 = createHash('sha256').update(await readFile(archive)).digest('hex');
  await writeFile(archive + '.sha256', `${sha256}  ${name}\n`);
  await rename(archive, join(output, name));
  await rename(archive + '.sha256', join(output, name + '.sha256'));
  console.log(`已校验 artifacts/${name}，共 ${paths.length} 个文件`);
} finally {
  await rm(temp, { recursive: true, force: true });
}

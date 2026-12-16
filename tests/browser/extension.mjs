import { readFile } from 'node:fs/promises';
import { watchSnapshots } from './storage.js';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

async function launchExtension(t) {
  // Empty userDataDir gives this test a disposable Chrome profile.
  const context = await chromium.launchPersistentContext('', {
    channel: process.env.MARKNEST_BROWSER || 'chrome',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--no-first-run'],
  });
  t.after(() => context.close());
  await context.route(/^https?:/, route => route.abort());
  const session = await context.browser().newBrowserCDPSession();
  const { id } = await session.send('Extensions.loadUnpacked', { path: resolve('dist') });
  const page = context.pages()[0];
  return { page, url: 'chrome-extension://' + id + '/options.html' };
}

test('Chrome imports nested bookmarks, persists them and follows browser changes', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await watchSnapshots(page);
  const folderId = await page.evaluate(async () => {
    const folder = await chrome.bookmarks.create({ parentId: '1', title: 'Work' });
    const sub = await chrome.bookmarks.create({ parentId: folder.id, title: 'Bookmarks Bar' });
    await chrome.bookmarks.create({ parentId: sub.id, title: 'A', url: 'https://x.test/a?utm_source=test' });
    await chrome.bookmarks.create({ parentId: sub.id, title: 'Duplicate', url: 'https://x.test/a' });
    return folder.id;
  });
  await page.locator('[title="数据与整理"]').click();
  await page.getByText('导入 Chrome 现有书签', { exact: true }).click();
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 1);
  const { bookmarks, groups } = await page.evaluate(() => window.snapshot);
  assert.equal(groups.length, 2);
  assert.equal(bookmarks[0].groupId, groups[1].id);
  assert.equal(bookmarks[0].url, 'https://x.test/a');
  await page.reload();
  await watchSnapshots(page);
  await page.locator('[data-bm-id="' + bookmarks[0].id + '"]').waitFor();

  await page.locator('[title^="设置："]').click();
  await page.getByRole('tab', { name: '浏览器同步' }).click();
  await page.locator('.settings-body input').first().check();
  await page.waitForFunction(() => window.snapshot?.settings.browserSync.enabled);
  await page.evaluate(id => chrome.bookmarks.update(id, { title: 'Renamed' }), bookmarks[0].browserId);
  await page.waitForFunction(() => window.snapshot?.bookmarks[0].title === 'Renamed');
  await page.evaluate(id => chrome.bookmarks.removeTree(id), folderId);
  await page.waitForFunction(() => window.snapshot?.bookmarks[0].deletedAt &&
    Object.keys(window.snapshot.settings.browserSync.folderMap).length === 0);
});

// Synthetic storage written by tag v1.5.0's saveState, PIN 2468.
test('upgrade protects private folders in search, HTML and complete exports', async t => {
  const { page, url } = await launchExtension(t);
  const legacy = JSON.parse(await readFile('tests/fixtures/v1.5.0.json', 'utf8'));
  await page.goto(new URL('manifest.json', url).href);
  await page.evaluate(async data => {
    await chrome.storage.local.set(data.local);
    await chrome.storage.sync.set(data.sync);
  }, legacy);
  await page.goto(url);
  await watchSnapshots(page);
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 4);
  const search = page.getByLabel('搜索书签', { exact: true });
  await page.locator('[data-bm-id=b0]').waitFor();
  await search.fill('PrivateItem');
  await page.locator('[data-bm-id=b0]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.bm').count(), 0);
  await search.clear();
  await page.locator('[title="数据与整理"]').click();
  const download = page.waitForEvent('download');
  await page.getByText('导出 HTML', { exact: true }).click();
  const html = await readFile(await (await download).path(), 'utf8');
  assert.match(html, /Readable/);
  assert.match(html, /PublicFolder/);
  assert.doesNotMatch(html, /PrivateRoot|HiddenChild|PrivateItem|Deleted/);
  await page.getByText('导出 JSON 备份', { exact: true }).click();
  const pin = page.getByPlaceholder('输入 PIN');
  await pin.fill('1111');
  await pin.press('Enter');
  await page.getByText('PIN 不正确，请重试').waitFor();
  const json = page.waitForEvent('download');
  await pin.fill('2468');
  await pin.press('Enter');
  const backup = JSON.parse(await readFile(await (await json).path(), 'utf8'));
  assert.equal(backup.bookmarks.length, 4);
  assert.equal(backup.groups.length, 3);
  assert.equal(backup.settings.theme, 'dark');
  assert.equal(backup.bookmarks.find(b => b.id === 'b3').favicon, legacy.local['mn:archive'][0].favicon);
});

async function addBookmark(page, url, title) {
  await page.locator('.topbar').getByLabel('添加书签', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加书签' });
  const address = dialog.getByPlaceholder('https://example.com');
  const name = dialog.getByPlaceholder('给书签起个名字');
  // 等待弹窗完成初始聚焦，避免输入网址时焦点被转移到标题栏。
  await dialog.locator('input[placeholder="给书签起个名字"]:focus').waitFor();
  await address.fill(url);
  await name.fill(title);
  assert.equal(await address.inputValue(), url);
  assert.equal(await name.inputValue(), title);
  await name.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await page.getByText(title, { exact: true }).waitFor();
}

test('Chrome quota failure survives closing the page and both recovery paths restore data', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await page.locator('.topbar').waitFor();
  await page.evaluate(async () => {
    const { sync } = chrome.storage;
    const fill = {};
    let remaining = sync.QUOTA_BYTES - await sync.getBytesInUse(null) - 32;
    for (let i = 0; remaining > 32; i++) {
      const key = 'test-fill-' + i;
      const size = Math.min(remaining, sync.QUOTA_BYTES_PER_ITEM);
      fill[key] = 'x'.repeat(size - key.length - 2);
      remaining -= size;
    }
    await sync.set(fill);
  });
  await addBookmark(page, 'https://quota.test/saved', 'Recovered bookmark');
  await page.locator('.sync-badge').getByText('容量不足').waitFor();
  const context = page.context();
  const next = await context.newPage();
  await page.close();
  await next.goto(url);
  await next.getByText('未同步修改', { exact: true }).waitFor();
  await next.evaluate(async () => {
    const sync = chrome.storage.sync;
    await sync.remove((await sync.getKeys()).filter(key => key.startsWith('test-fill-')));
  });
  async function restore(label) {
    const item = next.locator('.recovery__item').filter({ hasText: label });
    await item.getByText('查看与恢复').click();
    next.once('dialog', dialog => dialog.accept());
    await item.getByText('恢复此版本').click();
    await next.getByText('Recovered bookmark', { exact: true }).waitFor();
    const result = await next.evaluate(async () => ({
      meta: (await chrome.storage.sync.get('mn:meta'))['mn:meta'],
      bookmarks: (await chrome.storage.local.get('mn:complete'))['mn:complete'].state.bookmarks,
      drafts: (await chrome.storage.local.getKeys()).filter(key => key.startsWith('mn:draft:')),
    }));
    assert.equal(result.meta.bmGroups, 1);
    assert.deepEqual(result.bookmarks.map(b => b.url), ['https://quota.test/saved']);
    assert.deepEqual(result.drafts, []);
  }
  await restore('未同步修改');
  await next.evaluate(() => chrome.storage.sync.clear());
  await next.getByText('完整快照', { exact: true }).waitFor();
  await restore('完整快照');
});

test('two offline Chrome windows retain both versions until explicit resolution', async t => {
  const { page, url } = await launchExtension(t);
  const context = page.context();
  await page.goto(url);
  const opened = context.waitForEvent('page');
  await page.evaluate(url => chrome.windows.create({ url }), url);
  const other = await opened;
  const windows = [page, other];
  await Promise.all(windows.map(p => p.locator('.topbar').waitFor()));
  await context.setOffline(true);
  // Hold the shared lock until both windows have independently saved their local edits.
  await page.evaluate(() => new Promise(ready => {
    navigator.locks.request('mn:sync', () => new Promise(release => {
      window.releaseSync = release;
      ready();
    }));
  }));
  try {
    await Promise.all(windows.map(async (p, i) => {
      await addBookmark(p, 'https://window.test/' + i, 'Window ' + i);
      await p.locator('.sync-badge[title^="本地修改待同步"]').waitFor();
    }));
    const drafts = await page.evaluate(async () => Object.entries(await chrome.storage.local.get(null))
      .filter(([key]) => key.startsWith('mn:draft:')).map(([, value]) => value.state.bookmarks[0].title));
    assert.deepEqual(drafts.sort(), ['Window 0', 'Window 1']);
  } finally {
    await page.evaluate(() => window.releaseSync());
    await context.setOffline(false);
  }
  await Promise.all(windows.map(p => p.locator('.recovery-page').waitFor()));
  const { complete, drafts } = await page.evaluate(async () => {
    const data = await chrome.storage.local.get(null);
    return {
      complete: data['mn:complete'].state.bookmarks[0],
      drafts: Object.entries(data).filter(([key]) => key.startsWith('mn:draft:'))
        .map(([, value]) => value.state.bookmarks[0].title),
    };
  });
  assert.deepEqual([complete.title, ...drafts].sort(), ['Window 0', 'Window 1']);
  const draft = page.locator('.recovery__item').filter({ hasText: '未同步修改' });
  await draft.getByText('查看与恢复').click();
  page.once('dialog', dialog => dialog.accept());
  await draft.getByText('保留云端版本').click();
  await Promise.all(windows.map(p => p.locator('[data-bm-id="' + complete.id + '"]').waitFor()));
  assert.deepEqual(await page.evaluate(async () =>
    (await chrome.storage.local.getKeys()).filter(key => key.startsWith('mn:draft:'))), []);
});

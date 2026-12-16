import { watchSnapshots } from './storage.js';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

test('Chrome imports nested bookmarks, persists them and follows browser changes', async t => {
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
  await page.goto('chrome-extension://' + id + '/options.html');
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

import { execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { cp, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { watchSnapshots } from './storage.js';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

async function launchExtension(t, localServer, grantCapture = false) {
  let path = resolve('dist');
  if (grantCapture) {
    // Headless Chrome has no interactive permission bubble. Pre-grant the test origin only.
    path = await mkdtemp(resolve(tmpdir(), 'marknest-capture-'));
    t.after(() => rm(path, { recursive: true, force: true }));
    await cp('dist', path, { recursive: true });
    const manifest = JSON.parse(await readFile(path + '/manifest.json', 'utf8'));
    manifest.permissions.push(...manifest.optional_permissions);
    delete manifest.optional_permissions;
    manifest.host_permissions = ['https://capture.test/*'];
    await writeFile(path + '/manifest.json', JSON.stringify(manifest));
  }
  // Empty userDataDir gives this test a disposable Chrome profile.
  const context = await chromium.launchPersistentContext('', {
    channel: process.env.MARKNEST_BROWSER || 'chrome',
    headless: true,
    ignoreHTTPSErrors: !!localServer,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--no-first-run'],
  });
  t.after(() => context.close());
  await context.route(/^https?:/, route => localServer && route.request().url() === localServer ? route.continue() : route.abort());
  const session = await context.browser().newBrowserCDPSession();
  const { id } = await session.send('Extensions.loadUnpacked', { path });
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
  await page.getByText('确认导入', { exact: true }).click();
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
  assert.equal(await page.locator('.bookmark-details').count(), 0);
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
  await page.locator('.bookmark-list').getByText(title, { exact: true }).waitFor();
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
    await next.locator('.bookmark-list').getByText('Recovered bookmark', { exact: true }).waitFor();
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

async function changeMode(page, toDevice) {
  await page.locator('[title="数据与整理"]').click();
  page.once('dialog', dialog => dialog.accept());
  await Promise.all([
    page.waitForEvent('domcontentloaded'),
    page.getByText(toDevice ? '迁移到本机' : '迁移到 Chrome', { exact: true }).click(),
  ]);
  await page.locator('.sync-badge--synced').waitFor();
  assert.equal(await page.evaluate(async () => (await chrome.storage.local.get('mn:device'))['mn:device']), toDevice);
}

test('device mode isolates edits, survives reload and returns to Chrome after verification', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await addBookmark(page, 'https://base.test/', 'Base');
  await page.locator('.sync-badge--synced').waitFor();
  const cloud = () => page.evaluate(() => chrome.storage.sync.get(null));
  const before = await cloud();
  await changeMode(page, true);
  await addBookmark(page, 'https://local.test/', 'Device only');
  await page.locator('.sync-badge--synced').waitFor();
  await page.reload();
  await page.locator('.bookmark-list').getByText('Device only', { exact: true }).waitFor();
  assert.deepEqual(await cloud(), before);
  await changeMode(page, false);
  await page.locator('.bookmark-list').getByText('Device only', { exact: true }).waitFor();
  assert.notDeepEqual(await cloud(), before);
});

for (const size of [10000, 30000, 50000]) {
  test('IndexedDB import, reload and search ' + size, async t => {
    const { page, url } = await launchExtension(t);
    page.setDefaultTimeout(90000);
    await page.goto(url);
    await changeMode(page, true);
    await page.locator('[title="数据与整理"]').click();
    const bookmarks = Array.from({ length: size }, (_, i) => ({
      id: 'large-' + i, title: 'LargeBook' + i + 'End' + (i === 42 ? '苹果开发者' : '书签收藏'), url: 'https://large.test/' + i,
      tags: [], createdAt: i + 1, order: i, groupId: null,
    }));
    const start = performance.now();
    await page.locator('input[accept="application/json,.json"]').setInputFiles({
      name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ bookmarks, groups: [], settings: {} })),
    });
    await page.getByText('确认导入', { exact: true }).click();
    await page.locator('.sync-badge--synced').waitFor();
    const saved = performance.now();
    await page.reload();
    await page.locator('[data-bm-id]').first().waitFor();
    const loaded = performance.now();
    await page.locator('.bookmark-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.locator('[data-bm-id="large-' + (size - 1) + '"]').waitFor();
    const search = page.getByLabel('搜索书签', { exact: true });
    await search.fill('LargeBook42End');
    await page.locator('[data-bm-id="large-42"]').waitFor();
    assert.equal(await page.locator('.bm').count(), 1);
    t.diagnostic(`save ${Math.round(saved-start)} ms, reload ${Math.round(loaded-saved)} ms, scroll + search ${Math.round(performance.now()-loaded)} ms`);
    if (size === 50000) {
      const pinyinStart = performance.now();
      await search.fill('pgkf');
      await page.locator('[data-bm-id="large-42"] mark').getByText('苹果开发', { exact: true }).waitFor();
      assert.equal(await page.locator('.bm').count(), 1);
      t.diagnostic('Pinyin search across 50000 records ' + Math.round(performance.now() - pinyinStart) + ' ms');
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        window.updated = [];
        IDBObjectStore.prototype.put = function(value, key) {
          if (key?.startsWith('row:')) window.updated.push(value.length);
          return put.call(this, value, key);
        };
      });
      const row = page.locator('[data-bm-id="large-42"]');
      await row.locator('.bm__more').click();
      await row.locator('[title="置顶"]').click();
      await page.waitForFunction(() => window.updated.length && document.querySelector('.sync-badge--synced'));
      const updated = await page.evaluate(() => window.updated);
      assert.equal(updated.length, 1);
      assert(updated[0] > 0 && updated[0] < 500);
      t.diagnostic('Single pin rewrote one bookmark bucket of ' + updated[0] + ' records');
    }
  });
}

test('cancel HTML, reject oversized JSON, and preview a protected download', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await page.locator('[title="数据与整理"]').click();
  const plan = page.getByRole('region', { name: '导入预览' });
  await page.locator('input[accept="text/html,.html"]').setInputFiles({
    name: 'test.html', mimeType: 'text/html', buffer: Buffer.from('<a href="https://a.test">A</a><a href="https://a.test/">B</a>'),
  });
  await plan.getByText(/新增 1 条 · 重复 1 条/).waitFor();
  await plan.getByText('取消导入').click();
  await page.locator('input[accept="application/json,.json"]').setInputFiles({
    name: 'test.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ bookmarks: [], groups: [], settings: { browserSync: { folderMap: { x: 't'.repeat(9000) } } } })),
  });
  await plan.getByRole('alert').waitFor();
  assert.equal(await plan.getByText('确认导入').isDisabled(), true);
  await plan.getByText('取消导入').click();
  assert.deepEqual(await page.evaluate(() => chrome.storage.sync.get(null)), {});
  await page.locator('.storage-tools summary').click();
  await page.getByPlaceholder('备份口令').fill('test-only');
  const download = page.waitForEvent('download');
  await page.getByText('导出加密备份', { exact: true }).click();
  const buffer = await readFile(await (await download).path());
  await page.locator('.storage-tools input[type=file]').setInputFiles({
    name: 'encrypted.json', mimeType: 'application/json', buffer,
  });
  await plan.getByText('加密备份 导入预览').waitFor();
});

test('migration stops while another editor is open', async t => {
  const { page, url } = await launchExtension(t);
  const other = await page.context().newPage();
  await Promise.all([page.goto(url), other.goto(url)]);
  await other.locator('.topbar').waitFor();
  await page.locator('[title="数据与整理"]').click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByText('迁移到本机', { exact: true }).click();
  await page.getByText(/还有其他 Marknest 窗口打开/).waitFor();
  assert.deepEqual(await page.evaluate(() => chrome.storage.local.get('mn:device')), {});
});

test('changed Chrome baseline leaves device mode and both libraries intact', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await changeMode(page, true);
  await addBookmark(page, 'https://mine.test/', 'My local copy');
  await page.locator('.sync-badge--synced').waitFor();
  const legacy = JSON.parse(await readFile('tests/fixtures/v1.5.0.json', 'utf8'));
  await page.evaluate(data => chrome.storage.sync.set(data), legacy.sync);
  await page.locator('[title="数据与整理"]').click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByText('迁移到 Chrome', { exact: true }).click();
  await page.getByText(/Chrome 版本已变化/).waitFor();
  assert.deepEqual(await page.evaluate(() => chrome.storage.sync.get(null)), legacy.sync);
  await page.reload();
  await page.locator('.bookmark-list').getByText('My local copy', { exact: true }).waitFor();
});

test('immediate close after local draft persists offers recovery', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await changeMode(page, true);
  const next = await page.context().newPage();
  await page.evaluate(() => {
    const original = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = (name, ...args) => name === 'mn:sync' ? new Promise(() => {}) : original(name, ...args);
  });
  await addBookmark(page, 'https://draft.test/', 'Pending device draft');
  await page.locator('.sync-badge[title^="本地修改待保存"]').waitFor();
  await page.close();
  await next.goto(url);
  await next.locator('.recovery-page').getByText('未同步修改', { exact: true }).waitFor();
  const draft = next.locator('.recovery__item').filter({ hasText: '未同步修改' });
  await draft.getByText('查看与恢复').click();
  next.once('dialog', dialog => dialog.accept());
  await draft.locator('.btn--primary').click();
  await next.locator('.bookmark-list').getByText('Pending device draft', { exact: true }).waitFor();
});

test('narrow panel links, selected group suggestion and undo', async t => {
  const { page, url } = await launchExtension(t);
  await page.setViewportSize({ width: 340, height: 720 });
  await page.goto(url);
  await watchSnapshots(page);
  const open = page.locator('[title="数据与整理"]');
  await open.click();
  const body = page.locator('.data-body');
  assert(await body.evaluate(el => el.scrollWidth === el.clientWidth));
  assert((await page.locator('.data-quick .btn--primary').boundingBox()).height >= 32);
  await page.getByText('文件导入导出').click();
  const bookmarks = [1, 2, 3].map(i => ({
    id: 'review-' + i, title: 'Item' + i, url: 'https://docs.test/' + i,
    tags: [], groupId: i === 1 ? 'docs' : null, createdAt: Date.now(), order: i,
  }));
  await page.locator('input[accept="application/json,.json"]').setInputFiles({
    name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      bookmarks, groups: [{ name: 'Docs', id: 'docs', parentId: null, order: 1, color: '#123456' }], settings: {},
    })),
  });
  await page.getByText('确认导入', { exact: true }).click();
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 3);
  await open.click();
  await page.getByText('整理与巡检').click();
  await page.locator('.bookmark-review label').filter({ hasText: 'Item2' }).locator('input').check();
  await page.getByText('应用分组（1）').click();
  await page.waitForFunction(() => window.snapshot.bookmarks.find(b => b.id === 'review-2').groupId === 'docs');
  assert.equal(await page.evaluate(() => window.snapshot.bookmarks.find(b => b.id === 'review-3').groupId), null);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.snapshot.bookmarks.find(b => b.id === 'review-2').groupId === null);
});

async function damageLibrary(page) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('marknest-library');
    req.onsuccess = () => {
      const tx = req.result.transaction('records', 'readwrite');
      const store = tx.objectStore('records');
      const read = store.get('library');
      read.onsuccess = () => store.put({ ...read.result, revision: 'bad' }, 'library');
      tx.oncomplete = () => resolve();
      tx.onabort = reject;
    };
  }));
  await page.reload();
  await page.locator('.recovery-page').waitFor();
}

test('device saves changed rows only, quarantines corruption and restores snapshot', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await changeMode(page, true);
  await addBookmark(page, 'https://first.test/', 'First');
  await page.locator('.sync-badge--synced').waitFor();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.rows = [];
    IDBObjectStore.prototype.put = function(value, key) {
      if (key?.startsWith('row:')) window.rows.push(key);
      return put.call(this, value, key);
    };
  });
  await addBookmark(page, 'https://second.test/', 'Second');
  await page.locator('.sync-badge--synced').waitFor();
  assert.equal(await page.evaluate(() => window.rows.length), 1);
  await damageLibrary(page);
  await page.getByText('查看与恢复').click();
  page.once('dialog', d => d.accept());
  await page.getByText('恢复此版本').click();
  await page.locator('.bookmark-list').getByText('Second', { exact: true }).waitFor();
  await page.reload();
  await page.locator('.bookmark-list').getByText('First', { exact: true }).waitFor();
  assert(await page.evaluate(() => new Promise(resolve => {
    const req = indexedDB.open('marknest-library');
    req.onsuccess = () => {
      const keys = req.result.transaction('records').objectStore('records').getAllKeys();
      keys.onsuccess = () => resolve(keys.result.some(k => k.startsWith('quarantine:')));
    };
  })));
});

test('HTML restores same-name nested folders and history rolls back the import', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await watchSnapshots(page);
  await addBookmark(page, 'https://initial.test/', 'Initial');
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 1);
  const open = page.locator('[title="数据与整理"]');
  await open.click();
  const html = '<DL>' + ['A', 'B'].map(name =>
    `<DT><H3>${name}</H3><DL><DT><H3>Docs</H3><DL><DT><A HREF="https://example.test/${name}">${name}</A></DL></DL>`).join('') + '</DL>';
  await page.locator('input[accept="text/html,.html"]').setInputFiles({
    name: 'folders.html', mimeType: 'text/html', buffer: Buffer.from(html),
  });
  await page.getByText('确认导入', { exact: true }).click();
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 3);
  const state = await page.evaluate(() => window.snapshot);
  assert.equal(state.groups.length, 4);
  assert.notEqual(state.bookmarks[1].groupId, state.bookmarks[2].groupId);
  await open.click();
  await page.locator('.history-panel summary').click();
  await page.locator('.history-panel .btn--block').first().click();
  page.once('dialog', d => d.accept());
  await page.getByText('恢复完整书签库').click();
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 1);
});

test('failed header write rolls back row changes and retry succeeds', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await changeMode(page, true);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'library') {
        IDBObjectStore.prototype.put = put;
        throw new Error('simulated header failure');
      }
      return put.call(this, value, key);
    };
  });
  await addBookmark(page, 'https://atomic.test/', 'Atomic');
  await page.locator('.sync-badge--error').waitFor();
  const rows = await page.evaluate(() => new Promise(resolve => {
    const req = indexedDB.open('marknest-library');
    req.onsuccess = () => {
      const keys = req.result.transaction('records').objectStore('records').getAllKeys();
      keys.onsuccess = () => resolve(keys.result.filter(k => k.startsWith('row:')));
    };
  }));
  assert.deepEqual(rows, []);
  await page.locator('.sync-badge').click();
  await page.locator('.sync-badge--synced').waitFor();
  await page.reload();
  await page.locator('.bookmark-list').getByText('Atomic', { exact: true }).waitFor();
});

test('pagehide retains a draft even before the async write starts', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await changeMode(page, true);
  await page.evaluate(() => {
    const request = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = (name, ...args) => name.startsWith('mn:draft:') ? new Promise(() => {}) : request(name, ...args);
  });
  await addBookmark(page, 'https://early.test/', 'Early');
  await page.reload();
  const draft = page.locator('.recovery__item').filter({ hasText: '未同步修改' });
  await draft.getByText('查看与恢复').click();
  page.once('dialog', d => d.accept());
  await draft.getByText('恢复此版本').click();
  await page.locator('.bookmark-list').getByText('Early', { exact: true }).waitFor();
});

test('2.0 embedded library converts on first edit and encrypted file rebuilds a broken library', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await changeMode(page, true);
  await addBookmark(page, 'https://old.test/', 'Legacy');
  await page.locator('.sync-badge--synced').waitFor();
  await page.evaluate(() => new Promise((resolve, reject) => {
    const db = indexedDB.open('marknest-library');
    db.onsuccess = () => {
      const tx = db.result.transaction('records', 'readwrite');
      const store = tx.objectStore('records');
      const header = store.get('library');
      const all = store.getAll(IDBKeyRange.bound('row:', 'row;'));
      all.onsuccess = () => {
        const { state, revision, baseline } = header.result;
        store.put({ revision, baseline, state: { ...state, bookmarks: all.result.flat() } }, 'library');
        store.delete(IDBKeyRange.bound('row:', 'row;'));
      };
      tx.oncomplete = () => resolve();
      tx.onabort = reject;
    };
  }));
  await page.reload();
  await page.locator('.bookmark-list').getByText('Legacy', { exact: true }).waitFor();
  await addBookmark(page, 'https://after.test/', 'After upgrade');
  await page.locator('.sync-badge--synced').waitFor();
  await page.reload();
  await page.locator('.bookmark-list').getByText('Legacy', { exact: true }).waitFor();
  await page.locator('[title="数据与整理"]').click();
  await page.locator('.storage-tools summary').click();
  await page.getByPlaceholder('备份口令', { exact: true }).fill('secret');
  const downloaded = page.waitForEvent('download');
  await page.getByText('导出加密备份').click();
  const buffer = await readFile(await (await downloaded).path());
  await damageLibrary(page);
  await page.locator('.history-panel summary').click();
  await page.getByPlaceholder('加密备份口令，普通 JSON 留空').fill('secret');
  await page.locator('.history-panel input[type=file]').setInputFiles({
    name: 'encrypted.json', mimeType: 'application/json', buffer,
  });
  page.once('dialog', d => d.accept());
  await page.getByText('恢复完整书签库').click();
  await page.locator('.bookmark-list').getByText('After upgrade', { exact: true }).waitFor();
  await page.locator('.bookmark-list').getByText('Legacy', { exact: true }).waitFor();
});

test('workbench pin action persists in extension storage after reload', async t => {
  const { page, url } = await launchExtension(t);
  await page.goto(url);
  await watchSnapshots(page);
  await addBookmark(page, 'https://detail.test/', 'Detail item');
  const details = page.locator('.bookmark-details');
  await details.getByText('置顶', { exact: true }).click();
  await page.waitForFunction(() => window.snapshot?.bookmarks[0]?.pinned);
  await page.reload();
  await details.getByText('取消置顶', { exact: true }).waitFor();
  assert.equal(await details.locator('h2').innerText(), 'Detail item');
});

test('pinyin, fuzzy highlights and organizer suggestions work in the extension', async t => {
  const { page, url } = await launchExtension(t);
  page.setDefaultTimeout(8000);
  await page.goto(url);
  await page.locator('[title="数据与整理"]').click();
  const bookmarks = ['苹果开发者', '哔哩哔哩', 'GitHub'].map((title, i) => ({
    title, id: String(i), url: 'https://example.test/' + (i || 1) + '?utm_source=' + i, createdAt: Date.now(),
    tags: i === 0 ? ['开发'] : [], groupId: null,
  }));
  await page.locator('input[accept="application/json,.json"]').setInputFiles({
    name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ bookmarks, groups: [], settings: {} })),
  });
  await page.getByText('确认导入').click();
  const search = page.getByLabel('搜索书签', { exact: true });
  for (const [term, hit] of [['pgkf', '苹果开发'], ['bilibili', '哔哩哔哩'], ['githbu', 'GitHub']]) {
    await search.fill(term);
    await page.locator('.bm__title mark').getByText(hit, { exact: true }).waitFor();
  }
  await search.clear();
  await page.getByRole('button', { name: '整理中心' }).click();
  const center = page.getByRole('dialog', { name: '整理中心' });
  await center.getByText('打开智能去重').click();
  await page.getByRole('dialog', { name: '智能去重' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '整理中心' }).click();
  const tags = center.locator('.bookmark-review').filter({ hasText: '添加标签' });
  await tags.locator('label').filter({ hasText: '哔哩哔哩' }).locator('input').check();
  await tags.getByText('本次忽略').click();
  assert.equal(await tags.locator('label').count(), 1);
  await tags.locator('input').check();
  await tags.getByText('添加标签（1）').click();
  await search.fill('tag:开发');
  await page.waitForFunction(() => document.querySelectorAll('.bm').length === 2);
  await search.clear();
  await page.getByRole('button', { name: '整理中心' }).click();
  const clean = center.locator('.bookmark-review').filter({ hasText: '清理追踪参数' });
  await clean.getByText('全选 3 条').click();
  await clean.getByText('清理追踪参数（3）').click();
  await page.locator('.bookmark-details .detail-url span').getByText(/^https:\/\/example.test\/\d$/).waitFor();
});

test('two Chrome profiles merge over HTTPS WebDAV, auto-push changes, detect and resolve conflicts', async t => {
  const dir = await mkdtemp(resolve(tmpdir(), 'marknest-dav-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-keyout', 'key.pem', '-out', 'cert.pem'], { cwd: dir, stdio: 'ignore' });
  let data = '', rev = 0;
  const server = createServer({ key: await readFile(dir + '/key.pem'), cert: await readFile(dir + '/cert.pem') }, async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, If-Match, If-None-Match, Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'ETag');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.headers.authorization !== 'Basic ' + Buffer.from('tester:app-secret').toString('base64')) return res.writeHead(401).end();
    if (req.method === 'PUT') {
      if (data ? req.headers['if-match'] !== '"' + rev + '"' : req.headers['if-none-match'] !== '*') return res.writeHead(412).end();
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      data = Buffer.concat(chunks).toString();
      rev++;
      return res.writeHead(201).end();
    }
    res.writeHead(data ? 200 : 404, { ETag: '"' + rev + '"' }).end(data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const endpoint = 'https://127.0.0.1:' + server.address().port + '/remote.php/dav/files/test/marknest.json';
  async function profile(name) {
    const { page, url } = await launchExtension(t, endpoint);
    page.setDefaultTimeout(12000);
    await page.goto(url);
    await addBookmark(page, 'https://example.test/' + name, name);
    await page.locator('.sync-badge--synced').waitFor();
    await changeMode(page, true);
    // Only the browser-owned optional permission prompt is stubbed; traffic goes to loopback.
    await page.evaluate(() => { chrome.permissions.request = async () => true; });
    page.on('requestfailed', r => { if (r.url() === endpoint) t.diagnostic(r.failure().errorText); });
    return page;
  }
  async function compare(page) {
    await page.locator('[title="数据与整理"]').click();
    const tools = page.locator('.storage-tools');
    await tools.locator('summary').click();
    await tools.getByPlaceholder('备份口令').fill('test-vault');
    await tools.getByPlaceholder('https://…/marknest.json').fill(endpoint);
    await tools.getByPlaceholder('WebDAV 用户名').fill('tester');
    await tools.getByPlaceholder('WebDAV 应用密码').fill('app-secret');
    await tools.locator('select').selectOption('1');
    await tools.getByText('保存服务器配置').click();
    const dialog = page.waitForEvent('dialog');
    const testing = tools.getByText('测试连接').click();
    const result = await dialog;
    const info = result.message();
    await result.accept();
    await testing;
    assert.match(info, /已连接|连接与解密成功/);
    await tools.getByText('比较与同步').click();
    await tools.locator('.dav-review').waitFor().catch(async error => { t.diagnostic(await tools.innerText()); throw error; });
  }
  async function submit(page) {
    await page.getByText('确认同步', { exact: true }).click();
    await page.locator('.dav-review').waitFor({ state: 'detached' });
    await page.locator('.storage-tools').getByText(/同步完成/).waitFor();
    await page.keyboard.press('Escape');
  }
  async function edit(page, title) {
    await page.locator('.bm__main').filter({ hasText: 'First' }).click();
    await page.locator('.bookmark-details').getByText('编辑', { exact: true }).click();
    const name = page.getByPlaceholder('给书签起个名字');
    await page.locator('input[placeholder="给书签起个名字"]:focus').waitFor();
    await name.fill(title);
    await page.getByText('保存修改', { exact: true }).click();
    await page.locator('.bookmark-list').getByText(title).waitFor().catch(async error => {
      t.diagnostic((await page.locator('body').innerText()).slice(-700));
      throw error;
    });
    await page.locator('.sync-badge--synced').waitFor();
  }
  const a = await profile('First');
  await a.clock.install();
  await compare(a);
  await a.getByLabel('本页开启自动同步').check();
  await submit(a);
  assert.equal(rev, 1);
  assert.equal(JSON.parse(data).format, 'marknest-aes-v1');
  assert(!data.includes('First'));
  await addBookmark(a, 'https://example.test/extra', 'Auto');
  await a.waitForResponse(r => r.url() === endpoint && r.request().method() === 'PUT');
  assert.equal(rev, 2);
  const b = await profile('Second');
  await compare(b);
  await submit(b);
  await b.locator('.bookmark-list').getByText('Auto').waitFor();
  await a.clock.fastForward(61000);
  await a.locator('.bookmark-list').getByText('Second').waitFor();
  await a.locator('.sync-badge--synced').waitFor();
  await a.context().setOffline(true);
  await edit(a, 'First A');
  await edit(b, 'First B');
  await compare(b);
  await submit(b);
  const revision = rev;
  await a.context().setOffline(false);
  await a.locator('[title*="自动同步暂停"]').waitFor();
  assert.equal(rev, revision);
  await compare(a);
  assert(await a.getByText('确认同步', { exact: true }).isDisabled());
  await a.getByLabel('冲突处理').selectOption('remote');
  await submit(a);
  await a.locator('.bookmark-list').getByText('First B').waitFor();
  await a.reload();
  await a.locator('.bookmark-list').getByText('First B').waitFor();
  const storage = await a.evaluate(() => JSON.stringify(localStorage));
  assert(storage.includes(endpoint) && !storage.includes('app-secret') && !storage.includes('test-vault'));
});

async function captureFixture(t) {
  const { page, url } = await launchExtension(t, undefined, true);
  await page.context().route('https://capture.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<title>Research ' + new URL(route.request().url()).pathname +
      '</title><meta name="description" content="Page summary"><p>Quoted passage</p>',
  }));
  await page.goto(url);
  await page.locator('.topbar').waitFor();
  const open = async path => {
    const target = await page.context().newPage();
    await target.goto('https://capture.test/' + path);
    return target;
  };
  return { page, open };
}

async function waitForRestoredTabs(page, url, count) {
  // Chrome can match a pending navigation even while status is complete and url is empty.
  await page.waitForFunction(async ({ url, count }) => {
    const tabs = await chrome.tabs.query({ url });
    return tabs.length === count && tabs.every(t => t.url && !t.pendingUrl && t.status === 'complete');
  }, { url, count }, { polling: 50 });
}

test('work sessions persist, restore grouped and pinned tabs and skip existing URLs', async t => {
  const { page, open } = await captureFixture(t);
  await open('keep');
  const one = await open('one'), two = await open('two'), pinned = await open('pin');
  await page.evaluate(async () => {
    const pages = await chrome.tabs.query({ url: 'https://capture.test/*' });
    const groupId = await chrome.tabs.group({ tabIds: pages.filter(t => /\/(one|two)$/.test(t.url)).map(t => t.id) });
    await chrome.tabGroups.update(groupId, { title: 'Reading', color: 'cyan' });
    await chrome.tabs.update(pages.find(t => t.url.endsWith('/pin')).id, { pinned: true });
  });
  await page.bringToFront();
  async function sessions() {
    await page.locator('[data-view="tabs"]').click();
    await page.locator('.tab-row').first().waitFor();
    await page.getByText('工作会话', { exact: true }).click();
  }
  await sessions();
  await page.getByText('保存当前范围 · 4 页').waitFor();
  await page.getByLabel('会话名称').fill('Project Q');
  await page.getByText('保存会话', { exact: true }).click();
  await page.getByText('已保存会话', { exact: true }).waitFor();
  await page.reload();
  await one.close();
  await two.close();
  await pinned.close();
  await sessions();
  const row = page.locator('.session-row').filter({ hasText: 'Project Q' });
  await row.getByText('恢复会话').click();
  await page.getByText('已打开 3 页 · 跳过 1 页 · 失败 0 页', { exact: true }).waitFor();
  await waitForRestoredTabs(page, 'https://capture.test/*', 4);
  const result = await page.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://capture.test/*' });
    const grouped = tabs.filter(t => t.groupId >= 0);
    const group = await chrome.tabGroups.get(grouped[0].groupId);
    return [tabs.length, grouped.length, group.title, group.color, tabs.find(t => t.url.endsWith('/pin')).pinned];
  });
  assert.deepEqual(result, [4, 2, 'Reading', 'cyan', true]);
  await row.getByText('恢复会话').click();
  await page.getByText(/已打开 0 页 · 跳过 4 页/).waitFor();
  await page.getByText('查看最近关闭').click();
  await page.getByText(/已读取 Chrome 最近关闭记录|暂无可恢复网页/).waitFor();
  page.once('dialog', d => d.accept('Renamed'));
  await row.getByText('重命名').click();
  const renamed = page.locator('.session-row').filter({ hasText: 'Renamed' });
  page.once('dialog', d => d.accept());
  await renamed.getByText('删除', { exact: true }).click();
  await renamed.waitFor({ state: 'detached' });
  await page.reload();
  await sessions();
  await page.getByText('已保存 · 0').waitFor();
});

test('page capture reads metadata and selection, previews duplicates and saves a new group atomically', async t => {
  const { page, open } = await captureFixture(t);
  await watchSnapshots(page);
  const source = await open('one');
  await source.evaluate(() => window.getSelection().selectAllChildren(document.querySelector('p')));
  await open('two');
  await open('two');
  await open('three');
  await page.bringToFront();
  await page.locator('[data-view="tabs"]').click();
  await page.getByText('当前窗口', { exact: true }).click();
  const first = page.locator('.tab-row').filter({ hasText: 'Research /one' });
  await first.getByTitle('填写收藏详情').click();
  await page.getByText('读取网页描述', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Page summary');
  await page.getByText('附加选中文字').click();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Page summary\nQuoted passage');
  await page.getByRole('dialog').getByRole('button', { name: '添加书签' }).click();
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 1);
  await first.getByTitle('编辑已有书签').click();
  await page.getByRole('dialog', { name: '编辑书签' }).waitFor();
  assert.equal(await page.locator('textarea').inputValue(), 'Page summary\nQuoted passage');
  await page.keyboard.press('Escape');
  await page.locator('.tab-row').filter({ hasText: 'Research /three' }).getByTitle('填写收藏详情').click();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Page summary');
  await page.getByText('关闭本站自动填入', { exact: true }).click();
  await page.getByText('已关闭本站自动填入', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('批量收藏 · 新增 2 页 · 跳过 2 页').click();
  const preview = page.getByRole('dialog', { name: '批量收藏预览' });
  assert.equal(await preview.locator('input:disabled').count(), 2);
  await preview.getByText('将所选网页收藏到新分组').click();
  await preview.getByPlaceholder('新分组名称').fill('Project bookmarks');
  await preview.getByText('确认收藏（2）').click();
  await page.waitForFunction(() => window.snapshot?.bookmarks.length === 3);
  const snapshot = await page.evaluate(() => window.snapshot);
  assert.equal(snapshot.groups[0].name, 'Project bookmarks');
  assert.equal(snapshot.bookmarks.filter(b => b.groupId === snapshot.groups[0].id).length, 2);
});

test('unmodified extension saves and restores separate windows without optional grants', async t => {
  const { page, url } = await launchExtension(t);
  await page.context().route('https://session.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<title>Session test</title>',
  }));
  await page.goto(url);
  await page.locator('.topbar').waitFor();
  const windows = await page.evaluate(async () => {
    const ids = [];
    for (const path of ['Alpha', 'alpha']) {
      ids.push((await chrome.windows.create({ url: 'https://session.test/' + path, focused: false })).id);
    }
    return ids;
  });
  await page.bringToFront();
  await page.locator('[data-view="tabs"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.tab-row').length === 2);
  await page.getByText('工作会话', { exact: true }).click();
  await page.getByLabel('会话名称').fill('Two windows');
  await page.getByText('保存会话', { exact: true }).click();
  await page.getByText('已保存会话', { exact: true }).waitFor();
  await page.evaluate(async ids => {
    for (const id of ids) await chrome.windows.remove(id);
  }, windows);
  await page.getByText('恢复会话', { exact: true }).click();
  await page.getByText('已打开 2 页 · 跳过 0 页 · 失败 0 页', { exact: true }).waitFor();
  await waitForRestoredTabs(page, 'https://session.test/*', 2);
  const restored = await page.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://session.test/*' });
    return { windows: new Set(tabs.map(t => t.windowId)).size, urls: tabs.map(t => t.url).sort() };
  });
  assert.deepEqual(restored, { windows: 2, urls: ['https://session.test/Alpha', 'https://session.test/alpha'] });
});

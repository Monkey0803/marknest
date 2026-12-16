import { watchSnapshots } from './storage.js';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { serveDemo } from '../../scripts/demo.mjs';

let browser;
let server;
before(async () => {
  server = await serveDemo();
  browser = await chromium.launch({ channel: process.env.MARKNEST_BROWSER || 'chrome' });
});
after(async () => {
  server?.close();
  await browser?.close();
});

async function preview(t, path = 'preview.html') {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(server.origin + '/dev-preview/' + path);
  await page.locator('.topbar').waitFor();
  return page;
}

test('preview server exposes only demo and build resources', async () => {
  for (const file of ['package.json', '.git/config', 'src/App.tsx', 'dist/background.js']) {
    assert.equal((await fetch(server.origin + '/' + file)).status, 404);
  }
});

for (const [scene, selector] of Object.entries({
  'view=tabs': '.tab-row__add',
  'groups=1': '[role=dialog][aria-label="管理分组"]',
  'data=1': '[role=dialog][aria-label="数据与整理"]',
  'newgroup=1': '.gcd',
  'dialog=1': '[role=dialog][aria-label="添加书签"]',
  'savemenu=1': '.save-menu__new',
  'savemenunew=1': '.gcd',
  'settings=1': '.settings-body',
})) {
  test('preview scene ' + scene, async t => {
    const page = await preview(t, 'preview.html?' + scene);
    await page.locator(selector).first().waitFor();
  });
}

for (const path of ['preview.html', 'preview-dark.html', 'options.html']) {
  test('responsive production layout in ' + path, async t => {
    const page = await preview(t, path);
    const dark = path === 'preview-dark.html';
    assert.equal(await page.locator('html').getAttribute('data-theme'), dark ? 'dark' : 'light');
    await page.locator(dark ? '.bm--grid' : '.bm--list').first().waitFor();
    assert.equal(await page.locator('.app--wide').count(), path === 'options.html' ? 1 : 0);
    for (const width of [320, 360, 390, 470, 471, 500, 700, 900]) {
      await page.setViewportSize({ width, height: 540 });
      await page.waitForFunction(() => {
        const fits = [...document.querySelectorAll('.topbar,.content__bar,.bookmark-list,.bottombar')]
          .every(el => el.clientWidth > 0 && el.scrollWidth === el.clientWidth);
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const sync = rect('.sync-badge');
        return fits && sync.width > 0 && rect('.brand').right <= sync.left && sync.right <= rect('.topbar__actions').left;
      });
    }
  });
}

test('switching an open tab locates the bookmark, then search protects the current group', async t => {
  const page = await preview(t);
  await page.locator('[data-bm-id=b3] .bm__open-tab').click();
  await page.locator('[data-bm-id=b3].bm--located').waitFor();
  assert.equal(await page.locator('.content__title h1').textContent(), '开发工具');
  await page.getByLabel('搜索书签', { exact: true }).fill('MDN');
  await page.evaluate(() => chrome.tabs.update(4, { active: true }));
  await page.locator('.bm--located').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.content__title h1').textContent(), '开发工具');
  await page.getByLabel('定位当前页面书签').click();
  await page.locator('[data-bm-id=b5].bm--located').waitFor();
});

test('drawer keyboard focus, card tools, selection and undo', async t => {
  const page = await preview(t);
  await page.getByLabel('打开导航').click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '关闭导航');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '打开导航');
  const first = page.locator('[data-bm-id=b1]');
  await first.locator('.bm__more').click();
  await first.locator('[title="编辑"]').click();
  await page.getByRole('dialog', { name: '编辑书签' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.sort-btn--select').click();
  await first.locator('.bm__check').click();
  await page.locator('[data-bm-id=b4] .bm__check').click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('.bulkbar__count').innerText(), '已选 4');
  await page.getByRole('button', { name: '反选' }).click();
  assert.equal(await page.locator('.bulkbar__count').innerText(), '已选 2');
  await page.locator('.bulkbar__btn--danger').click();
  await page.waitForFunction(() => document.querySelectorAll('.bm').length === 4);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelectorAll('.bm').length === 6);
});

test('changes reach sync storage and a complete local snapshot', async t => {
  const page = await preview(t);
  await watchSnapshots(page);
  await page.evaluate(() => {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [key, change] of Object.entries(changes)) {
        if (key.startsWith('mn:draft:') && change.newValue === undefined) window.draftRemoved = true;
      }
    });
  });
  await page.getByLabel('网格视图').click();
  await page.waitForFunction(() => window.snapshot?.settings.view === 'grid' && window.draftRemoved);
  const { cloud, local } = await page.evaluate(async () => ({
    cloud: await chrome.storage.sync.get(null),
    local: await chrome.storage.local.get(null),
  }));
  assert.equal(cloud['mn:meta'].version, 3);
  assert.equal(cloud['mn:settings'].view, 'grid');
  assert(!Object.keys(local).some(key => key.startsWith('mn:draft:')));
  await page.reload();
  await page.locator('.bm--list').first().waitFor();
});

// Exercise rendering independently of Chrome sync's quota. Only the preview fixture changes.
for (const size of [1000, 5000, 10000]) {
  test('large library search and virtual scrolling with ' + size + ' bookmarks', async t => {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    t.after(() => page.close());
    await page.route('**/dev-preview/fixtures.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: `
        export * from './fixtures.js?original';
        import { sampleLibrary as original } from './fixtures.js?original';
        export function sampleLibrary(dark) {
          const data = original(dark);
          const base = data['mn:bm:0'][0];
          data['mn:bm:0'] = Array.from({ length: ${size} }, (_, i) => ({
            ...base, id: 'item' + i, order: i, url: 'https://large.test/' + i,
            title: '书签编号' + i + '号', groupId: null,
          }));
          return data;
        }
      `,
    }));
    const session = await page.context().newCDPSession(page);
    const started = performance.now();
    await page.goto(server.origin + '/dev-preview/preview.html');
    const first = page.locator('[data-bm-id=item0]');
    await first.waitFor();
    const loaded = performance.now();
    const list = page.locator('.bookmark-list');
    const last = page.locator('[data-bm-id=item' + (size - 1) + ']');
    const rendered = await list.locator('.bm').count();
    assert(rendered > 0 && rendered < 80);
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await last.waitFor();
    await first.waitFor({ state: 'detached' });
    const scrolled = performance.now();
    const search = page.getByLabel('搜索书签', { exact: true });
    await search.fill('书签编号 0');
    await first.waitFor();
    assert(await list.locator('.bm').count() > 1);
    assert.equal(await list.evaluate(el => el.scrollTop), 0);
    const searched = performance.now();
    const { usedSize } = await session.send('Runtime.getHeapUsage');
    await search.fill('书签编号' + (size - 1) + '号');
    await last.waitFor();
    assert.equal(await list.locator('.bm').count(), 1);
    t.diagnostic('first render ' + Math.round(loaded - started) + ' ms, ' +
      'scroll to end ' + Math.round(scrolled - loaded) + ' ms, ' +
      'search ' + Math.round(searched - scrolled) + ' ms, ' +
      'JS heap ' + (usedSize / 1048576).toFixed(1) + ' MiB, cards ' + rendered);
  });
}

test('desktop workbench tracks selection, editing, filtering, multi-select and collapse', async t => {
  const page = await preview(t, 'options.html');
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const details = page.locator('.bookmark-details');
  await details.waitFor();
  const row = page.locator('.bm').nth(1);
  const title = await row.locator('.bm__title').innerText();
  await row.locator('.bm__main').click();
  assert.equal(await details.locator('h2').innerText(), title);
  await page.keyboard.press('ArrowUp');
  assert.equal(await details.locator('h2').innerText(), await page.locator('.bm__title').first().innerText());
  await row.locator('.bm__main').focus();
  await page.keyboard.press('Space');
  assert.equal(await details.locator('h2').innerText(), title);
  await details.getByText('编辑', { exact: true }).click();
  await page.getByRole('dialog', { name: '编辑书签' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.sort-btn--select').click();
  await details.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await details.waitFor();
  await page.getByLabel('搜索书签', { exact: true }).fill('GitHub');
  await details.locator('h2').getByText('GitHub', { exact: true }).waitFor();
  await page.getByLabel('搜索书签', { exact: true }).fill('not-found-xyz');
  await details.waitFor({ state: 'detached' });
  await page.getByLabel('搜索书签', { exact: true }).clear();
  await details.getByLabel('关闭详情').click();
  await page.reload();
  await page.locator('.bm').first().waitFor();
  assert.equal(await details.count(), 0);
  await page.locator('.row-inspect').first().click();
  await details.waitFor();
  await page.setViewportSize({ width: 360, height: 640 });
  await details.waitFor({ state: 'detached' });
  await page.locator('.row-inspect').first().click();
  await page.getByRole('dialog', { name: '书签详情' }).waitFor();
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
});

test('settings link to storage, change layout and theme, keep narrow tabs accessible', async t => {
  const page = await preview(t, 'options.html');
  page.setDefaultTimeout(5000);
  await page.locator('[title^="设置："]').click();
  await page.getByLabel('主题', { exact: true }).selectOption('dark');
  await page.getByLabel('书签布局').selectOption('grid');
  await page.locator('html[data-theme=dark] .bm--grid').first().waitFor();
  assert.equal(await page.getByRole('tab').count(), 8);
  for (const width of [320, 480, 621, 1100, 1440]) {
    await page.setViewportSize({ width, height: 680 });
    await page.waitForFunction(() => [...document.querySelectorAll('.settings-layout,.settings-body,.settings-nav')]
      .every(el => el.scrollWidth <= el.clientWidth));
  }
  await page.getByRole('tab', { name: '存储与备份' }).click();
  await page.getByText('管理存储与备份').click();
  await page.getByRole('dialog', { name: '数据与整理' }).waitFor();
  assert.equal(await page.getByRole('dialog', { name: '设置', exact: true }).count(), 0);
});

test('organizer is independent, responsive and shows duplicate summary', async t => {
  const page = await preview(t, 'options.html');
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 1240, height: 740 });
  await page.getByRole('button', { name: '整理中心' }).click();
  const center = page.getByRole('dialog', { name: '整理中心' });
  await center.waitFor();
  assert.equal(await center.locator('.storage-tools').count(), 0);
  for (const width of [320, 360, 600, 1100]) {
    await page.setViewportSize({ width, height: 680 });
    await page.waitForFunction(() => {
      const body = document.querySelector('.data-body');
      return body.scrollWidth <= body.clientWidth;
    });
  }
  await center.getByText('智能去重', { exact: true }).waitFor();
});

test('capture recommends a visible group and tag, switches duplicates to editing, and fits compact panels', async t => {
  const page = await preview(t);
  await page.getByRole('button', { name: '添加书签', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '添加书签' });
  page.setDefaultTimeout(6000);
  await dialog.locator('input[placeholder="给书签起个名字"]:focus').waitFor();
  const address = dialog.getByPlaceholder('https://example.com');
  await address.fill('https://developer.mozilla.org/new');
  assert.equal(await address.inputValue(), 'https://developer.mozilla.org/new');
  await dialog.getByText(/推荐分组 · 开发/).click();
  await dialog.getByText('推荐标签 · 文档').click();
  await address.fill('https://github.com/');
  await dialog.getByText('编辑已有书签').click();
  await page.getByRole('dialog', { name: '编辑书签' }).waitFor();
  assert.equal(await page.getByPlaceholder('给书签起个名字').inputValue(), 'GitHub');
  await page.keyboard.press('Escape');
  await page.getByLabel('打开导航').click();
  await page.locator('[data-view="tabs"]').click();
  await page.locator('.tab-row').first().waitFor();
  for (const width of [320, 360, 680, 1280]) {
    await page.setViewportSize({ width, height: 680 });
    for (const selector of ['.tabs-panel', '.tabs-target', '.tabs-toolbar']) {
      assert(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector + ' @ ' + width);
    }
  }
  await page.getByText('当前窗口', { exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.tab-row').length === 4);
  await page.getByLabel('筛选标签页', { exact: true }).fill('Figma');
  await page.getByText('工作会话', { exact: true }).click();
  await page.getByText('保存当前范围 · 1 页').waitFor();
  await page.keyboard.press('Escape');
  await page.getByText(/批量收藏 · 新增 1 页/).click();
  const batch = page.getByRole('dialog', { name: '批量收藏预览' });
  await batch.locator('.review-list input').uncheck();
  assert(await batch.getByText('确认收藏（0）').isDisabled());
  await page.keyboard.press('Escape');
});

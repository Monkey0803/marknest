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

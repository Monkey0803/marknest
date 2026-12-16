import { expect, it } from 'vitest';
import { openPageLookup, sidebarBounds, sidebarPosition } from '../src/lib/sidebar';
import { defaultState, normalizeSettings } from '../src/lib/storage';
import { makeBookmark } from '../src/lib/bookmark';

const url = 'https://x.test/page?id=2#details';
const tab = (id: number, windowId: number, active: boolean, address = url) =>
  ({ id, windowId, active, url: address } as chrome.tabs.Tab);

it('prefers exact addresses, then the current tab and window', () => {
  const other = tab(1, 2, true);
  const local = tab(2, 1, false);
  const current = tab(3, 1, true);
  expect(openPageLookup([other, local], 1)(url)?.id).toBe(2);
  expect(openPageLookup([current, other, local], 1)(url)).toMatchObject({ id: 3, current: true });
  const tracked = url.replace('#', '&utm_source=test#');
  expect(openPageLookup([other, tab(4, 1, true, tracked)], 1)(url)?.id).toBe(1);
  expect(openPageLookup([other], 1)(tracked)).toMatchObject({ id: 1, current: false });
});

it('avoids switching to a different resource or internal page', () => {
  const find = openPageLookup([tab(1, 1, true), tab(2, 1, false, 'chrome://settings/')], 1);
  for (const address of [url.replace('2', '3'), url.replace('https', 'http'), url + '2', 'chrome://settings/']) {
    expect(find(address)).toBeUndefined();
  }
});

it('restores only accessible groups and bookmark anchors', () => {
  const state = defaultState();
  state.settings.pinHash = 'test';
  state.groups = ['public', 'private', 'child'].map((id, order) => ({
    id, order, name: id, color: '', createdAt: 1, private: id === 'private', parentId: id === 'child' ? 'private' : null,
  }));
  const bm = makeBookmark({ url, title: 'Test' }, state.settings, 1);
  state.bookmarks.push(bm);
  const anchor = { id: bm.id, offset: -13 };
  const saved = JSON.stringify({ group: 'all', collapsed: ['public', 'child', 'removed'], anchor });
  expect(sidebarPosition(state, saved)).toEqual({ group: 'all', collapsed: ['public'], anchor });
  bm.groupId = 'child';
  expect(sidebarPosition(state, saved).anchor).toBeUndefined();
  for (const raw of ['{', null, ...['child', 'removed', 'trash'].map(group => JSON.stringify({ group }))]) {
    expect(sidebarPosition(state, raw)).toEqual({ group: 'all', collapsed: [] });
  }
});

it('preserves navigation defaults for previous versions', () => {
  expect(normalizeSettings({})).toMatchObject({ compact: false, followMode: 'jump', rememberSidebar: true });
  const settings = { compact: true, followMode: 'off', rememberSidebar: false } as const;
  expect(normalizeSettings(settings)).toMatchObject(settings);
});

it('keeps enough room for the bookmark list without discarding a wide navigation preference', () => {
  for (const width of [469, 471, 500, 560, 700, 900, 1120]) {
    const bounds = sidebarBounds(width, 350, false);
    expect(width - bounds.width - 4).toBeGreaterThanOrEqual(320);
    expect(bounds.width).toBeLessThanOrEqual(bounds.max);
    expect(bounds.width).toBeGreaterThanOrEqual(bounds.min);
  }
  expect(sidebarBounds(500, 350, false).width).toBe(176);
  expect(sidebarBounds(900, 350, false).width).toBe(350);
});

it('uses the correct defaults for each window and bounds malformed saved widths', () => {
  expect(sidebarBounds(900, 0, true).width).toBe(224);
  expect(sidebarBounds(900, NaN, false).width).toBe(150);
  expect(sidebarBounds(900, 800, false).width).toBe(360);
  expect(sidebarBounds(900, -40, true).width).toBe(224);
});

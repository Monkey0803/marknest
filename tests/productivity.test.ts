import { afterEach, expect, it, vi } from 'vitest';
import { bookmarkIndex, makeBookmark, previewTabs } from '../src/lib/bookmark';
import { sessionTab, restorePlan, webAddress, captureWorkspace, restoreWorkspace, recentlyClosed } from '../src/lib/sessions';
import { defaultState } from '../src/lib/storage';
import { capturePage, readPage } from '../src/lib/pageCapture';

afterEach(() => vi.unstubAllGlobals());
const tab = (url: string, windowId = 1) => ({ title: 'Docs', url, windowId, active: true });
const a = 'https://a.test/Path?q=A#top', b = 'https://b.test/', c = 'https://a.test/path?q=A#top';
it('excludes private, non-web and embedded-credential pages from saved sessions', () => {
  for (const url of ['file:///x', 'chrome://newtab', 'https://u:pw@example.test', 'javascript:void(0)', 'bad']) {
    expect(webAddress(url)).toBe('');
  }
  expect(sessionTab({ ...tab(a), incognito: true } as chrome.tabs.Tab)).toEqual([]);
  expect(sessionTab({ ...tab(a), pendingUrl: b } as chrome.tabs.Tab)[0].url).toBe(b);
});
it('restores missing tabs only, retaining case, fragments, window boundaries and order', () => {
  const rows = [tab(a), tab(b), tab(b), tab(c, 2), tab(a + '2', 2), tab('chrome://history')];
  expect(restorePlan(rows, [a])).toEqual([[tab(b)], [tab(c, 2), tab(a + '2', 2)]]);
});
it('separates saved and repeated tabs using the bookmark tracking preference', () => {
  const { settings } = defaultState();
  settings.stripTracking = true;
  const saved = makeBookmark(tab(a), settings, 1);
  const lookup = bookmarkIndex([saved, { ...saved, url: b, deletedAt: 5 }], settings);
  expect(previewTabs([tab(a), tab(b), tab(b + '?utm_source=x'), tab(c)], lookup, settings)
    .map(x => x.reason)).toEqual(['已收藏', '', '重复标签页', '']);
  settings.stripTracking = false;
  expect(previewTabs([tab(b), tab(b + '?utm_source=x')], lookup, settings)[1].reason).toBe('');
});
it('captures stable grouping even if optional metadata access is denied', async () => {
  vi.stubGlobal('chrome', { permissions: { request: async () => false } });
  const item = await captureWorkspace('Project', [{ ...tab(a), groupId: 8 }], true);
  expect(item.groups).toEqual([]);
  expect(item.tabs[0].groupId).toBe(8);
});
it('keeps successful windows on partial failure and reports skipped pages', async () => {
  const create = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ id: 12, tabs: [{ id: 10 }] });
  vi.stubGlobal('navigator', { locks: { request: (_: string, f: () => void) => f() } });
  vi.stubGlobal('chrome', { windows: { create }, tabs: { query: async () => [tab(a)], update: async () => {} } });
  const workspace = await captureWorkspace('Project', [tab(a), tab(b), tab(c, 3)], false);
  expect(await restoreWorkspace(workspace)).toEqual({ opened: 1, skipped: 1, failed: 1, warnings: 0 });
});
it('reads only restorable web pages from native closed windows and single tabs', async () => {
  vi.stubGlobal('chrome', { sessions: { getRecentlyClosed: async () => [
    { lastModified: 42, window: { tabs: [tab(a), tab('chrome://extensions')] } },
    { lastModified: 23, tab: tab(b) }, { tab: { ...tab(c), incognito: true } },
  ] } });
  const history = await recentlyClosed();
  expect(history.map(s => s.tabs.length)).toEqual([1, 1]);
  expect(history[0].createdAt).toBe(42000);
});
it('reads selection separately from metadata and rejects navigation during capture', () => {
  vi.stubGlobal('location', { href: a });
  vi.stubGlobal('document', { querySelector: (selector: string) => selector.includes('og:') ? { content: '  fallback  ' } : null });
  vi.stubGlobal('window', { getSelection: () => 'quote' });
  expect(readPage(a, false)).toBe('fallback');
  expect(readPage(a, true)).toBe('quote');
  expect(readPage(c, true)).toBeNull();
});
it('does not inject before opt-in, on denial or after the tab navigates', async () => {
  const request = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const executeScript = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('chrome', { permissions: { request }, tabs: { get: async () => tab(c) }, scripting: { executeScript } });
  expect(await capturePage(4, a, 'auto')).toBe('');
  expect(request).not.toHaveBeenCalled();
  await expect(capturePage(4, a, 'selection')).rejects.toThrow('未授权');
  await expect(capturePage(4, a, 'description')).rejects.toThrow('已变化');
  expect(executeScript).not.toHaveBeenCalled();
});

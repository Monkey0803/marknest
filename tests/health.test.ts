import { afterEach, expect, it, vi } from 'vitest';
import { makeBookmark } from '../src/lib/bookmark';
import { findDuplicateGroups, mergedKeepPatch } from '../src/lib/features';
import { canArchive, checkLinks, currentResults, pruneFailures, updateFailures } from '../src/lib/health';
import { defaultState } from '../src/lib/storage';

const settings = defaultState().settings;
const item = (url = 'https://example.test/path') => makeBookmark({ title: 'Test', url }, settings, 1);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('checks each identical URL once and reports progress by bookmark', async () => {
  const request = vi.fn(async () => ({ status: 0, type: 'opaque' }));
  vi.stubGlobal('fetch', request);
  const progress = vi.fn();
  const results = await checkLinks([item(), item(), { ...item(), deletedAt: 3 }, { ...item(), url: 'file:///a' }],
    progress, new AbortController().signal);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(item().url, expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
  expect(progress).toHaveBeenLastCalledWith(2, 2);
  expect(results).toHaveLength(2);
  expect(results.every(r => r.ok)).toBe(true);
});

it('distinguishes readable HTTP errors and network failures', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ status: 404 }).mockRejectedValueOnce(Error('network')));
  const results = await checkLinks([item(), item('https://other.test')], vi.fn(), new AbortController().signal);
  expect(results.map(r => r.error).sort()).toEqual(['HTTP 404', '无法连接']);
});

function pendingRequest() {
  const request = vi.fn((_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  vi.stubGlobal('fetch', request);
  return request;
}

it('aborts in-flight requests and never starts queued jobs on cancellation', async () => {
  const request = pendingRequest();
  const controller = new AbortController();
  const progress = vi.fn();
  const task = checkLinks(Array.from({ length: 20 }, (_, i) => item('https://example.test/' + i)), progress, controller.signal);
  controller.abort();
  await expect(task).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).toHaveBeenCalledTimes(6);
  expect(request.mock.calls.every(([, options]) => options.signal?.aborted)).toBe(true);
  expect(progress).toHaveBeenCalledTimes(1);
});

it('keeps individual timeouts separate from user cancellation', async () => {
  vi.useFakeTimers();
  pendingRequest();
  const task = checkLinks([item()], vi.fn(), new AbortController().signal);
  await vi.advanceTimersByTimeAsync(8000);
  expect(await task).toMatchObject([{ ok: false, error: '超时' }]);
});

it('discards outdated checks and preserves results outside the retry scope', () => {
  const [a, b, c, d] = [item(), item(), item(), item()];
  const results = [a, b, c, d].map(({ id, url }) => ({ id, url, ok: true }));
  const visible = [a, { ...b, url: 'https://changed.test' }, { ...c, deletedAt: 1 }];
  const valid = currentResults(results, visible);
  expect(valid).toEqual([results[0]]);
  expect(updateFailures([a.id, d.id], valid)).toEqual([d.id]);
  expect(pruneFailures([a, b, c], visible, [a.id, b.id, c.id])).toEqual([a.id]);
});

it('respects the latest visit, edit and creation dates and protects active items', () => {
  const now = 200 * 86400000;
  const bm = item();
  expect(canArchive(bm, 180, now)).toBe(true);
  expect(canArchive(bm, 0, now)).toBe(false);
  for (const patch of [{ pinned: true }, { readLater: true }, { archived: true }, { deletedAt: 1 },
    { visitedAt: now }, { visitedAt: 1, updatedAt: now }, { createdAt: now }, { createdAt: 0, updatedAt: 0 }]) {
    expect(canArchive({ ...bm, ...patch }, 180, now)).toBe(false);
  }
});

it('distinguishes ports, fragments, case-sensitive parameters and encoded separators', () => {
  const urls = ['https://x.test/a', 'http://www.x.test/a/?utm_source=demo', 'https://x.test:9000/a',
    'https://x.test/a#/a', 'https://x.test/a#/b', 'https://x.test/a#section',
    'https://x.test/a?k=1&b=2', 'https://x.test/a?K=1&b=2', 'https://x.test/a?b=2%26k%3D1'];
  const groups = findDuplicateGroups(urls.map(item));
  expect(groups).toHaveLength(1);
  expect(groups[0].members).toHaveLength(2);
});

it('keeps distinct notes, tags and reading status in the merge preview', () => {
  const a = { ...item(), description: 'Note A', tags: ['Design'], visits: 2 };
  const b = { ...item(), description: 'Note B', tags: ['design', 'UX'], visits: 6, pinned: true, readLater: true };
  expect(mergedKeepPatch(a, [b, { ...item(), description: 'Note A' }])).toMatchObject({
    description: 'Note A\n\nNote B', tags: ['Design', 'UX'], visits: 6, pinned: true, readLater: true,
  });
});
